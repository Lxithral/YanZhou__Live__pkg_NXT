import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { indexLyrics, matchLyric } from '../server/asr-match.js';
import { createLyricsSession, DEFAULT_LYRICS, validateLyricSettings } from '../server/lyrics-session.js';
import { createLyricsClock } from '../public/js/lyrics/lyrics-clock.js';
import { REALTIME_MODEL, STREAMING_MODEL, usesStreamingProtocol, validateAsrOptions } from '../public/js/asr/asr-settings.js';

const line = (start, text) => ({
  start, text, credit: false,
  tokens: [...text].map((text, index) => ({ start: start + index * 100, text })),
});

test('lyric matching normalizes punctuation and traditional characters and allows phonetic substitutions', () => {
  const index = indexLyrics([line(1000, '风吹过烟洲长廊')]);
  const match = matchLyric(index, '風吹過，煙洲長郎！', 200);
  assert.equal(match.position, 1600);
  assert.equal(match.confidence, 1);
});

test('lyric matching suppresses ambiguous repeated choruses and very short/noisy results', () => {
  const index = indexLyrics([line(1000, '照亮我的青春'), line(3300, '照亮我的青春')]);
  assert.equal(matchLyric(index, '照亮我的青春', 2100), null);
  assert.equal(matchLyric(index, '青春', 2100), null);
  assert.equal(matchLyric(index, '哈哈哈哈哈', 2100), null);
});

test('legacy ASR output settings restore as a disarmed timeline', () => {
  const settings = validateLyricSettings({ ...DEFAULT_LYRICS, source: 'asr', armed: true });
  const restored = createLyricsSession(settings, () => {});
  assert.equal(restored.snapshot().armed, false);
  assert.equal(restored.snapshot().source, 'timeline');
  const timeline = createLyricsSession({ ...DEFAULT_LYRICS, source: 'timeline', armed: true }, () => {});
  assert.equal(timeline.snapshot().armed, true);
});

function running(start) {
  const session = createLyricsSession(DEFAULT_LYRICS, () => {});
  session.apply('lyrics:load', { doc: [line(start, '照亮我的青春'), line(8000, '我们一起唱歌')] });
  session.apply('lyrics:onair', { source: 'timeline' });
  session.apply('lyrics:correct', { enabled: true });
  session.apply('lyrics:transport', { action: 'play', value: null });
  return session;
}

test('a two-second lag jumps back into alignment and subsequent evidence respects cooldown', () => {
  const session = running(1500);
  const wall = Date.now();
  assert.equal(session.correct({ text: '照亮我的青春', at: wall, estimated: false }, wall), true);
  const [adjusted] = session.correction().history;
  assert.equal(adjusted.smooth, false);
  assert.ok(adjusted.to - adjusted.from >= 1950 && adjusted.to - adjusted.from <= 2000);
  assert.equal(session.correct({ text: '我们一起唱歌', at: wall + 1, estimated: false }, wall + 1), false);
  assert.equal(session.correction().history.length, 1);
});

test('medium offsets are interpolated and small or ineligible offsets do not move the playhead', () => {
  const medium = running(500);
  const wall = Date.now();
  assert.equal(medium.correct({ text: '照亮我的青春', at: wall, estimated: true }, wall), true);
  assert.equal(medium.correction().history[0].smooth, true);
  const state = medium.snapshot();
  const clock = createLyricsClock();
  clock.apply(state);
  const now = performance.now();
  const start = clock.position(now);
  const half = clock.position(now + 250);
  assert.ok(half - start > 700 && half - start < 800);

  const small = running(150);
  assert.equal(small.correct({ text: '照亮我的青春', at: wall, estimated: false }, wall), false);
  small.apply('lyrics:onair', { source: 'manual' });
  assert.equal(small.correct({ text: '照亮我的青春', at: wall + 1, estimated: false }, wall + 1), false);
  assert.deepEqual(small.correction().history, []);
});

test('audio worklet downmixes and streams 40 ms PCM frames from common browser rates', async () => {
  const worklet = await readFile(new URL('../public/js/asr/asr-audio-worklet.js', import.meta.url), 'utf8');
  for (const sampleRate of [44100, 48000]) {
    const packets = [];
    let Processor;
    runInNewContext(worklet, {
      sampleRate,
      AudioWorkletProcessor: class { port = { postMessage: (buffer) => packets.push(buffer) }; },
      registerProcessor(_name, implementation) { Processor = implementation; },
    });
    const processor = new Processor();
    const total = sampleRate * .08;
    for (let index = 0; index < total; index += 128) {
      const samples = Math.min(128, total - index);
      processor.process([[new Float32Array(samples).fill(.5), new Float32Array(samples).fill(.25)]]);
    }
    assert.equal(packets.length, 2);
    assert.equal(packets[0].byteLength, 1280);
    assert.equal(new DataView(packets[0]).getInt16(0, true), 12288);
  }
});

test('lyrics session keeps manual and timeline seamlessly synchronized across step, seek, and onair handoff', () => {
  const session = createLyricsSession(DEFAULT_LYRICS, () => {});
  session.apply('lyrics:load', {
    doc: [
      line(1000, '第一句歌词'),
      line(5000, '第二句歌词'),
      line(9000, '第三句歌词'),
    ],
  });

  // 1) 时间轴 seek 自动同步手动游标
  session.apply('lyrics:transport', { action: 'seek', value: 5400 });
  let snap = session.snapshot();
  assert.equal(snap.manual.index, 1);
  assert.equal(snap.manual.current, '第二句歌词');

  // 2) 手动切句自动同步时间轴起点
  session.apply('lyrics:manual', { action: 'select', value: 2 });
  snap = session.snapshot();
  assert.equal(snap.transport.position, 9000);
  assert.equal(snap.manual.index, 2);

  // 3) 从时间轴切到手动，无缝衔接当前句
  session.apply('lyrics:onair', { source: 'timeline' });
  session.apply('lyrics:transport', { action: 'seek', value: 1200 });
  session.apply('lyrics:onair', { source: 'manual' });
  snap = session.snapshot();
  assert.equal(snap.source, 'manual');
  assert.equal(snap.manual.index, 0);
  assert.equal(snap.manual.current, '第一句歌词');

  // 4) 手动推进下一句后切回时间轴，时间轴无缝对准新句起点
  session.apply('lyrics:manual', { action: 'step', value: 1 });
  session.apply('lyrics:onair', { source: 'timeline' });
  snap = session.snapshot();
  assert.equal(snap.source, 'timeline');
  assert.equal(snap.transport.position, 5000);
});

test('lyric correction tolerates 1ms wall-clock quantization right after play while rejecting older events', () => {
  const session = running(2000);
  const startedAt = performance.now();
  const wall = Date.now();
  assert.equal(session.correct({ text: '照亮我的青春', at: wall - 1, estimated: true }, wall, startedAt + 0.2), true);

  const older = running(2000);
  const olderStart = performance.now();
  assert.equal(older.correct({ text: '照亮我的青春', at: wall - 50, estimated: true }, wall, olderStart + 0.2), false);
});

test('ASR settings support switching between streaming (with hotwords) and standard qwen3 realtime (without hotwords)', () => {
  assert.equal(usesStreamingProtocol(STREAMING_MODEL), true);
  assert.equal(usesStreamingProtocol(REALTIME_MODEL), false);

  const streamingOpts = validateAsrOptions({ model: STREAMING_MODEL, hotwords: '烟洲中学\n第四届歌手大赛' });
  assert.equal(streamingOpts.model, STREAMING_MODEL);
  assert.deepEqual(streamingOpts.vocabulary, { 烟洲中学: 5, 第四届歌手大赛: 5 });

  const realtimeOpts = validateAsrOptions({ model: REALTIME_MODEL, hotwords: '' });
  assert.equal(realtimeOpts.model, REALTIME_MODEL);
  assert.deepEqual(realtimeOpts.vocabulary, {});

  assert.throws(
    () => validateAsrOptions({ model: REALTIME_MODEL, hotwords: '烟洲中学' }),
    /流式模型/,
  );
});
