import { bindStageControls, hasVisibleHosts } from './stage/stage-controls.js';
import { createLogoRenderer } from './render/logo-renderer.js';
import { createHostsRenderer, resolveVisibleHostSlots } from './render/hosts-renderer.js';
import { createProgramRenderer } from './render/program-renderer.js';
import { createLyricsRenderer } from './render/lyrics-renderer.js';
import { createLyricsClock, timecode } from './lyrics/lyrics-clock.js';
import { createAvoidance } from './stage/stage-avoidance.js';
import { createSpeechRenderer } from './render/speech-renderer.js';
import { createEventMarkRenderer } from './render/event-mark-renderer.js';
import { bindStealthSlider, computeStealthExtraPatch } from './core/stealth-slider.js';
import {
  computeCountdownState,
  computeResumeNormalPatch,
  computeStealthDelayPatch,
  createCountdownRenderer,
  formatClockMMSS,
  formatLocalDateTime,
  MIN_STEALTH_PACE,
} from './render/countdown-renderer.js';
import { createTickerRenderer } from './render/ticker-renderer.js';
import { createScoreboardRenderer } from './render/scoreboard-renderer.js';
import {
  createCurtainRenderer,
  DEFAULT_CURTAIN_COUNTDOWN_STATE,
  DEFAULT_CURTAIN_STATE,
} from './render/curtain-renderer.js';
import { bindCurtainSlider, curtainToGateState, normalizeCurtainMode } from './core/curtain-slider.js';
import { bindAsrControls } from './asr/asr-controls.js';
import { bindTickerControls } from './stage/ticker-controls.js';
import { bindScoreboardControls } from './stage/scoreboard-controls.js';

import { initThemedSelects } from './core/themed-select.js';
import { createLiveDeck } from './core/live-deck.js';
import { createSidebarRack } from './core/sidebar-rack.js';
import { handleTimeSyncPong, sendTimeSync, serverNow, startClockSync, syncFromServerTime } from './core/server-clock.js';
import { bindDeckVisibility } from './core/deck-visibility.js';
import { createLayerTimers } from './core/layer-timer.js';
import { createLyricCuePrompt } from './core/cue-prompt.js';
import { createLocalMicGuard } from './asr/mic-guard.js';
import { createBrandCenter } from './core/brand-center.js';
import {
  attachNumberScrubs,
  attachSlidingSegmented,
  attachVernierSliders,
  createResetDotManager,
  flashCopyDone,
  rollValue,
  updateSegmentMeter,
} from './core/dawn-ui.js';

const $ = (id) => document.getElementById(id);
initThemedSelects();
const MODULE_ORDER = ['logo', 'eventMark', 'hosts', 'program', 'lyrics', 'speech', 'countdown', 'ticker', 'scoreboard'];
const resetDots = createResetDotManager();
const lyricsClock = createLyricsClock();
const ANIMATION_OPTIONS = [
  ['none', '无动画'],
  ['fade', '淡入淡出'],
  ['fade-up', '上浮'],
  ['fade-down', '下沉'],
  ['slide-left', '左滑'],
  ['slide-right', '右滑'],
  ['scale-in', '缩放'],
];
const DEFAULT_ANIMATION = { enter: 'fade-up', exit: 'fade-down', duration: 600 };
const GEOMETRY_KEYS = new Set(['x', 'y', 'scale', 'boxWidth', 'lyricStyle']);
const NO_CLAMP_KEYS = new Set(['x', 'y', 'scale', 'opacity', 'visible', 'autoHideAfterTear', 'autoLoadLyrics', 'animation', 'color', 'textColor', 'accentColor', 'queue', 'presets', 'speed', 'scrollMode', 'lyricAlign', 'lyricKaraoke']);

const MODULES = {
  speech: {
    name: '语音字幕',
    create: createSpeechRenderer,
    fields: [
      { key: 'textColor', id: 'speechTextColor', hexId: 'speechTextColorHex', kind: 'color' },
      { key: 'boxWidth', id: 'speechBoxWidth', numberId: 'speechBoxWidthNumber', kind: 'raw' },
      { key: 'scale', id: 'speechScale', numberId: 'speechScaleNumber', kind: 'percent' },
      { key: 'opacity', id: 'speechOpacity', numberId: 'speechOpacityNumber', kind: 'opacity' },
    ],
    position: { x: 'speechX', xRange: 'speechXRange', xMax: 'speechXMax', y: 'speechY', yRange: 'speechYRange', yMax: 'speechYMax' },
    animation: { enter: 'speechEnter', exit: 'speechExit', duration: 'speechDuration', durationNumber: 'speechDurationNumber' },
    summary() { return '语音字幕'; },
  },
  eventMark: {
    name: '活动角标',
    create: createEventMarkRenderer,
    fields: [
      { key: 'label', id: 'eventMarkLabel', kind: 'text' },
      { key: 'title', id: 'eventMarkTitle', kind: 'text' },
      { key: 'showMark', id: 'eventMarkShowMark', kind: 'boolean' },
      { key: 'textColor', id: 'eventMarkTextColor', hexId: 'eventMarkTextColorHex', kind: 'color' },
      { key: 'scale', id: 'eventMarkScale', numberId: 'eventMarkScaleNumber', kind: 'percent' },
      { key: 'opacity', id: 'eventMarkOpacity', numberId: 'eventMarkOpacityNumber', kind: 'opacity' },
    ],
    position: { x: 'eventMarkX', xRange: 'eventMarkXRange', xMax: 'eventMarkXMax', y: 'eventMarkY', yRange: 'eventMarkYRange', yMax: 'eventMarkYMax' },
    animation: { enter: 'eventMarkEnter', exit: 'eventMarkExit', duration: 'eventMarkDuration', durationNumber: 'eventMarkDurationNumber' },
    summary(module) { return [module.label, module.title].filter(Boolean).join(' · ') || '活动角标'; },
  },
  countdown: {
    name: '倒计时',
    create: createCountdownRenderer,
    fields: [
      { key: 'label', id: 'countdownLabel', kind: 'text' },
      { key: 'target', id: 'countdownTarget', kind: 'text' },
      { key: 'textColor', id: 'countdownTextColor', hexId: 'countdownTextColorHex', kind: 'color' },
      { key: 'scale', id: 'countdownScale', numberId: 'countdownScaleNumber', kind: 'percent' },
      { key: 'opacity', id: 'countdownOpacity', numberId: 'countdownOpacityNumber', kind: 'opacity' },
    ],
    position: { x: 'countdownX', xRange: 'countdownXRange', xMax: 'countdownXMax', y: 'countdownY', yRange: 'countdownYRange', yMax: 'countdownYMax' },
    animation: { enter: 'countdownEnter', exit: 'countdownExit', duration: 'countdownDuration', durationNumber: 'countdownDurationNumber' },
    summary(module) {
      const target = String(module.target ?? '').trim();
      return [module.label || '倒计时', target ? target.replace('T', ' ') : '未设目标'].join(' · ');
    },
  },
  logo: {
    name: 'Logo 挂角',
    create: createLogoRenderer,
    fields: [
      { key: 'variant', id: 'logoVariant', kind: 'select', fallback: 'school' },
      { key: 'title', id: 'logoTitle', kind: 'text' },
      { key: 'subtitle', id: 'logoSubtitle', kind: 'text' },
      { key: 'showMark', id: 'logoShowMark', kind: 'boolean' },
      { key: 'textColor', id: 'logoTextColor', hexId: 'logoTextColorHex', kind: 'color' },
      { key: 'weight', id: 'logoWeight', numberId: 'logoWeightNumber', kind: 'weight' },
      { key: 'scale', id: 'logoScale', numberId: 'logoScaleNumber', kind: 'percent' },
      { key: 'opacity', id: 'logoOpacity', numberId: 'logoOpacityNumber', kind: 'opacity' },
    ],
    position: { x: 'logoX', xRange: 'logoXRange', xMax: 'logoXMax', y: 'logoY', yRange: 'logoYRange', yMax: 'logoYMax' },
    animation: { enter: 'logoEnter', exit: 'logoExit', duration: 'logoDuration', durationNumber: 'logoDurationNumber' },
    summary(module) { return module.variant === 'rhythm' ? 'YZBTVS 节拍线' : module.title || 'Logo 挂角'; },
  },
  hosts: {
    name: '人物信息条',
    create: createHostsRenderer,
    fields: [
      { key: 'scale', id: 'hostsScale', numberId: 'hostsScaleNumber', kind: 'percent' },
      { key: 'opacity', id: 'hostsOpacity', numberId: 'hostsOpacityNumber', kind: 'opacity' },
    ],
    position: { x: 'hostsX', xRange: 'hostsXRange', xMax: 'hostsXMax', y: 'hostsY', yRange: 'hostsYRange', yMax: 'hostsYMax' },
    animation: { enter: 'hostsEnter', exit: 'hostsExit', duration: 'hostsDuration', durationNumber: 'hostsDurationNumber' },
    summary(module) {
      const visible = resolveVisibleHostSlots(module);
      if (visible.length > 1) {
        const names = visible.map(({ person }) => person.name).join(' · ');
        return `${names}（${visible.length}人联名）`;
      }
      if (visible.length === 1) {
        const { person } = visible[0];
        return [person.name, person.title].filter(Boolean).join(' · ');
      }
      return '人物信息条';
    },
  },
  program: {
    name: '节目单',
    create: createProgramRenderer,
    fields: [
      { key: 'label', id: 'programLabel', kind: 'text' },
      { key: 'nextLabel', id: 'programNextLabel', kind: 'text' },
      { key: 'autoHideAfterTear', id: 'programAutoHideAfterTear', kind: 'boolean' },
      { key: 'autoLoadLyrics', id: 'programAutoLoadLyrics', kind: 'boolean' },
      { key: 'scale', id: 'programScale', numberId: 'programScaleNumber', kind: 'percent' },
      { key: 'opacity', id: 'programOpacity', numberId: 'programOpacityNumber', kind: 'opacity' },
    ],
    position: { x: 'programX', xRange: 'programXRange', xMax: 'programXMax', y: 'programY', yRange: 'programYRange', yMax: 'programYMax' },
    animation: { enter: 'programEnter', exit: 'programExit', duration: 'programDuration', durationNumber: 'programDurationNumber' },
    summary(module) { return [module.label, module.current].filter(Boolean).join(' · ') || '节目单'; },
  },
  lyrics: {
    name: '歌词字幕',
    create: createLyricsRenderer,
    fields: [
      { key: 'lyricStyle', id: 'lyricsStyle', kind: 'select', fallback: 'bar' },
      { key: 'lyricAlign', id: 'lyricsAlign', kind: 'select', fallback: 'left' },
      { key: 'lyricKaraoke', id: 'lyricsKaraoke', kind: 'boolean' },
      { key: 'accentColor', id: 'lyricsAccent', hexId: 'lyricsAccentHex', kind: 'color' },
      { key: 'textColor', id: 'lyricsTextColor', hexId: 'lyricsTextColorHex', kind: 'color' },
      { key: 'scale', id: 'lyricsScale', numberId: 'lyricsScaleNumber', kind: 'percent' },
      { key: 'boxWidth', id: 'lyricsBoxWidth', numberId: 'lyricsBoxWidthNumber', kind: 'raw' },
      { key: 'opacity', id: 'lyricsOpacity', numberId: 'lyricsOpacityNumber', kind: 'opacity' },
    ],
    position: { x: 'lyricsX', xRange: 'lyricsXRange', xMax: 'lyricsXMax', y: 'lyricsY', yRange: 'lyricsYRange', yMax: 'lyricsYMax' },
    animation: { enter: 'lyricsEnter', exit: 'lyricsExit', duration: 'lyricsDuration', durationNumber: 'lyricsDurationNumber' },
    summary() { return '歌词字幕'; },
  },
  ticker: {
    name: '公告条',
    create: createTickerRenderer,
    fields: [
      { key: 'label', id: 'tickerLabel', kind: 'text' },
      { key: 'scrollMode', id: 'tickerScrollMode', kind: 'select', fallback: 'scroll' },
      { key: 'text', id: 'tickerText', kind: 'textarea' },
      { key: 'accentColor', id: 'tickerAccent', hexId: 'tickerAccentHex', kind: 'color' },
      { key: 'textColor', id: 'tickerTextColor', hexId: 'tickerTextColorHex', kind: 'color' },
      { key: 'speed', id: 'tickerSpeed', numberId: 'tickerSpeedNumber', kind: 'raw' },
      { key: 'boxWidth', id: 'tickerBoxWidth', numberId: 'tickerBoxWidthNumber', kind: 'raw' },
      { key: 'scale', id: 'tickerScale', numberId: 'tickerScaleNumber', kind: 'percent' },
      { key: 'opacity', id: 'tickerOpacity', numberId: 'tickerOpacityNumber', kind: 'opacity' },
    ],
    position: { x: 'tickerX', xRange: 'tickerXRange', xMax: 'tickerXMax', y: 'tickerY', yRange: 'tickerYRange', yMax: 'tickerYMax' },
    animation: { enter: 'tickerEnter', exit: 'tickerExit', duration: 'tickerDuration', durationNumber: 'tickerDurationNumber' },
    summary(module) {
      const first = String(module.text ?? '').split(/\r?\n/u).map((s) => s.trim()).find(Boolean);
      return first || '未填写公告';
    },
  },
  scoreboard: {
    name: '评分卡',
    create: createScoreboardRenderer,
    fields: [
      { key: 'viewMode', id: 'scoreboardViewMode', kind: 'select', fallback: 'single' },
      { key: 'topCount', id: 'scoreboardTopCount', numberId: 'scoreboardTopCountNumber', kind: 'raw' },
      { key: 'label', id: 'scoreboardLabel', kind: 'text' },
      { key: 'boardTitle', id: 'scoreboardBoardTitle', kind: 'text' },
      { key: 'scale', id: 'scoreboardScale', numberId: 'scoreboardScaleNumber', kind: 'percent' },
      { key: 'opacity', id: 'scoreboardOpacity', numberId: 'scoreboardOpacityNumber', kind: 'opacity' },
    ],
    position: { x: 'scoreboardX', xRange: 'scoreboardXRange', xMax: 'scoreboardXMax', y: 'scoreboardY', yRange: 'scoreboardYRange', yMax: 'scoreboardYMax' },
    animation: { enter: 'scoreboardEnter', exit: 'scoreboardExit', duration: 'scoreboardDuration', durationNumber: 'scoreboardDurationNumber' },
    summary(module) {
      const entries = module.entries ?? [];
      if (module.viewMode === 'awards') {
        const awards = module.awards ?? {};
        const tiers = awards.tiers ?? [];
        const activeTier = awards.activeTierId ? tiers.find((t) => t.id === awards.activeTierId) : null;
        if (activeTier) return `奖项揭晓 · ${activeTier.name}（${activeTier.items?.length ?? 0}）`;
        const total = tiers.reduce((sum, t) => sum + (t.items?.length ?? 0), 0);
        return `${awards.title || '获奖名单'} · ${total} 个`;
      }
      if (module.viewMode === 'ranking') return `${module.boardTitle || '实时得分榜'} · ${entries.filter((e) => typeof e.score === 'number').length} 人有分`;
      const selected = entries.find(({ id }) => id === module.selectedId) ?? entries[0];
      return selected ? `${selected.name}${typeof selected.score === 'number' ? ` · ${selected.score}分` : ''}` : '待录入成绩';
    },
  },
};

const FALLBACK_SETTINGS = {
  version: 5,
  canvas: { width: 1920, height: 1080 },
  curtain: { ...DEFAULT_CURTAIN_STATE },
  modules: {
    speech: { visible: false, textColor: '#F4F0E8', boxWidth: 1440, x: 240, y: 848, scale: 1, opacity: 100, animation: { enter: 'fade', exit: 'fade', duration: 200 } },
    eventMark: { visible: false, showMark: true, label: '', title: '', textColor: '#F5E2BC', x: 1544, y: 940, scale: 1, opacity: 100, animation: { enter: 'none', exit: 'none', duration: 200 } },
    countdown: { visible: false, label: '距离开始', target: '', stretch: null, textColor: '#F4F0E8', x: 760, y: 96, scale: 1, opacity: 100, animation: { enter: 'fade-up', exit: 'fade-down', duration: 400 } },
    logo: { visible: false, variant: 'rhythm', showMark: true, title: '', subtitle: '', textColor: '#F4F0E8', weight: 500, x: 112, y: 70, scale: 1, opacity: 100, animation: { ...DEFAULT_ANIMATION } },
    hosts: { visible: false, label: '主持人', names: '', slotCount: 2, activeSlot: 0, displayMode: 'single', focusMode: 'equal', style: 'h', customColors: false, accentColor: '#71C4DE', textColor: '#2C2C2E', x: 96, y: 912, scale: 1, opacity: 100, animation: { ...DEFAULT_ANIMATION } },
    program: { visible: false, autoHideAfterTear: false, autoLoadLyrics: true, label: '正在演出', current: '', nextLabel: '接下来', next: '', accentColor: '#A69AF5', textColor: '#F4F0E8', x: 1280, y: 770, scale: 1, opacity: 100, animation: { ...DEFAULT_ANIMATION } },
    lyrics: { visible: false, lyricStyle: 'bar', lyricAlign: 'left', lyricKaraoke: true, accentColor: '#F4F0E8', textColor: '#F4F0E8', boxWidth: 1440, x: 240, y: 678, scale: 1, opacity: 100, animation: { enter: 'none', exit: 'none', duration: 200 } },
    ticker: { visible: false, scrollMode: 'scroll', label: '现场通知', text: '', speed: 90, boxWidth: 1728, presets: [], accentColor: '#772B2C', textColor: '#F4F0E8', x: 96, y: 984, scale: 1, opacity: 100, animation: { enter: 'fade-up', exit: 'fade-down', duration: 400 } },
    scoreboard: { visible: false, viewMode: 'single', label: '现场得分', boardTitle: '实时得分榜', topCount: 5, entries: [], selectedId: null, awards: { title: '获奖名单', activeTierId: '', tiers: [], pool: [] }, x: 1360, y: 520, scale: 1, opacity: 100, animation: { enter: 'fade-up', exit: 'fade-down', duration: 500 } },
  },
};

const SNAPSHOT_KEY = 'yzb:control-snapshot-v1';
const CONNECT_GRACE_MS = 600;
let settings = structuredClone(FALLBACK_SETTINGS);
let hasServerState = false;
let socket;
const lyricCuePrompt = createLyricCuePrompt({
  onSwitch(cue) {
    if (!ready || socket?.readyState !== WebSocket.OPEN) {
      lyricCuePrompt.setBusy(false);
      toast('当前未连接服务，请稍后重试');
      return;
    }
    sendWs({ type: 'lyrics:select-song', id: crypto.randomUUID(), payload: { id: cue.songId } });
    toast(`已切换歌词《${cue.songTitle}》`);
  },
});

let stopClockSync = () => {};
let ready = false;
let connectGrace = true;
let connectGraceTimer = 0;
let connectionState = 'connecting';
let revision = 0;
let savedRevision = -1;
let saveError = '';
let reconnectTimer;
let reconnectDelay = 700;
let flushFrame = 0;
let toastTimer;
let previewZoom = 1;
let activeModule = 'logo';
function renderOptimisticHosts() {
  if (!hasServerState) return;
  const hosts = settings.modules.hosts;
  previewRenderers.hosts.update(hosts);
  const showing = moduleIsShowing('hosts');
  const toggle = document.querySelector('[data-module-visibility="hosts"]');
  document.querySelector('[data-module-button="hosts"]')?.classList.toggle('is-off', !showing);
  toggle?.closest('.module-card')?.classList.toggle('is-live', showing);
  if (activeModule === 'hosts') {
    $('visibilityHint').textContent = showing ? '按退场动画隐藏' : hosts.visible ? '暂无上屏内容' : '按出场动画显示';
    document.querySelector('.visibility-row')?.classList.toggle('is-live', showing);
    updateSummary();
    fitFocus();
  }
  avoidance.schedule();
}
const stageControls = bindStageControls({
  send: (message) => { if (ready && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); },
  edit, flush, toast,
  onOptimisticChange: renderOptimisticHosts,
});
const tickerControls = bindTickerControls({ edit: (id, patch) => { edit(id, patch); flush(); }, toast });
const scoreboardControls = bindScoreboardControls({
  send: (message) => { if (ready && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message)); },
  edit: (id, patch) => { edit(id, patch); flush(); },
  toast,
});
let layoutLocked = false;
const pendingPatches = new Map();
const localIntent = new Map();
const sentPatches = new Map();
const previewRenderers = {};
const measureRenderers = new Map();
const measureStage = document.createElement('div');
measureStage.className = 'measure-stage';
measureStage.setAttribute('aria-hidden', 'true');
document.body.append(measureStage);
for (const moduleId of MODULE_ORDER) previewRenderers[moduleId] = MODULES[moduleId].create($('previewCanvas'));
const previewCurtain = createCurtainRenderer($('previewCanvas'));
let curtainHydrated = false;
const curtainTextClearers = [];
// 上屏先后顺序由服务端维护（只在内存里），预览与 OBS 输出用同一顺序计算自动避让。
let showOrder = null;
let ticketState;
let pendingTicketId;
let pendingClearId;
const programTear = $('programTear');
function sendProgramTicket(torn, { hideAfter = false } = {}) {
  if (!ticketState || socket?.readyState !== WebSocket.OPEN) return false;
  flush();
  if (socket.readyState !== WebSocket.OPEN) return false;
  pendingTicketId = `ticket-${crypto.randomUUID()}`;
  const payload = {
    type: 'program:ticket-set', id: pendingTicketId, cycle: ticketState.cycle, torn,
  };
  if (torn && hideAfter && !settings?.modules?.program?.autoHideAfterTear) {
    payload.hideAfter = true;
  }
  socket.send(JSON.stringify(payload));
  renderTicketControl();
  return true;
}
programTear.onclick = () => {
  if (programTear.disabled) return;
  sendProgramTicket(ticketState.tornAt === null);
};
const avoidance = createAvoidance(previewRenderers, () => ({ settings, showOrder }));
let renderFrame = 0;
function scheduleRender() {
  if (!renderFrame) renderFrame = requestAnimationFrame(() => { renderFrame = 0; render(); });
}
let focusRenderer = null;
let lyricsProgressTimer;
let playlistRequest = 0;
let speechState;
let sharedAsr;
const speechAsr = bindAsrControls({ prefix: 'speech-', owner: 'speech', timecode,
  command: (type, options) => { if (ready) socket.send(JSON.stringify({ type, options })); },
});
$('speech-clear').onclick = () => { if (ready) socket.send(JSON.stringify({ type: 'speech:clear' })); };
const sendWs = (message) => {
  if (ready && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
};
function applyExclusiveCaption(mode, { notify = false } = {}) {
  const showLyrics = mode === 'lyrics';
  const showSpeech = mode === 'speech';
  if (!showLyrics) layerTimers.cancel('lyrics');
  if (!showSpeech) layerTimers.cancel('speech');
  // 先藏后显，保证观众画面绝不出现两行字幕同帧重叠
  if (showSpeech) {
    edit('lyrics', { visible: false });
    edit('speech', { visible: true });
  } else if (showLyrics) {
    edit('speech', { visible: false });
    edit('lyrics', { visible: true });
  } else {
    edit('lyrics', { visible: false });
    edit('speech', { visible: false });
  }
  flush();
  if (notify) {
    const label = showLyrics ? '已切换：仅显示歌词字幕' : showSpeech ? '已切换：仅显示主持人字幕' : '已关闭全部字幕';
    toast(label);
  }
}

function createCaptionFloatDock({ onSelect }) {
  const dock = $('captionFloatDock');
  const tab = $('captionFloatTab');
  const panel = $('captionFloatPanel');
  const rail = $('captionFloatRail');
  const pill = $('captionFloatPill');
  const kicker = $('captionFloatKicker');
  const group = $('captionModuleGroup');
  const sidebar = document.querySelector('.module-sidebar');
  const moduleList = document.querySelector('.module-list');
  if (!dock || !panel || !rail || !sidebar) return { update() {}, syncPosition() {} };

  const buttons = [...rail.querySelectorAll('[data-float-cap]')];
  let isOpen = false;
  let closeTimer = 0;
  let lastMode = 'off';
  let pillInitialized = false;
  let lastConnected = false;

  const isSuppressed = () =>
    Boolean(document.querySelector('.timer-scrub-rail:not([hidden]), dialog[open]'));

  function layoutBox(node) {
    let x = 0;
    let y = 0;
    for (let cur = node; cur; cur = cur.offsetParent) {
      x += cur.offsetLeft || 0;
      y += cur.offsetTop || 0;
    }
    for (let p = node.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
      x -= p.scrollLeft || 0;
      y -= p.scrollTop || 0;
    }
    return {
      left: x,
      top: y,
      right: x + node.offsetWidth,
      bottom: y + node.offsetHeight,
      width: node.offsetWidth,
      height: node.offsetHeight,
    };
  }

  function syncPosition() {
    if (window.innerWidth <= 980) return;
    // 用不受页面入场 transform 动画影响的真实布局坐标定位，彻底避免重载/切页时向左错位压住开关
    const sbRect = layoutBox(sidebar);
    if (!sbRect.width || !sbRect.height) return;
    const grpRect = group ? layoutBox(group) : sbRect;
    const rawY = grpRect.height > 0 ? grpRect.top + grpRect.height / 2 : sbRect.top + sbRect.height * 0.45;
    const minY = Math.max(76, sbRect.top + 68);
    const maxY = Math.min(window.innerHeight - 94, sbRect.bottom - 68);
    const clampedY = Math.max(minY, Math.min(maxY, rawY));
    dock.style.left = `${Math.round(sbRect.right)}px`;
    dock.style.top = `${Math.round(clampedY)}px`;
  }

  function syncPill(immediate = false) {
    const activeBtn = buttons.find((btn) => btn.dataset.floatCap === lastMode);
    if (!activeBtn || !activeBtn.offsetHeight) {
      pill.classList.remove('is-ready');
      return;
    }
    const skip = immediate || !pillInitialized;
    if (skip) pill.classList.add('is-no-anim');
    else pill.classList.remove('is-no-anim');
    pill.style.height = `${activeBtn.offsetHeight}px`;
    pill.style.transform = `translate3d(0, ${activeBtn.offsetTop}px, 0)`;
    pill.classList.add('is-ready');
    if (skip) {
      void pill.offsetHeight;
      pill.classList.remove('is-no-anim');
      pillInitialized = true;
    }
  }

  function setOpen(next) {
    clearTimeout(closeTimer);
    closeTimer = 0;
    const suppressed = isSuppressed();
    dock.classList.toggle('is-suppressed', suppressed);
    const effective = next && !suppressed;
    if (effective === isOpen) return;
    isOpen = effective;
    if (isOpen) {
      syncPosition();
      syncPill(!pillInitialized);
    }
    dock.classList.toggle('is-open', isOpen);
    group?.classList.toggle('is-dock-open', isOpen);
  }

  function inTriggerZone(x, y) {
    if (tab) {
      const t = tab.getBoundingClientRect();
      if (t.width > 0 && x >= t.left - 4 && x <= t.right + 6 && y >= t.top - 4 && y <= t.bottom + 4) return true;
    }
    if (group) {
      const g = group.getBoundingClientRect();
      // 仅在「05 歌词字幕 / 06 语音字幕」右边缘附近感应展开，绝不波及其他模块
      if (g.height > 0 && x >= g.right - 34 && x <= g.right + 14 && y >= g.top - 2 && y <= g.bottom + 2) return true;
    }
    return false;
  }

  function inOpenKeepZone(x, y) {
    if (inTriggerZone(x, y)) return true;
    const p = panel.getBoundingClientRect();
    if (p.width > 0 && x >= p.left - 12 && x <= p.right + 4 && y >= p.top - 4 && y <= p.bottom + 4) return true;
    // 仅允许从字幕分组右缘平移穿过狭缝进入悬浮舱时不断开
    if (group && p.width > 0) {
      const g = group.getBoundingClientRect();
      if (x >= g.right - 12 && x <= p.left + 6 && y >= Math.min(g.top, p.top) - 2 && y <= Math.max(g.bottom, p.bottom) + 2) {
        return true;
      }
    }
    return false;
  }

  dock.addEventListener('pointerenter', () => setOpen(true));
  tab?.addEventListener('click', () => setOpen(!isOpen));

  document.addEventListener('pointermove', (event) => {
    if (window.innerWidth <= 980) return;
    if (isSuppressed()) {
      setOpen(false);
      return;
    }
    if (!isOpen) {
      if (inTriggerZone(event.clientX, event.clientY)) setOpen(true);
    } else if (!inOpenKeepZone(event.clientX, event.clientY)) {
      setOpen(false);
    }
  }, { passive: true });
  document.addEventListener('pointerleave', () => {
    if (isOpen) setOpen(false);
  });

  document.addEventListener('pointerdown', (event) => {
    if (event.target.closest?.('.module-timer')) {
      setOpen(false);
      dock.classList.add('is-suppressed');
      return;
    }
    if (isOpen && !dock.contains(event.target) && !group?.contains(event.target)) {
      setOpen(false);
    }
  });
  document.addEventListener('pointerup', () => {
    if (!isSuppressed()) dock.classList.remove('is-suppressed');
  }, { passive: true });

  dock.addEventListener('focusin', () => setOpen(true));
  dock.addEventListener('focusout', (event) => {
    if (!dock.contains(event.relatedTarget)) setOpen(false);
  });

  for (const btn of buttons) {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      onSelect(btn.dataset.floatCap);
    });
  }

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => syncPosition());
    ro.observe(sidebar);
    if (group) ro.observe(group);
  }
  moduleList?.addEventListener('scroll', () => syncPosition(), { passive: true });
  window.addEventListener('resize', () => syncPosition(), { passive: true });
  window.addEventListener('load', () => syncPosition(), { passive: true });
  document.querySelector('.app-shell')?.addEventListener('animationend', () => syncPosition(), { passive: true });
  document.fonts?.ready.then(() => syncPosition());

  function update({ settings: nextSettings, connected }) {
    lastConnected = Boolean(connected);
    const l = Boolean(nextSettings?.modules?.lyrics?.visible);
    const s = Boolean(nextSettings?.modules?.speech?.visible);
    const mode = l && s ? 'both' : l ? 'lyrics' : s ? 'speech' : 'off';
    const changed = mode !== lastMode;
    lastMode = mode;

    dock.dataset.capState = mode;
    if (group) group.dataset.capState = mode;
    if (kicker) kicker.textContent = mode === 'both' ? '字幕双开' : '字幕互斥';
    for (const btn of buttons) {
      const active = btn.dataset.floatCap === mode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
      btn.disabled = !lastConnected;
    }
    dock.classList.toggle('is-suppressed', isSuppressed());
    if (isOpen) {
      syncPosition();
      syncPill(!changed);
    }
  }

  requestAnimationFrame(() => syncPosition());
  return { update, syncPosition, setOpen };
}

const captionFloatDock = createCaptionFloatDock({
  onSelect: (mode) => applyExclusiveCaption(mode, { notify: true }),
});

const liveDeck = createLiveDeck({
  mount: $('liveDeck'),
  onToggleModule(moduleId, visible) {
    if (!visible) layerTimers.cancel(moduleId);
    edit(moduleId, { visible });
    flush();
  },
  onExclusiveCaption(mode) {
    applyExclusiveCaption(mode);
  },
  onNavigateProgram: (direction) => stageControls.navigateProgram(direction),
  onTearTicket: () => programTear.onclick(),
  onCycleHost(index, person) {
    edit('hosts', { activeSlot: index });
    flush();
    toast(`当前主持人：${person.name}`);
  },
  onLyricTransport: (action, value) => sendWs({ type: 'lyrics:transport', id: `deck-${crypto.randomUUID()}`, payload: { action, value } }),
  onLyricManual: (action, value) => sendWs({ type: 'lyrics:manual', id: `deck-${crypto.randomUUID()}`, payload: { action, value } }),
  onLyricSource: (source) => sendWs({ type: 'lyrics:onair', id: `deck-${crypto.randomUUID()}`, payload: { source } }),
  onClearSpeech: () => sendWs({ type: 'speech:clear' }),
  onEmergencyClear: () => requestEmergencyClear(),
  onNotify: toast,
});
const sidebarRack = createSidebarRack({
  onApplyScene({ visible, scoreboardMode, name }) {
    for (const moduleId of MODULE_ORDER) {
      if (visible[moduleId] !== undefined) {
        if (!visible[moduleId]) layerTimers.cancel(moduleId);
        edit(moduleId, { visible: Boolean(visible[moduleId]) });
      }
    }
    if (visible.scoreboard && scoreboardMode) {
      edit('scoreboard', { viewMode: scoreboardMode });
    }
    flush();
    toast(`已切换场景：${name}`);
  },
  onSelectProgram: (id) => stageControls.selectProgram(id),
  onSaveNotes(notes, id) {
    if (!ready || socket?.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify({ type: 'patch', id, patch: { notes } }));
    return true;
  },
  onNotify: toast,
});
const TIMED_MODULES = MODULE_ORDER.filter((id) => id !== 'logo' && id !== 'eventMark');
const layerTimers = createLayerTimers({
  moduleIds: TIMED_MODULES,
  allModuleIds: MODULE_ORDER,
  getModuleName: (moduleId) => MODULES[moduleId]?.name || moduleId,
  isReady: () => ready && socket?.readyState === WebSocket.OPEN,
  isVisible: (moduleId) => Boolean(settings?.modules?.[moduleId]?.visible),
  onSetVisible(moduleId, visible) {
    edit(moduleId, { visible });
    flush();
  },
  onEnsureShown(moduleId) {
    if (moduleId === 'program' && Number.isFinite(ticketState?.tornAt)) {
      sendProgramTicket(false);
    }
  },
  onExpire(moduleId) {
    if (moduleId === 'program') {
      const program = settings?.modules?.program;
      const canTear = Boolean(
        ticketState &&
        ticketState.tornAt === null &&
        program?.visible &&
        (program.current || program.next),
      );
      if (canTear && sendProgramTicket(true, { hideAfter: true })) return;
    }
    edit(moduleId, { visible: false });
    flush();
  },
  onNotify: toast,
});
bindDeckVisibility($('deckToggle'), $('liveDeck'));

function setInput(id, value) {
  const input = $(id);
  if (document.activeElement !== input && input.value !== String(value)) input.value = value;
}

function setSelectValue(id, value) {
  const select = $(id);
  if (document.activeElement !== select && select.value !== value) select.value = value;
}

function updateRange(id, value) {
  const input = $(id);
  input.value = value;
  const span = Number(input.max) - Number(input.min);
  const percent = span > 0 ? (Number(input.value) - Number(input.min)) / span * 100 : 0;
  input.style.setProperty('--range-progress', percent + '%');
}

function readValue(moduleId, key) {
  const module = settings.modules[moduleId];
  if (key.includes('.')) {
    const [head, sub] = key.split('.');
    return module?.[head]?.[sub];
  }
  return module?.[key];
}

function writeValue(moduleId, key, value) {
  const module = settings.modules[moduleId];
  if (key.includes('.')) {
    const [head, sub] = key.split('.');
    module[head] = { ...module[head], [sub]: value };
  } else {
    module[key] = value;
  }
}

function addPending(moduleId, key, value) {
  const bag = pendingPatches.get(moduleId) ?? {};
  if (key.startsWith('animation.')) {
    const sub = key.slice('animation.'.length);
    bag.animation = { ...(bag.animation ?? {}), [sub]: value };
  } else {
    bag[key] = value;
  }
  pendingPatches.set(moduleId, bag);
}

function hasPendingChanges() {
  for (const bag of pendingPatches.values()) if (Object.keys(bag).length) return true;
  return false;
}

function sameValue(a, b) {
  if (Object.is(a, b)) return true;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
  }
  return false;
}

function setOne(moduleId, key, value) {
  if (sameValue(readValue(moduleId, key), value)) return false;
  writeValue(moduleId, key, value);
  localIntent.set(`${moduleId}.${key}`, { module: moduleId, key, value });
  addPending(moduleId, key, value);
  return true;
}

function clampPosition(moduleId, patch) {
  const keys = Object.keys(patch);
  if (!keys.length) return patch;
  const touchesGeometry = keys.some((key) => GEOMETRY_KEYS.has(key));
  const touchesContent = keys.some((key) => !NO_CLAMP_KEYS.has(key));
  if (!touchesGeometry && !touchesContent) return patch;

  const current = settings.modules[moduleId];
  let renderer = previewRenderers[moduleId];
  if (touchesContent || patch.scale !== undefined) {
    if (!measureRenderers.has(moduleId)) {
      measureRenderers.set(moduleId, MODULES[moduleId].create(measureStage));
    }
    renderer = measureRenderers.get(moduleId);
    renderer.update({ ...current, ...patch, visible: true, animation: current.animation }, { animate: false, constrain: false });
  }

  const { minX, maxX, minY, maxY } = positionLimits(renderer);
  if (patch.x !== undefined) patch.x = Math.round(Math.min(maxX, Math.max(minX, patch.x)));
  if (patch.y !== undefined) patch.y = Math.round(Math.min(maxY, Math.max(minY, patch.y)));
  if (patch.scale !== undefined || touchesContent) {
    if (current.x > maxX || current.x < minX) patch.x = Math.min(maxX, Math.max(minX, current.x));
    if (current.y > maxY || current.y < minY) patch.y = Math.min(maxY, Math.max(minY, current.y));
  }
  return patch;
}

function positionLimits(renderer) {
  if (renderer.getPositionLimits) return renderer.getPositionLimits();
  const bounds = renderer.getBounds();
  return {
    minX: 0, maxX: Math.max(0, Math.floor(settings.canvas.width - bounds.width)),
    minY: 0, maxY: Math.max(0, Math.floor(settings.canvas.height - bounds.height)),
  };
}

function edit(moduleId, patch) {
  if (!hasServerState) return;
  patch = clampPosition(moduleId, { ...patch });
  let changed = false;
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'animation') {
      for (const [subKey, subValue] of Object.entries(value)) {
        if (setOne(moduleId, `animation.${subKey}`, subValue)) changed = true;
      }
    } else if (setOne(moduleId, key, value)) {
      changed = true;
    }
  }
  if (!changed) return;
  saveError = '';
  render();
  queueFlush();
}

function queueFlush() {
  if (flushFrame) return;
  flushFrame = requestAnimationFrame(() => {
    flushFrame = 0;
    flush();
  });
}

function flush() {
  if (!ready || !socket || socket.readyState !== WebSocket.OPEN) return;
  for (const [moduleId, values] of pendingPatches) {
    if (!Object.keys(values).length) continue;
    const id = crypto.randomUUID();
    try {
      socket.send(JSON.stringify({ type: 'patch', id, patch: { modules: { [moduleId]: values } } }));
    } catch {
      ready = false;
      updateConnection('disconnected');
      return;
    }
    pendingPatches.delete(moduleId);
    sentPatches.set(id, { module: moduleId, values });
    if (sentPatches.size > 100) sentPatches.delete(sentPatches.keys().next().value);
  }
}

function saveSnapshot() {
  if (!hasServerState || !settings?.modules || !settings?.canvas) return;
  try {
    sessionStorage.setItem(SNAPSHOT_KEY, JSON.stringify({
      origin: location.origin,
      settings,
      ticket: ticketState,
      showOrder,
      activeModule,
    }));
  } catch {}
}

function loadSnapshot() {
  try {
    const raw = sessionStorage.getItem(SNAPSHOT_KEY);
    if (!raw) return false;
    const data = JSON.parse(raw);
    if (!data || data.origin !== location.origin || !data.settings?.modules || !data.settings?.canvas) return false;
    settings = data.settings;
    settings.curtain = { ...DEFAULT_CURTAIN_STATE, ...(settings.curtain ?? {}) };
    settings.modules.lyrics ??= structuredClone(FALLBACK_SETTINGS.modules.lyrics);
    settings.modules.speech ??= structuredClone(FALLBACK_SETTINGS.modules.speech);
    settings.modules.countdown ??= structuredClone(FALLBACK_SETTINGS.modules.countdown);
    settings.modules.ticker ??= structuredClone(FALLBACK_SETTINGS.modules.ticker);
    settings.modules.scoreboard ??= structuredClone(FALLBACK_SETTINGS.modules.scoreboard);
    if (data.ticket) ticketState = data.ticket;
    if (Array.isArray(data.showOrder)) showOrder = data.showOrder;
    if (MODULES[data.activeModule]) activeModule = data.activeModule;
    hasServerState = true;
    return true;
  } catch {
    return false;
  }
}

function finishHydrating() {
  document.body.classList.remove('is-hydrating');
}

function endConnectGrace() {
  clearTimeout(connectGraceTimer);
  connectGraceTimer = 0;
  if (!connectGrace) return;
  connectGrace = false;
  document.body.classList.remove('is-connect-grace');
  finishHydrating();
  if (!ready) updateConnection(connectionState);
}

let saveStatusTimer;
let saveStatusSince = 0;
function updateSaveStatus(deferred = false) {
  clearTimeout(saveStatusTimer);
  const busy = localIntent.size || hasPendingChanges() || savedRevision < revision;
  if (!deferred && ready && !saveError && !busy && saveStatusSince && performance.now() - saveStatusSince < 250) {
    saveStatusTimer = setTimeout(() => updateSaveStatus(true), 250 - (performance.now() - saveStatusSince));
    return;
  }
  const status = $('saveStatus');
  const silentBoot = !ready && connectGrace && !saveError && !localIntent.size;
  status.classList.remove('saving', 'offline', 'error', 'is-pending');
  if (silentBoot) {
    status.classList.add('is-pending');
    $('saveText').textContent = '';
    $('saveDetail').textContent = '';
  } else if (saveError) {
    status.classList.add('error');
    $('saveText').textContent = '保存失败';
    $('saveDetail').textContent = saveError;
  } else if (!ready) {
    status.classList.add('offline');
    $('saveText').textContent = localIntent.size ? '已断线 · 待同步' : '连接中…';
    $('saveDetail').textContent = '';
  } else if (localIntent.size || hasPendingChanges() || savedRevision < revision) {
    if (!saveStatusSince) saveStatusSince = performance.now();
    status.classList.add('saving');
    $('saveText').textContent = '保存中…';
    $('saveDetail').textContent = '';
  } else {
    saveStatusSince = 0;
    $('saveText').textContent = '已保存';
    $('saveDetail').textContent = '';
  }
}

function requestEmergencyClear() {
  if (!ready || socket?.readyState !== WebSocket.OPEN || pendingClearId) return;
  flush();
  if (!ready || socket.readyState !== WebSocket.OPEN) return;
  pendingClearId = crypto.randomUUID();
  socket.send(JSON.stringify({ type: 'stage:clear', id: pendingClearId }));
}

function updateConnection(state) {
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
    finishHydrating();
  }
  const silentConnecting = state === 'connecting' && connectGrace;
  $('connectionStatus').className = silentConnecting ? 'connection-status is-pending' : ('connection-status ' + state);
  $('connectionText').textContent = silentConnecting ? '' : state === 'connected' ? '已连接' : state === 'disconnected' ? '已断线' : '连接中…';
  $('previewOffline').hidden = state === 'connected' || silentConnecting;
  // 应急清屏已移到导播条（先点一次待命、再点一次执行），这里不再有顶栏按钮。
  stageControls.render(settings, ready, { connecting: silentConnecting });
  updateCurtainControls();
  updateSaveStatus();
}

function updateActiveUI() {
  const meta = MODULES[activeModule];
  $('activeModuleTag').textContent = meta.name;
  $('propertiesTitle').textContent = `${meta.name}设置`;
  $('focusTitle').textContent = `${meta.name} · 局部放大`;
  for (const button of document.querySelectorAll('[data-module-button]')) {
    const active = button.dataset.moduleButton === activeModule;
    button.classList.toggle('active', active);
    button.closest('.module-card').classList.toggle('active', active);
    if (active) button.setAttribute('aria-current', 'true');
    else button.removeAttribute('aria-current');
  }
  for (const panel of document.querySelectorAll('[data-module-panel]')) {
    panel.hidden = panel.dataset.modulePanel !== activeModule;
  }
}

function updatePositionControls(moduleId) {
  const module = settings.modules[moduleId];
  const position = MODULES[moduleId].position;
  const limits = positionLimits(previewRenderers[moduleId]);
  for (const axis of ['x', 'y']) {
    const min = limits[axis === 'x' ? 'minX' : 'minY'];
    const max = limits[axis === 'x' ? 'maxX' : 'maxY'];
    const range = $(axis === 'x' ? position.xRange : position.yRange);
    const number = $(axis === 'x' ? position.x : position.y);
    range.max = String(max);
    range.min = String(min);
    range.disabled = max === min;
    number.max = String(max);
    number.min = String(min);
    updateRange(range.id, module[axis]);
    setInput(number.id, module[axis]);
    range.nextElementSibling.firstElementChild.textContent = `${min} px · ${axis === 'x' ? '左' : '上'}`;
    $(axis === 'x' ? position.xMax : position.yMax).textContent = `${max} px · ${axis === 'x' ? '右' : '下'}`;
  }
}

function moduleIsShowing(moduleId) {
  const module = settings.modules[moduleId];
  return moduleId === 'hosts' ? hasVisibleHosts(module) : module.visible;
}

function renderControls() {
  for (const field of document.querySelectorAll('[data-school-logo]')) {
    field.hidden = settings.modules.logo.variant === 'rhythm';
  }
  for (const field of document.querySelectorAll('[data-apple-lyrics]')) {
    field.hidden = settings.modules.lyrics.lyricStyle !== 'apple';
  }
  for (const moduleId of MODULE_ORDER) {
    const module = settings.modules[moduleId];
    for (const field of MODULES[moduleId].fields) {
      if (field.kind === 'color') {
        $(field.id).style.background = module[field.key];
        setInput(field.hexId, module[field.key].toUpperCase());
        if (field.enabledBy) {
          const enabled = Boolean(module[field.enabledBy]);
          $(field.id).disabled = !enabled;
          $(field.hexId).disabled = !enabled;
          $(field.id).closest('.field').classList.toggle('is-disabled', !enabled);
        }
      } else if (field.kind === 'boolean') {
        $(field.id).checked = Boolean(module[field.key]);
      } else if (field.kind === 'select') {
        setSelectValue(field.id, module[field.key] ?? field.fallback);
      } else if (field.kind === 'percent') {
        const percent = Math.round(module[field.key] * 100);
        updateRange(field.id, percent);
        setInput(field.numberId, percent);
      } else if (field.kind === 'choice') {
        const value = module[field.key] ?? field.fallback;
        for (const button of $(field.id).querySelectorAll('button')) {
          const checked = button.dataset.value === value;
          const nextChecked = String(checked);
          if (button.getAttribute('aria-checked') !== nextChecked) button.setAttribute('aria-checked', nextChecked);
          button.tabIndex = checked ? 0 : -1;
        }
        if (field.hintId) $(field.hintId).textContent = field.options.find(({ id }) => id === value)?.hint ?? '';
      } else if (field.kind === 'opacity' || field.kind === 'weight' || field.kind === 'raw') {
        updateRange(field.id, module[field.key]);
        setInput(field.numberId, module[field.key]);
      } else {
        setInput(field.id, module[field.key] ?? '');
      }
    }
    const animation = MODULES[moduleId].animation;
    setSelectValue(animation.enter, module.animation.enter);
    setSelectValue(animation.exit, module.animation.exit);
    updateRange(animation.duration, module.animation.duration);
    setInput(animation.durationNumber, module.animation.duration);
    if (moduleId === activeModule) updatePositionControls(moduleId);
    const toggle = document.querySelector(`[data-module-visibility="${moduleId}"]`);
    const showing = moduleIsShowing(moduleId);
    const toggleLabel = `${module.visible ? '隐藏' : '显示'}${MODULES[moduleId].name}`;
    toggle.setAttribute('aria-label', toggleLabel);
    toggle.setAttribute('aria-pressed', String(module.visible));
    document.querySelector(`[data-module-button="${moduleId}"]`)?.classList.toggle('is-off', !showing);
    toggle.closest('.module-card')?.classList.toggle('is-live', showing);
  }
  layerTimers.sync(settings.modules, ready);
  const liveCount = MODULE_ORDER.filter(moduleIsShowing).length;
  rollValue($('liveCount'), `画面中 ${liveCount} / ${MODULE_ORDER.length}`);
  updateSegmentMeter($('sidebarSegMeter'), MODULE_ORDER.map((id, idx) => ({
    live: moduleIsShowing(id),
    selected: id === activeModule,
    title: `${String(idx + 1).padStart(2, '0')} ${MODULES[id].name} · ${moduleIsShowing(id) ? '画面中' : '未显示'}`,
  })));
  const active = settings.modules[activeModule];
  const moduleName = MODULES[activeModule].name;
  const showing = moduleIsShowing(activeModule);
  $('moduleVisible').setAttribute('aria-pressed', String(Boolean(active.visible)));
  $('moduleVisible').setAttribute('aria-label', `${active.visible ? '隐藏' : '显示'} ${moduleName}`);
  $('visibilityTitle').textContent = moduleName;
  $('visibilityHint').textContent = showing ? '按退场动画隐藏' :
    active.visible ? '暂无上屏内容' : '按出场动画显示';
  $('visibilityAction').textContent = active.visible ? '隐藏' : '显示';
  document.querySelector('.visibility-row').classList.toggle('is-live', showing);
  resetDots.refresh();
}

function updateSummary() {
  if (!hasServerState) {
    $('summaryTitle').textContent = '—';
    $('summaryX').textContent = '—';
    $('summaryY').textContent = '—';
    $('summaryScale').textContent = '—';
    $('visibilitySummary').textContent = '同步中';
    $('visibilitySummary').classList.add('hidden-state');
    return;
  }
  const module = settings.modules[activeModule];
  $('summaryTitle').textContent = MODULES[activeModule].summary(module);
  $('summaryX').textContent = module.x;
  $('summaryY').textContent = module.y;
  $('summaryScale').textContent = Math.round(module.scale * 100) + '%';
  const showing = moduleIsShowing(activeModule);
  $('visibilitySummary').textContent = showing ? '显示中' : module.visible ? '未显示' : '已隐藏';
  $('visibilitySummary').classList.toggle('hidden-state', !showing);
}

function updateSelection() {
  for (const moduleId of MODULE_ORDER) {
    const selected = moduleId === activeModule && (
      moduleId === 'lyrics' || moduleId === 'speech'
        ? Boolean(settings?.modules?.[moduleId]?.visible)
        : moduleIsShowing(moduleId)
    );
    previewRenderers[moduleId].element.classList.toggle('is-selected', selected);
  }
  syncTickerTransformBox();
}

function fitFocus() {
  if (!hasServerState || !focusRenderer) return;
  const stage = $('focusStage');
  const canvas = $('focusCanvas');
  const module = settings.modules[activeModule];
  focusRenderer.update({ ...module, x: 0, y: 0, visible: true, opacity: 100 }, { constrain: false });
  const bounds = focusRenderer.getBounds();
  const limits = activeModule === 'program' ? focusRenderer.getTearClearance() : { right: 0, bottom: 0 };
  const zoom = Math.max(0.01, Math.min(
    (stage.clientWidth - 64) / Math.max(bounds.width + limits.right, 1),
    (stage.clientHeight - 40) / Math.max(bounds.height + limits.bottom, 1),
  ));
  if (activeModule === 'logo') {
    // 局部放大按放大后的真实尺寸重绘，避免 1920 画布被缩放后发虚。
    focusRenderer.update({ ...module, x: 0, y: 0, visible: true, opacity: 100, scale: module.scale * zoom }, { constrain: false });
    const scaled = focusRenderer.getBounds();
    canvas.style.width = `${scaled.width}px`;
    canvas.style.height = `${scaled.height}px`;
    canvas.style.transform = 'none';
    canvas.style.left = `${Math.max(0, (stage.clientWidth - scaled.width) / 2)}px`;
    canvas.style.top = `${Math.max(0, (stage.clientHeight - scaled.height) / 2)}px`;
  } else {
    canvas.style.width = `${bounds.width}px`;
    canvas.style.height = `${bounds.height}px`;
    canvas.style.transform = `scale(${zoom})`;
    canvas.style.left = `${Math.max(0, (stage.clientWidth - (bounds.width + limits.right) * zoom) / 2)}px`;
    canvas.style.top = `${Math.max(0, (stage.clientHeight - (bounds.height + limits.bottom) * zoom) / 2)}px`;
  }
  $('focusScale').textContent = `${Math.round(zoom * 100)}% 查看`;
}

function rebuildFocus() {
  focusRenderer?.dispose?.();
  focusRenderer = null;
  $('focusCanvas').replaceChildren();
  if (!hasServerState) {
    $('focusScale').textContent = '同步中';
    return;
  }
  focusRenderer = MODULES[activeModule].create($('focusCanvas'), { sample: ['lyrics', 'speech', 'ticker', 'scoreboard'].includes(activeModule) });
  focusRenderer.updateTicket?.(ticketState);
  focusRenderer.updateLyrics?.(lyricsClock);
  if (speechState) focusRenderer.updateSpeech?.(speechState);
  fitFocus();
}

let countdownStealthTimer = 0;

function applyStealthQuickAdd(mins) {
  if (!ready) return;
  const res = computeStealthDelayPatch(settings.modules.countdown, mins);
  if (!res.ok) {
    toast(res.reason);
    return;
  }
  edit('countdown', res.patch);
  flush();
  updateCountdownStealthUI();
  const note = res.clamped
    ? `已达防穿帮最慢上限（0.55×）· 屏幕不变，真实剩 ${formatClockMMSS(res.realMs)}`
    : `已暗延 +${mins} 分（屏幕数字不回跳 · 真实剩 ${formatClockMMSS(res.realMs)}）`;
  toast(note);
}

function applyStealthCommitExtra(extraSec) {
  if (!ready) return;
  const res = computeStealthExtraPatch(settings.modules.countdown, extraSec);
  if (!res.ok) {
    if (res.reason) toast(res.reason);
    updateCountdownStealthUI();
    return;
  }
  edit('countdown', res.patch);
  flush();
  updateCountdownStealthUI();
  if (res.resumed) {
    toast(`已平滑恢复常速（当前剩 ${formatClockMMSS(res.displayMs)}，零跳秒）`);
  } else {
    toast(`已微调暗延 +${formatClockMMSS(res.extraMs)}（真实剩 ${formatClockMMSS(res.realMs)}）`);
  }
}

const countdownStealthSlider = bindStealthSlider({
  box: $('countdownStealthBox'),
  range: $('countdownStealthRange'),
  bubble: $('countdownStealthBubble'),
  extraLabel: $('countdownStealthExtra'),
  maxLabel: $('countdownStealthMax'),
  buttons: [...document.querySelectorAll('[data-cd-stealth]')],
  getCountdown: () => settings?.modules?.countdown,
  isReady: () => ready,
  onQuickAdd: applyStealthQuickAdd,
  onCommitExtra: applyStealthCommitExtra,
});

function updateCountdownStealthUI() {
  clearTimeout(countdownStealthTimer);
  countdownStealthTimer = 0;
  const box = $('countdownStealthBox');
  const statusEl = $('countdownStealthStatus');
  const resumeBtn = $('countdownResumeNormal');
  if (!box || !statusEl) return;
  const cd = settings?.modules?.countdown;
  const st = computeCountdownState(cd);
  const canDelay = Boolean(ready && st.hasTarget && st.displayMs > 1000);
  for (const btn of box.querySelectorAll('[data-cd-stealth]')) {
    btn.disabled = !canDelay;
  }
  box.dataset.stretched = String(st.isStretched);
  if (resumeBtn) {
    resumeBtn.hidden = !st.isStretched;
    resumeBtn.disabled = !ready || !st.isStretched;
  }
  countdownStealthSlider.sync();
  if (!st.hasTarget) {
    statusEl.textContent = '设好目标时间后，可随时点按或拖动滑块偷偷放慢倒计时。';
  } else if (st.finished) {
    statusEl.textContent = '倒计时已归零（00:00）。重新设定未来时间后可继续暗延。';
  } else if (st.isStretched) {
    const secPerTick = (1 / st.pace).toFixed(2);
    const hitFloor = st.pace <= MIN_STEALTH_PACE + 0.002 ? ' · 已达防穿帮缓速上限' : '';
    statusEl.textContent = `暗延中 · 屏幕剩 ${formatClockMMSS(st.displayMs)} / 真实剩 ${formatClockMMSS(st.realMs)}（约 ${secPerTick}s/跳${hitFloor}）`;
  } else {
    statusEl.textContent = `常速运行 · 当前剩 ${formatClockMMSS(st.displayMs)}，点按上方按钮或拖动滑块即可隐蔽暗延`;
  }
  if (activeModule === 'countdown' && st.hasTarget && !st.finished) {
    countdownStealthTimer = setTimeout(updateCountdownStealthUI, 500);
  }
}

$('countdownResumeNormal')?.addEventListener('click', () => {
  if (!ready) return;
  const res = computeResumeNormalPatch(settings.modules.countdown);
  if (!res.ok) return;
  edit('countdown', res.patch);
  flush();
  updateCountdownStealthUI();
  toast(`已平滑恢复常速（当前剩 ${formatClockMMSS(res.displayMs)}，零跳秒）`);
});

$('countdownTarget')?.addEventListener('input', () => {
  if (settings?.modules?.countdown?.stretch) {
    edit('countdown', { stretch: null });
  }
});

const CURTAIN_PRESETS = Object.freeze({
  opening: {
    label: '2027 元旦',
    wingLeft: '烟雨长洲',
    wingRight: '岁启新章',
    subtitle: '中山市烟洲中学',
    title: '元旦联欢晚会',
    year: '2027',
    seal: '烟洲',
  },
  motto: {
    label: '校训礼制',
    wingLeft: '厚德博学',
    wingRight: '求是创新',
    subtitle: '中山市烟洲中学',
    title: '元旦联欢晚会',
    year: '2027',
    seal: '烟洲',
  },
  intermission: {
    label: '中场休息',
    wingLeft: '雅韵暂歇',
    wingRight: '精彩续章',
    subtitle: '中山市烟洲中学广播电视总台',
    title: '中场休息',
    year: '2027',
    seal: '直播',
  },
  closing: {
    label: '圆满落幕',
    wingLeft: '星河长明',
    wingRight: '明年再会',
    subtitle: '中山市烟洲中学',
    title: '圆满落幕',
    year: '2027',
    seal: '烟洲',
  },
});
const BLACK_CURTAIN_PRESETS = Object.freeze({
  signal: { label: '信号调试', title: '直播信号调试中', subtitle: '现场正在快速处理，稍候恢复播出 · 中山市烟洲中学' },
  pause: { label: '画面暂断', title: '画面暂时中断 · 请稍候', subtitle: '导播台正在切回现场画面 · 感谢耐心等待' },
  adjust: { label: '现场调整', title: '现场临时调整 · 稍候继续', subtitle: '中山市烟洲中学 · 校园直播' },
});

let curtainPopTab = 'crimson';
let countdownSubTab = 'stage';
let curtainCdTimer = 0;

function getCurtainState() {
  const raw = settings?.curtain ?? {};
  return {
    ...DEFAULT_CURTAIN_STATE,
    ...raw,
    mode: normalizeCurtainMode(raw.mode),
    showCountdown: Boolean(raw.showCountdown),
    blackShowText: raw.blackShowText !== false,
    countdown: {
      ...DEFAULT_CURTAIN_COUNTDOWN_STATE,
      ...(raw.countdown ?? {}),
    },
  };
}

function sendCurtainPatch(partial, { announce = false, toastText = '' } = {}) {
  if (!ready || !socket || socket.readyState !== WebSocket.OPEN) return;
  const cur = getCurtainState();
  const next = {
    ...cur,
    ...partial,
    countdown: partial.countdown ? { ...cur.countdown, ...partial.countdown } : cur.countdown,
  };
  next.mode = normalizeCurtainMode(next.mode);
  next.showCountdown = Boolean(next.showCountdown);
  next.blackShowText = next.blackShowText !== false;
  settings.curtain = next;
  previewCurtain.update(next);
  updateCurtainControls();
  updateCurtainCountdownUI();
  saveSnapshot();
  socket.send(JSON.stringify({ type: 'patch', id: crypto.randomUUID(), patch: { curtain: partial } }));
  if (toastText) {
    toast(toastText);
  } else if (announce) {
    const gateState = curtainToGateState(next);
    const label = gateState === 'crimson-cd'
      ? '已合拢朱红剧场绒幕 · 显示独立幕布倒计时'
      : gateState === 'crimson'
        ? '已合拢朱红剧场绒幕（覆盖全屏）'
        : gateState === 'black'
          ? '已切入纯黑紧急事故遮幕'
          : '已撤除顶层幕布';
    toast(label);
  }
}

const curtainSlider = bindCurtainSlider({
  root: $('curtainSlider'),
  thumb: $('curtainThumb'),
  buttons: [...document.querySelectorAll('#curtainSlider [data-curtain-state]')],
  slideOnly: true,
  onSelect: (patch) => sendCurtainPatch(patch, { announce: true }),
  onOpenCopy: () => setCurtainPopoverOpen(true, { fromSlider: true }),
  onCloseCopy: () => setCurtainPopoverOpen(false, { fromSlider: true }),
});

function setCurtainPopTab(tab) {
  curtainPopTab = tab === 'black' ? 'black' : 'crimson';
  for (const btn of document.querySelectorAll('#curtainPopTabs [data-curtain-tab]')) {
    const active = btn.dataset.curtainTab === curtainPopTab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  }
  for (const pane of document.querySelectorAll('#curtainPopover [data-curtain-pane]')) {
    pane.hidden = pane.dataset.curtainPane !== curtainPopTab;
  }
}

let curtainPopCloseTimer = 0;
function setCurtainPopoverOpen(open, { fromSlider = false } = {}) {
  const pop = $('curtainPopover');
  const copyStop = document.querySelector('#curtainSlider [data-curtain-state="off-copy"]');
  if (!pop) return;
  clearTimeout(curtainPopCloseTimer);
  curtainPopCloseTimer = 0;
  if (open) {
    const mode = getCurtainState().mode;
    if (mode === 'black') setCurtainPopTab('black');
    else if (mode === 'crimson') setCurtainPopTab('crimson');
    pop.classList.remove('is-closing');
    pop.hidden = false;
    copyStop?.setAttribute('aria-expanded', 'true');
    if (!fromSlider) curtainSlider.setCopyOpen(true, { animate: true });
    return;
  }
  copyStop?.setAttribute('aria-expanded', 'false');
  if (!fromSlider) curtainSlider.setCopyOpen(false, { animate: true });
  if (pop.hidden) return;
  const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  if (reduced) {
    pop.hidden = true;
    pop.classList.remove('is-closing');
    return;
  }
  pop.classList.add('is-closing');
  curtainPopCloseTimer = setTimeout(() => {
    curtainPopCloseTimer = 0;
    pop.hidden = true;
    pop.classList.remove('is-closing');
  }, 170);
}

function setCountdownSubTab(tab) {
  countdownSubTab = tab === 'curtain' ? 'curtain' : 'stage';
  for (const btn of document.querySelectorAll('#countdownSubTabs [data-cd-tab]')) {
    const active = btn.dataset.cdTab === countdownSubTab;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  }
  for (const pane of document.querySelectorAll('[data-module-panel="countdown"] [data-cd-pane]')) {
    pane.hidden = pane.dataset.cdPane !== countdownSubTab;
  }
  if (countdownSubTab === 'curtain') updateCurtainCountdownUI();
  else updateCountdownStealthUI();
}

function applyCurtainCdQuickAdd(mins) {
  if (!ready) return;
  const res = computeStealthDelayPatch(getCurtainState().countdown, mins);
  if (!res.ok) {
    toast(res.reason);
    return;
  }
  sendCurtainPatch(
    { countdown: res.patch },
    {
      toastText: res.clamped
        ? `幕布倒计时已达最慢上限（0.55×）· 真实剩 ${formatClockMMSS(res.realMs)}`
        : `幕布倒计时已暗延 +${mins} 分（屏幕不回跳 · 真实剩 ${formatClockMMSS(res.realMs)}）`,
    },
  );
}

function applyCurtainCdCommitExtra(extraSec) {
  if (!ready) return;
  const res = computeStealthExtraPatch(getCurtainState().countdown, extraSec);
  if (!res.ok) {
    if (res.reason) toast(res.reason);
    updateCurtainCountdownUI();
    return;
  }
  sendCurtainPatch(
    { countdown: res.patch },
    {
      toastText: res.resumed
        ? `幕布倒计时已平滑恢复常速（剩 ${formatClockMMSS(res.displayMs)}，零跳秒）`
        : `幕布倒计时已微调暗延 +${formatClockMMSS(res.extraMs)}（真实剩 ${formatClockMMSS(res.realMs)}）`,
    },
  );
}

const curtainCdStealthSlider = bindStealthSlider({
  box: $('curtainCdStealthBox'),
  range: $('curtainCdStealthRange'),
  bubble: $('curtainCdStealthBubble'),
  extraLabel: $('curtainCdStealthExtra'),
  maxLabel: $('curtainCdStealthMax'),
  buttons: [...document.querySelectorAll('[data-curtain-cd-stealth]')],
  getCountdown: () => getCurtainState().countdown,
  isReady: () => ready,
  onQuickAdd: applyCurtainCdQuickAdd,
  onCommitExtra: applyCurtainCdCommitExtra,
});

function updateCurtainCountdownUI() {
  clearTimeout(curtainCdTimer);
  curtainCdTimer = 0;
  const c = getCurtainState();
  const cd = c.countdown;
  const st = computeCountdownState(cd);
  const liveOnCurtain = c.mode === 'crimson' && c.showCountdown;

  const banner = $('curtainCdBanner');
  if (banner) banner.dataset.live = String(liveOnCurtain);
  const hint = $('curtainCdBannerHint');
  if (hint) {
    hint.textContent = liveOnCurtain
      ? '正在朱红幕正中下方显示（仅由顶栏换挡门控显隐）'
      : '顶栏滑块切至朱红后向上拨进「计时」即可显示';
  }
  const clockEl = $('curtainCdLiveClock');
  if (clockEl) {
    clockEl.textContent = st.hasTarget ? formatClockMMSS(st.displayMs) : '--:--';
  }

  const labelEl = $('curtainCdLabel');
  const targetEl = $('curtainCdTarget');
  if (labelEl) {
    setInput('curtainCdLabel', cd.label);
    labelEl.disabled = !ready;
  }
  if (targetEl) {
    setInput('curtainCdTarget', cd.target);
    targetEl.disabled = !ready;
  }
  for (const btn of document.querySelectorAll('[data-curtain-cd-quick]')) {
    btn.disabled = !ready;
  }

  const box = $('curtainCdStealthBox');
  const statusEl = $('curtainCdStealthStatus');
  const resumeBtn = $('curtainCdResumeNormal');
  if (!box || !statusEl) return;
  const canDelay = Boolean(ready && st.hasTarget && st.displayMs > 1000);
  for (const btn of box.querySelectorAll('[data-curtain-cd-stealth]')) {
    btn.disabled = !canDelay;
  }
  box.dataset.stretched = String(st.isStretched);
  if (resumeBtn) {
    resumeBtn.hidden = !st.isStretched;
    resumeBtn.disabled = !ready || !st.isStretched;
  }
  curtainCdStealthSlider.sync();
  if (!st.hasTarget) {
    statusEl.textContent = '设好幕布倒计时目标时间后，可随时点按或拖动滑块偷偷放慢。';
  } else if (st.finished) {
    statusEl.textContent = '幕布倒计时已归零（00:00）。重新设定未来时间后可继续暗延。';
  } else if (st.isStretched) {
    const secPerTick = (1 / st.pace).toFixed(2);
    const hitFloor = st.pace <= MIN_STEALTH_PACE + 0.002 ? ' · 已达防穿帮缓速上限' : '';
    statusEl.textContent = `暗延中 · 屏幕剩 ${formatClockMMSS(st.displayMs)} / 真实剩 ${formatClockMMSS(st.realMs)}（约 ${secPerTick}s/跳${hitFloor}）`;
  } else {
    statusEl.textContent = `常速运行 · 当前剩 ${formatClockMMSS(st.displayMs)}，点按上方按钮或拖动滑块即可隐蔽暗延`;
  }
  if (activeModule === 'countdown' && countdownSubTab === 'curtain' && st.hasTarget && !st.finished) {
    curtainCdTimer = setTimeout(updateCurtainCountdownUI, 500);
  }
}

function updateCurtainControls({ immediate = false } = {}) {
  const c = getCurtainState();
  const gateState = curtainToGateState(c);
  curtainSlider.setDisabled(!ready);
  curtainSlider.sync(c, { immediate });
  const ctl = $('curtainControl');
  if (ctl) {
    ctl.dataset.mode = c.mode;
    ctl.dataset.state = gateState;
  }
  const badge = $('curtainStateBadge');
  if (badge) {
    badge.textContent = gateState === 'crimson-cd'
      ? '朱红 + 计时中'
      : c.mode === 'crimson'
        ? '朱红合幕中'
        : c.mode === 'black'
          ? '黑幕应急中'
          : '未遮盖';
  }
  const fields = [
    ['curtainTitle', c.title],
    ['curtainSubtitle', c.subtitle],
    ['curtainWingLeft', c.wingLeft],
    ['curtainWingRight', c.wingRight],
    ['curtainYear', c.year],
    ['curtainSeal', c.seal],
    ['curtainBlackTitle', c.blackTitle],
    ['curtainBlackSubtitle', c.blackSubtitle],
  ];
  for (const [id, val] of fields) {
    const el = $(id);
    if (el) {
      setInput(id, val);
      el.disabled = !ready;
    }
  }
  const markEl = $('curtainShowMark');
  if (markEl) {
    markEl.checked = Boolean(c.showMark);
    markEl.disabled = !ready;
  }
  const blackShowEl = $('curtainBlackShowText');
  if (blackShowEl) {
    blackShowEl.checked = Boolean(c.blackShowText);
    blackShowEl.disabled = !ready;
  }
  for (const chip of document.querySelectorAll('[data-curtain-preset]')) {
    const preset = CURTAIN_PRESETS[chip.dataset.curtainPreset];
    chip.disabled = !ready;
    chip.classList.toggle('is-matched', Boolean(
      preset
      && preset.title === c.title
      && preset.subtitle === c.subtitle
      && preset.wingLeft === c.wingLeft
      && preset.wingRight === c.wingRight,
    ));
  }
  for (const chip of document.querySelectorAll('[data-black-preset]')) {
    const preset = BLACK_CURTAIN_PRESETS[chip.dataset.blackPreset];
    chip.disabled = !ready;
    chip.classList.toggle('is-matched', Boolean(preset && preset.title === c.blackTitle && preset.subtitle === c.blackSubtitle));
  }
}

$('curtainPopoverClose')?.addEventListener('click', () => setCurtainPopoverOpen(false));
document.addEventListener('pointerdown', (event) => {
  const pop = $('curtainPopover');
  const ctl = $('curtainControl');
  if (pop && !pop.hidden && ctl && !ctl.contains(event.target)) setCurtainPopoverOpen(false);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && $('curtainPopover') && !$('curtainPopover').hidden) {
    setCurtainPopoverOpen(false);
  }
});

for (const btn of document.querySelectorAll('#curtainPopTabs [data-curtain-tab]')) {
  btn.addEventListener('click', () => setCurtainPopTab(btn.dataset.curtainTab));
}
for (const btn of document.querySelectorAll('#countdownSubTabs [data-cd-tab]')) {
  btn.addEventListener('click', () => setCountdownSubTab(btn.dataset.cdTab));
}
$('curtainOpenCdSettings')?.addEventListener('click', () => {
  setCurtainPopoverOpen(false);
  selectModule('countdown');
  setCountdownSubTab('curtain');
});

for (const chip of document.querySelectorAll('[data-curtain-preset]')) {
  chip.addEventListener('click', () => {
    const preset = CURTAIN_PRESETS[chip.dataset.curtainPreset];
    if (!preset || !ready) return;
    for (const clear of curtainTextClearers) clear();
    sendCurtainPatch({
      title: preset.title,
      subtitle: preset.subtitle,
      wingLeft: preset.wingLeft,
      wingRight: preset.wingRight,
      year: preset.year,
      seal: preset.seal,
    }, { toastText: `已填入朱红礼幕「${preset.label}」文案，可随时自由微调` });
  });
}
for (const chip of document.querySelectorAll('[data-black-preset]')) {
  chip.addEventListener('click', () => {
    const preset = BLACK_CURTAIN_PRESETS[chip.dataset.blackPreset];
    if (!preset || !ready) return;
    for (const clear of curtainTextClearers) clear();
    sendCurtainPatch({ blackTitle: preset.title, blackSubtitle: preset.subtitle, blackShowText: true }, { toastText: `已填入黑幕「${preset.label}」应急文案` });
  });
}

function bindCurtainTextInput(id, key) {
  const el = $(id);
  if (!el) return;
  let timer = 0;
  const clear = () => {
    clearTimeout(timer);
    timer = 0;
  };
  curtainTextClearers.push(clear);
  const push = () => {
    clear();
    sendCurtainPatch({ [key]: el.value });
  };
  el.addEventListener('input', () => {
    settings.curtain = { ...getCurtainState(), [key]: el.value };
    previewCurtain.update(settings.curtain);
    clear();
    timer = setTimeout(push, 140);
  });
  el.addEventListener('change', push);
}
bindCurtainTextInput('curtainTitle', 'title');
bindCurtainTextInput('curtainSubtitle', 'subtitle');
bindCurtainTextInput('curtainWingLeft', 'wingLeft');
bindCurtainTextInput('curtainWingRight', 'wingRight');
bindCurtainTextInput('curtainYear', 'year');
bindCurtainTextInput('curtainSeal', 'seal');
bindCurtainTextInput('curtainBlackTitle', 'blackTitle');
bindCurtainTextInput('curtainBlackSubtitle', 'blackSubtitle');
$('curtainShowMark')?.addEventListener('change', (event) => {
  sendCurtainPatch({ showMark: event.target.checked });
});
$('curtainBlackShowText')?.addEventListener('change', (event) => {
  sendCurtainPatch({ blackShowText: event.target.checked });
});

// 独立幕布倒计时表单绑定（位于 07 倒计时面板第二页）
let curtainCdLabelTimer = 0;
$('curtainCdLabel')?.addEventListener('input', (event) => {
  const value = event.target.value;
  settings.curtain = { ...getCurtainState(), countdown: { ...getCurtainState().countdown, label: value } };
  previewCurtain.update(settings.curtain);
  clearTimeout(curtainCdLabelTimer);
  curtainCdLabelTimer = setTimeout(() => {
    curtainCdLabelTimer = 0;
    sendCurtainPatch({ countdown: { label: value } });
  }, 140);
});
$('curtainCdLabel')?.addEventListener('change', (event) => {
  clearTimeout(curtainCdLabelTimer);
  curtainCdLabelTimer = 0;
  sendCurtainPatch({ countdown: { label: event.target.value } });
});
$('curtainCdTarget')?.addEventListener('input', (event) => {
  sendCurtainPatch({ countdown: { target: event.target.value, stretch: null } });
});
$('curtainCdTarget')?.addEventListener('change', (event) => {
  sendCurtainPatch({ countdown: { target: event.target.value, stretch: null } });
});
for (const btn of document.querySelectorAll('[data-curtain-cd-quick]')) {
  btn.addEventListener('click', () => {
    const mins = Number(btn.dataset.curtainCdQuick);
    if (!ready || !Number.isFinite(mins) || mins <= 0) return;
    const target = formatLocalDateTime(serverNow() + mins * 60_000);
    sendCurtainPatch({ countdown: { target, stretch: null } }, { toastText: `已设定幕布倒计时 ${mins} 分钟` });
  });
}
$('curtainCdResumeNormal')?.addEventListener('click', () => {
  if (!ready) return;
  const res = computeResumeNormalPatch(getCurtainState().countdown);
  if (!res.ok) return;
  sendCurtainPatch({ countdown: res.patch }, { toastText: `幕布倒计时已平滑恢复常速（剩 ${formatClockMMSS(res.displayMs)}，零跳秒）` });
});

function render() {
  updateActiveUI();
  updateSaveStatus();
  if (!hasServerState) {
    renderTicketControl();
    updateSummary();
    updateCurtainControls({ immediate: true });
    updateCurtainCountdownUI();
    $('speech-clear').disabled = !ready;
    liveDeck.update({ connected: ready, settings: null, stage: { ticket: ticketState }, lyricClock: lyricsClock, speechState });
    sidebarRack.update({ connected: ready, settings: null, lyricClock: lyricsClock, speechState, sharedAsr });
    captionFloatDock.update({ connected: ready, settings: null });
    return;
  }
  stageControls.render(settings, ready, { connecting: !ready && connectGrace });
  tickerControls.render(settings);
  scoreboardControls.render(settings, ready);
  renderTicketControl();
  speechAsr.update(sharedAsr, ready);
  $('speech-clear').disabled = !ready;
  updateCountdownStealthUI();
  for (const moduleId of MODULE_ORDER) previewRenderers[moduleId].update(settings.modules[moduleId]);
  const curtainState = getCurtainState();
  previewCurtain.update(curtainState, { immediate: !curtainHydrated });
  updateCurtainControls({ immediate: !curtainHydrated });
  updateCurtainCountdownUI();
  curtainHydrated = true;
  renderControls();
  updateSummary();
  updateSelection();
  fitFocus();
  $('autoAvoidToggle').checked = settings.layout?.autoAvoid !== false;
  avoidance.schedule();
  requestAnimationFrame(() => syncTickerTransformBox());
  liveDeck.update({ connected: ready, settings, stage: { ticket: ticketState }, lyricClock: lyricsClock, speechState });
  sidebarRack.update({ connected: ready, settings, lyricClock: lyricsClock, speechState, sharedAsr });
  captionFloatDock.update({ connected: ready, settings });
}

function selectModule(moduleId) {
  if (!MODULES[moduleId] || moduleId === activeModule) return;
  activeModule = moduleId;
  document.body.dataset.module = moduleId;
  closePicker();
  rebuildFocus();
  render();
  saveSnapshot();
}

function applyTicket(next, animate = false) {
  ticketState = next;
  previewRenderers.program.updateTicket(next, { animate });
  focusRenderer?.updateTicket?.(next, { animate });
}

function renderTicketControl() {
  const active = activeModule === 'program';
  const program = settings.modules.program;
  const hint = $('programTearHint');
  const torn = program.visible && Number.isFinite(ticketState?.tornAt);
  const supportsAutoHide = typeof program.autoHideAfterTear === 'boolean';
  $('programTicketControls').hidden = !active;
  $('programAutoHideAfterTear').disabled = !ready || !supportsAutoHide;
  programTear.disabled = !ready || !ticketState || Boolean(pendingTicketId) ||
    !program.visible || !(program.current || program.next);
  programTear.textContent = torn ? '恢复票根' : '撕开票根';
  hint.textContent = !ready ? '等待连接…' : !ticketState ? '请更新并重启服务。' :
    !program.visible ? '先显示节目单，再撕票。' :
    torn ? (program.autoHideAfterTear ? '动画结束后隐藏，恢复可取消。' : '票根已撕开，可恢复。') :
    program.autoHideAfterTear ? '撕票动画结束后隐藏。' :
    supportsAutoHide ? '撕票与恢复同步到 OBS。' : '重启服务后可启用自动隐藏。';
}

function applyServerState(message) {
  if (message.serverNow !== undefined) syncFromServerTime(message.serverNow);
  if (!message.settings?.modules || !message.settings?.canvas) return;
  const firstState = !hasServerState;
  hasServerState = true;
  settings = structuredClone(message.settings);
  settings.curtain = { ...DEFAULT_CURTAIN_STATE, ...(settings.curtain ?? {}) };
  for (const moduleId of message.cleared ?? []) {
    layerTimers.cancel(moduleId);
    localIntent.delete(`${moduleId}.visible`);
    const queued = pendingPatches.get(moduleId);
    if (queued) delete queued.visible;
    previewRenderers[moduleId].update({ ...settings.modules[moduleId], immediate: true });
  }
  if (pendingClearId && message.id === pendingClearId) {
    pendingClearId = undefined;
    toast('已撤下节目卡、人名条和字幕');
  }
  if (Array.isArray(message.stage?.showOrder)) showOrder = message.stage.showOrder;
  applyTicket(message.stage?.ticket);
  settings.modules.lyrics ??= structuredClone(FALLBACK_SETTINGS.modules.lyrics);
  settings.modules.speech ??= structuredClone(FALLBACK_SETTINGS.modules.speech);
  settings.modules.countdown ??= structuredClone(FALLBACK_SETTINGS.modules.countdown);
  settings.modules.ticker ??= structuredClone(FALLBACK_SETTINGS.modules.ticker);
  settings.modules.scoreboard ??= structuredClone(FALLBACK_SETTINGS.modules.scoreboard);
  // 服务端已确认本次 patch：立即释放对应 localIntent（即使服务端做了去空格、颜色大写、取整等归一化），避免 PGM 与 OBS 永久漂移
  const ack = message.id ? sentPatches.get(message.id) : null;
  if (ack) {
    sentPatches.delete(message.id);
    const pendingForModule = pendingPatches.get(ack.module);
    for (const [key, value] of Object.entries(ack.values)) {
      if (key === 'animation') {
        for (const [subKey, subValue] of Object.entries(value)) {
          const path = `${ack.module}.animation.${subKey}`;
          if ((!pendingForModule?.animation || !Object.hasOwn(pendingForModule.animation, subKey)) &&
              sameValue(localIntent.get(path)?.value, subValue)) {
            localIntent.delete(path);
          }
        }
      } else {
        const path = `${ack.module}.${key}`;
        if ((!pendingForModule || !Object.hasOwn(pendingForModule, key)) &&
            sameValue(localIntent.get(path)?.value, value)) {
          localIntent.delete(path);
        }
      }
    }
  }
  for (const [path, intent] of localIntent) {
    if (sameValue(readValue(intent.module, intent.key), intent.value)) localIntent.delete(path);
    else writeValue(intent.module, intent.key, intent.value);
  }
  stageControls.applyOptimistic(settings);
  revision = message.revision ?? revision;
  savedRevision = message.savedRevision ?? savedRevision;
  ready = true;
  reconnectDelay = 700;
  saveError = '';
  updateConnection('connected');
  liveDeck.update({ connected: ready, settings, stage: { ticket: ticketState }, lyricClock: lyricsClock, speechState });
  sidebarRack.update({ connected: ready, settings, fromServer: true, ackId: message.id, lyricClock: lyricsClock, speechState, sharedAsr });
  captionFloatDock.update({ connected: ready, settings });
  // 拖动中收到的回执只更新数据，松手后统一重绘；首次同步立即首帧渲染，避免空白延迟与旧占位闪烁。
  saveSnapshot();
  if (drag?.moved || tickerResize) return;
  if (firstState || !focusRenderer) {
    rebuildFocus();
    render();
    finishHydrating();
  } else {
    scheduleRender();
    finishHydrating();
  }
  edit('hosts', { x: settings.modules.hosts.x, y: settings.modules.hosts.y });
  queueFlush();
}

const SKIP_NOTICE_KEY = 'yanzhou.skipNoticeDismissed';
function renderSkipNotice(skipped) {
  const box = document.getElementById('skip-notice');
  if (!box) return;
  let dismissed = '';
  try { dismissed = sessionStorage.getItem(SKIP_NOTICE_KEY) || ''; } catch {}
  box.hidden = !skipped || dismissed === skipped.id;
  if (!skipped) return;
  document.getElementById('skip-notice-text').textContent = skipped.message;
  document.getElementById('skip-notice-close').onclick = () => {
    try { sessionStorage.setItem(SKIP_NOTICE_KEY, skipped.id); } catch {}
    box.hidden = true;
  };
}

function renderLyricsPlaylist({ songs, activeId, skipped }) {
  const activeSong = songs.find((song) => song.id === activeId);
  const list = $('lyricsPlaylist');
  const focused = list.contains(document.activeElement) ? document.activeElement.dataset : undefined;
  let focusTarget;
  list.replaceChildren(...songs.map((song, index) => {
    const item = document.createElement('li');
    if (song.id === activeId) item.setAttribute('aria-current', 'true');
    const name = document.createElement('span');
    name.textContent = `${song.title}${song.artist ? ` · ${song.artist}` : ''}`;
    item.append(name);
    for (const direction of [-1, 1]) {
      const button = document.createElement('button');
      const label = direction < 0 ? '上移' : '下移';
      button.type = 'button';
      button.textContent = direction < 0 ? '↑' : '↓';
      button.setAttribute('aria-label', `${label}《${song.title}》`);
      button.dataset.songId = song.id;
      button.dataset.direction = direction;
      button.disabled = !songs[index + direction];
      button.onclick = () => {
        if (!ready || socket.readyState !== WebSocket.OPEN) return;
        socket.send(JSON.stringify({
          type: 'lyrics:move-song',
          id: `playlist-${++playlistRequest}`,
          payload: { id: song.id, direction },
        }));
      };
      if (focused?.songId === song.id && !button.disabled &&
          (!focusTarget || Number(focused.direction) === direction)) focusTarget = button;
      item.append(button);
    }
    return item;
  }));
  if (!songs.length) {
    const empty = document.createElement('li');
    empty.textContent = '曲库为空';
    list.append(empty);
  }
  focusTarget?.focus({ preventScroll: true });
}

function updateLyricsProgress() {
  clearTimeout(lyricsProgressTimer);
  const transport = lyricsClock.state?.transport;
  const end = transport?.end ?? 0;
  const position = lyricsClock.position();
  $('lyricsProgress').max = end || 1;
  $('lyricsProgress').value = position;
  $('lyricsProgressTime').value = end ? `${timecode(position).slice(0, -4)} / ${timecode(end).slice(0, -4)}` : '—';
  if (ready && transport?.playing && position < end) lyricsProgressTimer = setTimeout(updateLyricsProgress, 200);
}

function connect() {
  clearTimeout(reconnectTimer);
  stopClockSync();
  updateConnection('connecting');
  socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws?role=control');
  socket.addEventListener('open', () => {
    stopClockSync = startClockSync((payload) => {
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(payload));
    });
    brandCenter?.syncConnection();
    brandCenter?.refreshDiagnostics();
  });
  socket.addEventListener('message', (event) => {
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.type === 'time:sync') {
      handleTimeSyncPong(message);
    } else if (message.type === 'state') {
      applyServerState(message);
    } else if (message.type === 'program:ticket') {
      if (message.id === pendingTicketId) pendingTicketId = undefined;
      applyTicket(message.ticket, true);
      renderTicketControl();
      liveDeck.update({ stage: { ticket: ticketState } });
    } else if (message.type === 'program:lyric-cue') {
      if (message.status === 'prompt') {
        lyricCuePrompt.show(message);
      } else if (message.status === 'dismissed') {
        lyricCuePrompt.dismiss();
      } else if (message.status === 'missing') {
        lyricCuePrompt.dismiss();
        toast(`《${message.programTitle}》关联的歌词不在曲库中`);
      } else if (message.status === 'loaded') {
        lyricCuePrompt.dismiss();
        toast(`已为《${message.programTitle}》预载歌词《${message.songTitle}》（00:00 待命）`);
      } else if (message.status === 'playing') {
        toast(`歌词播放中未打断，可手动载入《${message.songTitle}》`);
      } else if (message.status === 'error') {
        toast(`《${message.programTitle}》自动预载歌词失败：${message.message || '请检查歌词文件'}`);
      }
    } else if (message.type === 'lyrics:state') {
      lyricsClock.apply(message);
      previewRenderers.lyrics.updateLyrics(lyricsClock);
      focusRenderer?.updateLyrics?.(lyricsClock);
      updateLyricsProgress();
      liveDeck.update({ lyricClock: lyricsClock });
      sidebarRack.update({ lyricClock: lyricsClock });
      revision = message.revision ?? revision;
      if (message.savedRevision !== undefined) savedRevision = Math.max(savedRevision, message.savedRevision);
      updateSaveStatus();
    } else if (message.type === 'lyrics:songs') {
      if (message.activeId && lyricCuePrompt.getCurrent()?.songId === message.activeId) {
        lyricCuePrompt.dismiss();
      }
      renderLyricsPlaylist(message);
      renderSkipNotice(message.skipped);
      stageControls.setSongs(message.songs);
    } else if (message.type === 'speech:state') {
      speechState = message;
      previewRenderers.speech.updateSpeech(message);
      focusRenderer?.updateSpeech?.(message);
      $('speech-caption-status').textContent = !message.text ? '字幕待推送' :
        message.partial ? '临时识别 · 随语音更新' : '已确认 · 保留到清屏';
      liveDeck.update({ speechState });
      sidebarRack.update({ speechState });
      avoidance.schedule();
    } else if (message.type === 'lyrics:asr') {
      sharedAsr = message;
      speechAsr.update(message, ready);
      sidebarRack.update({ sharedAsr });
    } else if (message.type === 'asr:config') {
      speechAsr.configResult(message);
    } else if (message.type === 'management:result') {
      stageControls.result(message);
    } else if (message.type === 'settings:result') {
      if (message.ok) {
        localIntent.clear();
        pendingPatches.clear();
      }
      brandCenter?.handleResult(message);
    } else if (message.type === 'saved') {
      savedRevision = Math.max(savedRevision, message.revision ?? 0);
      saveError = '';
      updateSaveStatus();
    } else if (message.type === 'error') {
      if (brandCenter?.handleResult(message)) return;
      if (stageControls.result(message)) return;
      if (sidebarRack.handleError?.(message)) return;
      if (pendingClearId && message.id === pendingClearId) {
        pendingClearId = undefined;
        toast(message.message);
        return;
      }
      if (pendingTicketId && message.id === pendingTicketId) {
        pendingTicketId = undefined;
        renderTicketControl();
        toast(message.message);
        return;
      }
      if (message.id?.startsWith('playlist-')) {
        toast(message.message);
        return;
      }
      const rejected = sentPatches.get(message.id);
      if (rejected) {
        for (const [key, value] of Object.entries(rejected.values)) {
          if (key === 'animation') {
            for (const [subKey, subValue] of Object.entries(value)) {
              const path = `${rejected.module}.animation.${subKey}`;
              if (sameValue(localIntent.get(path)?.value, subValue)) localIntent.delete(path);
            }
          } else {
            const path = `${rejected.module}.${key}`;
            if (sameValue(localIntent.get(path)?.value, value)) localIntent.delete(path);
          }
        }
        sentPatches.delete(message.id);
        sendWs({ type: 'state:sync' });
      }
      saveError = message.message || '请检查本地设置文件是否可写';
      updateSaveStatus();
      toast(saveError);
    }
  });
  socket.addEventListener('close', () => {
    stopClockSync();
    ready = false;
    pendingClearId = undefined;
    pendingTicketId = undefined;
    renderTicketControl();
    stageControls.disconnected();
    speechAsr.update(sharedAsr, false);
    previewRenderers.speech.updateSpeech({ text: '' });
    focusRenderer?.updateSpeech?.({ text: '' });
    speechState = { text: '' };
    liveDeck.update({ connected: false, speechState });
    sidebarRack.update({ connected: false, speechState, sharedAsr });
    clearTimeout(lyricsProgressTimer);
    for (const intent of localIntent.values()) addPending(intent.module, intent.key, intent.value);
    updateConnection('disconnected');
    brandCenter?.syncConnection();
    reconnectTimer = setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 1.6, 5000);
  });
  socket.addEventListener('error', () => socket.close());
}

function toast(message) {
  clearTimeout(toastTimer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  toastTimer = setTimeout(() => { $('toast').hidden = true; }, 3000);
}

let previewCanvasLeft = 0;
let previewCanvasTop = 0;

function fitCanvas() {
  const stage = $('previewStage');
  previewZoom = Math.min(stage.clientWidth / settings.canvas.width, stage.clientHeight / settings.canvas.height);
  previewCanvasLeft = (stage.clientWidth - settings.canvas.width * previewZoom) / 2;
  previewCanvasTop = (stage.clientHeight - settings.canvas.height * previewZoom) / 2;
  $('previewCanvas').style.transform = 'scale(' + previewZoom + ')';
  $('previewCanvas').style.left = previewCanvasLeft + 'px';
  $('previewCanvas').style.top = previewCanvasTop + 'px';
  rollValue($('previewScale'), Math.round(previewZoom * 100) + '%');
  syncTickerTransformBox();
}

function sizePreviewToViewport() {
  const stage = $('previewStage');
  stage.style.height = '';
  stage.style.aspectRatio = '';
  fitCanvas();
  fitFocus();
}

function populateAnimationSelects() {
  for (const moduleId of MODULE_ORDER) {
    const animation = MODULES[moduleId].animation;
    for (const kind of ['enter', 'exit']) {
      const select = $(animation[kind]);
      select.replaceChildren(...select.querySelectorAll(':scope > button'));
      for (const [value, label] of ANIMATION_OPTIONS) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = label;
        select.appendChild(option);
      }
    }
  }
}

function bindColorField(moduleId, field) {
  const swatch = $(field.id);
  const hex = $(field.hexId);
  swatch.addEventListener('click', () => openPicker(moduleId, field));
  hex.addEventListener('input', (event) => {
    const value = event.target.value.trim();
    const valid = /^#[0-9a-f]{6}$/i.test(value);
    event.target.setAttribute('aria-invalid', String(!valid));
    if (valid) edit(moduleId, { [field.key]: value.toUpperCase() });
  });
  hex.addEventListener('blur', () => {
    hex.removeAttribute('aria-invalid');
    hex.value = settings.modules[moduleId][field.key].toUpperCase();
  });
}

const PICKER_PRESETS = ['#FFFFFF', '#F4F0E8', '#10151D', '#2C2C2E', '#772B2C', '#D4AB78', '#E23A2E', '#71C4DE', '#379C72', '#2E6FE2'];
const picker = $('colorPicker');
let pickerTarget = null;
let pickerHsv = { h: 0, s: 0, v: 1 };

function hsvToHex(h, s, v) {
  const channel = (n) => {
    const k = (n + h / 60) % 6;
    const x = v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
    return Math.round(x * 255).toString(16).padStart(2, '0');
  };
  return `#${channel(5)}${channel(3)}${channel(1)}`.toUpperCase();
}

function hexToHsv(hex) {
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  let h = 0;
  if (delta) {
    if (max === r) h = ((g - b) / delta) % 6;
    else if (max === g) h = (b - r) / delta + 2;
    else h = (r - g) / delta + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: max === 0 ? 0 : delta / max, v: max };
}

function renderPicker() {
  const { h, s, v } = pickerHsv;
  $('pickerArea').style.background = `linear-gradient(to top, #000, rgba(0,0,0,0)), linear-gradient(to right, #fff, hsl(${h}, 100%, 50%))`;
  $('pickerDot').style.left = `${s * 100}%`;
  $('pickerDot').style.top = `${(1 - v) * 100}%`;
  $('pickerHueDot').style.left = `${(h / 360) * 100}%`;
  const hex = hsvToHex(h, s, v);
  $('pickerHex').textContent = hex;
  const area = $('pickerArea');
  area.setAttribute('aria-valuenow', String(Math.round(v * 100)));
  area.setAttribute('aria-valuetext', `${hex}，饱和度 ${Math.round(s * 100)}%，明度 ${Math.round(v * 100)}%`);
  $('pickerHue').setAttribute('aria-valuenow', String(Math.round(h)));
  $('pickerHue').setAttribute('aria-valuetext', `${Math.round(h)} 度`);
}

function commitPicker() {
  if (!pickerTarget) return;
  edit(pickerTarget.moduleId, { [pickerTarget.field.key]: hsvToHex(pickerHsv.h, pickerHsv.s, pickerHsv.v) });
}

function openPicker(moduleId, field) {
  pickerTarget = { moduleId, field, swatch: $(field.id) };
  pickerHsv = hexToHsv(settings.modules[moduleId][field.key]);
  renderPicker();
  picker.hidden = false;
  const anchor = pickerTarget.swatch.getBoundingClientRect();
  const width = picker.offsetWidth;
  const height = picker.offsetHeight;
  picker.style.left = `${Math.max(8, Math.min(window.innerWidth - width - 8, anchor.left))}px`;
  picker.style.top = `${anchor.bottom + height + 8 > window.innerHeight - 8 ? Math.max(8, anchor.top - height - 8) : anchor.bottom + 8}px`;
  $('pickerArea').focus({ preventScroll: true });
}

function closePicker({ restoreFocus = false } = {}) {
  const swatch = pickerTarget?.swatch;
  picker.hidden = true;
  pickerTarget = null;
  if (restoreFocus) swatch?.focus();
}

function bindPicker() {
  for (const preset of PICKER_PRESETS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.preset = preset;
    button.style.background = preset;
    button.setAttribute('aria-label', `使用颜色 ${preset}`);
    $('pickerPresets').appendChild(button);
  }
  const dragOn = (element, onMove) => {
    element.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      try { element.setPointerCapture(event.pointerId); } catch {}
      onMove(event);
      const move = (e) => onMove(e);
      const stop = () => {
        element.removeEventListener('pointermove', move);
        element.removeEventListener('pointerup', stop);
        element.removeEventListener('pointercancel', stop);
      };
      element.addEventListener('pointermove', move);
      element.addEventListener('pointerup', stop);
      element.addEventListener('pointercancel', stop);
    });
  };
  const area = $('pickerArea');
  const hue = $('pickerHue');
  dragOn(area, (event) => {
    const r = area.getBoundingClientRect();
    pickerHsv.s = Math.min(1, Math.max(0, (event.clientX - r.left) / r.width));
    pickerHsv.v = 1 - Math.min(1, Math.max(0, (event.clientY - r.top) / r.height));
    renderPicker();
    commitPicker();
  });
  dragOn(hue, (event) => {
    const r = hue.getBoundingClientRect();
    pickerHsv.h = Math.min(360, Math.max(0, ((event.clientX - r.left) / r.width) * 360));
    renderPicker();
    commitPicker();
  });
  $('pickerPresets').addEventListener('click', (event) => {
    const button = event.target.closest('button[data-preset]');
    if (!button) return;
    pickerHsv = hexToHsv(button.dataset.preset);
    renderPicker();
    commitPicker();
  });
  // 键盘操作：左右调饱和度 / 色相，上下调明度，按住 Shift 走大步
  const clamp01 = (value) => Math.min(1, Math.max(0, value));
  area.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const amount = event.shiftKey ? 0.1 : 0.02;
    if (event.key === 'ArrowLeft') pickerHsv.s = clamp01(pickerHsv.s - amount);
    else if (event.key === 'ArrowRight') pickerHsv.s = clamp01(pickerHsv.s + amount);
    else if (event.key === 'ArrowUp') pickerHsv.v = clamp01(pickerHsv.v + amount);
    else if (event.key === 'ArrowDown') pickerHsv.v = clamp01(pickerHsv.v - amount);
    else return;
    event.preventDefault();
    renderPicker();
    commitPicker();
  });
  hue.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    const amount = event.shiftKey ? 30 : 6;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') pickerHsv.h = (pickerHsv.h - amount + 360) % 360;
    else if (event.key === 'ArrowRight' || event.key === 'ArrowUp') pickerHsv.h = (pickerHsv.h + amount) % 360;
    else if (event.key === 'Home') pickerHsv.h = 0;
    else if (event.key === 'End') pickerHsv.h = 360;
    else return;
    event.preventDefault();
    renderPicker();
    commitPicker();
  });
  document.addEventListener('pointerdown', (event) => {
    if (picker.hidden) return;
    if (event.target.closest('.color-picker') || event.target.closest('.color-control')) return;
    closePicker();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !picker.hidden) closePicker({ restoreFocus: true });
  });
}

function bindRangeField(moduleId, field, divisor) {
  const range = $(field.id);
  const number = $(field.numberId);
  for (const element of [range, number]) {
    element.addEventListener('input', (event) => {
      const value = event.target.valueAsNumber;
      if (!Number.isFinite(value)) return;
      const clamped = Math.max(Number(event.target.min), Math.min(Number(event.target.max), Math.round(value)));
      const stored = clamped / divisor;
      edit(moduleId, { [field.key]: stored });
      if (element === range) setInput(field.numberId, clamped);
      else updateRange(field.id, clamped);
    });
    element.addEventListener('blur', render);
    element.addEventListener('change', flush);
  }
}

function bindPositionFields(moduleId, position) {
  for (const axis of ['x', 'y']) {
    const numberId = axis === 'x' ? position.x : position.y;
    const rangeId = axis === 'x' ? position.xRange : position.yRange;
    for (const element of [$(numberId), $(rangeId)]) {
      element.addEventListener('input', (event) => {
        const value = event.target.valueAsNumber;
        if (!Number.isFinite(value)) return;
        edit(moduleId, { [axis]: value });
        element.value = settings.modules[moduleId][axis];
        updatePositionControls(moduleId);
      });
      element.addEventListener('blur', render);
      element.addEventListener('change', flush);
    }
  }
}

function bindAnimationFields(moduleId, animation) {
  for (const kind of ['enter', 'exit']) {
    $(animation[kind]).addEventListener('change', (event) => edit(moduleId, { animation: { [kind]: event.target.value } }));
  }
  for (const element of [$(animation.duration), $(animation.durationNumber)]) {
    element.addEventListener('input', (event) => {
      const value = event.target.valueAsNumber;
      if (!Number.isFinite(value)) return;
      const duration = Math.max(200, Math.min(2000, Math.round(value / 50) * 50));
      edit(moduleId, { animation: { duration } });
      if (element === $(animation.duration)) setInput(animation.durationNumber, duration);
      else updateRange(animation.duration, duration);
    });
    element.addEventListener('blur', render);
    element.addEventListener('change', flush);
  }
}

function bindChoiceField(moduleId, field) {
  const group = $(field.id);
  const buttons = field.options.map(({ id, name, hint }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.setAttribute('role', 'radio');
    button.dataset.value = id;
    // 缩略图直接用原项目的 presetPreview 渲染真实样式，再按按钮尺寸缩放。
    button.innerHTML = '<span class="style-thumb" aria-hidden="true"></span><span class="style-name"></span>';
    const HostAppearance = globalThis.HostAppearance;
    button.querySelector('.style-thumb').append(HostAppearance.presetPreview({ title: '主持人', names: '张三、李四', appearance: HostAppearance.template(id) }));
    button.querySelector('.style-name').textContent = name;
    button.addEventListener('click', () => {
      edit(moduleId, { [field.key]: id });
      flush();
    });
    return button;
  });
  group.replaceChildren(...buttons);
  const fitThumbs = () => {
    for (const thumb of group.querySelectorAll('.style-thumb')) {
      const visual = thumb.querySelector('.host-visual');
      if (!visual || !visual.offsetWidth || !thumb.clientWidth) continue;
      const scale = Math.min((thumb.clientWidth - 12) / visual.offsetWidth, (thumb.clientHeight - 8) / visual.offsetHeight);
      visual.style.transform = `translate(-50%, -50%) scale(${scale})`;
    }
  };
  new ResizeObserver(fitThumbs).observe(group);
  document.fonts?.ready.then(fitThumbs);
  group.addEventListener('keydown', (event) => {
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const index = buttons.indexOf(document.activeElement);
    const target = buttons[(Math.max(0, index) + step + buttons.length) % buttons.length];
    target.focus();
    target.click();
  });
}

function bindFields() {
  for (const moduleId of MODULE_ORDER) {
    const meta = MODULES[moduleId];
    for (const field of meta.fields) {
      if (field.kind === 'text' || field.kind === 'textarea') {
        const element = $(field.id);
        element.addEventListener('input', (event) => edit(moduleId, { [field.key]: event.target.value }));
        element.addEventListener('change', (event) => { edit(moduleId, { [field.key]: event.target.value }); flush(); });
        element.addEventListener('blur', () => { flush(); render(); });
      } else if (field.kind === 'select') {
        $(field.id).addEventListener('change', (event) => { edit(moduleId, { [field.key]: event.target.value }); flush(); });
      } else if (field.kind === 'boolean') {
        $(field.id).addEventListener('change', (event) => { edit(moduleId, { [field.key]: event.target.checked }); flush(); });
      } else if (field.kind === 'color') {
        bindColorField(moduleId, field);
      } else if (field.kind === 'choice') {
        bindChoiceField(moduleId, field);
      } else if (field.kind === 'percent') {
        bindRangeField(moduleId, field, 100);
      } else if (field.kind === 'opacity' || field.kind === 'weight' || field.kind === 'raw') {
        bindRangeField(moduleId, field, 1);
      }
    }
    bindPositionFields(moduleId, meta.position);
    bindAnimationFields(moduleId, meta.animation);
  }
}

let drag = null;
const DRAG_SEND_MS = 33;
let dragSendTimer = 0;
let lastDragSend = 0;

function sendDragPosition() {
  dragSendTimer = 0;
  lastDragSend = performance.now();
  flush();
}

/** 拖动的每一帧：只移动被拖的预览模块并更新坐标显示，不重绘整个控制台；网络约 30 帧/秒发送一次。 */
function dragFrame() {
  drag.frame = 0;
  const { module: moduleId, limits } = drag;
  const x = Math.round(Math.min(limits.maxX, Math.max(limits.minX, drag.x + (drag.clientX - drag.startX) / drag.zoom)));
  const y = Math.round(Math.min(limits.maxY, Math.max(limits.minY, drag.y + (drag.clientY - drag.startY) / drag.zoom)));
  const changedX = setOne(moduleId, 'x', x);
  const changedY = setOne(moduleId, 'y', y);
  if (!changedX && !changedY) return;
  saveError = '';
  const module = settings.modules[moduleId];
  const renderer = previewRenderers[moduleId];
  if (moduleId === 'hosts') {
    // 人物条的宽度随 X 变化，需要重新排版。
    renderer.update(module, { animate: false });
  } else {
    let stageX = drag.offset.dx + x;
    let stageY = drag.offset.dy + y;
    if (moduleId === 'program') {
      stageX = Math.min(limits.maxX, Math.max(limits.minX, stageX));
      stageY = Math.min(limits.maxY, Math.max(limits.minY, stageY));
      drag.programOffset = { dx: stageX - x, dy: stageY - y };
    }
    renderer.element.style.translate = `${stageX - drag.left}px ${stageY - drag.top}px`;
  }
  const position = MODULES[moduleId].position;
  updateRange(position.xRange, x);
  setInput(position.x, x);
  updateRange(position.yRange, y);
  setInput(position.y, y);
  if (moduleId === activeModule) {
    $('summaryX').textContent = x;
    $('summaryY').textContent = y;
    if (moduleId === 'ticker') syncTickerTransformBox({ overrideX: drag.offset.dx + x, overrideY: drag.offset.dy + y });
  }
  const wait = DRAG_SEND_MS - (performance.now() - lastDragSend);
  if (wait <= 0) sendDragPosition();
  else if (!dragSendTimer) dragSendTimer = setTimeout(sendDragPosition, wait);
}

function bindDrag() {
  for (const moduleId of MODULE_ORDER) {
    const element = previewRenderers[moduleId].element;
    element.addEventListener('pointerdown', (event) => {
      if (layoutLocked || event.button !== 0 || !settings.modules[moduleId].visible) return;
      if (getCurtainState().mode !== 'off') return;
      const wasSelected = activeModule === moduleId;
      event.preventDefault();
      selectModule(moduleId);
      if (!wasSelected) return;
      $('previewStage').focus({ preventScroll: true });
      const renderer = previewRenderers[moduleId];
      const limits = positionLimits(renderer);
      const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
      const baseLeft = parseFloat(element.style.left) || 0;
      const baseTop = parseFloat(element.style.top) || 0;
      const startOffset = { dx: 0, dy: 0, ...avoidance.offsets()[moduleId] };
      // 从屏幕上肉眼看到的真实视觉位置起拖，松手时直接落在该位置，杜绝松手闪跳回旧避让偏移
      const visualX = clamp(Math.round(baseLeft + startOffset.dx), limits.minX, limits.maxX);
      const visualY = clamp(Math.round(baseTop + startOffset.dy), limits.minY, limits.maxY);
      drag = {
        module: moduleId,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        clientX: event.clientX,
        clientY: event.clientY,
        x: visualX,
        y: visualY,
        left: baseLeft,
        top: baseTop,
        zoom: previewZoom,
        limits,
        bounds: renderer.getBounds(),
        offset: { dx: 0, dy: 0 },
        moved: false,
        frame: 0,
      };
      try { element.setPointerCapture(event.pointerId); } catch {}
    });
    element.addEventListener('pointermove', (event) => {
      if (!drag || drag.module !== moduleId || event.pointerId !== drag.pointerId) return;
      if (!drag.moved) {
        if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 4) return;
        drag.moved = true;
        drag.left = parseFloat(element.style.left) || 0;
        drag.top = parseFloat(element.style.top) || 0;
        $('previewStage').classList.add('dragging');
        // 拖动中各模块的避让偏移保持不动，被拖的模块不会跳；松手后同帧同步结算。
        avoidance.freeze(true);
      }
      drag.clientX = event.clientX;
      drag.clientY = event.clientY;
      if (!drag.frame) drag.frame = requestAnimationFrame(dragFrame);
    });
    const endDrag = () => {
      if (!drag || drag.module !== moduleId) return;
      const finished = drag;
      if (finished.frame) {
        cancelAnimationFrame(finished.frame);
        dragFrame();
      }
      clearTimeout(dragSendTimer);
      dragSendTimer = 0;
      drag = null;
      $('previewStage').classList.remove('dragging');
      flush();
      if (finished.moved) {
        element.classList.add('avoid-still');
        element.style.translate = '';
        render();
        avoidance.freeze(false, { flush: true, stillElement: element });
        syncTickerTransformBox();
      }
    };
    element.addEventListener('pointerup', endDrag);
    element.addEventListener('pointercancel', endDrag);
    element.addEventListener('lostpointercapture', endDrag);
  }
}

/* ═══════════════ 公告条（现场通知）画布 DawnUI 四角方框 + 左右手柄拖拽缩放 ═══════════════ */
const TICKER_BASE_HEIGHT = 56;
let tickerBoxEl = null;
let tickerHudEl = null;
let tickerResize = null;

function ensureTickerTransformBox() {
  if (tickerBoxEl) return tickerBoxEl;
  const stage = $('previewStage');
  if (!stage) return null;
  const box = document.createElement('div');
  box.id = 'tickerTransformBox';
  box.className = 'ticker-transform-box';
  box.hidden = true;
  box.innerHTML =
    '<div class="ticker-transform-hud" id="tickerTransformHud" aria-hidden="true"></div>' +
    '<button type="button" class="ticker-handle is-corner" data-handle="nw" aria-label="拖动左上角等比缩放公告条"></button>' +
    '<button type="button" class="ticker-handle is-corner" data-handle="ne" aria-label="拖动右上角等比缩放公告条"></button>' +
    '<button type="button" class="ticker-handle is-corner" data-handle="sw" aria-label="拖动左下角等比缩放公告条"></button>' +
    '<button type="button" class="ticker-handle is-corner" data-handle="se" aria-label="拖动右下角等比缩放公告条"></button>' +
    '<button type="button" class="ticker-handle is-edge" data-handle="w" aria-label="拖动左边调整公告条宽度"></button>' +
    '<button type="button" class="ticker-handle is-edge" data-handle="e" aria-label="拖动右边调整公告条宽度"></button>';
  stage.append(box);
  tickerBoxEl = box;
  tickerHudEl = box.querySelector('#tickerTransformHud');

  for (const btn of box.querySelectorAll('.ticker-handle')) {
    const handle = btn.dataset.handle;
    btn.addEventListener('pointerdown', (event) => {
      if (layoutLocked || event.button !== 0 || !hasServerState) return;
      if (getCurtainState().mode !== 'off') return;
      if (activeModule !== 'ticker' || !moduleIsShowing('ticker')) return;
      event.preventDefault();
      event.stopPropagation();
      const mod = settings.modules.ticker;
      const renderer = previewRenderers.ticker;
      const tickerEl = renderer.element;
      const baseLeft = parseFloat(tickerEl.style.left) || mod.x || 0;
      const baseTop = parseFloat(tickerEl.style.top) || mod.y || 0;
      const off = avoidance.offsets().ticker || { dx: 0, dy: 0 };
      const startBoxWidth = Math.max(480, Math.min(1920, Math.round(Number(mod.boxWidth) || 1728)));
      const startScale = Math.max(0.25, Math.min(3, Number(mod.scale) || 1));
      const startW = startBoxWidth * startScale;
      const startH = TICKER_BASE_HEIGHT * startScale;
      const startX = Math.max(0, Math.min(Math.max(0, 1920 - startW), Math.round(baseLeft + off.dx)));
      const startY = Math.max(0, Math.min(Math.max(0, 1080 - startH), Math.round(baseTop + off.dy)));
      tickerResize = {
        handle,
        button: btn,
        pointerId: event.pointerId,
        originClientX: event.clientX,
        originClientY: event.clientY,
        clientX: event.clientX,
        clientY: event.clientY,
        zoom: previewZoom || 1,
        startX,
        startY,
        startScale,
        startBoxWidth,
        startW,
        startH,
        startRight: startX + startW,
        startBottom: startY + startH,
        frame: 0,
      };
      btn.classList.add('is-active');
      box.classList.add('is-resizing');
      $('previewStage').classList.add('dragging');
      avoidance.freeze(true);
      updateTickerTransformHud(handle, startScale, startBoxWidth);
      try { btn.setPointerCapture(event.pointerId); } catch {}
    });

    btn.addEventListener('pointermove', (event) => {
      if (!tickerResize || tickerResize.pointerId !== event.pointerId) return;
      tickerResize.clientX = event.clientX;
      tickerResize.clientY = event.clientY;
      if (!tickerResize.frame) {
        tickerResize.frame = requestAnimationFrame(tickerResizeFrame);
      }
    });

    const endResize = (event) => {
      if (!tickerResize || (event && event.pointerId !== undefined && event.pointerId !== tickerResize.pointerId)) return;
      const finished = tickerResize;
      if (finished.frame) {
        cancelAnimationFrame(finished.frame);
        tickerResizeFrame();
      }
      clearTimeout(dragSendTimer);
      dragSendTimer = 0;
      tickerResize = null;
      finished.button.classList.remove('is-active');
      box.classList.remove('is-resizing');
      $('previewStage').classList.remove('dragging');
      flush();
      const tickerEl = previewRenderers.ticker.element;
      tickerEl.classList.add('avoid-still');
      tickerEl.style.translate = '';
      render();
      avoidance.freeze(false, { flush: true, stillElement: tickerEl });
      syncTickerTransformBox();
    };
    btn.addEventListener('pointerup', endResize);
    btn.addEventListener('pointercancel', endResize);
    btn.addEventListener('lostpointercapture', endResize);
  }
  return box;
}

function updateTickerTransformHud(handle, scale, boxWidth) {
  if (!tickerHudEl) return;
  tickerHudEl.textContent = (handle === 'w' || handle === 'e')
    ? `${Math.round(boxWidth)} px`
    : `${Math.round(scale * 100)}%`;
}

function tickerResizeFrame() {
  if (!tickerResize) return;
  tickerResize.frame = 0;
  const r = tickerResize;
  const dx = (r.clientX - r.originClientX) / r.zoom;
  const dy = (r.clientY - r.originClientY) / r.zoom;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  let nextX = r.startX;
  let nextY = r.startY;
  let nextScale = r.startScale;
  let nextBoxWidth = r.startBoxWidth;

  if (r.handle === 'e' || r.handle === 'w') {
    if (r.handle === 'e') {
      const maxBoxW = Math.min(1920, Math.floor((1920 - r.startX) / r.startScale));
      nextBoxWidth = Math.round(clamp(r.startBoxWidth + dx / r.startScale, 480, Math.max(480, maxBoxW)));
      nextX = Math.round(clamp(r.startX, 0, Math.max(0, 1920 - nextBoxWidth * r.startScale)));
    } else {
      const maxBoxW = Math.min(1920, Math.floor(r.startRight / r.startScale));
      nextBoxWidth = Math.round(clamp(r.startBoxWidth - dx / r.startScale, 480, Math.max(480, maxBoxW)));
      nextX = Math.round(clamp(r.startRight - nextBoxWidth * r.startScale, 0, Math.max(0, 1920 - nextBoxWidth * r.startScale)));
    }
  } else {
    const isLeft = r.handle === 'nw' || r.handle === 'sw';
    const isTop = r.handle === 'nw' || r.handle === 'ne';
    const anchorX = isLeft ? r.startRight : r.startX;
    const anchorY = isTop ? r.startBottom : r.startY;
    const deltaW = (isLeft ? -dx : dx);
    const deltaH = (isTop ? -dy : dy);
    const scaleDelta = (deltaW * 0.6 + deltaH * 1.4) / Math.max(420, r.startW * 0.45);
    const availW = isLeft ? anchorX : (1920 - anchorX);
    const availH = isTop ? anchorY : (1080 - anchorY);
    const maxScale = Math.min(3, availW / r.startBoxWidth, availH / TICKER_BASE_HEIGHT);
    nextScale = Math.round(clamp(r.startScale * (1 + scaleDelta), 0.25, Math.max(0.25, maxScale)) * 100) / 100;
    const nextW = r.startBoxWidth * nextScale;
    const nextH = TICKER_BASE_HEIGHT * nextScale;
    nextX = Math.round(clamp(isLeft ? anchorX - nextW : anchorX, 0, Math.max(0, 1920 - nextW)));
    nextY = Math.round(clamp(isTop ? anchorY - nextH : anchorY, 0, Math.max(0, 1080 - nextH)));
  }

  const changed = [
    setOne('ticker', 'boxWidth', nextBoxWidth),
    setOne('ticker', 'scale', nextScale),
    setOne('ticker', 'x', nextX),
    setOne('ticker', 'y', nextY),
  ].some(Boolean);
  if (!changed) return;

  saveError = '';
  const mod = settings.modules.ticker;
  previewRenderers.ticker.update(mod);
  const pos = MODULES.ticker.position;
  updateRange(pos.xRange, mod.x);
  setInput(pos.x, mod.x);
  updateRange(pos.yRange, mod.y);
  setInput(pos.y, mod.y);
  updateRange('tickerScale', Math.round(mod.scale * 100));
  setInput('tickerScaleNumber', Math.round(mod.scale * 100));
  updateRange('tickerBoxWidth', mod.boxWidth);
  setInput('tickerBoxWidthNumber', mod.boxWidth);
  $('summaryX').textContent = mod.x;
  $('summaryY').textContent = mod.y;
  $('summaryScale').textContent = `${Math.round(mod.scale * 100)}%`;
  updateTickerTransformHud(r.handle, mod.scale, mod.boxWidth);
  syncTickerTransformBox({ overrideX: mod.x, overrideY: mod.y });

  const wait = DRAG_SEND_MS - (performance.now() - lastDragSend);
  if (wait <= 0) sendDragPosition();
  else if (!dragSendTimer) dragSendTimer = setTimeout(sendDragPosition, wait);
}

function syncTickerTransformBox({ overrideX, overrideY } = {}) {
  const box = ensureTickerTransformBox();
  if (!box) return;
  const visible = Boolean(
    hasServerState &&
    !layoutLocked &&
    getCurtainState().mode === 'off' &&
    activeModule === 'ticker' &&
    moduleIsShowing('ticker')
  );
  box.hidden = !visible;
  if (!visible) return;
  const renderer = previewRenderers.ticker;
  const tickerEl = renderer.element;
  const bounds = renderer.getBounds();
  let visualX;
  let visualY;
  if (Number.isFinite(overrideX) && Number.isFinite(overrideY)) {
    visualX = overrideX;
    visualY = overrideY;
  } else {
    const baseLeft = parseFloat(tickerEl.style.left) || settings.modules.ticker.x || 0;
    const baseTop = parseFloat(tickerEl.style.top) || settings.modules.ticker.y || 0;
    const off = avoidance.offsets().ticker || { dx: 0, dy: 0 };
    visualX = baseLeft + off.dx;
    visualY = baseTop + off.dy;
  }
  const pad = 5;
  const boxW = Math.max(24, bounds.width * previewZoom) + pad * 2;
  const boxH = Math.max(16, bounds.height * previewZoom) + pad * 2;
  box.style.left = `${previewCanvasLeft + visualX * previewZoom - pad}px`;
  box.style.top = `${previewCanvasTop + visualY * previewZoom - pad}px`;
  box.style.width = `${boxW}px`;
  box.style.height = `${boxH}px`;
  box.classList.toggle('is-compact-h', boxH < 46);
}

function bindGlobalControls() {
  for (const toggle of document.querySelectorAll('[data-module-visibility]')) {
    toggle.addEventListener('click', () => {
      const moduleId = toggle.dataset.moduleVisibility;
      const next = !settings.modules[moduleId].visible;
      if (!next) layerTimers.cancel(moduleId);
      edit(moduleId, { visible: next });
    });
  }
  const tabs = [...document.querySelectorAll('[data-module-button]')];
  for (const [index, button] of tabs.entries()) {
    const name = button.dataset.moduleButton;
    const panel = document.querySelector(`[data-module-panel="${name}"]`);
    button.id = `module-tab-${name}`;
    panel.id = `module-panel-${name}`;
    button.setAttribute('aria-controls', panel.id);
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-labelledby', button.id);
    button.addEventListener('click', () => selectModule(button.dataset.moduleButton));
    button.addEventListener('keydown', (event) => {
      const positions = { ArrowLeft: index - 1, ArrowRight: index + 1, ArrowUp: index - 1, ArrowDown: index + 1, Home: 0, End: tabs.length - 1 };
      if (!Object.hasOwn(positions, event.key)) return;
      event.preventDefault();
      const target = tabs[(positions[event.key] + tabs.length) % tabs.length];
      selectModule(target.dataset.moduleButton);
      target.focus();
    });
  }
  $('moduleVisible').addEventListener('click', () => {
    const next = !settings.modules[activeModule].visible;
    if (!next) layerTimers.cancel(activeModule);
    edit(activeModule, { visible: next });
  });
  const focusToggle = $('focusToggle');
  focusToggle.addEventListener('click', () => {
    const collapsed = $('monitorColumn').classList.toggle('is-focus-collapsed');
    focusToggle.setAttribute('aria-expanded', String(!collapsed));
    focusToggle.textContent = collapsed ? '展开' : '收起';
    sizePreviewToViewport();
  });
  $('previewStage').addEventListener('keydown', (event) => {
    if (layoutLocked || event.target !== $('previewStage') || !settings.modules[activeModule].visible) return;
    const amount = event.shiftKey ? 10 : 1;
    const moves = { ArrowLeft: [-amount, 0], ArrowRight: [amount, 0], ArrowUp: [0, -amount], ArrowDown: [0, amount] };
    if (!moves[event.key]) return;
    event.preventDefault();
    edit(activeModule, {
      x: settings.modules[activeModule].x + moves[event.key][0],
      y: settings.modules[activeModule].y + moves[event.key][1],
    });
  });
  // 预览默认用中性灰棋盘格；手动选择单独保存在当前浏览器，不影响 OBS 输出。
  // 选回棋盘格时清除手动覆盖，恢复默认背景。
  const BACKGROUND_KEY = 'yzb-preview-background';
  const DEFAULT_BACKGROUND = 'checker';
  const readManualBackground = () => {
    try { return localStorage.getItem(BACKGROUND_KEY); } catch { return null; }
  };
  const applyBackground = () => {
    const manual = readManualBackground();
    const value = ['dark', 'light', 'checker'].includes(manual) ? manual : DEFAULT_BACKGROUND;
    $('previewStage').dataset.background = value;
    $('focusStage').dataset.background = value;
    for (const other of document.querySelectorAll('button[data-background]')) {
      const selected = other.dataset.background === value;
      other.classList.toggle('active', selected);
      other.setAttribute('aria-pressed', String(selected));
    }
  };
  for (const button of document.querySelectorAll('button[data-background]')) {
    button.addEventListener('click', () => {
      try {
        if (button.dataset.background === DEFAULT_BACKGROUND) localStorage.removeItem(BACKGROUND_KEY);
        else localStorage.setItem(BACKGROUND_KEY, button.dataset.background);
      } catch {}
      applyBackground();
    });
  }
  new MutationObserver(applyBackground).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  applyBackground();
  // 收拢式 OBS 胶囊菜单：支持鼠标悬浮自动展开、移入菜单内保持、移出平滑收起（兼顾点击与 Esc）
  const obsMenuWrap = $('obsMenuWrap');
  const obsMenuTrigger = $('obsMenuTrigger');
  const obsMenuPopover = $('obsMenuPopover');
  let obsHoverCloseTimer = 0;
  let obsMenuPinnedByClick = false;
  const setObsMenuOpen = (open, { pinned = false } = {}) => {
    if (!obsMenuTrigger || !obsMenuPopover) return;
    clearTimeout(obsHoverCloseTimer);
    obsHoverCloseTimer = 0;
    const wasHidden = obsMenuPopover.hidden;
    obsMenuPinnedByClick = open ? pinned : false;
    obsMenuPopover.hidden = !open;
    obsMenuTrigger.setAttribute('aria-expanded', String(open));
    if (open && wasHidden) brandCenter?.refreshDiagnostics();
  };
  const scheduleObsHoverClose = () => {
    if (obsMenuPinnedByClick) return;
    clearTimeout(obsHoverCloseTimer);
    obsHoverCloseTimer = setTimeout(() => {
      obsHoverCloseTimer = 0;
      setObsMenuOpen(false);
    }, 150);
  };
  obsMenuWrap?.addEventListener('pointerenter', (event) => {
    if (event.pointerType === 'touch') return;
    clearTimeout(obsHoverCloseTimer);
    obsHoverCloseTimer = 0;
    setObsMenuOpen(true, { pinned: obsMenuPinnedByClick });
  });
  obsMenuWrap?.addEventListener('pointerleave', (event) => {
    if (event.pointerType === 'touch') return;
    obsMenuPinnedByClick = false;
    scheduleObsHoverClose();
  });
  obsMenuTrigger?.addEventListener('click', (event) => {
    event.stopPropagation();
    const isOpen = !obsMenuPopover?.hidden;
    if (isOpen && obsMenuPinnedByClick) setObsMenuOpen(false);
    else setObsMenuOpen(true, { pinned: true });
  });
  document.addEventListener('click', (event) => {
    if (!obsMenuPopover || obsMenuPopover.hidden) return;
    if (obsMenuWrap && !obsMenuWrap.contains(event.target)) setObsMenuOpen(false);
  });
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && obsMenuPopover && !obsMenuPopover.hidden) {
      setObsMenuOpen(false);
      obsMenuTrigger?.focus({ preventScroll: true });
    }
  });
  $('openObsPreflight')?.addEventListener('click', () => {
    setObsMenuOpen(false);
    brandCenter?.open({ tab: 'access' });
  });
  $('copyOutputUrl')?.addEventListener('click', async () => {
    const url = `${location.origin}/overlay.html`;
    const labelTarget = $('copyOutputUrl').querySelector('.obs-menu-item-main') || $('copyOutputUrl');
    try {
      await navigator.clipboard.writeText(url);
      flashCopyDone(labelTarget, '已复制地址');
      toast(`已复制 OBS 输出地址：${url}`);
    } catch {
      toast(`OBS 浏览器来源地址：${url}`);
    }
  });
  $('copyDockUrl')?.addEventListener('click', async () => {
    const url = `${location.origin}/dock.html`;
    const labelTarget = $('copyDockUrl').querySelector('.obs-menu-item-main') || $('copyDockUrl');
    try {
      await navigator.clipboard.writeText(url);
      flashCopyDone(labelTarget, '已复制面板');
      toast(`已复制 OBS 停靠面板地址：${url}`);
    } catch {
      toast(`OBS 停靠面板地址：${url}`);
    }
  });
  $('safeAreaToggle').addEventListener('change', (event) => { $('safeArea').hidden = !event.target.checked; });
  $('lockLayoutToggle').addEventListener('change', (event) => {
    layoutLocked = event.target.checked;
    $('previewStage').classList.toggle('is-locked', layoutLocked);
    syncTickerTransformBox();
  });
  window.addEventListener('yzb:config-cleared', () => {
    $('safeAreaToggle').checked = false;
    $('safeArea').hidden = true;
    $('lockLayoutToggle').checked = false;
    layoutLocked = false;
    $('previewStage').classList.remove('is-locked');
    syncTickerTransformBox();
  });
  $('autoAvoidToggle').addEventListener('change', (event) => {
    const autoAvoid = event.target.checked;
    settings.layout = { ...settings.layout, autoAvoid };
    avoidance.schedule();
    if (!ready || !socket || socket.readyState !== WebSocket.OPEN) return;
    socket.send(JSON.stringify({ type: 'patch', id: crypto.randomUUID(), patch: { layout: { autoAvoid } } }));
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flush();
    else {
      if (renderFrame) {
        cancelAnimationFrame(renderFrame);
        renderFrame = 0;
        render();
      }
      if (ready && socket?.readyState === WebSocket.OPEN) {
        sendTimeSync((payload) => socket.send(JSON.stringify(payload)));
        if (!localIntent.size && !hasPendingChanges()) sendWs({ type: 'state:sync' });
      }
    }
  });
  window.addEventListener('pagehide', () => { saveSnapshot(); flush(); });
  window.addEventListener('resize', sizePreviewToViewport);
  new ResizeObserver(fitCanvas).observe($('previewStage'));
  new ResizeObserver(fitFocus).observe($('focusStage'));
  document.fonts.ready.then(() => { render(); sizePreviewToViewport(); });
}

function initDawnEnhancements() {
  attachVernierSliders(document);
  attachNumberScrubs(document);
  attachSlidingSegmented(document.querySelector('.background-switch'));
  attachSlidingSegmented($('scoreboardTabs'));
  attachSlidingSegmented($('curtainPopTabs'));
  attachSlidingSegmented($('countdownSubTabs'));
  for (const moduleId of MODULE_ORDER) {
    const mod = MODULES[moduleId];
    const def = FALLBACK_SETTINGS.modules[moduleId];
    if (!mod || !def) continue;
    for (const field of mod.fields) {
      if (field.kind === 'percent') {
        const el = $(field.id);
        const labelEl = el?.closest('.field')?.querySelector('.field-label');
        resetDots.register({
          labelEl,
          controlEl: el,
          kind: 'number',
          defaultValue: Math.round((def[field.key] ?? 1) * 100),
          getValue: () => Math.round((settings.modules[moduleId]?.[field.key] ?? def[field.key] ?? 1) * 100),
        });
      } else if (field.kind === 'opacity' || field.kind === 'weight' || field.kind === 'raw') {
        const el = $(field.id);
        const labelEl = el?.closest('.field')?.querySelector('.field-label');
        resetDots.register({
          labelEl,
          controlEl: el,
          kind: 'number',
          defaultValue: def[field.key],
          getValue: () => settings.modules[moduleId]?.[field.key] ?? def[field.key],
        });
      } else if (field.kind === 'color' && def[field.key]) {
        const el = $(field.hexId);
        const labelEl = el?.closest('.field')?.querySelector('.field-label');
        resetDots.register({
          labelEl,
          controlEl: el,
          kind: 'color',
          defaultValue: def[field.key],
          getValue: () => settings.modules[moduleId]?.[field.key] ?? def[field.key],
          onReset: (val) => { edit(moduleId, { [field.key]: val }); flush(); },
        });
      }
    }
    const pos = mod.position;
    if (pos) {
      resetDots.register({
        labelEl: $(pos.x)?.closest('.field')?.querySelector('.field-label'),
        controlEl: $(pos.x),
        kind: 'number',
        defaultValue: def.x,
        getValue: () => settings.modules[moduleId]?.x ?? def.x,
      });
      resetDots.register({
        labelEl: $(pos.y)?.closest('.field')?.querySelector('.field-label'),
        controlEl: $(pos.y),
        kind: 'number',
        defaultValue: def.y,
        getValue: () => settings.modules[moduleId]?.y ?? def.y,
      });
    }
    const anim = mod.animation;
    if (anim && def.animation) {
      resetDots.register({
        labelEl: $(anim.enter)?.closest('.field')?.querySelector('.field-label'),
        controlEl: $(anim.enter),
        kind: 'text',
        defaultValue: def.animation.enter,
        getValue: () => settings.modules[moduleId]?.animation?.enter ?? def.animation.enter,
      });
      resetDots.register({
        labelEl: $(anim.exit)?.closest('.field')?.querySelector('.field-label'),
        controlEl: $(anim.exit),
        kind: 'text',
        defaultValue: def.animation.exit,
        getValue: () => settings.modules[moduleId]?.animation?.exit ?? def.animation.exit,
      });
      resetDots.register({
        labelEl: $(anim.duration)?.closest('.field')?.querySelector('.field-label'),
        controlEl: $(anim.duration),
        kind: 'number',
        defaultValue: def.animation.duration,
        getValue: () => settings.modules[moduleId]?.animation?.duration ?? def.animation.duration,
      });
    }
  }
}

const micGuard = createLocalMicGuard({ showBanner: true });
const brandCenter = createBrandCenter({
  triggerBtn: $('brandCenterBtn'),
  pageRole: 'control',
  getSettings: () => settings,
  isConnected: () => ready && socket?.readyState === WebSocket.OPEN,
  sendCommand: (packet) => {
    if (!ready || socket?.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(packet));
    return true;
  },
  micGuard,
  onToast: (msg) => toast(msg),
  onDiagnostics: (diag) => {
    const onlineCount = diag?.clients?.overlay ?? 0;
    const dot = $('obsOnlineDot');
    const statusEl = $('obsMenuStatus');
    if (dot) dot.classList.toggle('is-online', onlineCount > 0);
    if (statusEl) {
      statusEl.textContent = onlineCount > 0 ? `OBS 已接入 ${onlineCount} 路画面` : '尚未检测到 OBS 画面接入';
      statusEl.classList.toggle('is-online', onlineCount > 0);
    }
  },
});

populateAnimationSelects();
bindPicker();
bindFields();
initDawnEnhancements();
bindDrag();
bindGlobalControls();
micGuard.start();
const hydrated = loadSnapshot();
connectGraceTimer = setTimeout(endConnectGrace, CONNECT_GRACE_MS);
if (hydrated) {
  document.body.dataset.module = activeModule;
  rebuildFocus();
  render();
  sizePreviewToViewport();
  finishHydrating();
} else {
  rebuildFocus();
  render();
  sizePreviewToViewport();
}
connect();
