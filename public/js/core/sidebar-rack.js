import { computeCountdownState, formatClockMMSS, MIN_STEALTH_PACE } from '../render/countdown-renderer.js';
import { resolveVisibleHostSlots } from '../render/hosts-renderer.js';
import { hasVisibleHosts } from '../stage/stage-controls.js';
import { onClockSync, serverNow } from './server-clock.js';
import { rollValue } from './dawn-ui.js';

const MODULE_IDS = ['logo', 'eventMark', 'hosts', 'program', 'lyrics', 'speech', 'countdown', 'ticker', 'scoreboard'];
const SCENE_STORAGE_KEY = 'yanzhou:custom-scenes-v2';
const TAB_STORAGE_KEY = 'yanzhou:rack-tab-v1';
const NOTES_STORAGE_KEY = 'yanzhou:director-notes-v1';
const NOTES_MAX_LENGTH = 3000;
const NOTES_SYNC_DEBOUNCE_MS = 220;
const TAB_ORDER = ['rundown', 'status', 'notes'];

const SCENE_SLOTS = [
  { id: 'slot-1', emptyLabel: '空位 1', defaultName: '场景 1' },
  { id: 'slot-2', emptyLabel: '空位 2', defaultName: '场景 2' },
];

const MODULE_SHORT_LABELS = {
  logo: 'Logo',
  hosts: '人物',
  program: '节目',
  lyrics: '歌词',
  speech: '语音',
  eventMark: '角标',
  countdown: '倒计时',
  ticker: '公告',
  scoreboard: '评分',
};

function summarizeScene(visibleMap, scoreboardMode) {
  const active = MODULE_IDS.filter((id) => visibleMap?.[id]).map((id) => {
    if (id === 'scoreboard' && scoreboardMode) {
      return scoreboardMode === 'awards' ? '获奖名单' : scoreboardMode === 'ranking' ? '实时榜' : '单人分';
    }
    return MODULE_SHORT_LABELS[id];
  });
  return active.length ? active.join(' + ') : '全部隐藏';
}

function loadSavedSlots() {
  try {
    const raw = JSON.parse(localStorage.getItem(SCENE_STORAGE_KEY) || 'null');
    if (!raw || typeof raw !== 'object') return {};
    const out = {};
    for (const { id } of SCENE_SLOTS) {
      const entry = raw[id];
      if (entry && entry.visible && typeof entry.visible === 'object') {
        const visible = {};
        for (const modId of MODULE_IDS) visible[modId] = Boolean(entry.visible[modId]);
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
  } catch {
    // 隐私模式或存储受限时忽略持久化错误
  }
}

function loadSavedTab() {
  try {
    const tab = localStorage.getItem(TAB_STORAGE_KEY);
    return TAB_ORDER.includes(tab) ? tab : 'rundown';
  } catch {
    return 'rundown';
  }
}

function loadNotes() {
  try {
    return localStorage.getItem(NOTES_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function pad2(n) {
  return String(Math.max(0, Math.floor(n))).padStart(2, '0');
}

function activeHostName(hosts) {
  const visible = resolveVisibleHostSlots(hosts);
  if (!visible.length) return '';
  if (visible.length === 1) return visible[0].person.name;
  return `${visible[0].person.name}等 ${visible.length} 人`;
}

function pulseClass(node, cls, duration = 260) {
  if (!node) return;
  node.classList.remove(cls);
  void node.offsetWidth;
  node.classList.add(cls);
  clearTimeout(node._pulseTimer);
  node._pulseTimer = setTimeout(() => node.classList.remove(cls), duration);
}

/**
 * 左栏下方导播机架：
 * 1) 2 个自定义场景空位（空位直点即存、已存单击即切、支持覆盖 / 改名 / 清空 + 利落硬件动效）
 * 2) 三合一切换辅助区（节目流 / 状态 / 便签，带滑块平移与方向轻入动效，状态倒计时与服务端整秒同步）
 */
export function createSidebarRack({
  onApplyScene,
  onSelectProgram,
  onSaveNotes,
  onNotify = () => {},
}) {
  const $ = (id) => document.getElementById(id);
  const sceneGrid = $('sceneGrid');
  const sceneSaveToggle = $('sceneSaveToggle');
  const sceneManageToggle = $('sceneManageToggle');
  const sceneManagePanel = $('sceneManagePanel');
  const rackTabPill = $('rackTabPill');
  const rackTabs = [...document.querySelectorAll('[data-rack-tab]')];
  const rackPanes = [...document.querySelectorAll('[data-rack-pane]')];
  const rundownList = $('rackRundownList');
  const telCountdown = $('telCountdown');
  const telLyrics = $('telLyrics');
  const telSpeech = $('telSpeech');
  const telHost = $('telHost');
  const telNextProg = $('telNextProg');
  const notesInput = $('rackNotesInput');
  const notesMeta = $('rackNotesMeta');
  const notesClear = $('rackNotesClear');

  if (!sceneGrid || !rundownList) {
    return { update() {}, handleError() { return false; }, destroy() {} };
  }

  let connected = false;
  let settings = null;
  let lyricClock = null;
  let speechState = null;
  let sharedAsr = null;
  let saveArmed = false;
  let managing = false;
  let savedSlots = loadSavedSlots();
  let activeTab = loadSavedTab();
  let lastRundownSignature = '';
  let telemetryTimer = 0;

  // 创建 2 个自定义场景空位按钮
  const slotButtons = new Map();
  for (const def of SCENE_SLOTS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'scene-btn is-empty';
    btn.dataset.sceneSlot = def.id;
    btn.innerHTML = `<span class="scene-dot" aria-hidden="true"></span><span class="scene-name"></span>`;
    btn.querySelector('.scene-name').textContent = def.emptyLabel;
    btn.addEventListener('click', () => handleSlotClick(def));
    sceneGrid.append(btn);
    slotButtons.set(def.id, btn);
  }

  function setSaveArmed(next) {
    saveArmed = Boolean(next);
    if (saveArmed && managing) setManaging(false);
    sceneGrid.classList.toggle('is-saving', saveArmed);
    if (sceneSaveToggle) {
      sceneSaveToggle.setAttribute('aria-pressed', String(saveArmed));
      sceneSaveToggle.classList.toggle('is-active', saveArmed);
      sceneSaveToggle.textContent = saveArmed ? '点槽覆盖' : '存当前';
    }
  }

  function setManaging(next) {
    managing = Boolean(next) && Object.keys(savedSlots).length > 0;
    if (managing && saveArmed) setSaveArmed(false);
    if (sceneManageToggle) {
      sceneManageToggle.setAttribute('aria-pressed', String(managing));
      sceneManageToggle.classList.toggle('is-active', managing);
      sceneManageToggle.textContent = managing ? '完成' : '管理';
    }
    if (sceneManagePanel) {
      sceneManagePanel.hidden = !managing;
      if (managing) {
        renderManagePanel();
        pulseClass(sceneManagePanel, 'is-entering', 220);
      }
    }
  }

  function saveCurrentToSlot(def) {
    if (!connected || !settings?.modules) return;
    const existing = savedSlots[def.id];
    const visible = {};
    for (const id of MODULE_IDS) visible[id] = Boolean(settings.modules[id]?.visible);
    const name = existing?.name || def.defaultName;
    const entry = { name, visible };
    if (visible.scoreboard && settings.modules.scoreboard?.viewMode) {
      entry.scoreboardMode = settings.modules.scoreboard.viewMode;
    }
    savedSlots = { ...savedSlots, [def.id]: entry };
    persistSlots(savedSlots);
    setSaveArmed(false);
    renderScenes();
    pulseClass(slotButtons.get(def.id), 'is-flash', 280);
    onNotify(`已将当前画面组合保存至「${name}」（${summarizeScene(visible, entry.scoreboardMode)}）`);
  }

  function handleSlotClick(def) {
    if (!connected || !settings?.modules) return;
    const saved = savedSlots[def.id];
    // 空位直点即存，已存槽位在「存当前」模式下覆盖，否则直接切场景
    if (!saved || saveArmed) {
      saveCurrentToSlot(def);
      return;
    }
    pulseClass(slotButtons.get(def.id), 'is-flash', 220);
    onApplyScene?.({
      id: def.id,
      name: saved.name || def.defaultName,
      visible: saved.visible,
      scoreboardMode: saved.scoreboardMode,
    });
  }

  function renderManagePanel() {
    if (!sceneManagePanel) return;
    const frag = document.createDocumentFragment();
    for (const def of SCENE_SLOTS) {
      const saved = savedSlots[def.id];
      if (!saved) continue;
      const row = document.createElement('div');
      row.className = 'scene-manage-row';

      const input = document.createElement('input');
      input.type = 'text';
      input.className = 'text-input scene-rename-input';
      input.maxLength = 14;
      input.value = saved.name || def.defaultName;
      input.placeholder = def.defaultName;
      input.setAttribute('aria-label', `${def.emptyLabel} 名称`);
      const commitRename = () => {
        const nextName = input.value.trim().slice(0, 14) || def.defaultName;
        input.value = nextName;
        if (savedSlots[def.id] && savedSlots[def.id].name !== nextName) {
          savedSlots = { ...savedSlots, [def.id]: { ...savedSlots[def.id], name: nextName } };
          persistSlots(savedSlots);
          renderScenes();
        }
      };
      input.addEventListener('change', commitRename);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); commitRename(); input.blur(); }
        else if (e.key === 'Escape') { e.preventDefault(); setManaging(false); }
      });

      const clearBtn = document.createElement('button');
      clearBtn.type = 'button';
      clearBtn.className = 'rack-mini-btn scene-clear-btn';
      clearBtn.textContent = '清空';
      clearBtn.setAttribute('aria-label', `清空「${saved.name || def.defaultName}」`);
      clearBtn.addEventListener('click', () => {
        const next = { ...savedSlots };
        delete next[def.id];
        savedSlots = next;
        persistSlots(savedSlots);
        renderScenes();
        if (!Object.keys(savedSlots).length) setManaging(false);
        else renderManagePanel();
        onNotify(`已清空 ${def.emptyLabel}`);
      });

      row.append(input, clearBtn);
      frag.append(row);
    }
    sceneManagePanel.replaceChildren(frag);
  }

  sceneSaveToggle?.addEventListener('click', () => {
    if (!connected) return;
    setSaveArmed(!saveArmed);
    if (saveArmed) onNotify('请点击下方任意空位或场景槽以当前画面覆盖');
  });

  sceneManageToggle?.addEventListener('click', () => {
    setManaging(!managing);
  });

  // 三合一切换标签（节目流 / 状态 / 便签）+ 滑块平移 + 方向轻入
  function positionTabPill(tabId, instant = false) {
    if (!rackTabPill) return;
    const idx = Math.max(0, TAB_ORDER.indexOf(tabId));
    if (instant) {
      rackTabPill.style.transition = 'none';
      rackTabPill.style.transform = `translate3d(${idx * 100}%, 0, 0)`;
      void rackTabPill.offsetWidth;
      rackTabPill.style.transition = '';
    } else {
      rackTabPill.style.transform = `translate3d(${idx * 100}%, 0, 0)`;
    }
  }

  function setActiveTab(tabId, { focus = false, animate = true } = {}) {
    const prevIdx = TAB_ORDER.indexOf(activeTab);
    const nextIdx = TAB_ORDER.indexOf(tabId);
    const dir = nextIdx >= prevIdx ? 'right' : 'left';
    activeTab = tabId;
    try { localStorage.setItem(TAB_STORAGE_KEY, tabId); } catch {}
    positionTabPill(tabId, !animate);
    for (const btn of rackTabs) {
      const selected = btn.dataset.rackTab === tabId;
      btn.classList.toggle('active', selected);
      btn.setAttribute('aria-selected', String(selected));
      btn.tabIndex = selected ? 0 : -1;
      if (selected && focus) btn.focus();
    }
    for (const pane of rackPanes) {
      const show = pane.dataset.rackPane === tabId;
      pane.hidden = !show;
      if (show && animate && prevIdx !== nextIdx) {
        pane.classList.remove('is-enter-left', 'is-enter-right');
        void pane.offsetWidth;
        pane.classList.add(dir === 'right' ? 'is-enter-right' : 'is-enter-left');
      }
    }
    if (tabId === 'status') renderTelemetry({ animate: false });
    else clearTimeout(telemetryTimer);
  }

  for (const btn of rackTabs) {
    btn.addEventListener('click', () => setActiveTab(btn.dataset.rackTab));
    btn.addEventListener('keydown', (event) => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const idx = rackTabs.indexOf(btn);
      const next = rackTabs[(idx + (event.key === 'ArrowRight' ? 1 : -1) + rackTabs.length) % rackTabs.length];
      setActiveTab(next.dataset.rackTab, { focus: true });
    });
  }

  // 导播现场便签（服务端多端实时同步 + 本地离线兜底）
  let notesDebounceTimer = 0;
  let notesDirty = false;
  let notesComposing = false;
  let pendingNotesId = '';
  let pendingNotesValue = '';
  let lastServerNotes = null;
  let notesReqSeq = 0;

  function normalizeNotes(value) {
    return String(value ?? '').replace(/\r\n?/gu, '\n').slice(0, NOTES_MAX_LENGTH);
  }

  function saveLocalNotes(value) {
    try {
      if (value) localStorage.setItem(NOTES_STORAGE_KEY, value);
      else localStorage.removeItem(NOTES_STORAGE_KEY);
    } catch {}
  }

  function updateNotesMeta() {
    if (!notesInput || !notesMeta) return;
    const len = notesInput.value.trim().length;
    if (pendingNotesId || (notesDirty && connected)) {
      notesMeta.textContent = len ? `同步中… · ${len} 字` : '同步中…';
    } else if (!connected && notesDirty) {
      notesMeta.textContent = len ? `离线暂存 · ${len} 字` : '离线暂存 · 待同步';
    } else if (len) {
      notesMeta.textContent = connected && onSaveNotes ? `多端已同步 · ${len} 字` : `已保存 · ${len} 字`;
    } else {
      notesMeta.textContent = onSaveNotes ? '多端自动同步' : '本地自动保存';
    }
    if (notesClear) notesClear.disabled = !notesInput.value.length;
  }

  function flushNotes() {
    clearTimeout(notesDebounceTimer);
    notesDebounceTimer = 0;
    if (!notesInput || !notesDirty || !connected || !onSaveNotes) return;
    const value = normalizeNotes(notesInput.value);
    if (notesInput.value !== value) notesInput.value = value;
    if (lastServerNotes !== null && value === lastServerNotes && !pendingNotesId) {
      notesDirty = false;
      updateNotesMeta();
      return;
    }
    const id = `notes-${Date.now()}-${++notesReqSeq}`;
    if (onSaveNotes(value, id)) {
      pendingNotesId = id;
      pendingNotesValue = value;
      updateNotesMeta();
    }
  }

  function scheduleNotesFlush() {
    clearTimeout(notesDebounceTimer);
    notesDebounceTimer = setTimeout(flushNotes, NOTES_SYNC_DEBOUNCE_MS);
  }

  function applyServerNotes(nextSettings, ackId) {
    if (!notesInput || !nextSettings) return;
    const hasServerField = Object.hasOwn(nextSettings, 'notes') && typeof nextSettings.notes === 'string';
    const serverNotes = hasServerField ? nextSettings.notes : '';

    if (lastServerNotes === null) {
      lastServerNotes = serverNotes;
      const localValue = normalizeNotes(notesInput.value);
      // 首次接入服务端同步：旧配置尚未包含 notes 字段但本机已有便签时，自动迁移上云同步给其他端。
      if (!hasServerField && !notesDirty && localValue.trim().length > 0 && connected && onSaveNotes) {
        notesDirty = true;
        flushNotes();
        return;
      }
      if (notesDirty) {
        if (connected && !notesComposing) flushNotes();
        else updateNotesMeta();
        return;
      }
      if (notesInput.value !== serverNotes) notesInput.value = serverNotes;
      saveLocalNotes(serverNotes);
      updateNotesMeta();
      return;
    }

    if (ackId && pendingNotesId && ackId === pendingNotesId) {
      lastServerNotes = serverNotes;
      pendingNotesId = '';
      const currentVal = normalizeNotes(notesInput.value);
      if (currentVal === pendingNotesValue) {
        notesDirty = false;
        if (currentVal !== serverNotes) {
          notesInput.value = serverNotes;
          saveLocalNotes(serverNotes);
        }
      } else {
        notesDirty = true;
        if (!notesComposing) scheduleNotesFlush();
      }
      updateNotesMeta();
      return;
    }

    lastServerNotes = serverNotes;
    if (pendingNotesId || notesComposing) return;
    if (notesDirty) {
      if (connected && !notesDebounceTimer) flushNotes();
      else updateNotesMeta();
      return;
    }
    if (notesInput.value !== serverNotes) {
      notesInput.value = serverNotes;
      saveLocalNotes(serverNotes);
    }
    updateNotesMeta();
  }

  function onPageHide() {
    if (notesDirty && !notesComposing) flushNotes();
  }

  if (notesInput) {
    notesInput.value = normalizeNotes(loadNotes());
    updateNotesMeta();
    notesInput.addEventListener('compositionstart', () => {
      notesComposing = true;
      clearTimeout(notesDebounceTimer);
      notesDebounceTimer = 0;
    });
    notesInput.addEventListener('compositionend', () => {
      notesComposing = false;
      if (notesDirty) scheduleNotesFlush();
    });
    notesInput.addEventListener('input', () => {
      saveLocalNotes(notesInput.value);
      notesDirty = true;
      updateNotesMeta();
      if (!notesComposing) scheduleNotesFlush();
    });
    notesInput.addEventListener('blur', () => {
      if (notesDirty && !notesComposing) flushNotes();
    });
    window.addEventListener('pagehide', onPageHide);
  }
  notesClear?.addEventListener('click', () => {
    if (!notesInput || !notesInput.value.length) return;
    clearTimeout(notesDebounceTimer);
    notesDebounceTimer = 0;
    notesInput.value = '';
    saveLocalNotes('');
    notesDirty = true;
    flushNotes();
    updateNotesMeta();
    onNotify('已清空导播便签');
  });

  function slotMatchesCurrent(saved) {
    const mods = settings?.modules;
    if (!mods || !saved?.visible) return false;
    for (const id of MODULE_IDS) {
      if (Boolean(mods[id]?.visible) !== Boolean(saved.visible[id])) return false;
    }
    if (saved.visible.scoreboard && saved.scoreboardMode && mods.scoreboard?.viewMode !== saved.scoreboardMode) {
      return false;
    }
    return true;
  }

  function renderScenes() {
    const hasSaved = Object.keys(savedSlots).length > 0;
    if (sceneSaveToggle) sceneSaveToggle.disabled = !connected;
    if (sceneManageToggle) sceneManageToggle.hidden = !hasSaved;
    if (!hasSaved && managing) setManaging(false);
    if (!connected && saveArmed) setSaveArmed(false);

    for (const def of SCENE_SLOTS) {
      const btn = slotButtons.get(def.id);
      const saved = savedSlots[def.id];
      const matched = Boolean(saved && connected && slotMatchesCurrent(saved));
      const label = saved ? (saved.name || def.defaultName) : def.emptyLabel;
      btn.disabled = !connected;
      btn.classList.toggle('is-empty', !saved);
      btn.classList.toggle('is-current', matched);
      btn.setAttribute('aria-pressed', String(matched));
      const nameEl = btn.querySelector('.scene-name');
      if (nameEl && nameEl.textContent !== label) nameEl.textContent = label;
      btn.setAttribute('aria-label', !saved ? def.emptyLabel : label);
    }
  }

  function renderRundown() {
    const program = settings?.modules?.program;
    const items = program?.items ?? [];
    const selectedId = program?.selectedId ?? '';
    const live = Boolean(program?.visible);
    const sig = JSON.stringify([connected, live, selectedId, items.map(({ id, number, title }) => [id, number, title])]);
    if (sig === lastRundownSignature) return;
    const hadPrevious = Boolean(lastRundownSignature);
    lastRundownSignature = sig;

    if (!items.length) {
      rundownList.innerHTML = '<p class="rundown-empty">暂无节目，可在右侧「节目单」中添加</p>';
      return;
    }

    const currentIdx = items.findIndex(({ id }) => id === selectedId);
    const frag = document.createDocumentFragment();
    items.forEach((item, index) => {
      const isCurrent = item.id === selectedId;
      const isNext = currentIdx >= 0 && index === currentIdx + 1;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'rundown-item';
      if (isCurrent) btn.classList.add('is-current');
      if (isCurrent && live) btn.classList.add('is-live');
      if (isNext) btn.classList.add('is-next');
      if (isCurrent && hadPrevious) btn.classList.add('is-switched');
      btn.disabled = !connected;
      btn.setAttribute('aria-current', isCurrent ? 'true' : 'false');
      const num = item.number || pad2(index + 1);
      const numEl = document.createElement('span');
      numEl.className = 'rundown-num';
      numEl.textContent = num;
      const titleEl = document.createElement('span');
      titleEl.className = 'rundown-title';
      titleEl.textContent = item.title || '未命名节目';
      btn.append(numEl, titleEl);

      if (isCurrent && live) {
        const tag = document.createElement('span');
        tag.className = 'rundown-tag is-live';
        tag.textContent = '播出';
        btn.append(tag);
      } else if (isNext) {
        const tag = document.createElement('span');
        tag.className = 'rundown-tag';
        tag.textContent = '下一项';
        btn.append(tag);
      }

      btn.addEventListener('click', () => {
        if (!connected || isCurrent) return;
        onSelectProgram?.(item.id);
      });
      frag.append(btn);
    });
    rundownList.replaceChildren(frag);
  }

  function setTelemetry(el, text, tone = 'muted', title = '', animate = true, { roll = false } = {}) {
    if (!el) return;
    const span = el.querySelector('span');
    const prevText = span?.dataset.dawnRollVal ?? span?.textContent ?? '';
    const prevTone = el.dataset.tone ?? '';
    const changed = prevText !== text || prevTone !== tone;
    if (span && prevText !== text) {
      if (roll) rollValue(span, text);
      else {
        delete span.dataset.dawnRollVal;
        span.classList.remove('d9-roll');
        span.textContent = text;
      }
    }
    if (prevTone !== tone) el.dataset.tone = tone;
    if (animate && changed && prevText) {
      pulseClass(el.closest('.telemetry-row'), 'is-changed', 320);
    }
  }

  function scheduleTelemetryTick(remMs) {
    clearTimeout(telemetryTimer);
    telemetryTimer = 0;
    if (activeTab !== 'status') return;
    if (remMs > 0) {
      const nextFlip = (remMs % 1000) || 1000;
      telemetryTimer = setTimeout(() => renderTelemetry({ animate: false }), Math.min(1050, nextFlip + 15));
    } else {
      telemetryTimer = setTimeout(() => renderTelemetry({ animate: false }), 1000);
    }
  }

  function renderTelemetry({ animate = true } = {}) {
    if (!settings?.modules) return;
    const mods = settings.modules;
    let countdownRemMs = 0;

    // 1. 倒计时（与服务端校时及暗延缓流严格同步）
    const cd = mods.countdown;
    const cdState = computeCountdownState(cd);
    if (!cdState.hasTarget) {
      setTelemetry(telCountdown, '未设目标', 'muted', '', animate);
    } else if (cdState.finished) {
      setTelemetry(telCountdown, '00:00 · 已到时', cd?.visible ? 'warn' : 'muted', String(cd?.target ?? ''), animate);
    } else {
      countdownRemMs = cdState.displayMs;
      const suffix = cdState.isStretched
        ? ` · 暗延(实${formatClockMMSS(cdState.realMs)})`
        : (cd?.visible ? ' · 画面中' : ' · 后台');
      setTelemetry(
        telCountdown,
        `${formatClockMMSS(cdState.displayMs)}${suffix}`,
        cdState.isStretched ? 'accent' : (cd?.visible ? 'live' : 'warn'),
        cdState.isStretched
          ? `屏幕剩 ${formatClockMMSS(cdState.displayMs)} / 真实剩 ${formatClockMMSS(cdState.realMs)}`
          : `${cd?.label || '倒计时'} · 目标 ${cd?.target || ''}`,
        false,
        { roll: !cdState.isStretched },
      );
    }

    // 2. 歌词输出源状态
    const lState = lyricClock?.state;
    const lyricsVis = Boolean(mods.lyrics?.visible);
    const songTitle = lyricClock?.state?.song?.title || '';
    if (!lState) {
      setTelemetry(telLyrics, '同步中…', 'muted', '', animate);
    } else if (lState.armed && lState.source === 'timeline') {
      const playing = Boolean(lState.transport?.playing && lyricClock.position() < lState.transport.end);
      setTelemetry(
        telLyrics,
        playing ? '时间轴 · 播放中' : '时间轴 · 已暂停',
        playing && lyricsVis ? 'live' : 'accent',
        songTitle ? `当前曲目：${songTitle}` : '',
        animate,
      );
    } else if (lState.armed && lState.source === 'manual') {
      setTelemetry(
        telLyrics,
        lyricsVis ? '手动 · ON AIR' : '手动 · 图层关',
        lyricsVis ? 'live' : 'warn',
        songTitle ? `当前曲目：${songTitle}` : '',
        animate,
      );
    } else {
      setTelemetry(
        telLyrics,
        songTitle ? `待推 · ${songTitle}` : '待推送',
        'muted',
        songTitle ? `已载入：${songTitle}` : '',
        animate,
      );
    }

    // 3. 语音字幕状态
    const speechVis = Boolean(mods.speech?.visible);
    const hasSpeechText = Boolean(speechState?.text?.trim());
    const phase = sharedAsr?.phase;
    const speechListening = phase === 'listening' && sharedAsr?.owner === 'speech';
    if (speechListening && speechVis) {
      setTelemetry(telSpeech, '采集中 · 画面中', 'live', speechState?.text || '', animate);
    } else if (speechListening) {
      setTelemetry(telSpeech, '采集中 · 图层关', 'warn', '语音识别运行中，但字幕图层未开启', animate);
    } else if (hasSpeechText && speechVis) {
      setTelemetry(telSpeech, '画面有字幕', 'live', speechState.text, animate);
    } else if (phase === 'listening' && sharedAsr?.owner === 'lyrics') {
      setTelemetry(telSpeech, '歌词纠偏占用', 'accent', '当前音频识别正用于歌词时间轴纠偏', animate);
    } else if (speechVis) {
      setTelemetry(telSpeech, '待命 · 画面开', 'ok', '', animate);
    } else {
      setTelemetry(telSpeech, '未启动', 'muted', '', animate);
    }

    // 4. 当前主持
    const hostShowing = hasVisibleHosts(mods.hosts);
    const hostName = activeHostName(mods.hosts);
    if (hostShowing && hostName) {
      setTelemetry(telHost, `${hostName} · 画面中`, 'live', hostName, animate);
    } else if (hostName) {
      setTelemetry(telHost, `${hostName} · 待命`, 'muted', hostName, animate);
    } else {
      setTelemetry(telHost, '未指定', 'muted', '', animate);
    }

    // 5. 下一节目
    const items = mods.program?.items ?? [];
    const idx = items.findIndex(({ id }) => id === mods.program?.selectedId);
    const nextItem = idx >= 0 ? items[idx + 1] : items[0];
    if (!items.length) {
      setTelemetry(telNextProg, '暂无节目', 'muted', '', animate);
    } else if (!nextItem) {
      setTelemetry(telNextProg, '已是最后一项', 'muted', '', animate);
    } else {
      const label = `${nextItem.number || pad2(idx + 2)} ${nextItem.title}`;
      setTelemetry(telNextProg, label, 'accent', label, animate);
    }

    scheduleTelemetryTick(countdownRemMs);
  }

  const offSync = onClockSync(() => {
    if (activeTab === 'status') renderTelemetry({ animate: false });
  });

  function onStorage(event) {
    if (event.key === SCENE_STORAGE_KEY || event.key === null) {
      savedSlots = loadSavedSlots();
      renderScenes();
      if (managing) renderManagePanel();
    }
    if ((event.key === NOTES_STORAGE_KEY || event.key === null) && notesInput && !notesDirty && !notesComposing && !pendingNotesId) {
      notesInput.value = normalizeNotes(loadNotes());
      updateNotesMeta();
    }
  }
  window.addEventListener('storage', onStorage);
  window.addEventListener('yzb:config-cleared', () => {
    savedSlots = {};
    renderScenes();
    if (managing) renderManagePanel();
    clearTimeout(notesDebounceTimer);
    notesDebounceTimer = 0;
    notesDirty = false;
    pendingNotesId = '';
    lastServerNotes = '';
    if (notesInput) {
      notesInput.value = '';
      updateNotesMeta();
    }
    setActiveTab('rundown', { animate: false });
  });

  setActiveTab(activeTab, { animate: false });

  return {
    update(next = {}) {
      const wasConnected = connected;
      if (Object.hasOwn(next, 'connected')) connected = Boolean(next.connected);
      if (!connected) pendingNotesId = '';
      if (Object.hasOwn(next, 'settings')) settings = next.settings;
      if (Object.hasOwn(next, 'lyricClock')) lyricClock = next.lyricClock;
      if (Object.hasOwn(next, 'speechState')) speechState = next.speechState;
      if (Object.hasOwn(next, 'sharedAsr')) sharedAsr = next.sharedAsr;
      renderScenes();
      renderRundown();
      if (next.fromServer && next.settings) {
        applyServerNotes(next.settings, next.ackId);
      } else if (wasConnected !== connected) {
        if (connected && notesDirty && !notesComposing && !pendingNotesId) flushNotes();
        else updateNotesMeta();
      }
      if (activeTab === 'status') renderTelemetry({ animate: true });
    },
    handleError(message) {
      if (!pendingNotesId || message?.id !== pendingNotesId) return false;
      pendingNotesId = '';
      notesDirty = false;
      if (notesInput && lastServerNotes !== null) {
        notesInput.value = lastServerNotes;
        saveLocalNotes(lastServerNotes);
      }
      updateNotesMeta();
      onNotify(message.message || '导播便签同步失败');
      return true;
    },
    destroy() {
      clearTimeout(telemetryTimer);
      clearTimeout(notesDebounceTimer);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('pagehide', onPageHide);
      offSync();
    },
  };
}
