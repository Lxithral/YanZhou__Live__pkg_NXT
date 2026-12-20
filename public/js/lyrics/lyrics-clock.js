import { serverNow } from '../core/server-clock.js';

export function timecode(position) {
  const ms = Math.floor(position);
  return `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}.${String(ms % 1000).padStart(3, '0')}`;
}

export function createLyricsClock() {
  let state;
  let anchor;
  let doc = [];
  let manualSource = [];
  let documentLines = [];
  return {
    get state() { return state; },
    get song() { return state?.song ?? null; },
    get doc() { return doc; },
    get lines() { return manualSource ?? documentLines; },
    get usesDocument() { return manualSource === null; },
    apply(message) {
      const transit = Math.max(0, Math.min(2000, serverNow() - message.serverTime));
      anchor = performance.now() - transit;
      state = message;
      if (message.doc) {
        doc = message.doc;
        documentLines = doc.map((line) => line.text);
      }
      if (Object.hasOwn(message.manual, 'lines')) manualSource = message.manual.lines;
    },
    position(now = performance.now()) {
      if (!state) return 0;
      const { position, end, playing, rate, adjustment } = state.transport;
      const elapsed = playing ? Math.max(0, now - anchor) : 0;
      const correction = adjustment ? adjustment.delta * Math.min(1, elapsed / adjustment.duration) : 0;
      return Math.min(end, Math.max(0, position + elapsed * rate + correction));
    },
    remaining() {
      if (state?.manual.remaining == null) return null;
      return Math.max(0, state.manual.remaining - (performance.now() - anchor));
    },
  };
}
