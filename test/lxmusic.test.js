import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import WebSocket from 'ws';
import { composeCleanedLrc, DEFAULT_CLEAN_OPTIONS, detectLyricFeatures, isCantoneseOrRomanLine, isCreditText, isEnglishLine } from '../public/js/lyrics/lrc-cleaner.js';
import { buildLyricDocument, parseLrc } from '../public/js/lyrics/lyrics-model.js';
import {
  decodeHtmlEntities,
  decodeKugouKrc,
  parseKugouKrc,
  parseKuwoLyric,
  parseMiguMrc,
  parseNeteaseLyric,
  parseNeteaseYrc,
  parseQqLyric,
} from '../server/lxmusic-format.js';
import { createLxMusicService } from '../server/lxmusic-service.js';
import { createPackagingServer, DEFAULT_SETTINGS } from '../server/server.js';

test('lrc-cleaner: strips Cantonese Jyutping, English translation & credits while preserving ad-libs and valid word tags', () => {
  const rawLrc = [
    '[00:00.000]海阔天空 - Beyond',
    '[00:01.000]词：黄家驹',
    '[00:02.000]歌曲名 海阔天空',
    '[00:03.000]歌手名 Beyond',
    '[00:18.850]今天我 寒夜里看雪飘过 (gam1 tin1 ngo5)',
    '[00:18.850]Today I watch the snow drifting in the cold night',
    '[00:25.500]怀着冷却了的心窝飘远方',
    '[00:26.000]waai4 zoek6 laang5 koek3 liu5 dik1 sam1 wo1 piu1 jyun5 fong1',
    '[00:32.000]Oh yeah',
    '[00:36.000]原谅我这一生不羁放纵爱自由',
    '[00:37.000]Forgive me for being unruly and loving freedom all my life',
  ].join('\n');

  const wordLrc = [
    '[00:18.850]<00:18.850>今<00:19.200>天<00:19.600>我 <00:20.000>寒夜里看雪飘过 (gam1 tin1 ngo5)',
    '[00:25.500]<00:25.500>怀<00:26.000>着<00:26.800>冷却了的心窝飘远方',
    '[00:32.000]Oh yeah',
    '[00:36.000]<00:36.000>原<00:37.500>谅我这一生不羁放纵爱自由',
  ].join('\n');

  const rlyric = [
    '[00:18.850]gam1 tin1 ngo5 hon4 je6 leoi5 hon3 syut3 piu1 gwo3',
    '[00:25.500]waai4 zoek6 laang5 koek3 liu5 dik1 sam1 wo1 piu1 jyun5 fong1',
  ].join('\n');

  const tlyric = [
    '[00:18.850]Today I watch the snow drifting in the cold night',
    '[00:25.500]Drifting afar with a cooled heart',
  ].join('\n');

  const res = composeCleanedLrc({
    rawLrc,
    wordLrc,
    tlyric,
    rlyric,
    title: '海阔天空',
    artist: 'Beyond',
    durationMs: 240000,
    options: {
      includeWord: true,
      includeTranslation: false,
      stripCantonesePhonetic: true,
      stripEnglishTranslation: true,
      stripCredits: true,
    },
  });

  assert.equal(res.isHanPrimarySong, true);
  assert.equal(res.lineCount, 4);
  assert.ok(res.removed.phonetic >= 2, 'should count stripped phonetic lines');
  assert.ok(res.removed.translation >= 2, 'should count stripped translations');
  assert.ok(!res.text.includes('gam1 tin1'), 'inline Jyutping should be removed');
  assert.ok(!res.text.includes('Forgive me'), 'standalone English translation should be removed');
  assert.ok(!res.text.includes('歌曲名'), 'Migu credit header should be removed');
  assert.ok(res.text.includes('Oh yeah'), 'short vocal ad-lib Oh yeah should be preserved');
  assert.ok(res.text.includes('<00:18.850>今'), 'word tags should be kept when includeWord=true');

  // 默认配置：三项歌词去除全部默认不勾选
  assert.equal(DEFAULT_CLEAN_OPTIONS.stripCantonesePhonetic, false);
  assert.equal(DEFAULT_CLEAN_OPTIONS.stripEnglishTranslation, false);
  assert.equal(DEFAULT_CLEAN_OPTIONS.stripCredits, false);

  // 未勾选「删粤语注音/罗马音」时，独立 rlyric 注音轨必须对齐展示在预览与 LRC 输出中
  const keptPhonetic = composeCleanedLrc({
    rawLrc,
    wordLrc,
    rlyric,
    title: '海阔天空',
    artist: 'Beyond',
    options: {
      includeWord: true,
      includeTranslation: false,
      stripCantonesePhonetic: false,
      stripEnglishTranslation: false,
      stripCredits: false,
    },
  });
  assert.equal(keptPhonetic.removed.phonetic, 0);
  assert.equal(keptPhonetic.lines[0].phonetic, 'gam1 tin1 ngo5 hon4 je6 leoi5 hon3 syut3 piu1 gwo3');
  assert.ok(keptPhonetic.text.includes('gam1 tin1 ngo5 hon4 je6 leoi5 hon3 syut3 piu1 gwo3'));
  assert.equal(keptPhonetic.lines[1].phonetic, 'waai4 zoek6 laang5 koek3 liu5 dik1 sam1 wo1 piu1 jyun5 fong1');

  // 开启清洗后，removedItems 精确记录被清理项（逐字版含行内注音与独立轨，标准版含制作信息与英文译文）
  assert.ok(Array.isArray(res.removedItems) && res.removedItems.length >= 5);
  assert.ok(res.removedItems.some((item) => item.reason === 'phonetic' && item.scope === 'inline' && item.text.includes('gam1')));

  const rawCleaned = composeCleanedLrc({
    rawLrc,
    title: '海阔天空',
    artist: 'Beyond',
    options: {
      includeWord: false,
      includeTranslation: false,
      stripCantonesePhonetic: true,
      stripEnglishTranslation: true,
      stripCredits: true,
    },
  });
  assert.ok(rawCleaned.removedItems.some((item) => item.reason === 'credits' && item.text.includes('黄家驹')));
  assert.ok(rawCleaned.removedItems.some((item) => item.reason === 'english' && item.text.includes('Forgive me')));

  // 验证输出严格通过 lyrics-model.js 解析与校验
  const entries = parseLrc(res.text);
  assert.equal(entries.filter((e) => e.error).length, 0);
  const built = buildLyricDocument(entries);
  assert.equal(built.errors.length, 0);
  assert.equal(built.doc.length, 4);
  assert.ok(built.doc[0].tokens.length >= 3);
});

test('lrc-cleaner: protects pure English original songs from stripEnglishTranslation', () => {
  const rawLrc = [
    '[00:01.000]Artist: Coldplay',
    '[00:10.000]Look at the stars look how they shine for you',
    '[00:15.000]And everything you do yeah they were all yellow',
    '[00:22.000]I came along I wrote a song for you',
  ].join('\n');

  const tlyric = [
    '[00:10.000]仰望繁星 看它们为你闪耀',
    '[00:15.000]你所做的一切 都染上温暖的黄',
    '[00:22.000]我来到你身边 为你写下一首歌',
  ].join('\n');

  const res = composeCleanedLrc({
    rawLrc,
    tlyric,
    title: 'Yellow',
    artist: 'Coldplay',
    options: {
      includeWord: false,
      includeTranslation: true,
      stripCantonesePhonetic: true,
      stripEnglishTranslation: true,
      stripCredits: true,
    },
  });

  assert.equal(res.isHanPrimarySong, false);
  assert.equal(res.lineCount, 3, 'pure English song must keep all English lyrics');
  assert.equal(res.removed.english, 0);
  assert.equal(res.lines[0].translation, '仰望繁星 看它们为你闪耀');

  const built = buildLyricDocument(parseLrc(res.text));
  assert.equal(built.errors.length, 0);
  assert.equal(built.doc.length, 3);
  assert.equal(built.doc[0].translation, '仰望繁星 看它们为你闪耀');
});

test('lrc-cleaner: helper detectors recognize Cantonese romanization, credits & English lines accurately', () => {
  assert.equal(isCantoneseOrRomanLine('hoi2 fut3 tin1 hung1'), true);
  assert.equal(isCantoneseOrRomanLine('sa-rang-hae-yo'), true);
  assert.equal(isCantoneseOrRomanLine('Look at the stars', { adjacentToHan: true }), false);
  assert.equal(isCreditText('作词：黄家驹'), true);
  assert.equal(isCreditText('歌曲名 海阔天空'), true);
  assert.equal(isEnglishLine('Oh yeah', { strictStandalone: true }), false);
  assert.equal(isEnglishLine('Forgive me for loving freedom', { strictStandalone: true }), true);

  const plainChinese = detectLyricFeatures({
    rawLrc: '[00:10.000]穿过清晨微风\n[00:18.000]少年眼里有星河',
    title: '追光',
    artist: '合唱团',
  });
  assert.equal(plainChinese.hasPhonetic, false);
  assert.equal(plainChinese.hasTranslation, false);
  assert.equal(plainChinese.hasEnglishTranslation, false);
  assert.equal(plainChinese.hasWordTiming, false);
  assert.equal(plainChinese.hasCredits, false);

  const richCantonese = detectLyricFeatures({
    rawLrc: '[00:01.000]作词：黄家驹\n[00:18.000]今天我 (gam1 tin1 ngo5)\n[00:24.000]Forgive me for loving freedom',
    tlyric: '[00:18.000]Today I',
    title: '海阔天空',
    artist: 'Beyond',
  });
  assert.equal(richCantonese.hasPhonetic, true);
  assert.equal(richCantonese.hasTranslation, true);
  assert.equal(richCantonese.hasEnglishTranslation, true);
  assert.equal(richCantonese.hasCredits, true);
});

test('lxmusic-format: decodes NetEase YRC + JSON headers cleanly', () => {
  const payload = parseNeteaseLyric({
    yrc: {
      lyric: [
        '{"t":0,"c":[{"tx":"作词: "},{"tx":"测试作者"}]}',
        '[12000,3200](12000,400,0)绿(12400,600,0)光(13000,800,0)闪耀',
        '[16000,2500](16000,500,0)期待(16500,700,0)幸运',
      ].join('\n'),
    },
    tlyric: {
      lyric: '[00:12.05]Green light shines\n[00:16.02]Waiting for luck',
    },
    romalrc: {
      lyric: '[00:12.00]lv guang shan yao',
    },
  });

  assert.equal(payload.hasWordTiming, true);
  assert.equal(payload.hasTranslation, true);
  assert.equal(payload.hasPhonetic, true);
  assert.ok(payload.wordLrc.includes('[00:12.000]<00:12.000>绿<00:12.400>光<00:13.000>闪耀'));
  assert.ok(payload.tlyric.includes('[00:12.000]Green light shines'));
});

test('lxmusic-format: decodes Kugou KRC (XOR + zlib) and splits language translation/romanization', () => {
  const langJson = JSON.stringify({
    content: [
      { type: 0, lyricContent: [['gam1 ', 'tin1 '], ['hon4 ', 'je6 ']] },
      { type: 1, lyricContent: [['Today I'], ['Cold night']] },
    ],
  });
  const plainKrc = [
    `[language:${Buffer.from(langJson, 'utf8').toString('base64')}]`,
    '[19000,3000]<0,300,0>今<300,400,0>天<700,500,0>我',
    '[22500,2800]<0,400,0>寒<400,500,0>夜<900,400,0>里',
  ].join('\n');

  const key = Buffer.from([
    0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47,
    0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69,
  ]);
  const compressed = deflateSync(Buffer.from(plainKrc, 'utf8'));
  const xored = Buffer.from(compressed);
  for (let i = 0; i < xored.length; i++) xored[i] ^= key[i % 16];
  const encoded = Buffer.concat([Buffer.from('krc1'), xored]).toString('base64');

  const decoded = decodeKugouKrc(encoded);
  assert.ok(decoded.includes('[19000,3000]'));
  const parsed = parseKugouKrc(decoded);
  assert.equal(parsed.hasWordTiming, true);
  assert.equal(parsed.hasTranslation, true);
  assert.equal(parsed.hasPhonetic, true);
  assert.ok(parsed.wordLrc.includes('[00:19.000]<00:19.000>今<00:19.300>天<00:19.700>我'));
  assert.ok(parsed.tlyric.includes('[00:19.000]Today I'));
  assert.ok(parsed.rlyric.includes('[00:19.000]gam1 tin1'));
});

test('lxmusic-format: parses Kuwo bilingual lrclist, QQ Base64 LRC & Migu MRC', () => {
  const kw = parseKuwoLyric([
    { time: '10.00', lineLyric: 'Look at the stars' },
    { time: '15.00', lineLyric: '仰望繁星' },
    { time: '15.00', lineLyric: 'And everything you do' },
    { time: '20.00', lineLyric: '你所做的一切' },
  ]);
  assert.equal(kw.hasTranslation, true);
  assert.ok(kw.rawLrc.includes('[00:10.000]Look at the stars'));
  assert.ok(kw.tlyric.includes('[00:10.000]仰望繁星'));

  const qq = parseQqLyric(
    Buffer.from('[00:10.12]Hello &apos;world&apos;\n[00:15.50]Second line', 'utf8').toString('base64'),
    Buffer.from('[00:10.10]你好世界\n[00:15.48]//', 'utf8').toString('base64'),
  );
  assert.ok(qq.rawLrc.includes("[00:10.120]Hello 'world'"));
  assert.ok(qq.tlyric.includes('[00:10.120]你好世界'));
  assert.ok(!qq.tlyric.includes('//'));

  const mg = parseMiguMrc('[10000,2000]烟(10000,500)洲(10500,600)中(11100,400)学(11500,500)');
  assert.equal(mg.hasWordTiming, true);
  assert.ok(mg.wordLrc.includes('[00:10.000]<00:10.000>烟<00:10.500>洲<00:11.100>中<00:11.500>学'));
});

test('lxmusic-service: searches single source on demand without fan-out, degrades gracefully on failure & blocks non-Migu URLs', async () => {
  let fetchedUrls = [];
  const fakeFetch = async (url) => {
    fetchedUrls.push(String(url));
    const u = String(url);
    if (u.includes('music.163.com')) {
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            code: 200,
            data: {
              resources: [
                { baseInfo: { simpleSongData: { id: 1001, name: '海阔天空', dt: 324000, ar: [{ name: 'Beyond' }], al: { name: '乐与怒', picUrl: 'https://p1.music.126.net/cover.jpg' } } } },
              ],
            },
          });
        },
      };
    }
    if (u.includes('songsearch.kugou.com')) {
      return {
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            data: {
              lists: [
                { FileHash: 'ABCD1234', SongName: '海阔天空', SingerName: 'Beyond', AlbumName: '乐与怒', Duration: 324, Image: '' },
              ],
            },
          });
        },
      };
    }
    throw new Error('simulated upstream error');
  };

  const svc = createLxMusicService({ fetchImpl: fakeFetch, timeoutMs: 2000 });
  // 默认单源 wy：只请求网易云，不并发请求其他平台
  const resWy = await svc.search({ query: '海阔天空', source: 'wy', limit: 10 });
  assert.equal(resWy.source, 'wy');
  assert.equal(resWy.list.length, 1);
  assert.deepEqual(Object.keys(resWy.sources), ['wy']);
  assert.equal(resWy.sources.wy.ok, true);
  assert.ok(fetchedUrls.every((u) => u.includes('music.163.com')));

  // 切换到 kg 后才请求酷狗
  fetchedUrls = [];
  const resKg = await svc.search({ query: '海阔天空', source: 'kg', limit: 10 });
  assert.equal(resKg.source, 'kg');
  assert.equal(resKg.list.length, 1);
  assert.deepEqual(Object.keys(resKg.sources), ['kg']);
  assert.equal(resKg.sources.kg.ok, true);
  assert.ok(fetchedUrls.every((u) => u.includes('songsearch.kugou.com')));

  // 失败单源优雅降级，不抛错
  const resTx = await svc.search({ query: '海阔天空', source: 'tx', limit: 10 });
  assert.equal(resTx.list.length, 0);
  assert.equal(resTx.sources.tx.ok, false);

  // SSRF 防护：传入非咪咕域名不得发起 fetch
  fetchedUrls = [];
  const blocked = await svc.getLyric({ source: 'mg', id: '99', lrcUrl: 'http://127.0.0.1:8080/secret' });
  assert.equal(blocked.rawLrc, '');
  assert.equal(fetchedUrls.length, 0);
});

test('server integration: /api/lxmusic/* validation + WS lyrics:save non-interrupting save & programId auto-bind', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yanzhou-lx-test-'));
  const settingsPath = path.join(dir, 'settings.json');
  const seed = structuredClone(DEFAULT_SETTINGS);
  seed.modules.program.items = [
    { id: 'prog-1', number: '01', type: '独唱', title: '海阔天空', performer: '高二3班', desc: '', cover: '' },
    { id: 'prog-2', number: '02', type: '合唱', title: '绿光', performer: '高一1班', desc: '', cover: '' },
  ];
  seed.modules.program.selectedId = 'prog-1';
  await fs.writeFile(settingsPath, JSON.stringify(seed, null, 2));

  const mockLx = {
    async search({ query, source }) {
      return {
        query,
        source,
        page: 1,
        list: [{ source: 'wy', sourceLabel: '网易云', id: '42', title: '海阔天空', artist: 'Beyond', album: '乐与怒', durationMs: 240000, durationText: '04:00', cover: '' }],
        sources: { wy: { ok: true, count: 1, ms: 5 } },
      };
    },
    async getLyric({ source, id }) {
      return {
        source,
        sourceLabel: '网易云',
        id,
        rawLrc: '[00:10.000]今天我 寒夜里看雪飘过\n[00:20.000]怀着冷却了的心窝飘远方',
        wordLrc: '',
        tlyric: '',
        rlyric: '',
        hasWordTiming: false,
        hasTranslation: false,
        hasPhonetic: false,
      };
    },
  };

  const app = await createPackagingServer({ settingsPath, lxMusic: mockLx, asr: { apiKey: '', connect() {} } });
  try {
    const { port } = await app.listen(0, '127.0.0.1');
    const base = `http://127.0.0.1:${port}`;

    // 1. HTTP 参数校验与正常响应
    const badSearch = await fetch(`${base}/api/lxmusic/search?q=`);
    assert.equal(badSearch.status, 400);
    const badSource = await fetch(`${base}/api/lxmusic/search?q=test&source=evil`);
    assert.equal(badSource.status, 400);
    const okSearch = await (await fetch(`${base}/api/lxmusic/search?q=${encodeURIComponent('海阔天空')}`)).json();
    assert.equal(okSearch.ok, true);
    assert.equal(okSearch.list[0].title, '海阔天空');
    const okLyric = await (await fetch(`${base}/api/lxmusic/lyric?source=wy&id=42`)).json();
    assert.equal(okLyric.ok, true);
    assert.ok(okLyric.rawLrc.includes('今天我'));
    // 封面代理 SSRF 防护：非白名单域名直接 400 拒绝
    const badCover = await fetch(`${base}/api/lxmusic/cover?url=${encodeURIComponent('http://127.0.0.1:3000/settings.json')}`);
    assert.equal(badCover.status, 400);

    // 2. WebSocket: 先载入一首正在播的歌，再用 lyrics:save 存另一首歌并自动绑定 prog-1，验证不打断当前播放
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: base });
    await new Promise((resolve) => ws.once('open', resolve));
    const sendWs = (type, payload) => new Promise((resolve, reject) => {
      const id = `t-${Date.now()}-${Math.random()}`;
      const onMsg = (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.id !== id) return;
        ws.off('message', onMsg);
        if (msg.type === 'error') reject(new Error(msg.message));
        else resolve(msg);
      };
      ws.on('message', onMsg);
      ws.send(JSON.stringify({ type, id, payload }));
    });

    const loadedFirst = await sendWs('lyrics:load', {
      title: '正在演出的歌曲',
      artist: '合唱团',
      doc: [{ start: 0, text: '第一句演出歌词', tokens: [], credit: false, end: 15000 }],
    });
    const activeBefore = loadedFirst.songId;
    assert.ok(activeBefore);

    const savedSecond = await sendWs('lyrics:save', {
      title: '海阔天空',
      artist: 'Beyond',
      programId: 'prog-1',
      doc: [
        { start: 10000, text: '今天我 寒夜里看雪飘过', tokens: [], credit: false },
        { start: 20000, text: '怀着冷却了的心窝飘远方', tokens: [], credit: false, end: 30000 },
      ],
    });
    assert.equal(savedSecond.type, 'lyrics:saved');
    assert.equal(savedSecond.boundProgram, true);
    assert.notEqual(savedSecond.song.id, activeBefore);

    const stateAfter = app.getState().settings;
    // 当前正在演出的歌曲保持纹丝不动！
    assert.equal(stateAfter.modules.lyrics.song.id, activeBefore);
    // 节目 prog-1 已自动关联到新存入的《海阔天空》！
    const prog1 = stateAfter.modules.program.items.find((i) => i.id === 'prog-1');
    assert.equal(prog1.songId, savedSecond.song.id);

    // 3. 大体积（> 16 KiB）带逐字时间戳的 LX Music 歌曲也能通过 lyrics:save 存入可读 .lrc 且重启无损还原
    const bigKaraokeDoc = Array.from({ length: 120 }, (_, i) => {
      const start = i * 2000;
      return {
        start,
        text: '海阔天空一起高歌',
        tokens: [
          { start, text: '海' },
          { start: start + 150, text: '阔' },
          { start: start + 300, text: '天' },
          { start: start + 450, text: '空' },
          { start: start + 600, text: '一' },
          { start: start + 750, text: '起' },
          { start: start + 900, text: '高' },
          { start: start + 1050, text: '歌' },
        ],
        credit: false,
      };
    });
    assert.ok(Buffer.byteLength(JSON.stringify(bigKaraokeDoc)) > 16 * 1024);
    const savedBig = await sendWs('lyrics:save', {
      title: '逐字大曲',
      artist: 'Beyond',
      doc: bigKaraokeDoc,
    });
    assert.equal(savedBig.type, 'lyrics:saved');
    const savedFiles = (await fs.readdir(path.join(dir, 'config', 'lyrics'))).sort();
    assert.ok(savedFiles.includes('海阔天空 - Beyond.lrc'));
    assert.ok(savedFiles.includes('逐字大曲 - Beyond.lrc'));
    assert.ok(savedFiles.every((name) => name.endsWith('.lrc')));

    // 4. composeCleanedLrc 的 [length:] 不早于最后一句末字时间戳
    const clampedEnd = composeCleanedLrc({
      rawLrc: '[03:58.000]末句',
      wordLrc: '[03:58.000]<03:58.000>末<04:01.200>句',
      durationMs: 240000,
      options: { includeWord: true, includeTranslation: false, stripCantonesePhonetic: false, stripEnglishTranslation: false, stripCredits: false },
    });
    assert.ok(!clampedEnd.text.includes('[length:'));

    ws.close();
  } finally {
    await app.close();
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('regression: entity bounds, YRC inline parens, negative offset length, and cover proxy hardening', async () => {
  // 1. Out-of-range numeric HTML entities must not throw RangeError
  assert.equal(decodeHtmlEntities('&#xFFFFFFFF;&#999999999;ok&#65;'), '&#xFFFFFFFF;&#999999999;okA');

  // 2. NetEase YRC preserves literal parentheses within token text
  const yrc = parseNeteaseYrc('[0,3000](0,500,0)你(500,500,0)(合唱)(1000,500,0)好');
  assert.equal(yrc.rawLrc, '[00:00.000]你(合唱)好');
  assert.ok(yrc.wordLrc.includes('(合唱)'));

  // 3. Negative offset + durationMs must not emit a [length:] that fails buildLyricDocument
  const negOffset = composeCleanedLrc({
    rawLrc: '[offset:-5000]\n[00:10.000]末句',
    durationMs: 12000,
    options: { includeWord: false, includeTranslation: false, stripCantonesePhonetic: false, stripEnglishTranslation: false, stripCredits: false },
  });
  assert.ok(!negOffset.text.includes('[length:'));
  assert.equal(buildLyricDocument(parseLrc(negOffset.text)).endError, '');

  // 4. Cover proxy blocks SVG XSS, blocks off-allowlist redirects, limits size, and adds sandbox CSP
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yanzhou-cover-sec-'));
  const settingsPath = path.join(dir, 'settings.json');
  await fs.writeFile(settingsPath, JSON.stringify(DEFAULT_SETTINGS, null, 2));
  const originalFetch = globalThis.fetch;
  const app = await createPackagingServer({ settingsPath, asr: { apiKey: '' } });
  const { port } = await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${port}`;
  try {
    globalThis.fetch = async (url, init) => {
      const href = String(url);
      if (href.startsWith(base)) return originalFetch(url, init);
      if (href.includes('svg.png')) {
        return new Response('<svg xmlns="http://www.w3.org/2000/svg"></svg>', {
          status: 200,
          headers: { 'content-type': 'image/svg+xml' },
        });
      }
      if (href.includes('redir-bad.png')) {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://127.0.0.1:9/internal.png' },
        });
      }
      if (href.includes('redir-ok.png')) {
        return new Response(null, {
          status: 302,
          headers: { location: 'https://y.gtimg.cn/final.png' },
        });
      }
      if (href.includes('final.png')) {
        return new Response(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]), {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }
      if (href.includes('huge.png')) {
        return new Response(Uint8Array.from([1, 2, 3]), {
          status: 200,
          headers: { 'content-type': 'image/png', 'content-length': String(3 * 1024 * 1024) },
        });
      }
      throw new Error(`unexpected fetch: ${href}`);
    };

    const svgRes = await originalFetch(`${base}/api/lxmusic/cover?url=${encodeURIComponent('https://y.gtimg.cn/svg.png')}`);
    assert.equal(svgRes.status, 404);

    const badRedirRes = await originalFetch(`${base}/api/lxmusic/cover?url=${encodeURIComponent('https://y.gtimg.cn/redir-bad.png')}`);
    assert.equal(badRedirRes.status, 400);

    const okRes = await originalFetch(`${base}/api/lxmusic/cover?url=${encodeURIComponent('https://y.gtimg.cn/redir-ok.png')}`);
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('content-type'), 'image/png');
    assert.equal(okRes.headers.get('content-security-policy'), "default-src 'none'; sandbox");

    const hugeRes = await originalFetch(`${base}/api/lxmusic/cover?url=${encodeURIComponent('https://y.gtimg.cn/huge.png')}`);
    assert.equal(hugeRes.status, 413);

    // 5. /api/lxmusic/search rejects source=all to enforce single-source on-demand search
    const allRes = await originalFetch(`${base}/api/lxmusic/search?q=test&source=all`);
    assert.equal(allRes.status, 400);

    // 6. Saving a song with coverUrl downloads and serves local cover via /api/lyrics/cover/:id
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const inbox = [];
    ws.on('message', (d) => inbox.push(JSON.parse(d.toString())));
    const waitMsg = (pred) => new Promise((resolve, reject) => {
      const deadline = Date.now() + 4000;
      const tick = () => {
        const idx = inbox.findIndex(pred);
        if (idx >= 0) return resolve(inbox.splice(idx, 1)[0]);
        if (Date.now() > deadline) return reject(new Error('timeout waiting ws msg'));
        setTimeout(tick, 15);
      };
      tick();
    });
    await new Promise((r) => ws.once('open', r));
    await waitMsg((m) => m.type === 'state');
    ws.send(JSON.stringify({
      type: 'lyrics:save',
      id: 'save-cover-1',
      payload: {
        title: '带封面歌曲',
        artist: '测试歌手',
        coverUrl: 'https://y.gtimg.cn/final.png',
        doc: [{ start: 0, text: '测试歌词第一句', tokens: [], credit: false }],
      },
    }));
    const saved = await waitMsg((m) => m.type === 'lyrics:saved' && m.id === 'save-cover-1');
    assert.ok(saved.song.coverUrl.startsWith(`/api/lyrics/cover/${saved.song.id}`));
    const songsMsg = await waitMsg((m) => m.type === 'lyrics:songs' && m.songs.some((s) => s.id === saved.song.id));
    const entry = songsMsg.songs.find((s) => s.id === saved.song.id);
    assert.ok(entry.coverUrl.startsWith(`/api/lyrics/cover/${saved.song.id}`));
    const localCoverRes = await originalFetch(`${base}${entry.coverUrl}`);
    assert.equal(localCoverRes.status, 200);
    assert.equal(localCoverRes.headers.get('content-type'), 'image/png');
    const localBuf = Buffer.from(await localCoverRes.arrayBuffer());
    assert.deepEqual([...localBuf], [0x89, 0x50, 0x4e, 0x47]);
    ws.close();
  } finally {
    globalThis.fetch = originalFetch;
    await app.close();
    await fs.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('lrc-cleaner: restoredKeys restores individual cleaned lines, rlyric, inline fragments, and tlyric reversibly', () => {
  const sample = {
    rawLrc: [
      '[00:00.000]作词：黄家驹',
      '[00:01.000]作曲：黄家驹',
      '[00:10.000]今天我寒夜里看雪飘过 (gam1 tin1 ngo5)',
      '[00:14.000]怀着冷却了的心窝漂远方',
    ].join('\n'),
    rlyric: [
      '[00:14.000]waai4 zoek6 laang5 koek3 liu5 dik1 sam1 wo1 piu1 jyun5 fong1',
    ].join('\n'),
    tlyric: [
      '[00:10.000]Today I watch the snow drifting in the cold night',
      '[00:14.000]Drifting far away with a cooled heart',
    ].join('\n'),
    title: '海阔天空',
    artist: 'Beyond',
    options: {
      includeWord: false,
      includeTranslation: true,
      stripCantonesePhonetic: true,
      stripEnglishTranslation: true,
      stripCredits: true,
    },
  };

  const cleaned = composeCleanedLrc(sample);
  assert.equal(cleaned.lineCount, 2);
  assert.ok(cleaned.removedItems.length >= 5);
  assert.equal(cleaned.removed.restored, 0);

  const creditItem = cleaned.removedItems.find((i) => i.reason === 'credits' && i.text.includes('作词'));
  const inlineItem = cleaned.removedItems.find((i) => i.scope === 'inline' && i.reason === 'phonetic');
  const rlyricItem = cleaned.removedItems.find((i) => i.scope === 'rlyric' && i.reason === 'phonetic');
  const tlyricItem = cleaned.removedItems.find((i) => i.scope === 'tlyric' && i.reason === 'english' && i.startMs === 10000);
  assert.ok(creditItem && inlineItem && rlyricItem && tlyricItem);

  const restored = composeCleanedLrc({
    ...sample,
    restoredKeys: new Set([creditItem.key, inlineItem.key, rlyricItem.key, tlyricItem.key]),
  });

  assert.equal(restored.removed.restored, 4);
  assert.equal(restored.lineCount, 3);
  assert.ok(restored.text.includes('作词：黄家驹'));
  assert.ok(!restored.text.includes('作曲：黄家驹'));
  assert.ok(restored.text.includes('(gam1 tin1 ngo5)'));
  assert.ok(restored.text.includes('waai4 zoek6 laang5 koek3 liu5'));
  assert.ok(restored.text.includes('Today I watch the snow drifting in the cold night'));
  assert.ok(!restored.text.includes('Drifting far away with a cooled heart'));

  const markedRestored = restored.removedItems.filter((i) => i.restored);
  assert.equal(markedRestored.length, 4);
  const stillCleaned = restored.removedItems.filter((i) => !i.restored);
  assert.ok(stillCleaned.some((i) => i.text.includes('作曲')));
});

test('lrc-cleaner: protects original English chorus/rap in Mandarin songs (e.g. Green Light) and classifies OP/SP/ISRC strictly as credits', () => {
  const greenLightLrc = [
    '[00:00.000]作词: 天天',
    '[00:04.000]Rap: 孙燕姿',
    '[00:27.520]不同于任何意义 你就是绿光',
    '[00:30.500]如此的唯一',
    '[00:32.850]Green Light I\'m searching for you',
    '[00:37.250]Always 不会却步 喔',
    '[00:41.830]真爱 不会结束',
    '[00:45.620]Green Light in my life',
    '[01:06.540]如此的唯一',
    '[01:09.050]Maybe it\'s a myth I\'m seeking you say',
    '[01:10.950]May be it＇s a wild dragon chase anyway 也许这可能是犹如野兽般疯狂的追逐',
    '[01:13.610]But still , I\'m gonna listen to my heart and try',
    '[01:15.890]Pack up all my load',
    '[01:17.470]So long , good-bye',
    '[02:12.480]啦..........',
    '[02:17.020]Green light\'s right here',
    '[03:11.971]制作行政 : 陈韦蒨',
    '[03:12.280]Rap词 : 孙燕姿',
    '[03:13.203]OP : Warner/Chappell Music Taiwan Ltd.',
    '[03:13.356]OP : e-World Music Publishing/BMG Music Publishing Singapore',
    '[03:13.445]SP : BMG Music Publishing Taiwan',
    '[03:13.445]ISRC TW-A53-01-2001',
  ].join('\n');

  const features = detectLyricFeatures({ rawLrc: greenLightLrc, title: '绿光', artist: '孙燕姿' });
  assert.equal(features.hasCredits, true);
  assert.equal(features.hasEnglishTranslation, false);

  // 即使强制开启 stripEnglishTranslation 且未开启 stripCredits，也不得把原唱英文句或 OP/SP 版权行误删为英译
  const onlyEnglish = composeCleanedLrc({
    rawLrc: greenLightLrc,
    title: '绿光',
    artist: '孙燕姿',
    options: {
      includeWord: false,
      includeTranslation: false,
      stripCantonesePhonetic: false,
      stripEnglishTranslation: true,
      stripCredits: false,
    },
  });
  assert.equal(onlyEnglish.removed.english, 0);
  assert.ok(onlyEnglish.text.includes('Green Light I\'m searching for you'));
  assert.ok(onlyEnglish.text.includes('Pack up all my load'));
  assert.ok(onlyEnglish.text.includes('OP : Warner/Chappell Music Taiwan Ltd.'));

  // 勾选 stripCredits 时，OP/SP/ISRC/Rap/制作行政 均准确归类为 credits 清理，原唱英文歌词完整保留
  const withCredits = composeCleanedLrc({
    rawLrc: greenLightLrc,
    title: '绿光',
    artist: '孙燕姿',
    options: {
      includeWord: false,
      includeTranslation: false,
      stripCantonesePhonetic: false,
      stripEnglishTranslation: true,
      stripCredits: true,
    },
  });
  assert.equal(withCredits.removed.english, 0);
  assert.equal(withCredits.removed.credits, 8);
  assert.ok(!withCredits.text.includes('OP :'));
  assert.ok(!withCredits.text.includes('SP :'));
  assert.ok(!withCredits.text.includes('ISRC'));
  assert.ok(!withCredits.text.includes('制作行政'));
  assert.ok(withCredits.text.includes('Green Light I\'m searching for you'));
  assert.ok(withCredits.text.includes('Green light\'s right here'));
});
