import { performance } from 'node:perf_hooks';
import { documentEnd, isLine, jsonBytes, RATES, timelineIndex, validateDocument } from '../public/js/lyrics/lyrics-model.js';
import { indexLyrics, matchLyric } from './asr-match.js';

export const LYRIC_COMMANDS = ['lyrics:load', 'lyrics:transport', 'lyrics:manual', 'lyrics:onair', 'lyrics:correct', 'lyrics:clear-correction-log'];
const SOURCES = ['timeline', 'manual'];
const AUTO_SECONDS = [0, 5, 10];
const NUDGE_VALUES = [-2000, -500, -200, 200, 500, 2000];
const MANUAL_BYTES = 15 * 1024;

export const DEFAULT_LYRICS = {
  source: 'timeline',
  armed: false,
  doc: [],
  transport: { position: 0, rate: 1 },
  manual: { lines: [], index: null, current: '', autoSeconds: 0 },
};

function requireFields(value, fields) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== fields.length || !fields.every((key) => Object.hasOwn(value, key))) {
    throw new Error('歌词消息或设置格式无效。');
  }
}

function validateLines(lines) {
  if (!Array.isArray(lines) || lines.some((line) => !isLine(line) || !line.trim()) ||
      jsonBytes(lines) > MANUAL_BYTES) throw new Error('手动歌词列表无效或超过 15 KiB。');
}

function validateIndex(index, lines) {
  if (!Number.isSafeInteger(index) || index < 0 || index >= lines.length) throw new Error('选句位置无效。');
}

export function validateLyricSettings({ source, doc, transport, manual, armed }) {
  // Older settings may have selected direct ASR output. Preserve their
  // playhead and lyrics but wait for the operator to push the timeline.
  const legacyAsr = source === 'asr';
  if (!legacyAsr && !SOURCES.includes(source)) throw new Error('歌词输出源无效。');
  if (armed !== undefined && typeof armed !== 'boolean') throw new Error('歌词推送状态无效。');
  validateDocument(doc, { allowEmpty: true });
  requireFields(transport, ['position', 'rate']);
  if (!Number.isSafeInteger(transport.position) || transport.position < 0 ||
      transport.position > documentEnd(doc) || !RATES.includes(transport.rate)) {
    throw new Error('歌词播放位置或速率无效。');
  }
  requireFields(manual, ['lines', 'index', 'current', 'autoSeconds']);
  if (manual.lines !== null) validateLines(manual.lines);
  if (manual.index !== null) validateIndex(manual.index, manual.lines ?? doc);
  if (!isLine(manual.current) || !AUTO_SECONDS.includes(manual.autoSeconds)) throw new Error('手动字幕设置无效。');
  return { source: legacyAsr ? 'timeline' : source, doc, transport, manual, armed: !legacyAsr && armed === true };
}

export function createLyricsSession(initial, onChange) {
  let { source, doc, transport, manual, armed = false } = initial;
  if (manual.autoSeconds) manual = { ...manual, autoSeconds: 0 };
  let documentLines = doc.map((line) => line.text);
  if (documentLines.length && manual.lines?.length === 0) {
    manual = { ...manual, lines: null };
  }
  let end = documentEnd(doc);
  let startedAt = null;
  let deadline = null;
  let autoTimer;
  let adjustment;
  let lyricIndex;
  let lastAdjustment = -Infinity;
  let lastObservation = -Infinity;
  let correction = { enabled: false, offset: null, confidence: null, estimated: false, history: [] };

  function position(now) {
    const elapsed = startedAt === null ? 0 : (now - startedAt) * transport.rate;
    const progress = adjustment ? Math.min(1, Math.max(0, (now - adjustment.start) / 500)) : 0;
    return Math.min(end, Math.max(0, Math.round(transport.position + elapsed + (adjustment?.delta ?? 0) * progress)));
  }

  function manualLines() {
    return manual.lines ?? documentLines;
  }

  function nextLine() {
    return manual.index === null ? '' : manualLines()[manual.index + 1] ?? '';
  }

  function syncManualFromTimeline(posMs) {
    if (manual.lines !== null || !doc.length) return;
    const idx = timelineIndex(doc, posMs, end);
    let nextIdx;
    if (idx >= 0 && idx < documentLines.length) nextIdx = idx;
    else if (posMs < doc[0].start && documentLines.length) nextIdx = 0;
    else return;
    if (manual.index !== nextIdx || manual.current !== documentLines[nextIdx]) {
      manual = { ...manual, index: nextIdx, current: documentLines[nextIdx] };
      scheduleAuto();
    }
  }

  function syncTimelineFromManual(index) {
    if (manual.lines !== null || !doc.length) return;
    if (!Number.isInteger(index) || index < 0 || index >= doc.length) return;
    const now = performance.now();
    const targetPos = Math.min(end, Math.max(0, doc[index].start));
    const playing = startedAt !== null && position(now) < end;
    transport = { ...transport, position: targetPos };
    startedAt = playing && targetPos < end ? now : null;
    adjustment = undefined;
  }

  function selectLine(index, { syncTimeline = true } = {}) {
    const lines = manualLines();
    if (!Number.isInteger(index) || index < 0 || index >= lines.length) return false;
    manual = { ...manual, index, current: lines[index] };
    if (syncTimeline) syncTimelineFromManual(index);
    return true;
  }

  function scheduleAuto() {
    clearTimeout(autoTimer);
    deadline = null;
    if (!manual.autoSeconds) return;
    if (!nextLine()) {
      manual = { ...manual, autoSeconds: 0 };
      return;
    }
    const delay = manual.autoSeconds * 1000;
    deadline = performance.now() + delay;
    autoTimer = setTimeout(() => {
      if (manual.index === null || !selectLine(manual.index + 1, { syncTimeline: source !== 'timeline' })) {
        manual = { ...manual, autoSeconds: 0 };
      }
      scheduleAuto();
      onChange();
    }, delay);
    autoTimer.unref();
  }

  function applyTransport(action, value) {
    const now = performance.now();
    let nextPosition = position(now);
    let playing = startedAt !== null && nextPosition < end;
    let rate = transport.rate;
    switch (action) {
      case 'play':
        if (!doc.length) throw new Error('请先导入歌词。');
        if (nextPosition === end) nextPosition = 0;
        playing = true;
        break;
      case 'pause':
        if (startedAt === null) return false;
        playing = false;
        break;
      case 'seek':
        if (!Number.isSafeInteger(value) || value < 0 || value > end) throw new Error('跳转时间无效。');
        nextPosition = value;
        break;
      case 'nudge':
        if (!NUDGE_VALUES.includes(value)) throw new Error('微调幅度无效。');
        nextPosition = Math.min(end, Math.max(0, nextPosition + value));
        break;
      case 'rate':
        if (!RATES.includes(value)) throw new Error('播放速率无效。');
        rate = value;
        break;
      default:
        throw new Error('走表操作无效。');
    }
    transport = { position: nextPosition, rate };
    startedAt = playing && nextPosition < end ? now : null;
    adjustment = undefined;
    if (action !== 'rate') syncManualFromTimeline(nextPosition);
    return true;
  }

  function applyManual(action, value) {
    switch (action) {
      case 'load':
        validateLines(value);
        if (!value.length) throw new Error('请先输入至少一句字幕。');
        manual = { ...manual, lines: value, index: 0, current: value[0] };
        break;
      case 'select':
        validateIndex(value, manualLines());
        selectLine(value);
        break;
      case 'step': {
        if (value !== -1 && value !== 1) throw new Error('切句方向无效。');
        const index = manual.index === null ? 0 : manual.index + value;
        if (index < 0 || index >= manualLines().length) return;
        selectLine(index);
        break;
      }
      case 'commit':
        if (!isLine(value)) throw new Error('当前句格式无效或过长。');
        manual = { ...manual, current: value };
        break;
      case 'clear':
        manual = { ...manual, index: null, current: '' };
        break;
      case 'auto':
        if (!AUTO_SECONDS.includes(value)) throw new Error('自动切句间隔无效。');
        manual = { ...manual, autoSeconds: value };
        break;
      default:
        throw new Error('手动字幕操作无效。');
    }
    scheduleAuto();
  }

  return {
    apply(type, payload) {
      switch (type) {
        case 'lyrics:load':
          requireFields(payload, ['doc']);
          doc = validateDocument(payload.doc);
          documentLines = doc.map((line) => line.text);
          end = documentEnd(doc);
          transport = { ...transport, position: 0 };
          startedAt = null;
          adjustment = undefined;
          lyricIndex = undefined;
          correction = { ...correction, offset: null, confidence: null, history: [] };
          if (armed && source === 'manual') manual = { ...manual, lines: null, index: null };
          else manual = { ...manual, lines: null, index: 0, current: documentLines[0] };
          manual = { ...manual, autoSeconds: 0 };
          scheduleAuto();
          return { doc: true, lines: true };
        case 'lyrics:transport':
          requireFields(payload, ['action', 'value']);
          return applyTransport(payload.action, payload.value) ? {} : null;
        case 'lyrics:manual':
          requireFields(payload, ['action', 'value']);
          applyManual(payload.action, payload.value);
          return { lines: payload.action === 'load' };
        case 'lyrics:onair':
          requireFields(payload, ['source']);
          if (payload.source === null) {
            armed = false;
            return {};
          }
          if (!SOURCES.includes(payload.source)) throw new Error('该歌词输出源不可用。');
          // 切换输出源前先做双轨对齐，保证时间轴 ↔ 手动无缝交接零跳句（首次启用时间轴保持 00:00 前奏不动）
          if (payload.source === 'manual' && manual.lines === null && doc.length) {
            if (source === 'timeline' || startedAt !== null) {
              syncManualFromTimeline(position(performance.now()));
            }
          } else if (payload.source === 'timeline' && source === 'manual' && manual.lines === null && doc.length && manual.index !== null) {
            const curTlIdx = timelineIndex(doc, position(performance.now()), end);
            if (curTlIdx !== manual.index) syncTimelineFromManual(manual.index);
          }
          source = payload.source;
          armed = true;
          return {};
        case 'lyrics:correct':
          requireFields(payload, ['enabled']);
          if (typeof payload.enabled !== 'boolean') throw new Error('纠偏开关无效。');
          correction = { ...correction, enabled: payload.enabled, offset: null, confidence: null };
          return {};
        case 'lyrics:clear-correction-log':
          requireFields(payload, []);
          correction = { ...correction, history: [] };
          return {};
      }
    },
    correction() { return correction; },
    correct(event, wall = Date.now(), now = performance.now()) {
      if (!correction.enabled || !armed || source !== 'timeline' || startedAt === null || !doc.length) return false;
      const age = wall - event.at;
      if (age < 0 || age > 2500 || now - age < startedAt - 2 || event.at <= lastObservation) return false;
      lastObservation = event.at;
      const from = position(now);
      if (from >= end) return false;
      lyricIndex ??= indexLyrics(doc);
      const observed = position(Math.max(startedAt, now - age));
      const match = matchLyric(lyricIndex, event.text, observed);
      const delta = match ? match.position - observed : null;
      correction = { ...correction, offset: delta, confidence: match?.confidence ?? null, estimated: event.estimated };
      if (!match || Math.abs(delta) < 800 || now - lastAdjustment < 3000) return false;
      const to = Math.max(0, Math.min(end, from + delta));
      if (from === to) return false;
      const smooth = Math.abs(delta) <= 1500;
      lastAdjustment = now;
      startedAt = now;
      transport = { ...transport, position: smooth ? from : to };
      adjustment = smooth ? { start: now, delta: to - from } : undefined;
      correction = {
        ...correction,
        history: [{ at: wall, from, to, smooth, confidence: match.confidence, estimated: event.estimated },
          ...correction.history].slice(0, 12),
      };
      return true;
    },
    snapshot({ doc: includeDoc, lines: includeLines } = {}) {
      const now = performance.now();
      const head = position(now);
      const duration = adjustment ? Math.max(0, 500 - (now - adjustment.start)) : 0;
      return {
        source, armed, serverTime: Date.now(),
        transport: {
          position: head, rate: transport.rate, playing: startedAt !== null && head < end, end,
          ...(duration > 0 && { adjustment: { duration, delta: adjustment.delta * duration / 500 } }),
        },
        manual: {
          index: manual.index, current: manual.current, next: nextLine(), autoSeconds: manual.autoSeconds,
          remaining: deadline === null ? null : Math.max(0, Math.round(deadline - now)),
          ...(includeLines && { lines: manual.lines }),
        },
        ...(includeDoc && { doc }),
      };
    },
    persisted() {
      return { source, armed, doc, transport: { ...transport, position: position(performance.now()) }, manual };
    },
    checkpointNeeded() {
      if (startedAt === null) return false;
      if (position(performance.now()) === end) {
        transport = { ...transport, position: end };
        startedAt = null;
      }
      return true;
    },
    restore(nextInitial) {
      clearTimeout(autoTimer);
      autoTimer = undefined;
      startedAt = null;
      deadline = null;
      adjustment = undefined;
      lyricIndex = undefined;
      lastAdjustment = -Infinity;
      lastObservation = -Infinity;
      const saved = validateLyricSettings(nextInitial);
      source = saved.source;
      armed = saved.armed;
      doc = saved.doc;
      documentLines = doc.map((line) => line.text);
      manual = saved.manual;
      if (documentLines.length && manual.lines?.length === 0) {
        manual = { ...manual, lines: null };
      }
      end = documentEnd(doc);
      transport = saved.transport;
      correction = { enabled: false, offset: null, confidence: null, estimated: false, history: [] };
      if (manual.autoSeconds > 0) scheduleAuto();
    },
    reset() {
      clearTimeout(autoTimer);
      autoTimer = undefined;
      startedAt = null;
      deadline = null;
      adjustment = undefined;
      lyricIndex = undefined;
      lastAdjustment = -Infinity;
      lastObservation = -Infinity;
      source = DEFAULT_LYRICS.source;
      armed = false;
      doc = [];
      documentLines = [];
      end = 0;
      transport = { ...DEFAULT_LYRICS.transport };
      manual = { ...DEFAULT_LYRICS.manual, lines: [] };
      correction = { enabled: false, offset: null, confidence: null, estimated: false, history: [] };
    },
    close() { clearTimeout(autoTimer); },
  };
}
