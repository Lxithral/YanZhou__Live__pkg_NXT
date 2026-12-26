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
let socket;
let stopClockSync = () => {};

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
  canvas.style.width = `${settings.canvas.width}px`;
  canvas.style.height = `${settings.canvas.height}px`;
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
  stopClockSync();
  socket = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws?role=overlay');
  socket.addEventListener('open', () => {
    reconnectAttempt = 0;
    stopClockSync = startClockSync(sendJson);
  });
  socket.addEventListener('message', (event) => {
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
  socket.addEventListener('close', () => {
    stopClockSync();
    if (disposed) return;
    RENDERERS.speech.updateSpeech({ text: '' });
    const delay = Math.min(500 * 2 ** reconnectAttempt, 5000);
    reconnectAttempt += 1;
    setTimeout(connect, delay);
  });
  socket.addEventListener('error', () => socket.close());
}

// OBS 切回可见或浏览器源唤醒时主动拉取最新画面与服务端校时，避免旧帧残留
document.addEventListener('visibilitychange', () => { if (!document.hidden) requestResync(); });
window.addEventListener('pageshow', requestResync);
window.addEventListener('focus', requestResync);
window.addEventListener('pagehide', () => {
  disposed = true;
  stopClockSync();
  if (socket) socket.close();
});
connect();
