import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import WebSocket from 'ws';
import {
  computeCountdownState,
  computeResumeNormalPatch,
  computeStealthDelayPatch,
  computeStealthExtraPatch,
  computeStealthMaxExtraMs,
  formatLocalDateTime,
  MIN_STEALTH_PACE,
  parseCountdownTarget,
} from '../public/js/render/countdown-renderer.js';
import { resolveVisibleHostSlots } from '../public/js/render/hosts-renderer.js';
import { computeStealthVisualRatio, getStealthButtonBracket } from '../public/js/core/stealth-slider.js';
import { createPackagingServer, DEFAULT_SETTINGS } from '../server/server.js';

test('countdown stealth delay: slows smoothly without backward jump, stacks cleanly, and respects 0.55x anti-freeze floor', () => {
  const t0 = new Date(2026, 11, 20, 19, 0, 0).getTime();
  // 距离开场还有 3 分钟（180s）
  const mod = { target: formatLocalDateTime(t0 + 180_000), stretch: null };

  // 暗延 +1 分钟：180 / 240 = 0.75×，屏幕数字保持 180_000ms 不回跳
  const d1 = computeStealthDelayPatch(mod, 1, t0);
  assert.equal(d1.ok, true);
  assert.equal(d1.clamped, false);
  assert.equal(d1.pace, 0.75);
  assert.equal(d1.patch.stretch.anchorDisplayMs, 180_000);
  assert.equal(d1.patch.stretch.realEndAt, t0 + 240_000);

  // 真实过了 40 秒后：屏幕只走了 30 秒（剩 150s），真实剩 200s
  const mod1 = { ...mod, ...d1.patch };
  const s1 = computeCountdownState(mod1, t0 + 40_000);
  assert.equal(s1.isStretched, true);
  assert.equal(s1.displayMs, 150_000);
  assert.equal(s1.realMs, 200_000);

  // 此时再叠加暗延 +5 分钟：理想流速 150 / 500 = 0.30 < 0.55 -> 自动钳制到 0.55× 防穿帮下限
  const d2 = computeStealthDelayPatch(mod1, 5, t0 + 40_000);
  assert.equal(d2.ok, true);
  assert.equal(d2.clamped, true);
  assert.equal(d2.pace, MIN_STEALTH_PACE);
  assert.equal(d2.patch.stretch.anchorDisplayMs, 150_000);
  assert.equal(d2.realMs, Math.round(150_000 / MIN_STEALTH_PACE));

  // 恢复常速：从当前屏幕剩 150s 平滑切回 1.0×，数字零跳变
  const mod2 = { ...mod1, ...d2.patch };
  const resumed = computeResumeNormalPatch(mod2, t0 + 40_000);
  assert.equal(resumed.ok, true);
  assert.equal(resumed.patch.stretch, null);
  const sAfterResume = computeCountdownState({ ...mod2, ...resumed.patch }, t0 + 40_000);
  assert.equal(sAfterResume.isStretched, false);
  assert.equal(sAfterResume.pace, 1);
  assert.equal(Math.ceil(sAfterResume.displayMs / 1000), 150);

  // 滑块上限与指定秒数微调：180s 时按 0.55x 最慢最多可自然多拖 ~147s
  const bounds = computeStealthMaxExtraMs(mod, t0);
  assert.equal(bounds.curExtraMs, 0);
  assert.ok(bounds.maxExtraMs >= 147_000 && bounds.maxExtraMs <= 148_000);
  const fine = computeStealthExtraPatch(mod, 45, t0);
  assert.equal(fine.ok, true);
  assert.equal(fine.resumed, false);
  assert.equal(fine.pace, 0.8);
  assert.equal(fine.extraMs, 45_000);
  // 滑块拉回 0 秒自动平滑恢复常速
  const backToNormal = computeStealthExtraPatch({ ...mod, ...fine.patch }, 0, t0);
  assert.equal(backToNormal.ok, true);
  assert.equal(backToNormal.resumed, true);
  assert.equal(backToNormal.patch.stretch, null);
  // 滑块连续比例防抖校验：恒定流速下跨多秒计算出的视觉比例完全一致（零跳动）
  const ratioA = computeStealthVisualRatio(computeStealthMaxExtraMs(mod1, t0 + 10_000));
  const ratioB = computeStealthVisualRatio(computeStealthMaxExtraMs(mod1, t0 + 11_000));
  const ratioC = computeStealthVisualRatio(computeStealthMaxExtraMs(mod1, t0 + 40_000));
  assert.ok(Math.abs(ratioA - ratioB) < 1e-6 && Math.abs(ratioB - ratioC) < 1e-6, 'constant pace produces jitter-free visual ratio');

  // 整键拖入滑杆按分钟区间限定范围：+1(0-60), +2(60-120), +3(120-180), +5(180-300) 并受上限钳制
  assert.deepEqual(getStealthButtonBracket(1, 300), { lo: 0, hi: 60, rawLo: 0, rawHi: 60, capped: false, exhausted: false });
  assert.deepEqual(getStealthButtonBracket(2, 300), { lo: 60, hi: 120, rawLo: 60, rawHi: 120, capped: false, exhausted: false });
  assert.deepEqual(getStealthButtonBracket(3, 300), { lo: 120, hi: 180, rawLo: 120, rawHi: 180, capped: false, exhausted: false });
  assert.deepEqual(getStealthButtonBracket(5, 300), { lo: 180, hi: 300, rawLo: 180, rawHi: 300, capped: false, exhausted: false });
  assert.equal(getStealthButtonBracket(3, 150).hi, 150);
  assert.equal(getStealthButtonBracket(3, 150).lo, 120);
});

test('hosts dynamic resolver: adapts automatically across 0..4 checked slots without fixed mode switch', () => {
  const people = [
    { id: 'p1', name: '林知夏', title: '高二(1)班' },
    { id: 'p2', name: '陈星河', title: '高二(2)班' },
    { id: 'p3', name: '周予安', title: '高一(5)班' },
    { id: 'p4', name: '许清和', title: '特邀主持' },
  ];
  const base = { visible: true, focusMode: 'equal', slotCount: 4, activeSlot: 0, people };

  assert.equal(resolveVisibleHostSlots({
    ...base,
    slots: [
      { personId: 'p1', hidden: true },
      { personId: 'p2', hidden: true },
      { personId: 'p3', hidden: true },
      { personId: 'p4', hidden: true },
    ],
  }).length, 0);

  const solo = resolveVisibleHostSlots({
    ...base,
    slots: [
      { personId: 'p1', hidden: true },
      { personId: 'p2', hidden: false },
      { personId: 'p3', hidden: true },
      { personId: 'p4', hidden: true },
    ],
  });
  assert.deepEqual(solo.map((e) => e.person.name), ['陈星河']);

  const trio = resolveVisibleHostSlots({
    ...base,
    slots: [
      { personId: 'p1', hidden: false },
      { personId: 'p2', hidden: false },
      { personId: 'p3', hidden: true },
      { personId: 'p4', hidden: false },
    ],
  });
  assert.deepEqual(trio.map((e) => e.person.name), ['林知夏', '陈星河', '许清和']);
});

test('server validation: accepts countdown stretch & hosts multi/focus modes and rejects out-of-range pace', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'yanzhou-cd-hosts-'));
  const settingsPath = path.join(dir, 'settings.json');
  await fs.writeFile(settingsPath, JSON.stringify(structuredClone(DEFAULT_SETTINGS), null, 2));
  const app = await createPackagingServer({ settingsPath, asr: { apiKey: '', connect() {} } });
  try {
    const { port } = await app.listen(0, '127.0.0.1');
    const base = `http://127.0.0.1:${port}`;
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: base });
    await new Promise((resolve) => ws.once('open', resolve));
    const sendPatch = (mod, values) => new Promise((resolve, reject) => {
      const id = `p-${Date.now()}-${Math.random()}`;
      const onMsg = (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.id !== id) return;
        ws.off('message', onMsg);
        if (msg.type === 'error') reject(new Error(msg.message));
        else resolve(msg);
      };
      ws.on('message', onMsg);
      ws.send(JSON.stringify({ type: 'patch', id, patch: { modules: { [mod]: values } } }));
    });

    const now = Date.now();
    await sendPatch('countdown', {
      stretch: { anchorAt: now, anchorDisplayMs: 120_000, realEndAt: now + 180_000, pace: 0.6667 },
    });
    assert.equal(app.getState().settings.modules.countdown.stretch.pace, 0.6667);

    await assert.rejects(
      () => sendPatch('countdown', {
        stretch: { anchorAt: now, anchorDisplayMs: 120_000, realEndAt: now + 600_000, pace: 0.2 },
      }),
      /0\.55/,
    );

    await sendPatch('countdown', { stretch: null });
    assert.equal(app.getState().settings.modules.countdown.stretch, null);

    await sendPatch('hosts', { displayMode: 'multi', focusMode: 'spotlight', slotCount: 4 });
    assert.equal(app.getState().settings.modules.hosts.displayMode, 'multi');
    assert.equal(app.getState().settings.modules.hosts.focusMode, 'spotlight');

    ws.close();
  } finally {
    await app.close();
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('countdown resume preserves displayed second across sub-second boundaries and target parsing rejects invalid dates/clocks', () => {
  for (const frac of [50, 500, 950]) {
    const baseSec = new Date(2027, 0, 1, 19, 0, 0).getTime();
    const nowMs = baseSec + frac;
    const mod = {
      target: formatLocalDateTime(baseSec + 60_000),
      stretch: { anchorAt: nowMs, anchorDisplayMs: 60_050, realEndAt: nowMs + 90_000, pace: 0.7 },
    };
    const before = Math.ceil(computeCountdownState(mod, nowMs).displayMs / 1000);
    const resumed = computeResumeNormalPatch(mod, nowMs);
    assert.equal(resumed.ok, true);
    const after = Math.ceil(computeCountdownState({ ...mod, ...resumed.patch }, nowMs).displayMs / 1000);
    assert.equal(after, before, `frac=${frac}ms should preserve displayed ${before}s`);
  }
  assert.equal(parseCountdownTarget('25:99'), null);
  assert.equal(parseCountdownTarget('12:60'), null);
  assert.equal(parseCountdownTarget('12:00:60'), null);
  assert.equal(parseCountdownTarget('2027-02-30'), null);
  const localMidnight = parseCountdownTarget('2027-01-01');
  assert.ok(localMidnight);
  assert.equal(localMidnight.getFullYear(), 2027);
  assert.equal(localMidnight.getMonth(), 0);
  assert.equal(localMidnight.getDate(), 1);
  assert.equal(localMidnight.getHours(), 0);
  assert.equal(localMidnight.getMinutes(), 0);
});
