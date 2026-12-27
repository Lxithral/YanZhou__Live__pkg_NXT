import { createLogoRenderer } from './render/logo-renderer.js';
import { createHostsRenderer } from './render/hosts-renderer.js';
import { createProgramRenderer } from './render/program-renderer.js';
import { createLyricsRenderer } from './render/lyrics-renderer.js';
import { createLyricsClock } from './lyrics/lyrics-clock.js';
import { createAvoidance } from './stage/stage-avoidance.js';
import { createSpeechRenderer } from './render/speech-renderer.js';
import { createEventMarkRenderer } from './render/event-mark-renderer.js';
import { createCountdownRenderer } from './render/countdown-renderer.js';
import { createTickerRenderer } from './render/ticker-renderer.js';
import { createScoreboardRenderer } from './render/scoreboard-renderer.js';
import { createCurtainRenderer } from './render/curtain-renderer.js';
import { handleTimeSyncPong, sendTimeSync, startClockSync, syncFromServerTime } from './core/server-clock.js';

const canvas = document.getElementById('overlay-canvas');
const RENDERERS = {
  logo: createLogoRenderer(canvas),
  hosts: createHostsRenderer(canvas),
  program: createProgramRenderer(canvas),
  lyrics: createLyricsRenderer(canvas),
  speech: createSpeechRenderer(canvas),
  eventMark: createEventMarkRenderer(canvas),
  countdown: createCountdownRenderer(canvas),
  ticker: createTickerRenderer(canvas),
  scoreboard: createScoreboardRenderer(canvas),
};
const curtain = createCurtainRenderer(canvas);
let hasInitialState = false;
const lyricsClock = createLyricsClock();
let stage = { settings: null, showOrder: null };
const avoidance = createAvoidance(RENDERERS, () => stage);

let disposed = false;
let reconnectAttempt = 0;
let reconnectTimer = 0;
let canvasSize = { width: 1920, height: 1080 };
let socket;
let stopClockSync = () => {};

function fitCanvas() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cw = canvasSize.width || 1920;
  const ch = canvasSize.height || 1080;
  if (!(vw > 0 && vh > 0)) return;
  if (Math.abs(vw - cw) <= 0.5 && Math.abs(vh - ch) <= 0.5) {
    canvas.style.transformOrigin = '';
    canvas.style.transform = '';
    return;
  }
  const scale = Math.min(vw / cw, vh / ch);
  const ox = (vw - cw * scale) / 2;
  const oy = (vh - ch * scale) / 2;
  canvas.style.transformOrigin = 'top left';
  canvas.style.transform = `translate3d(${ox}px, ${oy}px, 0) scale(${scale})`;
}

function sendJson(payload) {
  if (socket && socket.readyState === WebSocket.OPEN) {
    socket.send(JSON.stringify(payload));
    return true;
  }
  return false;
}

function applyState(settings, stageState, cleared = [], serverTime) {
  if (serverTime !== undefined) syncFromServerTime(serverTime);
  if (!settings?.canvas || !settings?.modules) return;
  stage = { settings, showOrder: stageState?.showOrder };
  canvasSize = { width: settings.canvas.width, height: settings.canvas.height };
  canvas.style.width = `${canvasSize.width}px`;
  canvas.style.height = `${canvasSize.height}px`;
  fitCanvas();
  for (const [moduleId, renderer] of Object.entries(RENDERERS)) {
    const module = settings.modules[moduleId];
    if (module) renderer.update(cleared.includes(moduleId) ? { ...module, immediate: true } : module);
  }
  RENDERERS.program.updateTicket(stageState?.ticket);
  curtain.update(settings.curtain, { immediate: !hasInitialState });
  hasInitialState = true;
  avoidance.schedule();
}

function requestResync() {
  if (disposed) return;
  if (socket && socket.readyState === WebSocket.OPEN) {
    sendJson({ type: 'state:sync' });
    sendTimeSync(sendJson);
  } else if (!socket || socket.readyState === WebSocket.CLOSED) {
    connect();
  }
}

function connect() {
  if (disposed) return;
  clearTimeout(reconnectTimer);
  reconnectTimer = 0;
  if (socket && (socket.readyState === WebSocket.CONNECTING || socket.readyState === WebSocket.OPEN)) return;
  stopClockSync();
  const current = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws?role=overlay');
  socket = current;
  current.addEventListener('open', () => {
    if (socket !== current) return;
    reconnectAttempt = 0;
    stopClockSync = startClockSync(sendJson);
  });
  current.addEventListener('message', (event) => {
    if (socket !== current) return;
    let message;
    try { message = JSON.parse(event.data); } catch { return; }
    if (message.type === 'time:sync') {
      handleTimeSyncPong(message);
    } else if (message.type === 'state') {
      reconnectAttempt = 0;
      applyState(message.settings, message.stage, message.cleared, message.serverNow);
    } else if (message.type === 'program:ticket') {
      RENDERERS.program.updateTicket(message.ticket, { animate: true });
    } else if (message.type === 'speech:state') {
      RENDERERS.speech.updateSpeech(message);
      avoidance.schedule();
    } else if (message.type === 'lyrics:state') {
      lyricsClock.apply(message);
      RENDERERS.lyrics.updateLyrics(lyricsClock);
      avoidance.schedule();
    }
  });
  current.addEventListener('close', () => {
    if (socket !== current) return;
    socket = undefined;
    stopClockSync();
    if (disposed) return;
    RENDERERS.speech.updateSpeech({ text: '' });
    const delay = Math.min(500 * 2 ** reconnectAttempt, 5000);
    reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = 0;
      connect();
    }, delay);
  });
  current.addEventListener('error', () => {
    if (socket === current) current.close();
  });
}

// OBS 切回可见或浏览器源唤醒时主动拉取最新画面与服务端校时，避免旧帧残留
window.addEventListener('resize', fitCanvas);
if (typeof ResizeObserver === 'function') {
  new ResizeObserver(fitCanvas).observe(document.documentElement);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) requestResync(); });
window.addEventListener('pageshow', () => {
  disposed = false;
  requestResync();
});
window.addEventListener('focus', requestResync);
window.addEventListener('pagehide', () => {
  disposed = true;
  clearTimeout(reconnectTimer);
  reconnectTimer = 0;
  stopClockSync();
  const closingSocket = socket;
  socket = undefined;
  closingSocket?.close();
});
fitCanvas();
connect();
