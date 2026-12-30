import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { openLyricLibrary } from '../server/lyrics-library.js';
import { buildLyricDocument, documentEnd, extractLrcMeta, formatLrcDocument, parseLrc, timelineIndex, validateDocument } from '../public/js/lyrics/lyrics-model.js';
import {
  APPLE_BOARD_HEIGHT,
  clampLyricsBoxWidth,
  computeInterludeDots,
  computeLyricsScrollOffset,
  computeTokenProgress,
  normalizeLyricAlign,
  normalizeLyricStyle,
} from '../public/js/render/lyrics-renderer.js';

const BILINGUAL = [
  '[ti:Rolling in the Deep]',
  '[ar:Adele]',
  '[00:00.00]There is a fire starting in my heart',
  '[00:00.00]我心中燃起一把火',
  '[00:04.20]Reaching a fever pitch',
  '[00:04.20]到达了沸点',
  '[00:08.00]Finally I can see you crystal clear',
  '[00:08.00]终于我看清了你',
].join('\n');

test('line and word timestamps accept a single fractional digit as tenths of a second', () => {
  const { doc, errors } = buildLyricDocument(parseLrc(
    '[03:50.0]当我背对星空\n[03:51.5]<03:51.5>你<03:51.75>好',
  ));
  assert.deepEqual(errors, []);
  assert.deepEqual(doc.map(({ start }) => start), [230000, 231500]);
  assert.deepEqual(doc[1].tokens.map(({ start }) => start), [231500, 231750]);
});

test('the same timestamp pairs an English line with its Chinese translation', () => {
  const entries = parseLrc(BILINGUAL);
  const { doc, errors, translations } = buildLyricDocument(entries);
  assert.deepEqual([...translations].map((entry) => entry.number), [4, 6, 8]);
  assert.deepEqual(errors, []);
  assert.equal(doc.length, 3);
  assert.deepEqual(doc.map((line) => line.text), [
    'There is a fire starting in my heart',
    'Reaching a fever pitch',
    'Finally I can see you crystal clear',
  ]);
  assert.deepEqual(doc.map((line) => line.translation), [
    '我心中燃起一把火',
    '到达了沸点',
    '终于我看清了你',
  ]);
});

test('a Chinese line keeps its own text and carries the English original as the translation', () => {
  const source = ['[00:01.00]是谁在敲打我窗', '[00:01.00]Who is knocking on my window'].join('\n');
  const { doc } = buildLyricDocument(parseLrc(source));
  assert.equal(doc.length, 1);
  assert.equal(doc[0].text, '是谁在敲打我窗');
  assert.equal(doc[0].translation, 'Who is knocking on my window');
});

test('three lines sharing one timestamp are never merged and stay reported', () => {
  const repeated = ['[00:01.00]第一句', '[00:01.00]第二句', '[00:01.00]third line'].join('\n');
  const entries = parseLrc(repeated);
  const { doc, errors, translations } = buildLyricDocument(entries);
  assert.equal(translations.size, 0);
  assert.equal(doc.length, 1);
  assert.equal(doc[0].text, '第一句');
  assert.equal(Object.hasOwn(doc[0], 'translation'), false);
  assert.equal(errors.length, 2);
  assert.deepEqual(errors.map((error) => error.message), ['与另一行的开始时间重复', '与另一行的开始时间重复']);
});

test('skipping, restoring, editing and removing a translation rebuilds the playout document', () => {
  const entries = parseLrc(BILINGUAL);
  const translation = entries[1];
  translation.skip = true;
  assert.equal(buildLyricDocument(entries).doc[0].translation, undefined);
  translation.skip = false;
  assert.equal(buildLyricDocument(entries).doc[0].translation, '我心中燃起一把火');
  translation.lines = parseLrc('[00:00.00]这是校对后的译文')[0].lines;
  assert.equal(buildLyricDocument(entries).doc[0].translation, '这是校对后的译文');
  assert.equal(buildLyricDocument(entries.filter((entry) => entry !== translation)).doc[0].translation, undefined);
});

test('an LRC offset shifts all line and word timestamps, preserving the cue and word progress at zero', () => {
  const entries = parseLrc('[00:00.00]更早的歌句\n[00:00.25]<00:00.250>烟<00:00.750>洲\n[00:02.0]第三句\n[offset:+500]');
  const { doc, errors, beforeStart } = buildLyricDocument(entries);
  assert.deepEqual(errors, []);
  assert.equal(beforeStart.size, 1);
  assert.deepEqual(doc.map((line) => line.start), [0, 1500]);
  assert.deepEqual(doc[0].tokens.map((token) => token.start), [0, 250]);
  assert.deepEqual(validateDocument(doc), doc);
  const delayed = buildLyricDocument(parseLrc('[offset:-250]\n[00:01][00:03]<00:01>测试')).doc;
  assert.deepEqual(delayed.map((line) => line.tokens[0].start), [1250, 3250]);
  assert.match(parseLrc('[offset:错误]')[0].error, /毫秒整数/);
});

test('explicit LRC and operator end times persist on the final cue and must follow its last word', () => {
  const entries = parseLrc('[length:00:21.5]\n[00:04.00]首句\n[00:10.00]<00:10>末<00:11.5>句');
  const natural = buildLyricDocument(entries);
  assert.equal(natural.endError, '');
  assert.equal(documentEnd(natural.doc), 21500);
  const explicit = buildLyricDocument(entries, { endTime: '00:25.250' });
  assert.equal(documentEnd(validateDocument(explicit.doc)), 25250);
  assert.equal(timelineIndex(explicit.doc, 25249), 1);
  assert.equal(timelineIndex(explicit.doc, 25250), 2);
  assert.match(buildLyricDocument(entries, { endTime: '00:11.500' }).endError, /最后时间戳/);
  assert.throws(() => validateDocument([{ ...natural.doc[0], end: 9000 }, natural.doc[1]]), /第 1 行/);
});

test('an ordinary LRC retains its final line using the surrounding cue spacing', () => {
  const { doc } = buildLyricDocument(parseLrc('[00:04]首句\n[00:10]末句'));
  assert.equal(timelineIndex(doc, 10800), 1);
  assert.equal(documentEnd(doc), 16000);
  const sparse = buildLyricDocument(parseLrc('[00:10]末句')).doc;
  assert.equal(documentEnd(sparse), 13000);
});

test('validateDocument accepts a translated line and rejects a blank translation', () => {
  const { doc } = buildLyricDocument(parseLrc(BILINGUAL));
  assert.deepEqual(validateDocument(doc), doc);
  const broken = [{ ...doc[0], translation: '   ' }];
  assert.throws(() => validateDocument(broken), /歌词格式无效/);
  const untouched = [{ ...doc[1] }];
  delete untouched[0].translation;
  assert.deepEqual(validateDocument(untouched), untouched);
});

test('formatLrcDocument round-trips karaoke word stamps, bilingual translations, and explicit end time losslessly', () => {
  const original = [
    { start: 0, text: '词：烟洲广播站', tokens: [], credit: true },
    {
      start: 1200,
      text: '烟洲 live again',
      tokens: [
        { start: 1200, text: '烟' },
        { start: 1550, text: '洲' },
        { start: 1800, text: ' ' },
        { start: 2000, text: 'live' },
        { start: 2300, text: ' ' },
        { start: 2500, text: 'again' },
      ],
      credit: false,
      translation: 'Yanzhou live again',
    },
    { start: 8500, text: 'There is a fire', tokens: [], credit: false, translation: '心中有火', end: 15250 },
  ];
  const id = 'a1b2c3d4'.repeat(4);
  const lrc = formatLrcDocument(original, { title: '星河 [Live]', artist: '烟洲合唱团', id });
  assert.deepEqual(extractLrcMeta(lrc), { title: '星河 [Live]', artist: '烟洲合唱团', id });
  const parsed = buildLyricDocument(parseLrc(lrc), { pairSameScript: true });
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.endError, '');
  assert.deepEqual(parsed.doc, original);
});

test('lyrics fixed-width box clamps width cleanly and computes smooth horizontal scroll only on overflow', () => {
  assert.equal(clampLyricsBoxWidth(undefined), 1440);
  assert.equal(clampLyricsBoxWidth(200), 480);
  assert.equal(clampLyricsBoxWidth(9999), 1760);
  assert.equal(clampLyricsBoxWidth(960), 960);

  // 未超宽不滚动
  assert.equal(computeLyricsScrollOffset({ overflow: 0, mode: 'timeline', elapsedMs: 2000, lineDurationMs: 4000, playing: true }), 0);
  // 时间轴模式：首段停顿 -> 中段随播放进度平滑推进 -> 尾段停在句尾
  assert.equal(computeLyricsScrollOffset({ overflow: 300, mode: 'timeline', elapsedMs: 100, lineDurationMs: 4000, playing: true }), 0);
  const mid = computeLyricsScrollOffset({ overflow: 300, mode: 'timeline', elapsedMs: 2000, lineDurationMs: 4000, playing: true });
  assert.ok(mid > 100 && mid < 200, `expected smooth midpoint scroll, got ${mid}`);
  assert.equal(computeLyricsScrollOffset({ overflow: 300, mode: 'timeline', elapsedMs: 3900, lineDurationMs: 4000, playing: true }), 300);
  // 手动模式：首停 -> 匀速滚动 -> 尾停
  assert.equal(computeLyricsScrollOffset({ overflow: 230, mode: 'manual', elapsedMs: 400 }), 0);
  const manMid = computeLyricsScrollOffset({ overflow: 230, mode: 'manual', elapsedMs: 1800 });
  assert.ok(manMid > 80 && manMid < 180, `expected manual scroll progress, got ${manMid}`);
});

test('Apple Music vertical lyrics helpers normalize style/align, compute capped karaoke progress, and drive interlude dots', () => {
  assert.equal(normalizeLyricStyle('apple'), 'apple');
  assert.equal(normalizeLyricStyle('bar'), 'bar');
  assert.equal(normalizeLyricStyle('unknown'), 'bar');
  assert.equal(normalizeLyricAlign('center'), 'center');
  assert.equal(normalizeLyricAlign('right'), 'right');
  assert.equal(normalizeLyricAlign('invalid'), 'left');
  assert.ok(APPLE_BOARD_HEIGHT >= 480);

  const tokens = [
    { start: 1000, text: '感' },
    { start: 1300, text: '受' },
    { start: 1600, text: '星' },
    { start: 1900, text: '海' },
  ];
  const mid = computeTokenProgress(tokens, 1450, 12000);
  assert.equal(mid[0].progress, 1);
  assert.ok(mid[1].progress > 0.45 && mid[1].progress < 0.55);
  assert.ok(mid[1].lift < -1, `expected active syllable float, got ${mid[1].lift}`);
  assert.equal(mid[2].progress, 0);
  assert.ok(mid[3].end - 1900 <= 1800, `last token duration should be capped, got ${mid[3].end - 1900}`);
  assert.equal(computeTokenProgress(tokens, 3800, 12000)[3].progress, 1);

  assert.equal(computeInterludeDots(500, 0, 1500).visible, false);
  const prelude = computeInterludeDots(6000, 0, 12000);
  assert.equal(prelude.visible, true);
  assert.equal(prelude.dots.length, 3);
  assert.ok(prelude.dots[0].opacity > prelude.dots[2].opacity, 'earlier dot leads later dot');
  assert.equal(computeInterludeDots(11900, 0, 12000).visible, false);
});

test('validateDocument rejects LRC syntax hazards and library normalizes edge spaces stably', async () => {
  const mk = (text) => [{ start: 1000, text, tokens: [], credit: false }];
  assert.throws(() => validateDocument(mk('Hello <1:2> world')), /歌词格式无效/);
  assert.throws(() => validateDocument(mk('[00:05.00] chorus')), /歌词格式无效/);
  assert.throws(() => validateDocument([{ start: 1000, text: 'hello', tokens: [], credit: false, translation: '[00:02.00] tr' }]), /歌词格式无效/);
  assert.throws(() => validateDocument([{ start: 1000, text: 'a<1:2>b', tokens: [{ start: 1000, text: 'a<1:2>b' }], credit: false }]), /歌词格式无效/);

  const dir = await mkdtemp(path.join(os.tmpdir(), 'yz-lrc-norm-'));
  try {
    const lib1 = await openLyricLibrary(dir);
    const saved = await lib1.save('EdgeSpaces', mk('  hello world  '));
    assert.equal(saved.doc[0].text, 'hello world');
    const lib2 = await openLyricLibrary(dir);
    const reloaded = await lib2.load(saved.id);
    assert.equal(reloaded.version, saved.version);
    assert.equal(reloaded.doc[0].text, 'hello world');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
