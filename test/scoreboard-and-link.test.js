import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { WebSocket } from 'ws';
import { applyScoreboardManagement, rankScoreboardEntries } from '../server/scoreboard-management.js';
import { createPackagingServer } from '../server/server.js';

function connect(port) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { Origin: `http://127.0.0.1:${port}` } });
    const queue = [];
    const waiters = [];
    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString());
      const idx = waiters.findIndex((w) => w.pred(msg));
      if (idx >= 0) {
        const [w] = waiters.splice(idx, 1);
        clearTimeout(w.timer);
        w.resolve(msg);
      } else {
        queue.push(msg);
      }
    });
    ws.once('open', () => resolve({
      send: (obj) => ws.send(JSON.stringify(obj)),
      waitFor(pred, timeout = 4000) {
        const idx = queue.findIndex(pred);
        if (idx >= 0) return Promise.resolve(queue.splice(idx, 1)[0]);
        return new Promise((res, rej) => {
          const timer = setTimeout(() => rej(new Error('waitFor timeout')), timeout);
          waiters.push({ pred, resolve: res, timer });
        });
      },
      close: () => ws.close(),
    }));
    ws.once('error', reject);
  });
}

test('rankScoreboardEntries sorts descending, ties share rank, and skips unscored entries', () => {
  const ranked = rankScoreboardEntries([
    { id: 'a', name: '甲', score: 92.5 },
    { id: 'b', name: '乙', score: null },
    { id: 'c', name: '丙', score: 96 },
    { id: 'd', name: '丁', score: 92.5 },
    { id: 'e', name: '戊', score: 90 },
  ]);
  assert.deepEqual(ranked.map(({ id, rank, score }) => ({ id, rank, score })), [
    { id: 'c', rank: 1, score: 96 },
    { id: 'a', rank: 2, score: 92.5 },
    { id: 'd', rank: 2, score: 92.5 },
    { id: 'e', rank: 4, score: 90 },
  ]);
});

test('applyScoreboardManagement imports performers from program items and supports direct total score edits', () => {
  const initial = { visible: false, viewMode: 'single', label: '现场得分', boardTitle: '实时得分榜', topCount: 5, entries: [], selectedId: null };
  const imported = applyScoreboardManagement(initial, { action: 'import-programs', replace: false }, {
    programItems: [
      { id: 'p1', type: '歌曲', title: '身骑白马', performer: '高二16班 高可心' },
      { id: 'p2', type: '互动', title: '互动游戏', performer: '' },
      { id: 'p3', type: '歌曲', title: '大眠', performer: '高一13班 魏子渝' },
    ],
  });
  assert.equal(imported.entries.length, 2);
  assert.equal(imported.entries[0].name, '高可心');
  assert.equal(imported.entries[0].subtitle, '高二16班');
  assert.equal(imported.entries[0].song, '身骑白马');

  const scored = applyScoreboardManagement(imported, { action: 'set-score', id: imported.entries[0].id, score: 95.4 });
  assert.equal(scored.entries[0].score, 95.4);

  const shown = applyScoreboardManagement({ ...scored, viewMode: 'ranking' }, { action: 'select', id: scored.entries[0].id, mode: 'single', visible: true });
  assert.equal(shown.visible, true);
  assert.equal(shown.viewMode, 'single');
  assert.equal('mode' in shown, false);
  assert.equal(shown.selectedId, scored.entries[0].id);

  // 独立奖项拖拽看板（与分数彻底解耦）：添加班级、跨奖项拖拽移动、同框排序、自定义奖项与删奖自动退回待分配池
  const withClasses = applyScoreboardManagement(shown, {
    action: 'awards-add-items',
    items: [
      { name: '高二（1）班', meta: '' },
      { name: '高二（16）班', meta: '《身骑白马》' },
      { name: '高一（8）班', meta: '' },
    ],
    tierId: null,
  });
  assert.equal(withClasses.awards.pool.length, 3);
  assert.equal(withClasses.entries.length, 2); // 不影响打分榜选手

  const [c1, c2, c3] = withClasses.awards.pool;
  let state = applyScoreboardManagement(withClasses, { action: 'awards-move-item', itemId: c1.id, toTierId: 'tier-first', toIndex: 0 });
  state = applyScoreboardManagement(state, { action: 'awards-move-item', itemId: c2.id, toTierId: 'tier-first', toIndex: 0 });
  assert.deepEqual(state.awards.tiers[0].items.map((i) => i.name), ['高二（16）班', '高二（1）班']);

  // 新增自定义奖项、拖入班级，再删除该奖项验证卡片退回待分配池不丢数据
  state = applyScoreboardManagement(state, { action: 'awards-add-tier', name: '特等奖', style: 'gold' });
  const customTier = state.awards.tiers.at(-1);
  state = applyScoreboardManagement(state, { action: 'awards-move-item', itemId: c3.id, toTierId: customTier.id });
  assert.equal(state.awards.tiers.find((t) => t.id === customTier.id).items.length, 1);

  state = applyScoreboardManagement(state, { action: 'awards-set-meta', title: '艺术节荣誉榜', activeTierId: 'tier-first', viewMode: 'awards', visible: true });
  assert.equal(state.viewMode, 'awards');
  assert.equal(state.awards.title, '艺术节荣誉榜');
  assert.equal(state.awards.activeTierId, 'tier-first');

  state = applyScoreboardManagement(state, { action: 'awards-delete-tier', tierId: customTier.id });
  assert.equal(state.awards.pool.some((i) => i.id === c3.id), true);
});

test('switching program emits lyric cue prompt instead of auto-loading, and dismisses after user switches', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'yz-link-test-'));
  const app = await createPackagingServer({ settingsPath: path.join(dir, 'settings.json'), saveDelayMs: 30 });
  const { port } = await app.listen(0, '127.0.0.1');
  const client = await connect(port);
  try {
    const initial = await client.waitFor((m) => m.type === 'state');
    await client.waitFor((m) => m.type === 'lyrics:state');

    // 导入两首歌到曲库
    client.send({
      type: 'lyrics:load', id: 'l1',
      payload: { title: '歌A', doc: [{ start: 0, text: '第一句A', tokens: [], credit: false }, { start: 5000, text: '第二句A', tokens: [], credit: false }] },
    });
    const songsA = await client.waitFor((m) => m.type === 'lyrics:songs' && m.songs.length === 1);
    const songAId = songsA.songs[0].id;

    client.send({
      type: 'lyrics:load', id: 'l2',
      payload: { title: '歌B', doc: [{ start: 0, text: '第一句B', tokens: [], credit: false }, { start: 5000, text: '第二句B', tokens: [], credit: false }] },
    });
    const songsB = await client.waitFor((m) => m.type === 'lyrics:songs' && m.songs.length === 2);
    const songBId = songsB.songs.find((s) => s.title === '歌B').id;

    // 绑定前两个节目分别关联歌A和歌B
    const [p1, p2] = initial.settings.modules.program.items;
    client.send({ type: 'program:manage', id: 'link-1', payload: { action: 'link-songs', links: { [p1.id]: songAId, [p2.id]: songBId } } });
    await client.waitFor((m) => m.type === 'management:result' && m.id === 'link-1');

    // 当前歌词为歌B（暂停态），切到 p1 不再自动切换歌词，而是广播 prompt 提示窗
    client.send({ type: 'program:manage', id: 'sel-p2', payload: { action: 'select', id: p2.id } });
    await client.waitFor((m) => m.type === 'management:result' && m.id === 'sel-p2');

    client.send({ type: 'program:manage', id: 'sel-p1', payload: { action: 'select', id: p1.id } });
    const cuePrompt = await client.waitFor((m) => m.type === 'program:lyric-cue' && m.status === 'prompt');
    assert.equal(cuePrompt.songId, songAId);
    assert.equal(cuePrompt.songTitle, '歌A');
    assert.equal(cuePrompt.playing, false);

    // 用户点击提示窗的「切换歌词」后才执行 lyrics:select-song，并广播 dismissed 收起双端提示窗
    client.send({ type: 'lyrics:select-song', id: 'manual-switch-a', payload: { id: songAId } });
    const lyricAfter = await client.waitFor((m) => m.type === 'lyrics:state' && m.songId === songAId);
    assert.equal(lyricAfter.transport.playing, false);
    assert.equal(lyricAfter.transport.position, 0);
    const cueDismissed = await client.waitFor((m) => m.type === 'program:lyric-cue' && m.status === 'dismissed' && m.songId === songAId);
    assert.equal(cueDismissed.songId, songAId);

    // 开始播放歌A 后切到 p2，同样不打断播放，广播带 playing=true 的 prompt 提示窗
    client.send({ type: 'lyrics:transport', id: 'play-a', payload: { action: 'play', value: null } });
    await client.waitFor((m) => m.type === 'lyrics:state' && m.transport.playing === true);

    client.send({ type: 'program:manage', id: 'sel-p2-again', payload: { action: 'select', id: p2.id } });
    const cuePlayingPrompt = await client.waitFor((m) => m.type === 'program:lyric-cue' && m.status === 'prompt' && m.songId === songBId);
    assert.equal(cuePlayingPrompt.playing, true);
  } finally {
    client.close();
    await app.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('ticker and scoreboard validate, persist, and clear on emergency stage:clear', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'yz-modules-test-'));
  const app = await createPackagingServer({ settingsPath: path.join(dir, 'settings.json'), saveDelayMs: 30 });
  const { port } = await app.listen(0, '127.0.0.1');
  const client = await connect(port);
  try {
    await client.waitFor((m) => m.type === 'state');
    client.send({
      type: 'patch', id: 'tk-1',
      payload: undefined,
      patch: {
        modules: {
          ticker: { visible: true, text: '中场休息 10 分钟', scrollMode: 'static', speed: 120, boxWidth: 1280 },
        },
      },
    });
    const st1 = await client.waitFor((m) => m.type === 'state' && m.id === 'tk-1');
    assert.equal(st1.settings.modules.ticker.visible, true);
    assert.equal(st1.settings.modules.ticker.text, '中场休息 10 分钟');
    assert.equal(st1.settings.modules.ticker.boxWidth, 1280);

    client.send({
      type: 'patch', id: 'sp-1',
      patch: { modules: { speech: { boxWidth: 1200 } } },
    });
    const stSp = await client.waitFor((m) => m.type === 'state' && m.id === 'sp-1');
    assert.equal(stSp.settings.modules.speech.boxWidth, 1200);

    // speech.boxWidth 上限为 1760，超界应被拒绝
    client.send({
      type: 'patch', id: 'sp-bad',
      patch: { modules: { speech: { boxWidth: 1850 } } },
    });
    const spErr = await client.waitFor((m) => m.type === 'error' && m.id === 'sp-bad');
    assert.ok(spErr.message.includes('1760'));

    client.send({
      type: 'scoreboard:manage', id: 'sb-1',
      payload: { action: 'save', item: { id: 's1', name: '测试选手', subtitle: '高一1班', song: '绿光', score: 94.5, note: '' } },
    });
    await client.waitFor((m) => m.type === 'management:result' && m.id === 'sb-1');

    client.send({
      type: 'scoreboard:manage', id: 'sb-2',
      payload: { action: 'select', id: 's1', mode: 'single', visible: true },
    });
    await client.waitFor((m) => m.type === 'management:result' && m.id === 'sb-2');

    // 应急清屏应一并撤下 ticker 和 scoreboard
    client.send({ type: 'stage:clear', id: 'clr-1' });
    const cleared = await client.waitFor((m) => m.type === 'state' && m.id === 'clr-1');
    assert.equal(cleared.settings.modules.ticker.visible, false);
    assert.equal(cleared.settings.modules.scoreboard.visible, false);
    assert.ok(cleared.cleared.includes('ticker'));
    assert.ok(cleared.cleared.includes('scoreboard'));

    // 关闭后用同一 settings.json 重新启动服务，确保持久化结构可正常通过严格校验
    client.close();
    await app.close();
    const restarted = await createPackagingServer({ settingsPath: path.join(dir, 'settings.json'), saveDelayMs: 30 });
    await restarted.close();
  } finally {
    try { client.close(); } catch {}
    try { await app.close(); } catch {}
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('server supports time:sync clock calibration, state:sync resync, and serverNow in state', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'yz-sync-test-'));
  const app = await createPackagingServer({ settingsPath: path.join(dir, 'settings.json'), saveDelayMs: 30 });
  const { port } = await app.listen(0, '127.0.0.1');
  const client = await connect(port);
  try {
    const initial = await client.waitFor((m) => m.type === 'state');
    assert.equal(typeof initial.serverNow, 'number');
    assert.ok(Math.abs(initial.serverNow - Date.now()) < 5000);

    const sentAt = Date.now();
    client.send({ type: 'time:sync', clientSentAt: sentAt });
    const pong = await client.waitFor((m) => m.type === 'time:sync' && m.clientSentAt === sentAt);
    assert.equal(typeof pong.serverNow, 'number');
    assert.ok(Math.abs(pong.serverNow - Date.now()) < 5000);

    client.send({ type: 'state:sync' });
    const resynced = await client.waitFor((m) => m.type === 'state' && m !== initial);
    assert.equal(typeof resynced.serverNow, 'number');
    assert.ok(resynced.settings?.modules?.countdown);
  } finally {
    try { client.close(); } catch {}
    try { await app.close(); } catch {}
    await rm(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('scoreboard and awards program imports truncate by code point without splitting surrogate pairs', () => {
  const emojiStr = `${'A'.repeat(79)}🎵B`;
  const scoreRes = applyScoreboardManagement({ entries: [], selectedId: null }, { action: 'import-programs', replace: true }, {
    programItems: [{ id: 'p1', title: emojiStr, performer: emojiStr }],
  });
  const scoreName = scoreRes.entries[0].name;
  assert.ok([...scoreName].length <= 80);
  const scoreLast = scoreName.charCodeAt(scoreName.length - 1);
  assert.equal(scoreLast >= 0xD800 && scoreLast <= 0xDBFF, false);

  const awardsRes = applyScoreboardManagement({ entries: [], selectedId: null }, { action: 'awards-import-programs' }, {
    programItems: [{ id: 'p1', title: emojiStr, performer: emojiStr }],
  });
  const awardName = awardsRes.awards.pool[0].name;
  assert.ok([...awardName].length <= 80);
  const awardLast = awardName.charCodeAt(awardName.length - 1);
  assert.equal(awardLast >= 0xD800 && awardLast <= 0xDBFF, false);
});
