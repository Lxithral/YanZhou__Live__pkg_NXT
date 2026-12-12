import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { createPackagingServer } from '../server/server.js';
import {
  captureVisibilitySnapshot,
  createObsBridge,
  diffVisibilityPatches,
  loadAutoApply,
  loadSceneRules,
  normalizeSceneRules,
  saveAutoApply,
  saveSceneRules,
} from '../public/js/core/obs-bridge.js';

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
}

test('obs-bridge normalizes rules, captures snapshots and computes minimal visibility diffs', () => {
  const modules = {
    logo: { visible: true },
    hosts: { visible: false },
    program: { visible: true },
    ticker: { visible: false },
  };
  const ids = ['logo', 'hosts', 'program', 'ticker'];
  const snap = captureVisibilitySnapshot(modules, ids);
  assert.deepEqual(snap, { logo: true, hosts: false, program: true, ticker: false });

  const normalized = normalizeSceneRules({
    '主舞台': { logo: true, hosts: true, unknown: true, program: 'yes' },
    '': { logo: false },
    '空规则': { unknown: false },
  }, ids);
  assert.deepEqual(normalized, { '主舞台': { logo: true, hosts: true } });

  const diffs = diffVisibilityPatches(modules, { logo: true, hosts: true, program: false }, ids);
  assert.deepEqual(diffs, [
    { moduleId: 'hosts', visible: true },
    { moduleId: 'program', visible: false },
  ]);

  const storage = memoryStorage();
  assert.equal(loadAutoApply(storage), false);
  saveAutoApply(storage, true);
  assert.equal(loadAutoApply(storage), true);
  saveSceneRules(storage, { '开场': snap }, ids);
  assert.deepEqual(loadSceneRules(storage, ids), { '开场': snap });
});

test('obs-bridge degrades gracefully without window.obsstudio and tracks OBS events when present', () => {
  const offline = createObsBridge({ target: {} });
  assert.deepEqual(offline.getState(), {
    available: false,
    pluginVersion: '',
    scene: '',
    streaming: false,
    recording: false,
    paused: false,
  });
  offline.destroy();

  const listeners = new Map();
  const stateUpdates = [];
  const sceneEvents = [];
  const target = {
    obsstudio: {
      pluginVersion: '30.2.0',
      getCurrentScene(cb) { cb({ name: '开场画面' }); },
      getStatus(cb) { cb({ streaming: true, recording: false, recordingPaused: false }); },
    },
    addEventListener(type, fn) { listeners.set(type, fn); },
    removeEventListener(type) { listeners.delete(type); },
  };
  const bridge = createObsBridge({
    target,
    onStateChange: (s) => stateUpdates.push(s),
    onSceneChange: (next, prev) => sceneEvents.push([next, prev]),
  });

  assert.equal(bridge.getState().available, true);
  assert.equal(bridge.getState().scene, '开场画面');
  assert.equal(bridge.getState().streaming, true);
  assert.equal(sceneEvents.length, 0);

  listeners.get('obsSceneChanged')?.({ detail: { name: '歌手演唱' } });
  assert.equal(bridge.getState().scene, '歌手演唱');
  assert.deepEqual(sceneEvents, [['歌手演唱', '开场画面']]);

  listeners.get('obsRecordingStarted')?.();
  assert.equal(bridge.getState().recording, true);
  assert.equal(bridge.getState().paused, false);
  listeners.get('obsRecordingPaused')?.();
  assert.equal(bridge.getState().paused, true);
  listeners.get('obsStreamingStopped')?.();
  assert.equal(bridge.getState().streaming, false);
  assert.ok(stateUpdates.length >= 4);

  bridge.destroy();
  assert.equal(listeners.size, 0);
});

test('packaging server serves dock.html and its assets cleanly', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'yanzhou-dock-'));
  const app = await createPackagingServer({ settingsPath: path.join(dir, 'settings.json') });
  const { port } = await app.listen(0, '127.0.0.1');
  try {
    for (const pathname of ['/dock.html', '/css/dock.css', '/js/dock.js', '/js/core/obs-bridge.js']) {
      const res = await fetch(`http://127.0.0.1:${port}${pathname}`);
      assert.equal(res.status, 200, `${pathname} should return 200`);
      const text = await res.text();
      assert.ok(text.length > 50, `${pathname} should have body`);
    }
  } finally {
    await app.close();
    await rm(dir, { recursive: true, force: true });
  }
});
