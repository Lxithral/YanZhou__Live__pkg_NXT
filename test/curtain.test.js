import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import {
  applyMagneticDetent,
  buildGateWaypoints,
  CURTAIN_DUAL_GATE_STATES,
  CURTAIN_GATE_STATES,
  CURTAIN_STOPS,
  curtainToGateState,
  followDualGateCursor,
  gateStateToPatch,
  gateXYToState,
  normalizeCurtainMode,
  railParamToState,
  railParamToXY,
  stepAlongDualGate,
  stepAlongLGate,
} from '../public/js/core/curtain-slider.js';
import { createPackagingServer, DEFAULT_CURTAIN, DEFAULT_CURTAIN_COUNTDOWN, DEFAULT_SETTINGS } from '../server/server.js';

test('curtain L-rail tangent physics & strong magnetic detent: never teleports through walls, guides cleanly around crimson corner', () => {
  assert.deepEqual([...CURTAIN_STOPS], ['crimson', 'off', 'black']);
  assert.deepEqual([...CURTAIN_GATE_STATES], ['crimson-cd', 'crimson', 'off', 'black']);
  assert.equal(normalizeCurtainMode('black'), 'black');
  assert.equal(normalizeCurtainMode('off'), 'off');
  assert.equal(normalizeCurtainMode('crimson'), 'crimson');
  assert.equal(normalizeCurtainMode('unknown'), 'off');

  // 1D 轨道坐标映射到「└」形 2D 网格
  assert.deepEqual(railParamToXY(0), { x: 0, y: 0 });
  assert.deepEqual(railParamToXY(1), { x: 0, y: 1 });
  assert.deepEqual(railParamToXY(2), { x: 1, y: 1 });
  assert.deepEqual(railParamToXY(3), { x: 2, y: 1 });

  // 强磁吸卡位曲线：离开档位 20% 时实际视觉位移明显小于 10%（真实磁吸阻力）
  assert.equal(applyMagneticDetent(0, 0, 3), 0);
  assert.equal(applyMagneticDetent(1, 0, 3), 1);
  assert.equal(applyMagneticDetent(2, 0, 3), 2);
  assert.equal(applyMagneticDetent(3, 0, 3), 3);
  assert.ok(Math.abs(applyMagneticDetent(1.5, 0, 3) - 1.5) < 1e-6);
  const pulled = applyMagneticDetent(2.2, 0, 3);
  assert.ok(pulled > 2 && pulled < 2.1, `expected strong magnetic hold near 2, got ${pulled}`);

  // 切线防穿墙校验：
  // 1) 在「关 (s=2)」或「黑幕 (s=3)」往上拉，严格顶在槽壁，绝不进入计时档
  assert.equal(stepAlongLGate(2, 0, -2), 2);
  assert.equal(stepAlongLGate(3, 0, -2), 3);
  // 2) 在「计时 (s=0)」直接向右拉，严格顶在竖槽右侧壁，绝不穿墙跳去「关」或「黑幕」
  assert.equal(stepAlongLGate(0, 2, 0), 0);
  // 3) 在「朱红拐角 (s=1)」向上推才进入竖槽「计时」，向左/向下推顶在外壁不动
  assert.equal(stepAlongLGate(1, -1, 0), 1);
  assert.equal(stepAlongLGate(1, 0, 1), 1);
  const climbed = stepAlongLGate(1, 0, -0.8);
  assert.ok(Math.abs(climbed - 0.2) < 1e-6);
  assert.equal(railParamToState(climbed), 'crimson-cd');
  // 4) 沿「└」轨顺序拐弯：计时 (0) -> 向下拉到朱红 (1) -> 向右推到黑幕 (3)
  const downToCorner = stepAlongLGate(0, 0, 1);
  assert.equal(downToCorner, 1);
  const rightToBlack = stepAlongLGate(downToCorner, 2, 0);
  assert.equal(rightToBlack, 3);
  assert.equal(railParamToState(rightToBlack), 'black');

  // 四档位与服务端补丁双向映射（只控显隐）
  assert.deepEqual(gateStateToPatch('crimson-cd'), { mode: 'crimson', showCountdown: true });
  assert.deepEqual(gateStateToPatch('crimson'), { mode: 'crimson', showCountdown: false });
  assert.deepEqual(gateStateToPatch('black'), { mode: 'black', showCountdown: false });
  assert.deepEqual(gateStateToPatch('off'), { mode: 'off', showCountdown: false });
  assert.equal(curtainToGateState({ mode: 'crimson', showCountdown: true }), 'crimson-cd');
  assert.equal(curtainToGateState({ mode: 'black', showCountdown: true }), 'black');

  // 独立双岔滑道校验：朱红↑计时 / 关↑文案 / 黑幕平顶无上岔，两竖岔间不可横向跨槽直跳
  assert.deepEqual([...CURTAIN_DUAL_GATE_STATES], ['crimson-cd', 'off-copy', 'crimson', 'off', 'black']);
  const upToCopy = stepAlongDualGate({ x: 1, y: 1 }, 0, -0.8, { hasOffCopy: true });
  assert.equal(upToCopy.x, 1);
  assert.ok(upToCopy.y < 0.25);
  assert.equal(gateXYToState(upToCopy, { hasOffCopy: true, originState: 'off' }), 'off-copy');
  // 在「文案 (1,0)」横向猛推绝不可跳进「计时 (0,0)」或「黑幕」
  assert.deepEqual(stepAlongDualGate({ x: 1, y: 0 }, -2, 0, { hasOffCopy: true }), { x: 1, y: 0 });
  assert.deepEqual(stepAlongDualGate({ x: 1, y: 0 }, 2, 0, { hasOffCopy: true }), { x: 1, y: 0 });
  // 在「计时 (0,0)」向右推绝不可跨凹谷跳进「文案 (1,0)」
  assert.deepEqual(stepAlongDualGate({ x: 0, y: 0 }, 2, 0, { hasOffCopy: true }), { x: 0, y: 0 });
  // 黑幕 (2,1) 向上推顶在平顶槽壁不动
  assert.deepEqual(stepAlongDualGate({ x: 2, y: 1 }, 0, -2, { hasOffCopy: true }), { x: 2, y: 1 });
  // 文案弹窗关闭回位路径严格沿轨：off-copy -> off 垂直向下；off-copy -> crimson 先下回主轨再左滑
  assert.deepEqual(buildGateWaypoints({ x: 1, y: 0 }, 'off'), [{ x: 1, y: 0 }, { x: 1, y: 1 }]);
  assert.deepEqual(buildGateWaypoints({ x: 1, y: 0 }, 'crimson'), [{ x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]);

  // 1:1 跟手轨道投影：水平滑过「关」即使带轻微手抖上漂也不误勾入「文案」，斜向左上直达「计时」，竖岔槽壁绝不穿墙
  assert.deepEqual(
    followDualGateCursor({ x: 1, y: 1 }, { x: 0.78, y: 0.75 }, { hasOffCopy: true, originState: 'off', totalDxPx: -16, totalDyPx: -5 }),
    { x: 0.78, y: 1 },
  );
  assert.deepEqual(
    followDualGateCursor({ x: 1, y: 1 }, { x: 1.02, y: 0.4 }, { hasOffCopy: true, originState: 'off', totalDxPx: 2, totalDyPx: -14 }),
    { x: 1, y: 0.4 },
  );
  assert.deepEqual(
    followDualGateCursor({ x: 0.35, y: 1 }, { x: 0.15, y: 0.3 }, { hasOffCopy: true, originState: 'off', totalDxPx: -60, totalDyPx: -16 }),
    { x: 0, y: 0.3 },
  );
  assert.deepEqual(
    followDualGateCursor({ x: 0, y: 0.1 }, { x: 1.4, y: 0.1 }, { hasOffCopy: true, originState: 'crimson-cd' }),
    { x: 0, y: 0.1 },
  );
  assert.deepEqual(
    followDualGateCursor({ x: 1, y: 0.1 }, { x: 0.1, y: 0.1 }, { hasOffCopy: true, originState: 'off-copy' }),
    { x: 1, y: 0.1 },
  );
});

test('server curtain sync: validates dual curtain copy & independent curtain countdown without touching stage countdown', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yanzhou-curtain-'));
  const settingsPath = path.join(dir, 'settings.json');
  const legacySettings = structuredClone(DEFAULT_SETTINGS);
  delete legacySettings.curtain;
  await fs.writeFile(settingsPath, JSON.stringify(legacySettings, null, 2));

  const app = await createPackagingServer({ settingsPath, asr: { apiKey: '', connect() {} } });
  try {
    const { port } = await app.listen(0, '127.0.0.1');
    const base = `http://127.0.0.1:${port}`;

    // 旧配置加载时不改写磁盘
    const beforeDisk = await fs.readFile(settingsPath, 'utf8');
    const initial = await (await fetch(`${base}/api/state`)).json();
    assert.equal(initial.settings.curtain, undefined);
    assert.equal(await fs.readFile(settingsPath, 'utf8'), beforeDisk);

    // 默认开场与黑幕应急文案、独立倒计时默认值核对
    assert.equal(DEFAULT_CURTAIN.title, '元旦联欢晚会');
    assert.equal(DEFAULT_CURTAIN.subtitle, '中山市烟洲中学');
    assert.equal(DEFAULT_CURTAIN.wingLeft, '烟雨长洲');
    assert.equal(DEFAULT_CURTAIN.wingRight, '岁启新章');
    assert.equal(DEFAULT_CURTAIN.year, '2027');
    assert.equal(DEFAULT_CURTAIN.seal, '烟洲');
    assert.equal(DEFAULT_CURTAIN.cornerBadge, '');
    assert.equal(DEFAULT_CURTAIN.blackTitle, '直播信号调试中');
    assert.equal(DEFAULT_CURTAIN.blackShowText, true);
    assert.equal(DEFAULT_CURTAIN_COUNTDOWN.label, '距离开场');

    const wsControl = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: base });
    const wsOverlay = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: base });
    await Promise.all([
      new Promise((r) => wsControl.once('open', r)),
      new Promise((r) => wsOverlay.once('open', r)),
    ]);

    const sendCurtainPatch = (curtain) => new Promise((resolve, reject) => {
      const id = `curtain-${Date.now()}-${Math.random()}`;
      const onMsg = (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.id !== id) return;
        wsControl.off('message', onMsg);
        if (msg.type === 'error') reject(new Error(msg.message));
        else resolve(msg);
      };
      wsControl.on('message', onMsg);
      wsControl.send(JSON.stringify({ type: 'patch', id, patch: { curtain } }));
    });

    const waitOverlayState = (predicate) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        wsOverlay.off('message', onMsg);
        reject(new Error('overlay state timeout'));
      }, 2000);
      const onMsg = (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'state' && predicate(msg)) {
          clearTimeout(timer);
          wsOverlay.off('message', onMsg);
          resolve(msg);
        }
      };
      wsOverlay.on('message', onMsg);
    });

    // 朱红幕 + 独立幕布倒计时 + 暗延，不应污染原版 07 倒计时
    const stageCountdownBefore = initial.settings.modules.countdown;
    const now = Date.now();
    const stretch = { anchorAt: now, anchorDisplayMs: 180_000, realEndAt: now + 240_000, pace: 0.75 };
    const overlayCrimson = waitOverlayState((m) => m.settings?.curtain?.mode === 'crimson' && m.settings?.curtain?.showCountdown === true);
    const ackCrimson = await sendCurtainPatch({
      mode: 'crimson',
      showCountdown: true,
      title: '中场休息',
      countdown: { label: '距离下半场', target: '2026-12-20T20:00:00', stretch },
    });
    assert.equal(ackCrimson.settings.curtain.title, '中场休息');
    assert.equal(ackCrimson.settings.curtain.countdown.label, '距离下半场');
    assert.equal(ackCrimson.settings.curtain.countdown.stretch.pace, 0.75);
    assert.equal(ackCrimson.settings.curtain.blackTitle, DEFAULT_CURTAIN.blackTitle);
    assert.deepEqual(ackCrimson.settings.modules.countdown, stageCountdownBefore);
    const recvCrimson = await overlayCrimson;
    assert.equal(recvCrimson.settings.curtain.countdown.label, '距离下半场');

    // 独立修改黑幕紧急事故文案，不污染朱红幕文案
    const ackBlack = await sendCurtainPatch({
      mode: 'black',
      showCountdown: false,
      blackTitle: '画面暂时中断 · 请稍候',
      blackSubtitle: '导播台正在切回现场画面',
      blackShowText: true,
    });
    assert.equal(ackBlack.settings.curtain.mode, 'black');
    assert.equal(ackBlack.settings.curtain.title, '中场休息');
    assert.equal(ackBlack.settings.curtain.blackTitle, '画面暂时中断 · 请稍候');

    const ackOff = await sendCurtainPatch({ mode: 'off', blackShowText: false });
    assert.equal(ackOff.settings.curtain.mode, 'off');
    assert.equal(ackOff.settings.curtain.blackShowText, false);

    // 校验礼制题词、年份与角印读写
    const ackGala = await sendCurtainPatch({
      wingLeft: '厚德博学',
      wingRight: '求是创新',
      year: '2027',
      seal: '烟中',
      cornerBadge: '烟中',
    });
    assert.equal(ackGala.settings.curtain.wingLeft, '厚德博学');
    assert.equal(ackGala.settings.curtain.wingRight, '求是创新');
    assert.equal(ackGala.settings.curtain.cornerBadge, '烟中');

    // 拒绝非法字段与越界值
    await assert.rejects(() => sendCurtainPatch({ mode: 'gold' }), /幕布模式无效/);
    await assert.rejects(() => sendCurtainPatch({ title: '字'.repeat(61) }), /主标题最多 60/);
    await assert.rejects(() => sendCurtainPatch({ wingLeft: '字'.repeat(17) }), /左翼题词最多 16/);
    await assert.rejects(() => sendCurtainPatch({ seal: '字'.repeat(7) }), /竖排小印最多 6/);
    await assert.rejects(() => sendCurtainPatch({ blackTitle: '字'.repeat(61) }), /应急主标题最多 60/);
    await assert.rejects(() => sendCurtainPatch({ blackShowText: 'yes' }), /应急文案开关/);
    await assert.rejects(() => sendCurtainPatch({ showCountdown: 'yes' }), /倒计时开关/);
    await assert.rejects(() => sendCurtainPatch({ countdown: { stretch: { ...stretch, pace: 0.2 } } }), /流速系数/);

    wsControl.close();
    wsOverlay.close();
  } finally {
    await app.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});
