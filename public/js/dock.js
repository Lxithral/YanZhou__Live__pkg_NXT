import { stageSafeArea } from './core/stage-area.js';
import { createLyricsClock, timecode } from './lyrics/lyrics-clock.js';
import { hasVisibleHosts } from './stage/stage-controls.js';
import { bindStealthSlider, computeStealthExtraPatch } from './core/stealth-slider.js';
import { bindCurtainSlider, curtainToGateState } from './core/curtain-slider.js';
import {
  computeCountdownState,
  computeResumeNormalPatch,
  computeStealthDelayPatch,
  formatClockMMSS,
  MIN_STEALTH_PACE,
  parseCountdownTarget,
} from './render/countdown-renderer.js';
import {
  handleTimeSyncPong,
  onClockSync,
  sendTimeSync,
  serverNow,
  startClockSync,
  syncFromServerTime,
} from './core/server-clock.js';
import {
  captureVisibilitySnapshot,
  createObsBridge,
  diffVisibilityPatches,
  loadAutoApply,
  loadSceneRules,
  saveAutoApply,
  saveSceneRules,
} from './core/obs-bridge.js';

import {
  attachNumberScrubs,
  attachSlidingSegmented,
  attachVernierSliders,
  createResetDotManager,
  enhanceGuardedButton,
  rollValue,
  updateSegmentMeter,
} from './core/dawn-ui.js';

const $ = (id) => document.getElementById(id);

const MODULE_ORDER = ['logo', 'eventMark', 'hosts', 'program', 'lyrics', 'speech', 'countdown', 'ticker', 'scoreboard'];

const MODULE_META = {
  logo: {
    name: 'Logo 挂角', short: 'Logo', ch: '01',
    defaults: { x: 112, y: 70, scale: 1, opacity: 100 },
    refSize: { w: 340, h: 88 },
    colors: [{ key: 'textColor', label: '文字颜色', schoolOnly: true }],
    hasWeight: true,
  },
  eventMark: {
    name: '活动角标', short: '角标', ch: '02',
    defaults: { x: 1544, y: 940, scale: 1, opacity: 100 },
    refSize: { w: 360, h: 84 },
    colors: [{ key: 'textColor', label: '文字颜色' }],
  },
  hosts: {
    name: '人物信息条', short: '人物', ch: '03',
    defaults: { x: 96, y: 912, scale: 1, opacity: 100 },
    refSize: { w: 480, h: 106 },
    colors: [],
  },
  program: {
    name: '节目单', short: '节目', ch: '04',
    defaults: { x: 1280, y: 770, scale: 1, opacity: 100 },
    refSize: { w: 510, h: 240 },
    colors: [],
  },
  lyrics: {
    name: '歌词字幕', short: '歌词', ch: '05',
    defaults: { x: 240, y: 678, scale: 1, opacity: 100 },
    refSize: { w: 1440, h: 290 },
    colors: [
      { key: 'textColor', label: '文字颜色' },
      { key: 'accentColor', label: '强调色' },
    ],
  },
  speech: {
    name: '语音字幕', short: '语音', ch: '06',
    defaults: { x: 240, y: 848, scale: 1, opacity: 100 },
    refSize: { w: 1440, h: 184 },
    colors: [{ key: 'textColor', label: '文字颜色' }],
  },
  countdown: {
    name: '倒计时', short: '倒计时', ch: '07',
    defaults: { x: 760, y: 96, scale: 1, opacity: 100 },
    refSize: { w: 360, h: 150 },
    colors: [{ key: 'textColor', label: '文字颜色' }],
  },
  ticker: {
    name: '公告条', short: '公告', ch: '08',
    defaults: { x: 96, y: 984, scale: 1, opacity: 100 },
    refSize: { w: 1728, h: 56 },
    colors: [
      { key: 'accentColor', label: '标签强调色' },
      { key: 'textColor', label: '文字颜色' },
    ],
  },
  scoreboard: {
    name: '评分卡', short: '评分', ch: '09',
    defaults: { x: 1360, y: 520, scale: 1, opacity: 100 },
    refSize: { w: 472, h: 320 },
    colors: [],
  },
};

const ANIMATION_OPTIONS = [
  ['none', '无动画'],
  ['fade', '淡入淡出'],
  ['fade-up', '上浮'],
  ['fade-down', '下沉'],
  ['slide-left', '左滑'],
  ['slide-right', '右滑'],
  ['scale-in', '缩放'],
];

const THEME_KEY = 'yzb-theme';
const THEME_CYCLE = ['auto', 'dark', 'light'];
const THEME_LABELS = { auto: '自动', dark: '深色', light: '浅色' };
const DOCK_MODE_KEY = 'yzb-dock-mode-v2';
const DOCK_SUBTAB_KEY = 'yzb-dock-subtab-v2';
const SCENE_STORAGE_KEY = 'yanzhou:custom-scenes-v2';
const CLEAR_CONFIRM_MS = 3000;
const QUICK_TAB_ORDER = ['ticker', 'scoreboard', 'countdown'];
const SCENE_SLOTS = [
  { id: 'slot-1', emptyLabel: '空位 1', defaultName: '场景 1' },
  { id: 'slot-2', emptyLabel: '空位 2', defaultName: '场景 2' },
];

const DOCK_SNAPSHOT_KEY = 'yzb:dock-snapshot-v1';
const CONNECT_GRACE_MS = 600;
let socket = null;
let stopClockSync = () => {};
let ready = false;
let connectGrace = true;
let connectGraceTimer = 0;
let connectionState = 'connecting';
let reconnectTimer = 0;
let reconnectDelay = 700;
let settings = null;
let ticketState = null;
let speechState = { text: '', partial: false };
const lyricsClock = createLyricsClock();

let dockMode = loadStored(DOCK_MODE_KEY, ['live', 'tune'], 'live');
let quickTab = loadStored(DOCK_SUBTAB_KEY, QUICK_TAB_ORDER, 'ticker');
let tuneModule = 'logo';
let clearArmed = false;
let clearConfirmTimer = 0;
let toastTimer = 0;
let lyricTimer = 0;
let countdownTimer = 0;
let sceneSaveArmed = false;
let savedSlots = loadSavedSlots();

let lastProgSig = '';
let lastHostSig = '';
let lastTickerSig = '';
let lastScoreSig = '';
let lastExtraSig = '';

let sceneRules = loadSceneRules(localStorage, MODULE_ORDER);
let autoApplyScene = loadAutoApply(localStorage);

const pendingPatches = new Map();
let flushTimer = 0;
let lastSendAt = 0;

function loadStored(key, allowed, fallback) {
  try {
    const val = localStorage.getItem(key);
    return allowed.includes(val) ? val : fallback;
  } catch {
    return fallback;
  }
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function pad2(n) {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function pulseClass(node, cls, duration = 240) {
  if (!node) return;
  node.classList.remove(cls);
  void node.offsetWidth;
  node.classList.add(cls);
  clearTimeout(node._pulseTimer);
  node._pulseTimer = setTimeout(() => node.classList.remove(cls), duration);
}

function toast(message) {
  const box = $('dockToast');
  if (!box || !message) return;
  box.textContent = message;
  box.hidden = false;
  pulseClass(box, 'is-in', 180);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { box.hidden = true; }, 2200);
}

function setFieldValue(node, value) {
  if (!node) return;
  if (document.activeElement !== node && node.value !== String(value)) {
    node.value = String(value);
  }
}

function updateRangeFill(range) {
  if (!range) return;
  const min = Number(range.min) || 0;
  const max = Number(range.max) || 100;
  const pct = max > min ? ((Number(range.value) - min) / (max - min)) * 100 : 0;
  range.style.setProperty('--range-progress', `${clamp(pct, 0, 100)}%`);
}

function sendWs(message) {
  if (!socket || socket.readyState !== WebSocket.OPEN) return false;
  try {
    socket.send(JSON.stringify(message));
    return true;
  } catch {
    return false;
  }
}

function queuePatch(moduleId, values, immediate = false) {
  if (!settings?.modules?.[moduleId]) return;
  const current = settings.modules[moduleId];
  const bag = pendingPatches.get(moduleId) ?? {};
  let changed = false;
  for (const [key, value] of Object.entries(values)) {
    if (key === 'animation') {
      const nextAnim = { ...current.animation, ...value };
      if (JSON.stringify(nextAnim) !== JSON.stringify(current.animation)) {
        current.animation = nextAnim;
        bag.animation = { ...(bag.animation ?? {}), ...value };
        changed = true;
      }
    } else if (current[key] !== value) {
      current[key] = value;
      bag[key] = value;
      changed = true;
    }
  }
  if (!changed) return;
  pendingPatches.set(moduleId, bag);
  render();
  if (immediate) {
    flushPatches();
    return;
  }
  const wait = Math.max(0, 40 - (performance.now() - lastSendAt));
  if (!flushTimer) {
    flushTimer = setTimeout(() => {
      flushTimer = 0;
      flushPatches();
    }, wait);
  }
}

function flushPatches() {
  clearTimeout(flushTimer);
  flushTimer = 0;
  if (!ready || !socket || socket.readyState !== WebSocket.OPEN) return;
  lastSendAt = performance.now();
  for (const [moduleId, values] of pendingPatches) {
    if (!Object.keys(values).length) continue;
    sendWs({ type: 'patch', id: `dock-${crypto.randomUUID()}`, patch: { modules: { [moduleId]: values } } });
    pendingPatches.delete(moduleId);
  }
}

function moduleIsShowing(moduleId) {
  const mod = settings?.modules?.[moduleId];
  if (!mod) return false;
  return moduleId === 'hosts' ? hasVisibleHosts(mod) : Boolean(mod.visible);
}

/* ─────────────── 主题同步（与主控台共用 yzb-theme） ─────────────── */
function readThemePref() {
  return loadStored(THEME_KEY, THEME_CYCLE, 'auto');
}

function applyThemeButton() {
  const pref = readThemePref();
  const label = $('dockThemeLabel');
  if (label) label.textContent = THEME_LABELS[pref] ?? '自动';
  const btn = $('dockThemeBtn');
  if (btn) {
    btn.dataset.themePref = pref;
    const isNight = document.documentElement.dataset.theme === 'dark';
    btn.querySelector('.dn')?.classList.toggle('night', isNight);
  }
}

$('dockThemeBtn').addEventListener('click', () => {
  const current = readThemePref();
  const next = THEME_CYCLE[(THEME_CYCLE.indexOf(current) + 1) % THEME_CYCLE.length];
  try { localStorage.setItem(THEME_KEY, next); } catch {}
  const systemLight = matchMedia('(prefers-color-scheme: light)').matches;
  const resolved = next === 'auto' ? (systemLight ? 'light' : 'dark') : next;
  document.documentElement.dataset.theme = resolved;
  document.documentElement.style.colorScheme = resolved;
  applyThemeButton();
});
new MutationObserver(applyThemeButton).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

/* ─────────────── 顶栏双标签切换（现场播控 / 参数调校） ─────────────── */
const modeTabs = [...document.querySelectorAll('[data-dock-mode]')];
const modePanes = [...document.querySelectorAll('[data-dock-pane]')];

function setDockMode(nextMode, { animate = true, focus = false } = {}) {
  const prev = dockMode;
  dockMode = nextMode === 'tune' ? 'tune' : 'live';
  try { localStorage.setItem(DOCK_MODE_KEY, dockMode); } catch {}
  const pill = $('dockModePill');
  if (pill) {
    const idx = dockMode === 'tune' ? 1 : 0;
    if (!animate) {
      pill.style.transition = 'none';
      pill.style.transform = `translate3d(${idx * 100}%, 0, 0)`;
      void pill.offsetWidth;
      pill.style.transition = '';
    } else {
      pill.style.transform = `translate3d(${idx * 100}%, 0, 0)`;
    }
  }
  for (const btn of modeTabs) {
    const selected = btn.dataset.dockMode === dockMode;
    btn.classList.toggle('active', selected);
    btn.setAttribute('aria-selected', String(selected));
    btn.tabIndex = selected ? 0 : -1;
    if (selected && focus) btn.focus();
  }
  for (const pane of modePanes) {
    const show = pane.dataset.dockPane === dockMode;
    pane.hidden = !show;
    if (show && animate && prev !== dockMode) {
      pane.classList.remove('is-enter-left', 'is-enter-right');
      void pane.offsetWidth;
      pane.classList.add(dockMode === 'tune' ? 'is-enter-right' : 'is-enter-left');
    }
  }
  if (dockMode === 'tune') {
    renderGeometry();
    renderAppearanceExtra();
  }
}

for (const btn of modeTabs) {
  btn.addEventListener('click', () => setDockMode(btn.dataset.dockMode));
  btn.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    setDockMode(btn.dataset.dockMode === 'live' ? 'tune' : 'live', { focus: true });
  });
}

/* ─────────────── 底部三选一快控槽（公告 / 评分颁奖 / 倒计时） ─────────────── */
const quickTabs = [...document.querySelectorAll('[data-quick-tab]')];
const quickPanes = [...document.querySelectorAll('[data-quick-pane]')];

function setQuickTab(nextTab, { animate = true, focus = false } = {}) {
  const prevIdx = QUICK_TAB_ORDER.indexOf(quickTab);
  const nextIdx = Math.max(0, QUICK_TAB_ORDER.indexOf(nextTab));
  quickTab = QUICK_TAB_ORDER[nextIdx];
  try { localStorage.setItem(DOCK_SUBTAB_KEY, quickTab); } catch {}
  const pill = $('dockQuickPill');
  if (pill) {
    if (!animate) {
      pill.style.transition = 'none';
      pill.style.transform = `translate3d(${nextIdx * 100}%, 0, 0)`;
      void pill.offsetWidth;
      pill.style.transition = '';
    } else {
      pill.style.transform = `translate3d(${nextIdx * 100}%, 0, 0)`;
    }
  }
  for (const btn of quickTabs) {
    const selected = btn.dataset.quickTab === quickTab;
    btn.classList.toggle('active', selected);
    btn.setAttribute('aria-selected', String(selected));
    btn.tabIndex = selected ? 0 : -1;
    if (selected && focus) btn.focus();
  }
  for (const pane of quickPanes) {
    const show = pane.dataset.quickPane === quickTab;
    pane.hidden = !show;
    if (show && animate && prevIdx !== nextIdx) {
      pane.classList.remove('is-enter-left', 'is-enter-right');
      void pane.offsetWidth;
      pane.classList.add(nextIdx > prevIdx ? 'is-enter-right' : 'is-enter-left');
    }
  }
  if (quickTab === 'countdown') renderCountdownPanel();
  else clearTimeout(countdownTimer);
}

for (const btn of quickTabs) {
  btn.addEventListener('click', () => setQuickTab(btn.dataset.quickTab));
  btn.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const idx = quickTabs.indexOf(btn);
    const next = quickTabs[(idx + (e.key === 'ArrowRight' ? 1 : -1) + quickTabs.length) % quickTabs.length];
    setQuickTab(next.dataset.quickTab, { focus: true });
  });
}

/* ─────────────── 9 图层 3×3 整块大键矩阵（单击直切显隐） ─────────────── */
const layerButtons = new Map();
function initLayerGrid() {
  const grid = $('dockLayerGrid');
  grid.replaceChildren(...MODULE_ORDER.map((moduleId) => {
    const meta = MODULE_META[moduleId];
    const btn = el('button', 'dock-layer-key');
    btn.type = 'button';
    btn.dataset.dockLayer = moduleId;
    btn.setAttribute('aria-pressed', 'false');
    btn.setAttribute('aria-label', `切换「${meta.name}」显隐`);
    btn.innerHTML = `<span class="dock-key-tally" aria-hidden="true"></span><span class="dock-key-ch" aria-hidden="true">${meta.ch}</span><span class="dock-key-name">${meta.short}</span>`;
    btn.addEventListener('click', () => {
      if (!ready || !settings?.modules?.[moduleId]) return;
      pulseClass(btn, 'is-flash', 200);
      queuePatch(moduleId, { visible: !settings.modules[moduleId].visible }, true);
    });
    layerButtons.set(moduleId, btn);
    return btn;
  }));
}

/* ─────────────── 2 自定义场景空位（与主控台同源共享） ─────────────── */
function loadSavedSlots() {
  try {
    const raw = JSON.parse(localStorage.getItem(SCENE_STORAGE_KEY) || 'null');
    if (!raw || typeof raw !== 'object') return {};
    const out = {};
    for (const { id } of SCENE_SLOTS) {
      const entry = raw[id];
      if (entry && entry.visible && typeof entry.visible === 'object') {
        const visible = {};
        for (const modId of MODULE_ORDER) visible[modId] = Boolean(entry.visible[modId]);
        out[id] = {
          name: typeof entry.name === 'string' && entry.name.trim() ? entry.name.trim().slice(0, 14) : '',
          visible,
          ...(typeof entry.scoreboardMode === 'string' ? { scoreboardMode: entry.scoreboardMode } : {}),
        };
      }
    }
    return out;
  } catch {
    return {};
  }
}

function persistSlots(slots) {
  try {
    if (!Object.keys(slots).length) localStorage.removeItem(SCENE_STORAGE_KEY);
    else localStorage.setItem(SCENE_STORAGE_KEY, JSON.stringify(slots));
  } catch {}
}

const slotButtons = new Map();
function initSceneSlots() {
  const grid = $('dockSceneGrid');
  grid.replaceChildren(...SCENE_SLOTS.map((def) => {
    const btn = el('button', 'dock-scene-btn is-empty');
    btn.type = 'button';
    btn.dataset.dockScene = def.id;
    btn.innerHTML = `<span class="dock-scene-dot" aria-hidden="true"></span><span class="dock-scene-name">${def.emptyLabel}</span>`;
    btn.addEventListener('click', () => handleSceneSlotClick(def));
    slotButtons.set(def.id, btn);
    return btn;
  }));
}

function setSceneSaveArmed(next) {
  sceneSaveArmed = Boolean(next);
  $('dockSceneGrid').classList.toggle('is-saving', sceneSaveArmed);
  const btn = $('dockSceneSave');
  btn.setAttribute('aria-pressed', String(sceneSaveArmed));
  btn.classList.toggle('is-active', sceneSaveArmed);
  btn.textContent = sceneSaveArmed ? '点槽覆盖' : '存当前';
}

function handleSceneSlotClick(def) {
  if (!ready || !settings?.modules) return;
  const saved = savedSlots[def.id];
  if (!saved || sceneSaveArmed) {
    const visible = {};
    for (const id of MODULE_ORDER) visible[id] = Boolean(settings.modules[id]?.visible);
    const name = saved?.name || def.defaultName;
    const entry = { name, visible };
    if (visible.scoreboard && settings.modules.scoreboard?.viewMode) {
      entry.scoreboardMode = settings.modules.scoreboard.viewMode;
    }
    savedSlots = { ...savedSlots, [def.id]: entry };
    persistSlots(savedSlots);
    setSceneSaveArmed(false);
    renderSceneSlots();
    pulseClass(slotButtons.get(def.id), 'is-flash', 260);
    toast(`已保存当前画面至「${name}」`);
    return;
  }
  pulseClass(slotButtons.get(def.id), 'is-flash', 220);
  for (const id of MODULE_ORDER) {
    if (saved.visible[id] !== undefined) queuePatch(id, { visible: Boolean(saved.visible[id]) });
  }
  if (saved.visible.scoreboard && saved.scoreboardMode) {
    queuePatch('scoreboard', { viewMode: saved.scoreboardMode });
  }
  flushPatches();
  toast(`已切换场景：${saved.name || def.defaultName}`);
}

$('dockSceneSave').addEventListener('click', () => {
  if (!ready) return;
  setSceneSaveArmed(!sceneSaveArmed);
  if (sceneSaveArmed) toast('点击下方任意槽位以当前画面覆盖保存');
});

$('dockSceneClear').addEventListener('click', () => {
  savedSlots = {};
  persistSlots(savedSlots);
  setSceneSaveArmed(false);
  renderSceneSlots();
  toast('已清空自定义场景空位');
});

function slotMatchesCurrent(saved) {
  const mods = settings?.modules;
  if (!mods || !saved?.visible) return false;
  for (const id of MODULE_ORDER) {
    if (Boolean(mods[id]?.visible) !== Boolean(saved.visible[id])) return false;
  }
  if (saved.visible.scoreboard && saved.scoreboardMode && mods.scoreboard?.viewMode !== saved.scoreboardMode) {
    return false;
  }
  return true;
}

function renderSceneSlots() {
  const hasSaved = Object.keys(savedSlots).length > 0;
  $('dockSceneSave').disabled = !ready;
  $('dockSceneClear').hidden = !hasSaved;
  if (!ready && sceneSaveArmed) setSceneSaveArmed(false);

  for (const def of SCENE_SLOTS) {
    const btn = slotButtons.get(def.id);
    const saved = savedSlots[def.id];
    const matched = Boolean(saved && ready && slotMatchesCurrent(saved));
    btn.disabled = !ready;
    btn.classList.toggle('is-empty', !saved);
    btn.classList.toggle('is-current', matched);
    btn.setAttribute('aria-pressed', String(matched));
    btn.querySelector('.dock-scene-name').textContent = saved ? (saved.name || def.defaultName) : def.emptyLabel;
  }
}

window.addEventListener('storage', (event) => {
  if (event.key === THEME_KEY || event.key === null) applyThemeButton();
  if (event.key === SCENE_STORAGE_KEY || event.key === null) {
    savedSlots = loadSavedSlots();
    renderSceneSlots();
  }
});

/* ─────────────── 应急清屏（DawnUI 机载保险盖防误触） ─────────────── */
enhanceGuardedButton($('dockEmergencyClear'), { confirmMs: CLEAR_CONFIRM_MS });

function disarmClear() {
  clearTimeout(clearConfirmTimer);
  clearConfirmTimer = 0;
  if (!clearArmed) return;
  clearArmed = false;
  const btn = $('dockEmergencyClear');
  const label = $('dockClearLabel');
  if (label) label.textContent = '清屏';
  btn.classList.remove('is-confirming');
}

$('dockEmergencyClear').addEventListener('click', () => {
  if (!ready) return;
  const btn = $('dockEmergencyClear');
  if (!clearArmed) {
    clearArmed = true;
    const label = $('dockClearLabel');
    if (label) label.textContent = '确认？';
    btn.classList.remove('is-confirming');
    void btn.offsetWidth;
    btn.classList.add('is-confirming');
    toast('保险盖已掀开，3 秒内再点一次确认应急清屏');
    clearTimeout(clearConfirmTimer);
    clearConfirmTimer = setTimeout(disarmClear, CLEAR_CONFIRM_MS);
    return;
  }
  disarmClear();
  flushPatches();
  if (sendWs({ type: 'stage:clear', id: `dock-clear-${crypto.randomUUID()}` })) {
    toast('已执行应急清屏');
  }
});

$('dockAutoAvoid').addEventListener('change', (event) => {
  if (!settings) return;
  const autoAvoid = event.target.checked;
  settings.layout = { ...settings.layout, autoAvoid };
  sendWs({ type: 'patch', id: `dock-layout-${crypto.randomUUID()}`, patch: { layout: { autoAvoid } } });
});

/* ─────────────── 节目单 + 撕票 ─────────────── */
$('dockProgPrev').addEventListener('click', () => {
  sendWs({ type: 'program:manage', id: `dock-prog-${crypto.randomUUID()}`, payload: { action: 'navigate', direction: -1 } });
});
$('dockProgNext').addEventListener('click', () => {
  sendWs({ type: 'program:manage', id: `dock-prog-${crypto.randomUUID()}`, payload: { action: 'navigate', direction: 1 } });
});
$('dockProgSelect').addEventListener('change', (e) => {
  if (!e.target.value) return;
  sendWs({ type: 'program:manage', id: `dock-prog-${crypto.randomUUID()}`, payload: { action: 'select', id: e.target.value } });
});
$('dockTearBtn').addEventListener('click', () => {
  if (!ready || !ticketState) return;
  sendWs({ type: 'program:ticket-set', id: `dock-tear-${crypto.randomUUID()}`, cycle: ticketState.cycle, torn: ticketState.tornAt === null });
});

function renderProgramCard() {
  const mod = settings?.modules?.program;
  const items = mod?.items ?? [];
  const idx = items.findIndex(({ id }) => id === mod?.selectedId);
  const torn = Boolean(mod?.visible && Number.isFinite(ticketState?.tornAt));

  $('dockProgPrev').disabled = !ready || idx <= 0;
  $('dockProgNext').disabled = !ready || idx < 0 || idx >= items.length - 1;
  const tearBtn = $('dockTearBtn');
  tearBtn.textContent = torn ? '复原票根' : '撕票';
  tearBtn.classList.toggle('is-active', torn);
  tearBtn.disabled = !ready || !ticketState || !mod?.visible || !(mod.current || mod.next);

  const sig = JSON.stringify([ready, mod?.selectedId, items.map((x) => [x.id, x.number, x.title])]);
  if (sig === lastProgSig) return;
  lastProgSig = sig;

  const sel = $('dockProgSelect');
  sel.disabled = !ready || !items.length;
  if (!items.length) {
    sel.replaceChildren(el('option', '', '暂无节目'));
    return;
  }
  sel.replaceChildren(...items.map((item, i) => {
    const opt = document.createElement('option');
    opt.value = item.id;
    opt.textContent = `${item.number || pad2(i + 1)} · ${item.title}`;
    return opt;
  }));
  if (mod?.selectedId) sel.value = mod.selectedId;
}

/* ─────────────── 主持人直选快切 ─────────────── */
function renderHostsCard() {
  const mod = settings?.modules?.hosts;
  const people = mod?.people ?? [];
  const slots = mod?.slots ?? [];
  const visible = Boolean(mod?.visible);
  const sig = JSON.stringify([ready, visible, mod?.activeSlot, mod?.slotCount, slots, people]);
  if (sig === lastHostSig) return;
  lastHostSig = sig;

  const grid = $('dockHostGrid');
  const assigned = [];
  for (let i = 0; i < 4; i += 1) {
    const slot = slots[i];
    const person = people.find(({ id }) => id === slot?.personId);
    if (person) assigned.push({ index: i, slot, person });
  }
  const shownCount = assigned.filter(({ slot }) => !slot?.hidden).length;
  $('dockHostHint').textContent = visible
    ? `已上屏 ${shownCount} 人（点击增减）`
    : `已预选 ${shownCount} 人（点图层上屏）`;

  if (!assigned.length) {
    grid.replaceChildren(el('p', 'dock-muted', '暂无主持人，可在主控台指派'));
    return;
  }

  grid.replaceChildren(...assigned.map(({ index, slot, person }) => {
    const isActive = !slot?.hidden;
    const isLive = isActive && visible;
    const btn = el('button', `dock-host-btn${isLive ? ' is-live' : isActive ? ' is-cued' : ''}`);
    btn.type = 'button';
    btn.disabled = !ready;
    btn.setAttribute('aria-pressed', String(isActive));
    btn.append(
      el('strong', '', person.name),
      el('small', '', person.title || `槽位 ${index + 1}`),
    );
    btn.addEventListener('click', () => {
      if (!ready) return;
      const nextHidden = !slot?.hidden;
      sendWs({ type: 'hosts:manage', id: `dock-host-${crypto.randomUUID()}`, payload: { action: 'slot', index, patch: { hidden: nextHidden } } });
      if (!nextHidden && (mod?.slotCount ?? 4) < 4) queuePatch('hosts', { slotCount: 4 }, true);
      toast(`${nextHidden ? '已移出' : '已加入'}主持人：${person.name}`);
    });
    return btn;
  }));
}

/* ─────────────── 歌词 & 语音快控 ─────────────── */
function isManualLyricMode() {
  const st = lyricsClock.state;
  return Boolean(st?.armed && st.source === 'manual');
}

for (const btn of document.querySelectorAll('[data-lyric-src]')) {
  btn.addEventListener('click', () => {
    if (!ready) return;
    const source = btn.dataset.lyricSrc || null;
    sendWs({ type: 'lyrics:onair', id: `dock-lyr-${crypto.randomUUID()}`, payload: { source } });
  });
}

for (const btn of document.querySelectorAll('[data-dock-cap]')) {
  btn.addEventListener('click', () => {
    if (!ready || !settings?.modules?.lyrics || !settings?.modules?.speech) return;
    const mode = btn.dataset.dockCap;
    const showLyrics = mode === 'lyrics';
    const showSpeech = mode === 'speech';
    // 先隐藏再显示，符合服务端单模块 patch 约束且杜绝两字幕同帧叠加
    const order = showSpeech ? [['lyrics', false], ['speech', true]]
      : showLyrics ? [['speech', false], ['lyrics', true]]
      : [['lyrics', false], ['speech', false]];
    for (const [modId, vis] of order) queuePatch(modId, { visible: vis }, true);
    const labels = {
      off: '字幕已关闭（歌词与主持均隐藏）',
      lyrics: '已切换：仅显示歌词字幕',
      speech: '已切换：仅显示主持语音字幕',
    };
    toast(labels[mode] || '');
  });
}

$('dockLyricPlay').addEventListener('click', () => {
  if (!ready || !lyricsClock.state) return;
  if (isManualLyricMode()) {
    sendWs({ type: 'lyrics:manual', id: `dock-lyr-${crypto.randomUUID()}`, payload: { action: 'step', value: 1 } });
  } else {
    const playing = Boolean(lyricsClock.state.transport?.playing && lyricsClock.position() < lyricsClock.state.transport.end);
    sendWs({ type: 'lyrics:transport', id: `dock-lyr-${crypto.randomUUID()}`, payload: { action: playing ? 'pause' : 'play', value: null } });
  }
});

$('dockLyricBack').addEventListener('click', () => {
  if (!ready || !lyricsClock.state) return;
  if (isManualLyricMode()) sendWs({ type: 'lyrics:manual', id: `dock-lyr-${crypto.randomUUID()}`, payload: { action: 'step', value: -1 } });
  else sendWs({ type: 'lyrics:transport', id: `dock-lyr-${crypto.randomUUID()}`, payload: { action: 'nudge', value: -500 } });
});

$('dockLyricFwd').addEventListener('click', () => {
  if (!ready || !lyricsClock.state) return;
  if (isManualLyricMode()) sendWs({ type: 'lyrics:manual', id: `dock-lyr-${crypto.randomUUID()}`, payload: { action: 'step', value: 1 } });
  else sendWs({ type: 'lyrics:transport', id: `dock-lyr-${crypto.randomUUID()}`, payload: { action: 'nudge', value: 500 } });
});

$('dockCaptionClear').addEventListener('click', () => {
  if (!ready) return;
  if (isManualLyricMode() && lyricsClock.state?.manual?.current) {
    sendWs({ type: 'lyrics:manual', id: `dock-lyr-${crypto.randomUUID()}`, payload: { action: 'clear', value: null } });
  }
  sendWs({ type: 'speech:clear' });
  toast('已清屏字幕');
});

function renderLyricsCard() {
  const capWrap = $('dockCaptionSwitch');
  const capPill = $('dockCapPill');
  if (capWrap && capPill) {
    const lyricsVis = Boolean(settings?.modules?.lyrics?.visible);
    const speechVis = Boolean(settings?.modules?.speech?.visible);
    const capMode = lyricsVis && speechVis ? 'both' : lyricsVis ? 'lyrics' : speechVis ? 'speech' : 'off';
    const capIdx = capMode === 'off' ? 0 : capMode === 'lyrics' ? 1 : capMode === 'speech' ? 2 : -1;
    capWrap.dataset.capState = capMode;
    if (capIdx >= 0) {
      capPill.style.opacity = '1';
      capPill.style.transform = `translate3d(${capIdx * 100}%, 0, 0)`;
    } else {
      capPill.style.opacity = '0';
    }
    for (const btn of capWrap.querySelectorAll('[data-dock-cap]')) {
      const m = btn.dataset.dockCap;
      const isSelected = capMode === m;
      const isOnAir = (m === 'lyrics' && lyricsVis) || (m === 'speech' && speechVis);
      btn.disabled = !ready || !settings?.modules?.lyrics || !settings?.modules?.speech;
      btn.classList.toggle('is-active', isSelected);
      btn.classList.toggle('is-live', isOnAir);
      btn.setAttribute('aria-pressed', String(isSelected));
    }
  }

  const lState = lyricsClock.state;
  const src = lState?.armed ? lState.source : '';
  const manual = src === 'manual';
  const hasDoc = Boolean(lyricsClock.doc?.length);
  const playing = Boolean(lState?.transport?.playing && lyricsClock.position() < (lState?.transport?.end ?? 0));

  for (const btn of document.querySelectorAll('[data-lyric-src]')) {
    const val = btn.dataset.lyricSrc;
    btn.disabled = !ready || !lState;
    btn.classList.toggle('active', val === src);
    btn.classList.toggle('is-live', Boolean(val) && val === src);
  }

  const playBtn = $('dockLyricPlay');
  const backBtn = $('dockLyricBack');
  const fwdBtn = $('dockLyricFwd');
  const clearBtn = $('dockCaptionClear');

  if (manual) {
    playBtn.textContent = '下一句';
    playBtn.disabled = !ready || !lState?.manual?.next;
    backBtn.textContent = '上句';
    fwdBtn.textContent = '下句';
    backBtn.disabled = !ready || !lyricsClock.lines?.length;
    fwdBtn.disabled = !ready || !lyricsClock.lines?.length;
  } else {
    playBtn.textContent = playing ? '暂停' : '播放';
    playBtn.disabled = !ready || !hasDoc;
    backBtn.textContent = '−0.5s';
    fwdBtn.textContent = '+0.5s';
    backBtn.disabled = !ready || !hasDoc;
    fwdBtn.disabled = !ready || !hasDoc;
  }

  const hasCaption = Boolean(speechState?.text?.trim()) || Boolean(manual && lState?.manual?.current);
  clearBtn.disabled = !ready;
  clearBtn.classList.toggle('is-active', hasCaption);

  const readout = $('dockLyricReadout');
  if (speechState?.text?.trim()) {
    readout.textContent = `语音：${speechState.text.trim()}`;
  } else if (manual) {
    readout.textContent = lState?.manual?.current || '手动字幕待推送';
  } else if (hasDoc) {
    const title = lyricsClock.state?.song?.title ? `${lyricsClock.state.song.title} · ` : '';
    readout.textContent = `${title}${timecode(lyricsClock.position()).slice(0, -4)} / ${timecode(lState?.transport?.end ?? 0).slice(0, -4)}`;
  } else {
    readout.textContent = '未载入歌词';
  }
}

function scheduleLyricRefresh() {
  clearTimeout(lyricTimer);
  const tr = lyricsClock.state?.transport;
  if (ready && tr?.playing && lyricsClock.position() < tr.end) {
    lyricTimer = setTimeout(() => {
      renderLyricsCard();
      scheduleLyricRefresh();
    }, 500);
  }
}

/* ─────────────── 底部快控槽：公告 / 评分颁奖 / 倒计时 ─────────────── */
function pushTickerInput() {
  const input = $('dockTickerInput');
  const val = input.value.trim();
  if (!val) { toast('请先输入公告内容'); return; }
  queuePatch('ticker', { text: input.value, visible: true }, true);
  toast('公告条已上屏');
}

$('dockTickerPush').addEventListener('click', pushTickerInput);
$('dockTickerInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); pushTickerInput(); }
});

function renderTickerSubpane() {
  const mod = settings?.modules?.ticker;
  const presets = mod?.presets ?? [];
  $('dockTickerInput').disabled = !ready;
  $('dockTickerPush').disabled = !ready;
  setFieldValue($('dockTickerInput'), mod?.text ?? '');

  const sig = JSON.stringify([ready, mod?.visible, mod?.text, presets]);
  if (sig === lastTickerSig) return;
  lastTickerSig = sig;

  const list = $('dockTickerPresets');
  if (!presets.length) {
    list.replaceChildren(el('p', 'dock-muted', '可在主控台添加常用公告预设'));
    return;
  }
  list.replaceChildren(...presets.slice(0, 10).map((line) => {
    const btn = el('button', `dock-preset-btn${mod?.visible && mod?.text?.trim() === line ? ' is-live' : ''}`);
    btn.type = 'button';
    btn.disabled = !ready;
    btn.append(el('span', '', line));
    btn.addEventListener('click', () => {
      queuePatch('ticker', { text: line, visible: true }, true);
      toast('公告已切换并上屏');
    });
    return btn;
  }));
}

for (const btn of document.querySelectorAll('#dockScoreModeSeg [data-sb-mode]')) {
  btn.addEventListener('click', () => {
    if (!ready) return;
    queuePatch('scoreboard', { viewMode: btn.dataset.sbMode }, true);
  });
}

function renderScoreSubpane() {
  const mod = settings?.modules?.scoreboard;
  const mode = mod?.viewMode || 'single';
  const entries = mod?.entries ?? [];
  const awards = mod?.awards ?? { title: '获奖名单', activeTierId: '', tiers: [] };

  for (const btn of document.querySelectorAll('#dockScoreModeSeg [data-sb-mode]')) {
    btn.disabled = !ready;
    btn.classList.toggle('active', btn.dataset.sbMode === mode);
  }

  const sig = JSON.stringify([ready, mode, mod?.visible, mod?.selectedId, mod?.topCount, entries, awards.activeTierId, awards.tiers?.map((t) => [t.id, t.name, t.items?.length])]);
  if (sig === lastScoreSig) return;
  lastScoreSig = sig;

  const host = $('dockScoreContent');
  if (mode === 'single') {
    const selected = entries.find(({ id }) => id === mod?.selectedId) ?? entries[0];
    const sel = el('select', 'dock-select');
    sel.setAttribute('aria-label', '选择亮分选手');
    sel.disabled = !ready || !entries.length;
    if (entries.length) {
      sel.replaceChildren(...entries.map((entry) => {
        const opt = document.createElement('option');
        opt.value = entry.id;
        opt.textContent = `${entry.name}${typeof entry.score === 'number' ? ` (${entry.score})` : ''}`;
        return opt;
      }));
      if (selected) sel.value = selected.id;
    } else {
      sel.replaceChildren(el('option', '', '暂无选手（请在主控台导入）'));
    }
    sel.addEventListener('change', () => {
      if (!sel.value) return;
      sendWs({ type: 'scoreboard:manage', id: `dock-sb-${crypto.randomUUID()}`, payload: { action: 'select', id: sel.value, viewMode: 'single' } });
    });

    const nodes = [sel];
    if (selected) {
      const row = el('div', 'dock-quick-row');
      const input = el('input', 'dock-input');
      input.type = 'number';
      input.step = '0.01';
      input.min = '0';
      input.max = '1000';
      input.placeholder = '输入总分';
      input.value = typeof selected.score === 'number' ? String(selected.score) : '';
      input.disabled = !ready;
      input.setAttribute('aria-label', '选手总分');

      const showBtn = el('button', 'button primary', '亮分上屏');
      showBtn.type = 'button';
      showBtn.disabled = !ready;
      const fireScore = () => {
        const raw = input.value.trim();
        const parsed = raw === '' ? null : Number(raw);
        if (parsed !== null && (!Number.isFinite(parsed) || parsed < 0 || parsed > 1000)) {
          toast('总分需为 0–1000 之间的数字');
          return;
        }
        const rounded = parsed === null ? null : Math.round(parsed * 100) / 100;
        if (rounded !== selected.score) {
          sendWs({ type: 'scoreboard:manage', id: `dock-sb-${crypto.randomUUID()}`, payload: { action: 'set-score', id: selected.id, score: rounded } });
        }
        sendWs({ type: 'scoreboard:manage', id: `dock-sb-${crypto.randomUUID()}`, payload: { action: 'select', id: selected.id, viewMode: 'single', visible: true } });
        toast(`已亮分：${selected.name}`);
      };
      showBtn.addEventListener('click', fireScore);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); fireScore(); } });
      row.append(input, showBtn);
      nodes.push(row);
    }
    host.replaceChildren(...nodes);
    return;
  }

  if (mode === 'ranking') {
    const row = el('div', 'dock-param-row');
    row.append(el('span', 'dock-param-label', '前几名'));
    const range = document.createElement('input');
    range.type = 'range';
    range.className = 'range-input';
    range.min = '1';
    range.max = '12';
    range.step = '1';
    range.value = String(mod?.topCount ?? 5);
    range.disabled = !ready;
    updateRangeFill(range);
    const valEl = el('span', 'dock-unit dock-unit-wide', `TOP ${mod?.topCount ?? 5}`);
    range.addEventListener('input', () => {
      const v = clamp(Math.round(Number(range.value)), 1, 12);
      valEl.textContent = `TOP ${v}`;
      updateRangeFill(range);
      queuePatch('scoreboard', { topCount: v });
    });
    range.addEventListener('change', flushPatches);
    row.append(range, valEl);

    const pushBtn = el('button', 'button primary dock-full-btn', mod?.visible && mode === 'ranking' ? '实时榜在播（刷新）' : '实时得分榜上屏');
    pushBtn.type = 'button';
    pushBtn.disabled = !ready;
    pushBtn.addEventListener('click', () => {
      queuePatch('scoreboard', { viewMode: 'ranking', visible: true }, true);
      toast('实时得分榜已上屏');
    });
    host.replaceChildren(row, pushBtn);
    return;
  }

  const pills = el('div', 'dock-award-pills');
  const isAwardsLive = Boolean(mod?.visible && mode === 'awards');
  const allBtn = el('button', `button dock-mini-btn${isAwardsLive && !awards.activeTierId ? ' primary' : ''}`, '全部同屏');
  allBtn.type = 'button';
  allBtn.disabled = !ready;
  allBtn.addEventListener('click', () => {
    sendWs({ type: 'scoreboard:manage', id: `dock-aw-${crypto.randomUUID()}`, payload: { action: 'awards-set-meta', activeTierId: '', viewMode: 'awards', visible: true } });
    toast('全部获奖名单已上屏');
  });
  pills.append(allBtn);

  for (const tier of awards.tiers ?? []) {
    const active = isAwardsLive && awards.activeTierId === tier.id;
    const btn = el('button', `button dock-mini-btn${active ? ' primary' : ''}`, `${tier.name} (${tier.items?.length ?? 0})`);
    btn.type = 'button';
    btn.disabled = !ready;
    btn.addEventListener('click', () => {
      sendWs({ type: 'scoreboard:manage', id: `dock-aw-${crypto.randomUUID()}`, payload: { action: 'awards-set-meta', activeTierId: tier.id, viewMode: 'awards', visible: true } });
      toast(`「${tier.name}」单项揭晓已上屏`);
    });
    pills.append(btn);
  }
  host.replaceChildren(pills);
}

// 倒计时快控（基于 serverNow() 与整秒对齐，与 PGM / OBS 严格同步）
for (const btn of document.querySelectorAll('[data-cd-plus]')) {
  btn.addEventListener('click', () => {
    if (!ready) return;
    const mins = Number(btn.dataset.cdPlus) || 5;
    const target = new Date(serverNow() + mins * 60 * 1000);
    const val = `${target.getFullYear()}-${pad2(target.getMonth() + 1)}-${pad2(target.getDate())}T${pad2(target.getHours())}:${pad2(target.getMinutes())}:${pad2(target.getSeconds())}`;
    queuePatch('countdown', { target: val, stretch: null, visible: true }, true);
    toast(`已设为 ${mins} 分钟倒计时并上屏`);
  });
}

const dockStealthSlider = bindStealthSlider({
  box: $('dockCdStealth'),
  range: $('dockCdStealthRange'),
  bubble: $('dockCdStealthBubble'),
  maxLabel: $('dockCdStealthMax'),
  buttons: [...document.querySelectorAll('[data-dock-stealth]')],
  compact: true,
  getCountdown: () => settings?.modules?.countdown,
  isReady: () => ready,
  onQuickAdd(mins) {
    const res = computeStealthDelayPatch(settings?.modules?.countdown, mins);
    if (!res.ok) {
      toast(res.reason);
      return;
    }
    queuePatch('countdown', res.patch, true);
    toast(res.clamped
      ? `已达防穿帮上限（真实剩 ${formatClockMMSS(res.realMs)}）`
      : `已暗延 +${mins} 分（真实剩 ${formatClockMMSS(res.realMs)}）`);
  },
  onCommitExtra(extraSec) {
    const res = computeStealthExtraPatch(settings?.modules?.countdown, extraSec);
    if (!res.ok) {
      if (res.reason) toast(res.reason);
      renderCountdownPanel();
      return;
    }
    queuePatch('countdown', res.patch, true);
    toast(res.resumed
      ? '已平滑恢复常速'
      : `已微调暗延 +${formatClockMMSS(res.extraMs)}（实剩 ${formatClockMMSS(res.realMs)}）`);
  },
});

$('dockCdResume')?.addEventListener('click', () => {
  if (!ready) return;
  const res = computeResumeNormalPatch(settings?.modules?.countdown);
  if (!res.ok) return;
  queuePatch('countdown', res.patch, true);
  toast('已平滑恢复常速');
});

function commitCountdownTarget() {
  if (!ready) return;
  queuePatch('countdown', { target: $('dockCdTarget').value.trim(), stretch: null, visible: true }, true);
  toast('已更新倒计时目标');
}

$('dockCdApply').addEventListener('click', commitCountdownTarget);
$('dockCdTarget').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') { e.preventDefault(); commitCountdownTarget(); }
});

function renderCountdownPanel() {
  clearTimeout(countdownTimer);
  countdownTimer = 0;
  const cd = settings?.modules?.countdown;
  for (const btn of document.querySelectorAll('[data-cd-plus]')) btn.disabled = !ready;
  $('dockCdTarget').disabled = !ready;
  $('dockCdApply').disabled = !ready;
  setFieldValue($('dockCdTarget'), cd?.target ?? '');
  $('dockCdLabel').textContent = cd?.label || '倒计时';

  const st = computeCountdownState(cd);
  const canDelay = Boolean(ready && st.hasTarget && st.displayMs > 1000);
  for (const btn of document.querySelectorAll('[data-dock-stealth]')) btn.disabled = !canDelay;
  const stealthBox = $('dockCdStealth');
  const stealthStatus = $('dockCdStealthStatus');
  const resumeBtn = $('dockCdResume');
  if (stealthBox) stealthBox.dataset.stretched = String(st.isStretched);
  if (resumeBtn) {
    resumeBtn.hidden = !st.isStretched;
    resumeBtn.disabled = !ready || !st.isStretched;
  }
  if (stealthStatus) {
    if (st.isStretched) {
      const cap = st.pace <= MIN_STEALTH_PACE + 0.002 ? '·上限' : '';
      stealthStatus.textContent = `暗延中 · 真实剩 ${formatClockMMSS(st.realMs)}${cap}`;
    } else {
      stealthStatus.textContent = '暗延缓流 · 不回跳';
    }
  }
  dockStealthSlider.sync();

  const clockEl = $('dockCdClock');
  if (!st.hasTarget) {
    clockEl.textContent = '--:--';
    clockEl.classList.remove('is-live');
    return;
  }
  const totalSec = Math.max(0, Math.ceil(st.displayMs / 1000));
  rollValue(clockEl, `${pad2(Math.floor(totalSec / 60))}:${pad2(totalSec % 60)}`);
  clockEl.classList.toggle('is-live', Boolean(cd?.visible && st.displayMs > 0));
  if (quickTab === 'countdown' && st.displayMs > 0) {
    const nextFlip = (st.displayMs % 1000) || 1000;
    const waitMs = Math.min(st.isStretched ? 500 : 1050, Math.ceil(nextFlip / Math.max(MIN_STEALTH_PACE, st.pace)) + 15);
    countdownTimer = setTimeout(renderCountdownPanel, waitMs);
  }
}

/* ─────────────── 标签二：参数调校（几何 / 动画 / 配色） ─────────────── */
function initTuneControls() {
  const modSel = $('dockTuneModule');
  modSel.replaceChildren(...MODULE_ORDER.map((id) => {
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = `${MODULE_META[id].ch} · ${MODULE_META[id].name}`;
    return opt;
  }));
  modSel.value = tuneModule;
  modSel.addEventListener('change', () => {
    tuneModule = modSel.value;
    lastExtraSig = '';
    renderGeometry();
    renderAppearanceExtra();
  });

  for (const id of ['dockEnter', 'dockExit']) {
    $(id).replaceChildren(...ANIMATION_OPTIONS.map(([value, label]) => {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = label;
      return opt;
    }));
  }
}

$('dockTuneToggle').addEventListener('click', () => {
  if (!ready || !settings?.modules?.[tuneModule]) return;
  queuePatch(tuneModule, { visible: !settings.modules[tuneModule].visible }, true);
});

$('dockResetGeo').addEventListener('click', () => {
  if (!ready || !settings?.modules?.[tuneModule]) return;
  queuePatch(tuneModule, { ...MODULE_META[tuneModule].defaults }, true);
  toast(`已复位「${MODULE_META[tuneModule].name}」位置与大小`);
});

function computeCornerPosition(moduleId, corner) {
  const mod = settings.modules[moduleId];
  const scale = Number(mod?.scale) || 1;
  const safe = stageSafeArea(1920, 1080);
  if (moduleId === 'hosts') {
    const maxY = Math.max(54, Math.floor(1026 - 100 * scale));
    const midY = Math.round((54 + maxY) / 2);
    if (corner === 'tl') return { x: 80, y: 54 };
    if (corner === 'tr') return { x: 780, y: 54 };
    if (corner === 'center') return { x: 80, y: midY };
    if (corner === 'bl') return { x: 80, y: maxY };
    return { x: 780, y: maxY };
  }
  const ref = MODULE_META[moduleId].refSize;
  const w = ref.w * scale;
  const h = ref.h * scale;
  const maxX = Math.max(0, Math.round(safe.right - w));
  const maxY = Math.max(0, Math.round(safe.bottom - h));
  const minX = Math.min(safe.left, maxX);
  const minY = Math.min(safe.top, maxY);
  const centerX = clamp(Math.round((1920 - w) / 2), 0, 1920);
  const centerY = clamp(Math.round((1080 - h) / 2), 0, 1080);
  if (corner === 'tl') return { x: minX, y: minY };
  if (corner === 'tr') return { x: maxX, y: minY };
  if (corner === 'center') return { x: centerX, y: centerY };
  if (corner === 'bl') return { x: minX, y: maxY };
  return { x: maxX, y: maxY };
}

for (const btn of document.querySelectorAll('[data-dock-corner]')) {
  btn.addEventListener('click', () => {
    if (!ready || !settings?.modules?.[tuneModule]) return;
    queuePatch(tuneModule, computeCornerPosition(tuneModule, btn.dataset.dockCorner), true);
  });
}

function bindGeoPair(rangeId, numberId, { key, min, max, divisor = 1 }) {
  const range = $(rangeId);
  const number = $(numberId);
  range.addEventListener('input', () => {
    const raw = clamp(Number(range.value), min, max);
    number.value = String(raw);
    updateRangeFill(range);
    queuePatch(tuneModule, { [key]: divisor === 1 ? Math.round(raw) : Math.round(raw) / divisor });
  });
  range.addEventListener('change', flushPatches);

  const commit = () => {
    const parsed = Number(number.value);
    if (!Number.isFinite(parsed)) { renderGeometry(); return; }
    const clamped = clamp(Math.round(parsed), min, max);
    number.value = String(clamped);
    range.value = String(clamped);
    updateRangeFill(range);
    queuePatch(tuneModule, { [key]: divisor === 1 ? clamped : clamped / divisor }, true);
  };
  number.addEventListener('change', commit);
  number.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); number.blur(); } });
}

bindGeoPair('dockXRange', 'dockX', { key: 'x', min: 0, max: 1920 });
bindGeoPair('dockYRange', 'dockY', { key: 'y', min: 0, max: 1080 });
bindGeoPair('dockScaleRange', 'dockScale', { key: 'scale', min: 25, max: 300, divisor: 100 });
bindGeoPair('dockOpacityRange', 'dockOpacity', { key: 'opacity', min: 0, max: 100 });

for (const btn of document.querySelectorAll('[data-nudge-axis]')) {
  btn.addEventListener('click', () => {
    if (!ready || !settings?.modules?.[tuneModule]) return;
    const axis = btn.dataset.nudgeAxis;
    const delta = Number(btn.dataset.nudge) || 0;
    const limit = axis === 'x' ? 1920 : 1080;
    const cur = Number(settings.modules[tuneModule][axis]) || 0;
    queuePatch(tuneModule, { [axis]: clamp(Math.round(cur + delta), 0, limit) }, true);
  });
}

$('dockEnter').addEventListener('change', (e) => queuePatch(tuneModule, { animation: { enter: e.target.value } }, true));
$('dockExit').addEventListener('change', (e) => queuePatch(tuneModule, { animation: { exit: e.target.value } }, true));
$('dockDurationRange').addEventListener('input', (e) => {
  const v = clamp(Math.round(Number(e.target.value)), 200, 2000);
  $('dockDuration').value = String(v);
  updateRangeFill(e.target);
  queuePatch(tuneModule, { animation: { duration: v } });
});
$('dockDurationRange').addEventListener('change', flushPatches);
$('dockDuration').addEventListener('change', (e) => {
  const parsed = Number(e.target.value);
  if (!Number.isFinite(parsed)) { renderGeometry(); return; }
  const v = clamp(Math.round(parsed), 100, 3000);
  $('dockDuration').value = String(v);
  $('dockDurationRange').value = String(clamp(v, 200, 2000));
  updateRangeFill($('dockDurationRange'));
  queuePatch(tuneModule, { animation: { duration: v } }, true);
});

const dockResetDots = createResetDotManager();

function initDockDawnControls() {
  attachVernierSliders(document);
  attachNumberScrubs(document);
  const rows = [
    { id: 'dockXRange', key: 'x', mult: 1 },
    { id: 'dockYRange', key: 'y', mult: 1 },
    { id: 'dockScaleRange', key: 'scale', mult: 100 },
    { id: 'dockOpacityRange', key: 'opacity', mult: 1 },
  ];
  for (const r of rows) {
    const el = $(r.id);
    const labelEl = el?.closest('.dock-param-row')?.querySelector('.dock-param-label');
    dockResetDots.register({
      labelEl,
      controlEl: el,
      kind: 'number',
      defaultValue: () => {
        const d = MODULE_META[tuneModule]?.defaults?.[r.key];
        return d === undefined ? undefined : Math.round(d * r.mult);
      },
      getValue: () => {
        const v = settings?.modules?.[tuneModule]?.[r.key];
        return v === undefined ? undefined : Math.round(Number(v) * r.mult);
      },
    });
  }
}
initDockDawnControls();

function renderGeometry() {
  const mod = settings?.modules?.[tuneModule];
  const disabled = !ready || !mod;
  for (const id of ['dockXRange', 'dockX', 'dockYRange', 'dockY', 'dockScaleRange', 'dockScale', 'dockOpacityRange', 'dockOpacity', 'dockEnter', 'dockExit', 'dockDurationRange', 'dockDuration', 'dockResetGeo', 'dockTuneToggle']) {
    $(id).disabled = disabled;
  }
  for (const btn of document.querySelectorAll('[data-dock-corner], [data-nudge-axis]')) btn.disabled = disabled;
  if (!mod) return;

  const toggle = $('dockTuneToggle');
  toggle.textContent = mod.visible ? '隐藏' : '显示';
  toggle.setAttribute('aria-pressed', String(Boolean(mod.visible)));

  setFieldValue($('dockXRange'), Math.round(mod.x));
  setFieldValue($('dockX'), Math.round(mod.x));
  setFieldValue($('dockYRange'), Math.round(mod.y));
  setFieldValue($('dockY'), Math.round(mod.y));
  const pct = Math.round((Number(mod.scale) || 1) * 100);
  setFieldValue($('dockScaleRange'), pct);
  setFieldValue($('dockScale'), pct);
  setFieldValue($('dockOpacityRange'), Math.round(mod.opacity));
  setFieldValue($('dockOpacity'), Math.round(mod.opacity));
  const anim = mod.animation ?? { enter: 'fade-up', exit: 'fade-down', duration: 600 };
  setFieldValue($('dockEnter'), anim.enter);
  setFieldValue($('dockExit'), anim.exit);
  setFieldValue($('dockDurationRange'), clamp(anim.duration, 200, 2000));
  setFieldValue($('dockDuration'), anim.duration);
  for (const id of ['dockXRange', 'dockYRange', 'dockScaleRange', 'dockOpacityRange', 'dockDurationRange']) {
    updateRangeFill($(id));
  }
  dockResetDots.refresh();
}

function renderAppearanceExtra() {
  const host = $('dockAppearanceExtra');
  const mod = settings?.modules?.[tuneModule];
  const meta = MODULE_META[tuneModule];
  if (!mod || !meta) { host.replaceChildren(); lastExtraSig = ''; return; }
  const showSchoolFields = tuneModule !== 'logo' || mod.variant !== 'rhythm';
  const colors = (meta.colors ?? []).filter((c) => !c.schoolOnly || showSchoolFields);
  const showWeight = Boolean(meta.hasWeight && showSchoolFields);
  const sig = JSON.stringify([tuneModule, mod.variant, showSchoolFields, colors.map((c) => mod[c.key]), showWeight ? mod.weight : null, ready]);
  if (sig === lastExtraSig) return;
  lastExtraSig = sig;

  const nodes = [];
  if (tuneModule === 'logo') {
    const seg = el('div', 'dock-segmented');
    for (const [val, label] of [['school', '校徽标题'], ['rhythm', '节拍线挂角']]) {
      const btn = el('button', mod.variant === val ? 'active' : '', label);
      btn.type = 'button';
      btn.disabled = !ready;
      btn.addEventListener('click', () => queuePatch('logo', { variant: val }, true));
      seg.append(btn);
    }
    nodes.push(seg);
  }

  for (const field of colors) {
    const val = String(mod[field.key] || '#F4F0E8').toUpperCase();
    const wrap = el('label', 'dock-field');
    wrap.append(el('span', '', field.label));
    const row = el('div', 'dock-color-row');
    const picker = el('input', 'dock-color-picker');
    picker.type = 'color';
    picker.value = /^#[\da-f]{6}$/i.test(val) ? val : '#F4F0E8';
    picker.disabled = !ready;
    const hex = el('input', 'dock-input dock-color-hex');
    hex.maxLength = 7;
    hex.value = val;
    hex.disabled = !ready;
    picker.addEventListener('input', () => {
      const next = picker.value.toUpperCase();
      hex.value = next;
      queuePatch(tuneModule, { [field.key]: next });
    });
    picker.addEventListener('change', flushPatches);
    hex.addEventListener('change', () => {
      const next = hex.value.trim().toUpperCase();
      if (/^#[\dA-F]{6}$/.test(next)) {
        picker.value = next;
        queuePatch(tuneModule, { [field.key]: next }, true);
      } else {
        hex.value = val;
      }
    });
    row.append(picker, hex);
    wrap.append(row);
    nodes.push(wrap);
  }

  if (showWeight) {
    const row = el('div', 'dock-param-row');
    row.append(el('span', 'dock-param-label', '字重'));
    const range = document.createElement('input');
    range.type = 'range';
    range.className = 'range-input';
    range.min = '150';
    range.max = '700';
    range.step = '50';
    range.value = String(mod.weight ?? 500);
    range.disabled = !ready;
    updateRangeFill(range);
    const numWrap = el('div', 'dock-num-wrap');
    const num = el('input', 'dock-num-input');
    num.type = 'number';
    num.min = '150';
    num.max = '700';
    num.step = '50';
    num.value = String(mod.weight ?? 500);
    num.disabled = !ready;
    numWrap.append(num);
    range.addEventListener('input', () => {
      const v = clamp(Math.round(Number(range.value)), 150, 700);
      num.value = String(v);
      updateRangeFill(range);
      queuePatch('logo', { weight: v });
    });
    range.addEventListener('change', flushPatches);
    num.addEventListener('change', () => {
      const v = clamp(Math.round(Number(num.value) || 500), 150, 700);
      num.value = String(v);
      range.value = String(v);
      updateRangeFill(range);
      queuePatch('logo', { weight: v }, true);
    });
    row.append(range, numWrap);
    nodes.push(row);
  }
  host.replaceChildren(...nodes);
}

/* ─────────────── OBS 场景感知与自动显隐规则 ─────────────── */
function applyRuleByScene(sceneName, { silent = false } = {}) {
  const rule = sceneRules[sceneName];
  if (!rule || !ready || !settings?.modules) return false;
  const diffs = diffVisibilityPatches(settings.modules, rule, MODULE_ORDER);
  for (const { moduleId, visible } of diffs) queuePatch(moduleId, { visible }, true);
  if (!silent) {
    toast(diffs.length ? `已套用 OBS 场景「${sceneName}」规则` : `当前图层已与「${sceneName}」一致`);
  }
  return diffs.length > 0;
}

function renderObsUi(obsState) {
  const bar = $('obsStatusBar');
  const meta = $('dockObsSummaryMeta');
  const hint = $('dockObsHint');
  const controls = $('dockObsControls');
  const ruleCount = Object.keys(sceneRules).length;

  bar.hidden = !obsState.available;
  hint.hidden = obsState.available;
  controls.hidden = !obsState.available;

  if (!obsState.available) {
    meta.textContent = '未检测到 OBS';
    return;
  }

  $('obsSceneName').textContent = obsState.scene || '未获取场景';
  $('obsStreamBadge').hidden = !obsState.streaming;
  const recBadge = $('obsRecordBadge');
  recBadge.hidden = !obsState.recording;
  recBadge.textContent = obsState.paused ? '暂停' : '录制';
  meta.textContent = autoApplyScene ? `自动 · ${ruleCount} 条` : `${ruleCount} 条规则`;

  $('dockObsAutoApply').checked = autoApplyScene;
  $('dockObsBindBtn').disabled = !ready || !obsState.scene;

  const list = $('dockObsRuleList');
  const entries = Object.entries(sceneRules);
  if (!entries.length) {
    list.replaceChildren(el('p', 'dock-muted', '暂无绑定规则。调好当前 9 图层显隐后，点「绑定当前场景」即可保存。'));
    return;
  }

  list.replaceChildren(...entries.map(([sceneName, rule]) => {
    const row = el('div', `dock-obs-rule-row${sceneName === obsState.scene ? ' is-current' : ''}`);
    const visibleNames = MODULE_ORDER.filter((id) => rule[id]).map((id) => MODULE_META[id].short);
    const info = el('div', 'dock-obs-rule-info');
    info.append(
      el('strong', '', sceneName),
      el('small', '', visibleNames.length ? `显示：${visibleNames.join('、')}` : '全部隐藏'),
    );
    const actions = el('div', 'dock-obs-rule-actions');
    const applyBtn = el('button', 'button dock-mini-btn', '套用');
    applyBtn.type = 'button';
    applyBtn.disabled = !ready;
    applyBtn.addEventListener('click', () => applyRuleByScene(sceneName));
    const delBtn = el('button', 'button dock-mini-btn', '删');
    delBtn.type = 'button';
    delBtn.setAttribute('aria-label', `删除「${sceneName}」规则`);
    delBtn.addEventListener('click', () => {
      delete sceneRules[sceneName];
      sceneRules = saveSceneRules(localStorage, sceneRules, MODULE_ORDER);
      renderObsUi(obsBridge.getState());
      toast(`已删除「${sceneName}」规则`);
    });
    actions.append(applyBtn, delBtn);
    row.append(info, actions);
    return row;
  }));
}

const obsBridge = createObsBridge({
  onStateChange: renderObsUi,
  onSceneChange(sceneName) {
    if (autoApplyScene && sceneRules[sceneName]) applyRuleByScene(sceneName);
  },
});

$('dockObsAutoApply').addEventListener('change', (e) => {
  autoApplyScene = saveAutoApply(localStorage, e.target.checked);
  renderObsUi(obsBridge.getState());
  toast(autoApplyScene ? '已开启 OBS 切场景自动套用' : '已关闭 OBS 切场景自动套用');
});

$('dockObsBindBtn').addEventListener('click', () => {
  const { scene } = obsBridge.getState();
  if (!scene || !settings?.modules) return;
  sceneRules[scene] = captureVisibilitySnapshot(settings.modules, MODULE_ORDER);
  sceneRules = saveSceneRules(localStorage, sceneRules, MODULE_ORDER);
  renderObsUi(obsBridge.getState());
  toast(`已绑定当前图层组合到「${scene}」`);
});

const dockCurtainSlider = bindCurtainSlider({
  root: $('dockCurtainSlider'),
  thumb: $('dockCurtainThumb'),
  buttons: [...document.querySelectorAll('#dockCurtainSlider [data-curtain-state]')],
  onSelect(patch, gateState) {
    if (!ready || !settings) return;
    settings.curtain = { ...(settings.curtain ?? {}), ...patch };
    sendWs({ type: 'patch', id: `dock-curtain-${crypto.randomUUID()}`, patch: { curtain: patch } });
    render();
    toast(gateState === 'crimson-cd'
      ? '已合拢朱红绒幕 · 显示幕布倒计时'
      : gateState === 'crimson'
        ? '已合拢朱红剧场绒幕'
        : gateState === 'black'
          ? '已切入纯黑紧急事故遮幕'
          : '已撤除顶层幕布');
  },
});

/* ─────────────── 总渲染与 WebSocket 同步 ─────────────── */
function render() {
  const modules = settings?.modules;
  let liveCount = 0;

  dockCurtainSlider.setDisabled(!ready);
  dockCurtainSlider.sync(settings?.curtain);
  const hint = $('dockCurtainHint');
  if (hint) {
    const st = curtainToGateState(settings?.curtain);
    hint.textContent = st === 'crimson-cd'
      ? '朱红 + 倒计时'
      : st === 'crimson'
        ? '朱红合幕中'
        : st === 'black'
          ? '黑幕应急中'
          : '朱红上拨显计时';
  }

  for (const id of MODULE_ORDER) {
    const btn = layerButtons.get(id);
    const mod = modules?.[id];
    const showing = moduleIsShowing(id);
    if (showing) liveCount += 1;
    btn.disabled = !ready || !mod;
    btn.classList.toggle('is-live', showing);
    btn.classList.toggle('is-armed', Boolean(mod?.visible) && !showing);
    btn.setAttribute('aria-pressed', String(Boolean(mod?.visible)));
  }

  rollValue($('dockLiveCount'), `${liveCount} / ${MODULE_ORDER.length}`);
  updateSegmentMeter($('dockSegMeter'), MODULE_ORDER.map((id) => ({
    live: moduleIsShowing(id),
    selected: dockMode === 'tune' && id === tuneModule,
    title: `${MODULE_META[id].ch} ${MODULE_META[id].name} · ${moduleIsShowing(id) ? '画面中' : '未显示'}`,
  })));
  $('dockAutoAvoid').disabled = !ready;
  $('dockAutoAvoid').checked = settings?.layout?.autoAvoid !== false;
  $('dockEmergencyClear').disabled = !ready;

  renderSceneSlots();
  renderProgramCard();
  renderHostsCard();
  renderLyricsCard();
  renderTickerSubpane();
  renderScoreSubpane();
  if (quickTab === 'countdown') renderCountdownPanel();
  if (dockMode === 'tune') {
    renderGeometry();
    renderAppearanceExtra();
  }
}

function saveDockSnapshot() {
  if (!settings?.modules) return;
  try {
    sessionStorage.setItem(DOCK_SNAPSHOT_KEY, JSON.stringify({
      origin: location.origin,
      settings,
      ticket: ticketState,
    }));
  } catch {}
}

function loadDockSnapshot() {
  try {
    const raw = sessionStorage.getItem(DOCK_SNAPSHOT_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (!data || data.origin !== location.origin || !data.settings?.modules) return false;
    settings = data.settings;
    if (data.ticket) ticketState = data.ticket;
    return true;
  } catch {
    return false;
  }
}

function finishDockHydrating() {
  document.body.classList.remove('is-hydrating');
}

function endDockConnectGrace() {
  clearTimeout(connectGraceTimer);
  connectGraceTimer = 0;
  if (!connectGrace) return;
  connectGrace = false;
  document.body.classList.remove('is-connect-grace');
  finishDockHydrating();
  if (!ready) setConnection(connectionState);
}

function setConnection(state) {
  connectionState = state;
  if (state === 'connected') {
    clearTimeout(connectGraceTimer);
    connectGraceTimer = 0;
    connectGrace = false;
    document.body.classList.remove('is-connect-grace');
  } else if (state === 'disconnected') {
    clearTimeout(connectGraceTimer);
    connectGraceTimer = 0;
    connectGrace = false;
    document.body.classList.remove('is-connect-grace');
    finishDockHydrating();
  }
  const silentConnecting = state === 'connecting' && connectGrace;
  const badge = $('dockConnection');
  badge.className = silentConnecting ? 'dock-conn is-pending' : `dock-conn ${state}`;
  $('dockConnectionText').textContent = silentConnecting ? '' : state === 'connected' ? '已连接' : state === 'disconnected' ? '已断线' : '连接中';
}

let dockDisposed = false;

function connect() {
  if (dockDisposed) return;
  clearTimeout(reconnectTimer);
  reconnectTimer = 0;
  if (socket && (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN)) return;
  stopClockSync();
  setConnection('connecting');
  const current = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws?role=dock');
  socket = current;
  current.addEventListener('open', () => {
    if (socket !== current) return;
    stopClockSync = startClockSync(sendWs);
  });
  current.addEventListener('message', (event) => {
    if (socket !== current) return;
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.type === 'time:sync') {
      handleTimeSyncPong(message);
    } else if (message.type === 'state') {
      if (message.serverNow !== undefined) syncFromServerTime(message.serverNow);
      settings = structuredClone(message.settings);
      ticketState = message.stage?.ticket ?? ticketState;
      ready = true;
      reconnectDelay = 700;
      setConnection('connected');
      render();
      renderObsUi(obsBridge.getState());
      finishDockHydrating();
      saveDockSnapshot();
    } else if (message.type === 'program:ticket') {
      ticketState = message.ticket;
      renderProgramCard();
    } else if (message.type === 'lyrics:state') {
      lyricsClock.apply(message);
      renderLyricsCard();
      scheduleLyricRefresh();
    } else if (message.type === 'speech:state') {
      speechState = message;
      renderLyricsCard();
    } else if (message.type === 'error' && message.message) {
      toast(message.message);
    }
  });
  current.addEventListener('close', () => {
    if (socket !== current) return;
    socket = undefined;
    stopClockSync();
    ready = false;
    speechState = { text: '' };
    disarmClear();
    clearTimeout(lyricTimer);
    clearTimeout(countdownTimer);
    setConnection('disconnected');
    render();
    renderObsUi(obsBridge.getState());
    if (dockDisposed) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = 0;
      connect();
    }, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 1.6, 5000);
  });
  current.addEventListener('error', () => {
    if (socket === current) current.close();
  });
}

onClockSync(() => {
  if (quickTab === 'countdown') renderCountdownPanel();
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden) flushPatches();
  else if (ready && socket?.readyState === WebSocket.OPEN) {
    sendWs({ type: 'state:sync' });
    sendTimeSync(sendWs);
  }
});

window.addEventListener('pageshow', () => {
  if (dockDisposed) {
    dockDisposed = false;
    connect();
  }
});

window.addEventListener('pagehide', () => {
  dockDisposed = true;
  clearTimeout(reconnectTimer);
  reconnectTimer = 0;
  saveDockSnapshot();
  flushPatches();
  stopClockSync();
  obsBridge.destroy();
  const closingSocket = socket;
  socket = undefined;
  closingSocket?.close();
});

applyThemeButton();
initLayerGrid();
initSceneSlots();
initTuneControls();
attachSlidingSegmented($('dockLyricSrc'));
attachSlidingSegmented($('dockScoreModeSeg'));
setDockMode(dockMode, { animate: false });
setQuickTab(quickTab, { animate: false });
const dockHydrated = loadDockSnapshot();
connectGraceTimer = setTimeout(endDockConnectGrace, CONNECT_GRACE_MS);
render();
renderObsUi(obsBridge.getState());
if (dockHydrated) finishDockHydrating();
connect();
