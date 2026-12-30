import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { createPackagingServer, DEFAULT_SETTINGS } from '../server/server.js';
import { buildLyricDocument, documentEnd, jsonBytes, LYRIC_BYTES, parseLrc, timelineIndex } from '../public/js/lyrics/lyrics-model.js';
import { createLyricsClock } from '../public/js/lyrics/lyrics-clock.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Register the message listener before opening completes: the server sends its
// initial state immediately, and that message must remain available to tests.
function openClient(url, options) {
  const socket = new WebSocket(url, options);
  const queue = [];
  const waiters = new Set();
  socket.on('message', (data) => {
    const message = JSON.parse(data.toString());
    const waiter = [...waiters].find((entry) => entry.predicate(message));
    if (waiter) {
      waiters.delete(waiter);
      clearTimeout(waiter.timer);
      waiter.resolve(message);
    } else {
      queue.push(message);
    }
  });
  // Errors are handled by the opening promise or individual expectations.
  socket.on('error', () => {});

  return {
    socket,
    ready: new Promise((resolve, reject) => {
      socket.once('open', resolve);
      socket.once('error', reject);
    }),
    send(message) {
      socket.send(JSON.stringify(message));
    },
    waitFor(predicate, timeoutMs = 4000) {
      const index = queue.findIndex(predicate);
      if (index !== -1) return Promise.resolve(queue.splice(index, 1)[0]);
      return new Promise((resolve, reject) => {
        const waiter = { predicate, resolve, reject, timer: null };
        waiter.timer = setTimeout(() => {
          waiters.delete(waiter);
          reject(new Error(`Timed out waiting for a WebSocket message; queued: ${JSON.stringify(queue)}`));
        }, timeoutMs);
        waiters.add(waiter);
      });
    },
    close() {
      for (const waiter of waiters) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error('Client closed while awaiting a message'));
      }
      waiters.clear();
      socket.terminate();
    },
  };
}

async function fixture(t, options = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), 'yanzhou-live-tests-'));
  const settingsPath = path.join(directory, 'settings.json');
  const applications = new Set();
  const clients = new Set();
  t.after(async () => {
    for (const client of clients) client.close();
    for (const app of applications) await app.close();
    // Keep the tiny, independently generated fixtures for diagnosis. No
    // recursive deletion touches user directories or project settings.
  });
  return {
    directory,
    settingsPath,
    async start(extraOptions = {}) {
      const app = await createPackagingServer({
        settingsPath,
        saveDelayMs: 120,
        rootDir: projectRoot,
        ...options,
        ...extraOptions,
      });
      applications.add(app);
      const address = await app.listen(0, '127.0.0.1');
      return { app, url: `http://127.0.0.1:${address.port}`, wsUrl: `ws://127.0.0.1:${address.port}/ws` };
    },
    async stop(app) {
      await app.close();
      applications.delete(app);
    },
    async connect(wsUrl, options) {
      const client = openClient(wsUrl, options);
      clients.add(client);
      await client.ready;
      return client;
    },
  };
}

test('a control change immediately reaches another client and is saved on disk', async (t) => {
  const setup = await fixture(t);
  const { wsUrl } = await setup.start();
  const controller = await setup.connect(wsUrl);
  const overlay = await setup.connect(wsUrl);
  const initial = await controller.waitFor((message) => message.type === 'state');
  const overlayInitial = await overlay.waitFor((message) => message.type === 'state');
  assert.deepEqual(overlayInitial.settings, initial.settings);
  assert.equal(initial.settings.version, 5);
  assert.deepEqual(Object.keys(initial.settings.modules), ['logo', 'hosts', 'program', 'lyrics', 'speech', 'eventMark', 'countdown', 'ticker', 'scoreboard']);

  controller.send({ type: 'patch', id: 'custom-logo', patch: { modules: { logo: {
    title: '校园开放日', subtitle: 'LIVE · 2026', textColor: '#abcdef',
    x: 123, y: 67, scale: 1.25, opacity: 82, animation: { enter: 'slide-left', duration: 480 },
  } } } });

  const controllerState = await controller.waitFor((message) => message.type === 'state' && message.settings.modules.logo.title === '校园开放日');
  const overlayState = await overlay.waitFor((message) => message.type === 'state' && message.settings.modules.logo.title === '校园开放日');
  assert.deepEqual(overlayState.settings, controllerState.settings);
  assert.equal(overlayState.settings.modules.logo.x, 123);
  assert.equal(overlayState.settings.modules.logo.scale, 1.25);
  assert.equal(overlayState.settings.modules.logo.textColor, '#ABCDEF');
  assert.equal(overlayState.settings.modules.logo.animation.enter, 'slide-left');
  assert.deepEqual(overlayState.settings.modules.logo.animation, { enter: 'slide-left', exit: 'fade-down', duration: 480 });
  assert.ok(controllerState.revision > initial.revision);

  await controller.waitFor((message) => message.type === 'saved' && message.revision >= controllerState.revision);
  const persisted = JSON.parse(await readFile(setup.settingsPath, 'utf8'));
  assert.deepEqual(persisted, controllerState.settings);
});

test('rapid changes retain the final value and restarting restores it', async (t) => {
  const setup = await fixture(t);
  const first = await setup.start();
  const controller = await setup.connect(first.wsUrl);
  await controller.waitFor((message) => message.type === 'state');
  for (let index = 0; index < 40; index += 1) {
    controller.send({ type: 'patch', id: `drag-${index}`, patch: { modules: { logo: { x: 80 + index, y: 60 + index } } } });
  }
  const final = await controller.waitFor((message) => message.type === 'state' && message.settings.modules.logo.x === 119);
  await controller.waitFor((message) => message.type === 'saved' && message.revision >= final.revision);
  assert.equal(JSON.parse(await readFile(setup.settingsPath, 'utf8')).modules.logo.x, 119);
  controller.close();
  await setup.stop(first.app);

  const restarted = await setup.start();
  const overlay = await setup.connect(restarted.wsUrl);
  const restored = await overlay.waitFor((message) => message.type === 'state');
  assert.deepEqual(restored.settings, final.settings);
});

test('closing the server flushes an edit before the debounce interval', async (t) => {
  const setup = await fixture(t, { saveDelayMs: 60000 });
  const { app, wsUrl } = await setup.start();
  const controller = await setup.connect(wsUrl);
  await controller.waitFor((message) => message.type === 'state');
  controller.send({ type: 'patch', id: 'last-edit', patch: { modules: { logo: { title: '退出前的最后修改', visible: false } } } });
  await controller.waitFor((message) => message.type === 'state' && message.settings.modules.logo.title === '退出前的最后修改');
  controller.close();
  await setup.stop(app);
  const persisted = JSON.parse(await readFile(setup.settingsPath, 'utf8'));
  assert.equal(persisted.modules.logo.title, '退出前的最后修改');
  assert.equal(persisted.modules.logo.visible, false);
});

test('invalid patches are rejected atomically and leave saved settings unchanged', async (t) => {
  const setup = await fixture(t);
  const { app, wsUrl } = await setup.start();
  const controller = await setup.connect(wsUrl);
  await controller.waitFor((message) => message.type === 'state');
  const before = structuredClone(app.getState());
  const diskBefore = await readFile(setup.settingsPath, 'utf8');
  const cases = [
    { modules: { logo: { color: '#12ab34', x: 'not-a-number' } } },
    { modules: { logo: { unknownSetting: true } } },
    { modules: { logo: { scale: null } } },
    { modules: { logo: { scale: -1 } } },
    { modules: { logo: { title: 'x'.repeat(1000) } } },
    { modules: { logo: { color: 'red' } } },
    { modules: { logo: { visible: 'yes' } } },
    { modules: { logo: { showMark: 'yes' } } },
    { modules: { logo: { weight: 100 } } },
    { modules: { logo: { weight: 'bold' } } },
    { modules: { hosts: { slotCount: 0 } } },
    { modules: { hosts: { slotCount: 5 } } },
    { modules: { logo: {} } },
    { modules: { hosts: { names: 'y'.repeat(400) } } },
    { modules: { hosts: { accentColor: '#12345' } } },
    { modules: { program: { animation: { enter: 'spin' } } } },
    { modules: { program: { animation: { duration: 50 } } } },
    { modules: { program: { animation: {} } } },
    { modules: { program: { current: 'z'.repeat(200) } } },
    { modules: { program: { queue: '长'.repeat(81) } } },
    { modules: { nope: { x: 1 } } },
    { modules: { logo: { x: 1 }, hosts: { x: 1 } } },
    { modules: { logo: { x: 1 }, unknown: { x: 1 } } },
    { canvas: { width: 1280 } },
    {},
  ];
  for (const [index, patch] of cases.entries()) {
    const id = `invalid-${index}`;
    controller.send({ type: 'patch', patch, id });
    const error = await controller.waitFor((message) => message.type === 'error' && (!message.id || message.id === id));
    assert.equal(typeof error.message, 'string');
    assert.ok(error.message.length > 0);
    assert.deepEqual(app.getState(), before, `Invalid case ${index} partially changed state`);
  }
  assert.equal(await readFile(setup.settingsPath, 'utf8'), diskBefore);
});

test('static pages and assets are served without exposing configuration or traversal paths', async (t) => {
  const setup = await fixture(t);
  await mkdir(path.join(setup.directory, 'public'));
  await mkdir(path.join(setup.directory, 'assets'));
  await writeFile(path.join(setup.directory, 'public', 'control.html'), '<!doctype html><title>control fixture</title>');
  await writeFile(path.join(setup.directory, 'public', 'overlay.html'), '<!doctype html><title>overlay fixture</title>');
  await writeFile(path.join(setup.directory, 'assets', 'logo.png'), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  await writeFile(path.join(setup.directory, 'secret.txt'), 'private fixture outside the served roots');
  const { url } = await setup.start({ rootDir: setup.directory });

  const control = await fetch(`${url}/control.html`);
  assert.equal(control.status, 200);
  assert.match(control.headers.get('content-type'), /text\/html/);
  assert.match(await control.text(), /control fixture/);
  const overlay = await fetch(`${url}/overlay.html`);
  assert.equal(overlay.status, 200);
  assert.match(await overlay.text(), /overlay fixture/);
  const image = await fetch(`${url}/assets/logo.png`);
  assert.equal(image.status, 200);
  assert.match(image.headers.get('content-type'), /image\/png/);

  for (const route of ['/settings.json', '/secret.txt', '/assets/%2e%2e%2fsecret.txt', '/assets/%2e%2e%5csecret.txt', '/%00']) {
    const response = await fetch(`${url}${route}`);
    assert.notEqual(response.status, 200, `Unexpectedly served ${route}`);
    assert.doesNotMatch(await response.text(), /private fixture outside the served roots|YANZHOU/);
  }
});

test('a corrupt settings file is reported rather than silently overwritten', async (t) => {
  const setup = await fixture(t);
  const original = '{ this is not valid JSON; preserve it for repair';
  await writeFile(setup.settingsPath, original);
  await assert.rejects(setup.start());
  assert.equal(await readFile(setup.settingsPath, 'utf8'), original);
});

test('a version 1 settings file is migrated to the module format in place', async (t) => {
  const setup = await fixture(t);
  const legacy = {
    version: 1,
    canvas: { width: 1920, height: 1080 },
    logo: {
      visible: true,
      title: 'YZBTVS',
      subtitle: '',
      color: '#ffffff',
      textColor: '#ffaa00',
      x: 146,
      y: 98,
      scale: 0.67,
      opacity: 100,
    },
  };
  await writeFile(setup.settingsPath, JSON.stringify(legacy));
  const { app } = await setup.start();

  const state = app.getState();
  assert.equal(state.settings.version, 5);
  assert.equal(state.settings.modules.logo.title, 'YZBTVS');
  assert.equal(Object.hasOwn(state.settings.modules.logo, 'color'), false);
  assert.equal(state.settings.modules.logo.textColor, '#FFAA00');
  assert.equal(state.settings.modules.logo.x, 146);
  assert.equal(state.settings.modules.logo.showMark, true);
  assert.equal(state.settings.modules.logo.weight, 500);
  assert.deepEqual(state.settings.modules.logo.animation, { enter: 'fade-up', exit: 'fade-down', duration: 600 });
  assert.equal(state.settings.modules.hosts.visible, false);
  assert.equal(state.settings.modules.program.visible, false);
  assert.equal(state.settings.modules.program.current, DEFAULT_SETTINGS.modules.program.current);

  const persisted = JSON.parse(await readFile(setup.settingsPath, 'utf8'));
  assert.equal(persisted.version, 5);
  assert.equal(persisted.modules.logo.title, 'YZBTVS');
  assert.equal(persisted.modules.logo.showMark, true);
  assert.equal(persisted.modules.logo.weight, 500);
  assert.equal(persisted.modules.hosts.label, '主持人');
  assert.equal(persisted.modules.program.label, '正在演出');
});

test('a version 2 settings file gains the logo mark and weight flags and keeps every other value', async (t) => {
  const setup = await fixture(t);
  const v2 = {
    version: 2,
    canvas: { width: 1920, height: 1080 },
    modules: {
      logo: {
        visible: true, showMark: undefined, title: 'YZBTVS', subtitle: '',
        color: '#FFFFFF', textColor: '#FFAA00', x: 146, y: 98, scale: 0.67, opacity: 100,
        animation: { enter: 'fade-up', exit: 'fade-down', duration: 600 },
      },
      hosts: {
        visible: true, label: '主持', names: '张三', accentColor: '#D4AB78', textColor: '#F4F0E8',
        x: 96, y: 912, scale: 1, opacity: 100,
        animation: { enter: 'fade-up', exit: 'fade-down', duration: 600 },
      },
      program: {
        visible: false, label: '正在演出', current: '节目名称', nextLabel: '接下来', next: '下一个节目',
        accentColor: '#D4AB78', textColor: '#F4F0E8', x: 1376, y: 912, scale: 1, opacity: 100,
        animation: { enter: 'fade-up', exit: 'fade-down', duration: 600 },
      },
    },
  };
  delete v2.modules.logo.showMark;
  await writeFile(setup.settingsPath, JSON.stringify(v2));
  const { wsUrl } = await setup.start();
  const controller = await setup.connect(wsUrl);
  const initial = await controller.waitFor((message) => message.type === 'state');

  assert.equal(initial.settings.version, 5);
  assert.equal(initial.settings.modules.logo.showMark, true);
  assert.equal(initial.settings.modules.logo.weight, 500);
  assert.equal(initial.settings.modules.hosts.slotCount, 2);
  assert.equal(initial.settings.modules.logo.title, 'YZBTVS');
  assert.equal(initial.settings.modules.hosts.names, '张三');

  controller.send({ type: 'patch', id: 'hide-mark', patch: { modules: { logo: { showMark: false } } } });
  const hidden = await controller.waitFor((message) => message.type === 'state' && message.settings.modules.logo.showMark === false);
  await controller.waitFor((message) => message.type === 'saved' && message.revision >= hidden.revision);
  const persisted = JSON.parse(await readFile(setup.settingsPath, 'utf8'));
  assert.equal(persisted.version, 5);
  assert.equal(persisted.modules.logo.showMark, false);
  assert.equal(persisted.modules.logo.title, 'YZBTVS');
});

test('the hosts and program modules sync their content, style and animation to every client', async (t) => {
  const setup = await fixture(t);
  const { wsUrl } = await setup.start();
  const controller = await setup.connect(wsUrl);
  const overlay = await setup.connect(wsUrl);
  await controller.waitFor((message) => message.type === 'state');
  await overlay.waitFor((message) => message.type === 'state');

  controller.send({ type: 'patch', id: 'hosts-1', patch: { modules: { hosts: {
    visible: true,
    label: '主持',
    names: '王一\n李二\n张三',
    accentColor: '#abcdef',
    textColor: '#fefefe',
    x: 120,
    y: 800,
    animation: { enter: 'slide-left', exit: 'fade', duration: 450 },
  } } } });

  const hostsState = await controller.waitFor((message) => message.type === 'state' && message.settings.modules.hosts.label === '主持');
  const hostsOverlay = await overlay.waitFor((message) => message.type === 'state' && message.settings.modules.hosts.label === '主持');
  assert.deepEqual(hostsOverlay.settings.modules.hosts, hostsState.settings.modules.hosts);
  assert.equal(hostsState.settings.modules.hosts.names, '王一\n李二\n张三');
  assert.equal(hostsState.settings.modules.hosts.accentColor, '#ABCDEF');
  assert.deepEqual(hostsState.settings.modules.hosts.animation, { enter: 'slide-left', exit: 'fade', duration: 450 });

  controller.send({ type: 'patch', id: 'program-1', patch: { modules: { program: {
    visible: true, current: '开场舞', next: '合唱', nextLabel: '接下来', x: 1320, y: 820,
  } } } });
  const programState = await controller.waitFor((message) => message.type === 'state' && message.settings.modules.program.current === '开场舞');
  const programOverlay = await overlay.waitFor((message) => message.type === 'state' && message.settings.modules.program.current === '开场舞');
  assert.deepEqual(programOverlay.settings.modules.program, programState.settings.modules.program);
  assert.equal(programState.settings.modules.program.next, '合唱');
  assert.ok(programState.revision > hostsState.revision);

  await controller.waitFor((message) => message.type === 'saved' && message.revision >= programState.revision);
  const persisted = JSON.parse(await readFile(setup.settingsPath, 'utf8'));
  assert.deepEqual(persisted, programState.settings);
});

test('settings with unknown modules or incomplete module data are rejected without overwriting', async (t) => {
  const setup = await fixture(t);
  const original = JSON.stringify({
    version: 2,
    canvas: { width: 1920, height: 1080 },
    modules: {
      logo: {
        visible: true, title: 'x', subtitle: '', color: '#FFFFFF', textColor: '#FFFFFF',
        x: 0, y: 0, scale: 1, opacity: 100,
        animation: { enter: 'fade', exit: 'fade', duration: 600 },
      },
      ghosts: {},
    },
  }, null, 2);
  await writeFile(setup.settingsPath, original);
  await assert.rejects(setup.start());
  assert.equal(await readFile(setup.settingsPath, 'utf8'), original);

  const missingAnimation = JSON.stringify({
    version: 2,
    canvas: { width: 1920, height: 1080 },
    modules: {
      logo: {
        visible: true, title: 'x', subtitle: '', color: '#FFFFFF', textColor: '#FFFFFF',
        x: 0, y: 0, scale: 1, opacity: 100,
      },
    },
  }, null, 2);
  await writeFile(setup.settingsPath, missingAnimation);
  await assert.rejects(setup.start());
  assert.equal(await readFile(setup.settingsPath, 'utf8'), missingAnimation);
});

const demoDoc = [
  { start: 0, text: '开场', tokens: [{ start: 0, text: '开' }, { start: 750, text: '场' }], credit: false },
  { start: 3000, text: '下一句', tokens: [], credit: false },
  { start: 12000, text: '最后一句', tokens: [], credit: false },
];

function lyricCommand(client, type, payload, id = type) {
  client.send({ type, payload, id });
  return client.waitFor((message) => message.id === id);
}

test('LRC preview accepts mixed scripts and timestamps while reporting bad rows', () => {
  const entries = parseLrc('\uFEFF[ti:彩排]\r\n[00:00]编曲：测试\n错误行\n[00:01.20]<00:01.200>烟洲 <00:02.000>live again\n[00:03.50]普通歌词\n[00:03.50]重复\n[00:04.00]<00:03.00>逆序');
  assert.equal(entries[1].number, 3);
  assert.match(entries[1].error, /行时间戳/);
  assert.match(entries.at(-1).error, /顺序/);
  const { doc, errors } = buildLyricDocument(entries);
  assert.equal(doc.length, 3);
  assert.equal(errors.length, 1);
  assert.equal(doc[0].credit, true);
  assert.deepEqual(doc[1].tokens.filter((token) => token.text.trim()).map((token) => token.text), ['烟', '洲', 'live', 'again']);
  assert.equal(doc[2].tokens.length, 0);
  assert.equal(timelineIndex(doc, 1200), 1);
  assert.equal(timelineIndex(doc, 4300), doc.length - 1);
  assert.equal(timelineIndex(doc, documentEnd(doc)), doc.length);
  const overlaps = buildLyricDocument(parseLrc('[00:01]<00:02.50>越界\n[00:01]重复\n[00:02]有效'));
  assert.deepEqual(overlaps.doc.map((line) => line.text), ['有效']);
  assert.equal(overlaps.errors.length, 2);
  entries[2].skip = true;
  assert.equal(buildLyricDocument(entries).doc.some((line) => line.start === 1200), false);
});

test('lyrics load enforces the exact UTF-8 document boundary and retains prior data on error', async (t) => {
  const setup = await fixture(t);
  const { wsUrl, app } = await setup.start();
  const client = await setup.connect(wsUrl);
  const observer = await setup.connect(wsUrl);
  const doc = [];
  let size = jsonBytes(doc);
  for (let index = 0; size < LYRIC_BYTES; index += 1) {
    const line = { start: index * 1000, text: '', tokens: [], credit: false };
    const overhead = jsonBytes(line) + Number(index > 0);
    const length = Math.min(500, LYRIC_BYTES - size - overhead);
    if (length < 1) {
      doc.at(-1).text += 'x'.repeat(LYRIC_BYTES - size);
      break;
    }
    line.text = '字'.repeat(Math.floor(length / 3)) + 'x'.repeat(length % 3);
    doc.push(line);
    size += overhead + length;
  }
  assert.equal(jsonBytes(doc), LYRIC_BYTES);
  const accepted = await lyricCommand(client, 'lyrics:load', { doc }, 'load-boundary');
  assert.equal(accepted.type, 'lyrics:state');
  assert.equal(accepted.manual.lines, null);
  assert.deepEqual((await observer.waitFor((message) => message.id === accepted.id)).doc, doc);
  doc.at(-1).text += 'x';
  const rejected = await lyricCommand(client, 'lyrics:load', { doc }, 'load-over');
  assert.equal(rejected.type, 'error');
  assert.match(rejected.message, /200 KiB/);
  assert.equal(jsonBytes(app.getState().settings.modules.lyrics.doc), LYRIC_BYTES);
});

test('one LRC load shares all lines with manual and preserves the committed on-air sentence', async (t) => {
  const setup = await fixture(t);
  const first = await setup.start();
  const client = await setup.connect(first.wsUrl);
  await lyricCommand(client, 'lyrics:manual', { action: 'load', value: ['旧歌', '旧歌下一句'] });
  await lyricCommand(client, 'lyrics:manual', { action: 'auto', value: 5 });
  await lyricCommand(client, 'lyrics:onair', { source: 'manual' });
  const loaded = await lyricCommand(client, 'lyrics:load', { doc: demoDoc });
  assert.deepEqual(loaded.doc, demoDoc);
  assert.equal(loaded.manual.lines, null);
  assert.equal(loaded.manual.current, '旧歌');
  assert.equal(loaded.manual.index, null);
  assert.equal(loaded.manual.remaining, null);
  assert.equal(loaded.source, 'manual');
  const clock = createLyricsClock();
  clock.apply(loaded);
  assert.deepEqual(clock.lines, demoDoc.map((line) => line.text));

  const stepped = await lyricCommand(client, 'lyrics:manual', { action: 'step', value: 1 });
  assert.equal(stepped.manual.current, demoDoc[0].text);
  assert.equal(stepped.manual.next, demoDoc[1].text);
  await setup.stop(first.app);
  const restarted = await setup.start();
  const reconnect = await setup.connect(restarted.wsUrl);
  const state = await reconnect.waitFor((message) => message.type === 'lyrics:state');
  clock.apply(state);
  assert.equal(state.armed, true);
  assert.equal(state.source, 'manual');
  assert.deepEqual(clock.lines, demoDoc.map((line) => line.text));
  assert.equal(state.manual.index, 0);
});

test('legacy prepared songs do not affect ordinary lyric playout or program changes', async (t) => {
  const setup = await fixture(t);
  const config = structuredClone(DEFAULT_SETTINGS);
  const [first, second] = config.modules.program.items;
  const songId = 'a'.repeat(32);
  first.songId = songId;
  config.modules.lyrics.preparedSong = { programId: first.id, songId };
  const songDirectory = path.join(setup.directory, 'config', 'lyrics');
  await mkdir(songDirectory, { recursive: true });
  await writeFile(path.join(songDirectory, songId + '.json'), JSON.stringify({ title: first.title, updatedAt: 0, doc: demoDoc }));
  await writeFile(setup.settingsPath, JSON.stringify(config));
  const { app, wsUrl } = await setup.start();
  const operator = await setup.connect(wsUrl);
  const songs = await operator.waitFor((message) => message.type === 'lyrics:songs');
  assert.equal(songs.prepared, undefined);
  operator.send({ type: 'program:manage', id: 'link-saved', payload: { action: 'save', item: first } });
  await operator.waitFor((message) => message.type === 'management:result' && message.id === 'link-saved');
  assert.equal((await lyricCommand(operator, 'lyrics:take-prepared', { id: songId, source: 'manual' })).type, 'error');
  const selected = await lyricCommand(operator, 'lyrics:select-song', { id: songId });
  assert.equal(selected.songId, songId);
  await lyricCommand(operator, 'lyrics:onair', { source: 'manual' });
  operator.send({ type: 'program:manage', id: 'cue-second', payload: { action: 'select', id: second.id } });
  await operator.waitFor((message) => message.type === 'management:result' && message.id === 'cue-second');
  const { program, lyrics } = app.getState().settings.modules;
  assert.equal(program.items[0].songId, songId);
  assert.equal(program.selectedId, second.id);
  assert.equal(lyrics.preparedSong, undefined);
  assert.equal(lyrics.song.id, songId);
  assert.equal(lyrics.armed, true);
});

test('emergency clear hides temporary modules together and preserves corner marks and the lyric session', async (t) => {
  const setup = await fixture(t);
  const config = structuredClone(DEFAULT_SETTINGS);
  for (const module of Object.values(config.modules)) module.visible = true;
  await writeFile(setup.settingsPath, JSON.stringify(config));
  const { wsUrl } = await setup.start();
  const operator = await setup.connect(wsUrl);
  const viewer = await setup.connect(wsUrl);
  await lyricCommand(operator, 'lyrics:manual', { action: 'load', value: ['当前句'] }, 'load-manual');
  await lyricCommand(operator, 'lyrics:onair', { source: 'manual' }, 'push-manual');
  operator.send({ type: 'stage:clear', id: 'clear' });
  const cleared = await viewer.waitFor((message) => message.id === 'clear' && message.type === 'state');
  for (const key of ['hosts', 'program', 'lyrics', 'speech', 'ticker', 'scoreboard']) {
    assert.equal(cleared.settings.modules[key].visible, false);
    assert.deepEqual(cleared.settings.modules[key].animation, config.modules[key].animation);
  }
  assert.deepEqual(cleared.cleared, ['hosts', 'program', 'lyrics', 'speech', 'ticker', 'scoreboard']);
  assert.equal(cleared.settings.modules.logo.visible, true);
  assert.equal(cleared.settings.modules.eventMark.visible, true);
  assert.equal(cleared.settings.modules.lyrics.armed, true);
  await viewer.waitFor((message) => message.type === 'saved' && message.revision === cleared.revision);
  const saved = JSON.parse(await readFile(setup.settingsPath, 'utf8'));
  assert.equal(saved.modules.lyrics.manual.current, '当前句');
  assert.equal(saved.modules.lyrics.visible, false);
  operator.send({ type: 'stage:clear', id: 'clear-again' });
  assert.equal((await viewer.waitFor((message) => message.id === 'clear-again')).revision, cleared.revision);
});

test('an existing timeline-only import is available in manual without importing again', async (t) => {
  const setup = await fixture(t);
  const first = await setup.start();
  const settings = first.app.getState().settings;
  await setup.stop(first.app);
  settings.modules.lyrics.doc = demoDoc;
  await writeFile(setup.settingsPath, JSON.stringify(settings));

  const { wsUrl } = await setup.start();
  const client = await setup.connect(wsUrl);
  const initial = await client.waitFor((message) => message.type === 'lyrics:state');
  const catalog = await client.waitFor((message) => message.type === 'lyrics:songs');
  const clock = createLyricsClock();
  clock.apply(initial);
  assert.deepEqual(clock.lines, demoDoc.map((line) => line.text));
  assert.equal(catalog.songs.length, 1);
  const config = path.join(setup.directory, 'config', 'lyrics');
  assert.deepEqual(await readdir(config), ['旧版歌词.lrc']);
  const persisted = JSON.parse(await readFile(setup.settingsPath, 'utf8'));
  assert.deepEqual(persisted.modules.lyrics.doc, []);
  const backup = JSON.parse(await readFile(`${setup.settingsPath}.pre-library.bak`, 'utf8'));
  assert.deepEqual(backup.modules.lyrics.doc, demoDoc);
  const selected = await lyricCommand(client, 'lyrics:manual', { action: 'select', value: 1 });
  assert.equal(selected.manual.current, demoDoc[1].text);
});

test('song files survive restart, same titles coexist, and explicit replacement keeps the other version', async (t) => {
  const setup = await fixture(t);
  const first = await setup.start();
  const client = await setup.connect(first.wsUrl);
  const catalog = () => client.waitFor((message) => message.type === 'lyrics:songs');
  await catalog();
  const alternate = [{ start: 100, text: '另一版', tokens: [], credit: false }];
  const saveKey = '1'.repeat(32);
  await lyricCommand(client, 'lyrics:load', { title: '校园彩排', doc: demoDoc, saveKey }, 'save-first');
  const firstSong = await catalog();
  await lyricCommand(client, 'lyrics:load', { title: '校园彩排', doc: demoDoc, saveKey }, 'retry-first');
  assert.deepEqual(await catalog(), firstSong);

  await lyricCommand(client, 'lyrics:load', { title: '校园彩排', doc: alternate }, 'save-second');
  const secondSong = await catalog();
  assert.equal(secondSong.songs.length, 2);
  assert.notEqual(secondSong.activeId, firstSong.activeId);
  const config = path.join(setup.directory, 'config', 'lyrics');
  const firstFiles = (await readdir(config)).sort();
  assert.deepEqual(firstFiles, ['校园彩排 (2).lrc', '校园彩排.lrc']);
  const firstRaw = await readFile(path.join(config, '校园彩排.lrc'), 'utf8');
  assert.match(firstRaw, /\[ti:校园彩排\]/u);
  assert.deepEqual(buildLyricDocument(parseLrc(firstRaw), { pairSameScript: true }).doc, demoDoc);

  await lyricCommand(client, 'lyrics:load', {
    title: '校园彩排', doc: alternate, replaceId: firstSong.activeId,
  }, 'replace-first');
  const replaced = await catalog();
  assert.equal(replaced.songs.length, 2);
  assert.equal(replaced.activeId, firstSong.activeId);
  const secondRaw = await readFile(path.join(config, '校园彩排 (2).lrc'), 'utf8');
  assert.deepEqual(buildLyricDocument(parseLrc(secondRaw), { pairSameScript: true }).doc, alternate);
  await setup.stop(first.app);

  const after = await setup.start();
  const fresh = await setup.connect(after.wsUrl);
  const savedCatalog = await fresh.waitFor((message) => message.type === 'lyrics:songs');
  assert.equal(savedCatalog.activeId, firstSong.activeId);
  assert.equal(savedCatalog.songs.length, 2);
  const initial = await fresh.waitFor((message) => message.type === 'lyrics:state');
  assert.deepEqual(initial.doc, alternate);
  const loaded = await lyricCommand(fresh, 'lyrics:select-song', { id: secondSong.activeId });
  assert.deepEqual(loaded.doc, alternate);
  assert.deepEqual(loaded.transport, { position: 0, rate: 1, playing: false, end: documentEnd(alternate) });
  assert.equal((await lyricCommand(fresh, 'lyrics:select-song', { id: '../bad' })).type, 'error');
  assert.equal(after.app.getState().settings.modules.lyrics.song.id, secondSong.activeId);
});

test('moving a song persists the order without interrupting the current lyrics', async (t) => {
  const setup = await fixture(t);
  const first = await setup.start();
  const client = await setup.connect(first.wsUrl);
  const catalog = () => client.waitFor((message) => message.type === 'lyrics:songs');
  await catalog();
  await lyricCommand(client, 'lyrics:load', { title: '下一首', artist: '歌手甲', doc: demoDoc });
  const { activeId: nextId } = await catalog();
  await lyricCommand(client, 'lyrics:load', { title: '当前歌曲', doc: demoDoc });
  const { activeId } = await catalog();
  await lyricCommand(client, 'lyrics:transport', { action: 'seek', value: demoDoc[0].start });

  const moved = await lyricCommand(client, 'lyrics:move-song', { id: nextId, direction: 1 });
  assert.equal(moved.songId, activeId);
  assert.equal(moved.transport.position, demoDoc[0].start);
  const ordered = await catalog();
  assert.deepEqual(ordered.songs.map(({ id }) => id), [activeId, nextId]);
  assert.equal(ordered.songs[1].artist, '歌手甲');
  const preview = await fetch(`${first.url}/api/lyrics/song?id=${nextId}`);
  assert.equal(preview.status, 200);
  assert.deepEqual(await preview.json(), demoDoc.map(({ text }) => text));
  await setup.stop(first.app);

  const after = await setup.start();
  const fresh = await setup.connect(after.wsUrl);
  assert.deepEqual(await fresh.waitFor((message) => message.type === 'lyrics:songs'), ordered);
});

test('a failed song write does not replace the current timeline', async (t) => {
  const setup = await fixture(t);
  const { app, wsUrl } = await setup.start();
  const client = await setup.connect(wsUrl);
  await writeFile(path.join(setup.directory, 'config'), 'cannot create a lyrics folder here');
  const initial = app.getState();
  const result = await lyricCommand(client, 'lyrics:load', { title: '未能写入', doc: demoDoc });
  assert.equal(result.type, 'error');
  assert.deepEqual(app.getState(), initial);
});

test('reopening a replaced active song discards a checkpoint from the previous version', async (t) => {
  const setup = await fixture(t);
  const first = await setup.start();
  const client = await setup.connect(first.wsUrl);
  await lyricCommand(client, 'lyrics:load', { title: '彩排曲', doc: demoDoc });
  await lyricCommand(client, 'lyrics:transport', { action: 'seek', value: 12000 });
  const { id } = first.app.getState().settings.modules.lyrics.song;
  await setup.stop(first.app);

  const file = path.join(setup.directory, 'config', 'lyrics', '彩排曲.lrc');
  const editedDoc = [{ start: 0, text: '短版', tokens: [], credit: false }];
  await writeFile(file, `[ti:彩排曲]\n[id:${id}]\n[00:00.000]短版\n`, 'utf8');
  const { wsUrl } = await setup.start();
  const fresh = await setup.connect(wsUrl);
  const state = await fresh.waitFor((message) => message.type === 'lyrics:state');
  assert.equal(state.transport.position, 0);
  assert.equal(state.manual.index, null);
  assert.deepEqual(state.doc, editedDoc);
});

test('plain drop-in .lrc files and legacy .json songs both load cleanly and migrate to readable .lrc files', async (t) => {
  const setup = await fixture(t);
  const config = path.join(setup.directory, 'config', 'lyrics');
  await mkdir(config, { recursive: true });
  const legacyId = 'b'.repeat(32);
  await writeFile(
    path.join(config, `${legacyId}.json`),
    JSON.stringify({ title: '旧曲', artist: '老歌手', updatedAt: 1700000000000, doc: demoDoc }),
  );
  await writeFile(
    path.join(config, '晴天 - 周杰伦.lrc'),
    '[00:02.00]故事的小黄花\n[00:05.50]从出生那年就飘着\n',
    'utf8',
  );

  const first = await setup.start();
  const filesAfter = (await readdir(config)).sort();
  assert.deepEqual(filesAfter, ['旧曲 - 老歌手.lrc', '晴天 - 周杰伦.lrc']);
  const client = await setup.connect(first.wsUrl);
  const catalog = await client.waitFor((message) => message.type === 'lyrics:songs');
  assert.equal(catalog.songs.length, 2);
  const dropIn = catalog.songs.find((s) => s.title === '晴天');
  const migrated = catalog.songs.find((s) => s.id === legacyId);
  assert.equal(dropIn?.artist, '周杰伦');
  assert.equal(migrated?.title, '旧曲');
  assert.equal(migrated?.artist, '老歌手');
  const loadedDropIn = await lyricCommand(client, 'lyrics:select-song', { id: dropIn.id });
  assert.deepEqual(loadedDropIn.doc.map((l) => l.text), ['故事的小黄花', '从出生那年就飘着']);
  await setup.stop(first.app);

  // 重启后手拖入的 .lrc 保持同一编号且无需重新选歌
  const second = await setup.start();
  const fresh = await setup.connect(second.wsUrl);
  const nextCatalog = await fresh.waitFor((message) => message.type === 'lyrics:songs');
  assert.equal(nextCatalog.activeId, dropIn.id);
});

test('timeline transport progresses independently of the selected output and sends lightweight deltas', async (t) => {
  const setup = await fixture(t);
  const { wsUrl } = await setup.start();
  const client = await setup.connect(wsUrl);
  const send = (type, payload) => lyricCommand(client, `lyrics:${type}`, payload);
  await send('load', { doc: demoDoc });
  await send('onair', { source: 'timeline' });
  await send('transport', { action: 'seek', value: 3000 });
  const rate = await send('transport', { action: 'rate', value: 1.1 });
  assert.deepEqual(rate.transport, { position: 3000, rate: 1.1, playing: false, end: documentEnd(demoDoc) });
  assert.equal(Object.hasOwn(rate, 'doc'), false);
  const play = await send('transport', { action: 'play', value: null });
  assert.equal(play.transport.playing, true);
  const manual = await send('onair', { source: 'manual' });
  assert.equal(manual.source, 'manual');
  assert.equal(manual.transport.playing, true);
  const paused = await send('transport', { action: 'pause', value: null });
  assert.equal(paused.transport.playing, false);
  const nudged = await send('transport', { action: 'nudge', value: -500 });
  assert.equal(nudged.transport.position, paused.transport.position - 500);
  const nudged200 = await send('transport', { action: 'nudge', value: 200 });
  assert.equal(nudged200.transport.position, nudged.transport.position + 200);
  const nudged2000 = await send('transport', { action: 'nudge', value: 2000 });
  assert.equal(nudged2000.transport.position, nudged200.transport.position + 2000);
  const nudgedBack2000 = await send('transport', { action: 'nudge', value: -2000 });
  assert.equal(nudgedBack2000.transport.position, nudged200.transport.position);
  const nudgedBack200 = await send('transport', { action: 'nudge', value: -200 });
  assert.equal(nudgedBack200.transport.position, nudged.transport.position);
  const rate096 = await send('transport', { action: 'rate', value: 0.96 });
  assert.equal(rate096.transport.rate, 0.96);
  const rate104 = await send('transport', { action: 'rate', value: 1.04 });
  assert.equal(rate104.transport.rate, 1.04);
  const rate100 = await send('transport', { action: 'rate', value: 1 });
  assert.equal(rate100.transport.rate, 1);
});

test('only a supported source is armed and a rejected payload does not change state', async (t) => {
  const setup = await fixture(t);
  const { app, wsUrl } = await setup.start();
  const client = await setup.connect(wsUrl);
  const initial = await client.waitFor((message) => message.type === 'lyrics:state');
  assert.equal(initial.armed, false);
  const pushed = await lyricCommand(client, 'lyrics:onair', { source: 'manual' });
  assert.equal(pushed.armed, true);
  assert.equal(pushed.source, 'manual');
  const state = app.getState();
  assert.equal((await lyricCommand(client, 'lyrics:onair', { source: 'asr' })).type, 'error');
  assert.equal((await lyricCommand(client, 'lyrics:transport', { action: 'rate', value: 1.03 })).type, 'error');
  assert.equal((await lyricCommand(client, 'lyrics:load', { doc: [demoDoc[1], demoDoc[0]] })).type, 'error');
  assert.equal((await lyricCommand(client, 'lyrics:load', { doc: [] })).type, 'error');
  assert.equal((await lyricCommand(client, 'lyrics:manual', { action: 'select', value: -1 })).type, 'error');
  assert.deepEqual(app.getState(), state);
  const stopped = await lyricCommand(client, 'lyrics:onair', { source: null });
  assert.equal(stopped.armed, false);
  assert.deepEqual(stopped.manual, pushed.manual);
});

test('a second pause acknowledges the request without changing revision or rewriting settings', async (t) => {
  const setup = await fixture(t);
  const { app, wsUrl } = await setup.start();
  const client = await setup.connect(wsUrl);
  await lyricCommand(client, 'lyrics:load', { doc: demoDoc });
  await lyricCommand(client, 'lyrics:transport', { action: 'play', value: null });
  const pause = { action: 'pause', value: null };
  const paused = await lyricCommand(client, 'lyrics:transport', pause, 'pause-once');
  await client.waitFor((message) => message.type === 'saved' && message.revision === paused.revision);
  const saved = await stat(setup.settingsPath, { bigint: true });
  const again = await lyricCommand(client, 'lyrics:transport', pause, 'pause-again');
  assert.equal(again.type, 'lyrics:state');
  assert.equal(again.revision, paused.revision);
  assert.deepEqual(again.transport, paused.transport);
  await new Promise((resolve) => setTimeout(resolve, 180));
  assert.equal(app.getState().savedRevision, paused.revision);
  assert.equal((await stat(setup.settingsPath, { bigint: true })).mtimeNs, saved.mtimeNs);
});

test('a skipped translation and the explicit end survive saving, selecting and restarting a song', async (t) => {
  const setup = await fixture(t);
  const first = await setup.start();
  const client = await setup.connect(first.wsUrl);
  const entries = parseLrc('[offset:+500]\n[00:04]First line\n[00:04]跳过的译文\n[00:10]Final line');
  entries[2].skip = true;
  const { doc } = buildLyricDocument(entries, { endTime: '00:26.250' });
  const loaded = await lyricCommand(client, 'lyrics:load', { title: '时间校对', doc });
  assert.equal(loaded.doc[0].start, 3500);
  assert.equal(loaded.doc[0].translation, undefined);
  assert.equal(loaded.transport.end, 26250);
  const seeked = await lyricCommand(client, 'lyrics:transport', { action: 'seek', value: 25000 });
  assert.equal(seeked.transport.position, 25000);
  await setup.stop(first.app);
  const second = await setup.start();
  const fresh = await setup.connect(second.wsUrl);
  const initial = await fresh.waitFor((message) => message.type === 'lyrics:state');
  assert.equal(initial.transport.end, 26250);
  assert.equal(initial.transport.position, 25000);
  assert.deepEqual(initial.doc, doc);
  const selected = await lyricCommand(fresh, 'lyrics:select-song', { id: initial.songId });
  assert.equal(selected.transport.end, 26250);
  assert.deepEqual(selected.doc, doc);
});

test('recognition capture is same-origin and a missing API key preserves existing playout', async (t) => {
  const setup = await fixture(t);
  const { url, wsUrl } = await setup.start();
  const client = await setup.connect(wsUrl);
  const initial = await client.waitFor((message) => message.type === 'lyrics:asr');
  assert.equal(initial.configured, false);
  const audio = wsUrl.replace('/ws', '/asr');
  await assert.rejects(setup.connect(audio, { origin: 'https://other.invalid' }), /403/);
  await assert.rejects(setup.connect(audio), /403/);
  const capture = await setup.connect(audio, { origin: url });
  const failed = await capture.waitFor((message) => message.type === 'error');
  assert.match(failed.message, /API Key/);
  const manual = await lyricCommand(client, 'lyrics:onair', { source: 'manual' });
  assert.equal(manual.source, 'manual');
});

test('the ticket can tear and restore while visible, synchronizes to reconnects, and rejects stale clicks', async (t) => {
  const setup = await fixture(t);
  const { app, wsUrl } = await setup.start();
  const control = await setup.connect(wsUrl);
  const overlay = await setup.connect(wsUrl);
  const patch = async (id, program) => {
    control.send({ type: 'patch', id, patch: { modules: { program } } });
    return (await control.waitFor((message) => message.type === 'state' && message.id === id)).stage.ticket;
  };
  const tear = (id, cycle, torn = true) => control.send({ type: 'program:ticket-set', id, cycle, torn });
  const first = await patch('show-ticket', { visible: true });
  tear('tear-first', first.cycle);
  const torn = (await overlay.waitFor((message) => message.type === 'program:ticket' && message.id === 'tear-first')).ticket;
  assert.ok(Number.isFinite(torn.tornAt));
  tear('repeated-tear', first.cycle);
  assert.deepEqual((await control.waitFor((message) => message.id === 'repeated-tear')).ticket, torn);
  assert.deepEqual(await patch('drag-ticket', { x: 42 }), torn);
  const reconnected = await setup.connect(wsUrl);
  assert.deepEqual((await reconnected.waitFor((message) => message.type === 'state')).stage.ticket, torn);
  tear('restore-ticket', first.cycle, false);
  const restored = (await overlay.waitFor((message) => message.id === 'restore-ticket')).ticket;
  assert.deepEqual(restored, { cycle: first.cycle, tornAt: null });
  tear('tear-again', first.cycle);
  assert.ok(Number.isFinite((await overlay.waitFor((message) => message.id === 'tear-again')).ticket.tornAt));
  await patch('hide-ticket', { visible: false });
  const second = await patch('reshow-ticket', { visible: true });
  assert.equal(second.tornAt, null);
  tear('stale-tear', first.cycle);
  assert.deepEqual((await control.waitFor((message) => message.id === 'stale-tear')).ticket, second);
  tear('tear-second', second.cycle);
  await overlay.waitFor((message) => message.id === 'tear-second');
  const items = app.getState().settings.modules.program.items;
  const selected = app.getState().settings.modules.program.selectedId;
  const next = items.find((item) => item.id !== selected);
  control.send({ type: 'program:manage', id: 'change-program', payload: { action: 'select', id: next.id } });
  const changed = await overlay.waitFor((message) => message.type === 'state' && message.id === 'change-program');
  assert.equal(changed.stage.ticket.tornAt, null);
  assert.ok(changed.stage.ticket.cycle > second.cycle);
  await setup.stop(app);
  const disk = JSON.parse(await readFile(setup.settingsPath, 'utf8'));
  assert.equal(disk.stage, undefined);
  assert.equal(disk.modules.program.tornAt, undefined);
});

test('ticket auto-hide defaults to off for older settings, validates, syncs and persists', async (t) => {
  const setup = await fixture(t);
  const legacy = structuredClone(DEFAULT_SETTINGS);
  delete legacy.modules.program.autoHideAfterTear;
  const before = JSON.stringify(legacy, null, 2) + '\n';
  await writeFile(setup.settingsPath, before);
  const first = await setup.start();
  const controller = await setup.connect(first.wsUrl);
  const overlay = await setup.connect(first.wsUrl);
  assert.equal((await controller.waitFor((message) => message.type === 'state')).settings.modules.program.autoHideAfterTear, false);
  assert.equal(await readFile(setup.settingsPath, 'utf8'), before, 'a missing preference does not rewrite the file');
  controller.send({ type: 'patch', id: 'auto-hide-on', patch: { modules: { program: { autoHideAfterTear: true } } } });
  const enabled = await overlay.waitFor((message) => message.type === 'state' && message.id === 'auto-hide-on');
  assert.equal(enabled.settings.modules.program.autoHideAfterTear, true);
  for (const [index, value] of ['yes', 1, null].entries()) {
    const id = `bad-auto-hide-${index}`;
    controller.send({ type: 'patch', id, patch: { modules: { program: { autoHideAfterTear: value } } } });
    assert.equal((await controller.waitFor((message) => message.id === id)).type, 'error');
  }
  await setup.stop(first.app);
  assert.equal(JSON.parse(await readFile(setup.settingsPath, 'utf8')).modules.program.autoHideAfterTear, true);
  const second = await setup.start();
  assert.equal(second.app.getState().settings.modules.program.autoHideAfterTear, true);
  await setup.stop(second.app);
  const malformed = JSON.parse(await readFile(setup.settingsPath, 'utf8'));
  malformed.modules.program.autoHideAfterTear = 'yes';
  await writeFile(setup.settingsPath, JSON.stringify(malformed));
  await assert.rejects(setup.start(), /布尔值/);
});

test('ticket auto-hide waits for the tear animation, reaches the overlay after the control disconnects and saves', async (t) => {
  const setup = await fixture(t);
  const { app, wsUrl } = await setup.start();
  const controller = await setup.connect(wsUrl);
  const overlay = await setup.connect(wsUrl);
  await overlay.waitFor((message) => message.type === 'state');
  controller.send({ type: 'patch', id: 'show-auto-ticket', patch: { modules: { program: { visible: true, autoHideAfterTear: true } } } });
  const shown = await controller.waitFor((message) => message.type === 'state' && message.id === 'show-auto-ticket');
  controller.send({ type: 'program:ticket-set', id: 'auto-tear', cycle: shown.stage.ticket.cycle, torn: true });
  const torn = await overlay.waitFor((message) => message.type === 'program:ticket' && message.id === 'auto-tear');
  assert.equal(app.getState().settings.modules.program.visible, true, 'tearing does not hide immediately');
  controller.close();
  const hidden = await overlay.waitFor((message) => message.type === 'state' && !message.settings.modules.program.visible);
  assert.ok(Date.now() - torn.ticket.tornAt >= 1050, 'the full tear animation plays before exit');
  assert.equal(hidden.settings.modules.program.autoHideAfterTear, true);
  assert.ok(!hidden.stage.showOrder.includes('program'));
  await setup.stop(app);
  assert.equal(JSON.parse(await readFile(setup.settingsPath, 'utf8')).modules.program.visible, false);
});

test('pending ticket auto-hide is cancelled by restoring, changing programs, reappearing, opting out or closing', { concurrency: true }, async (t) => {
  await Promise.all(['restore', 'change', 'reappear', 'opt-out', 'close', 'disabled'].map((action) => t.test(action, { concurrency: true }, async (subtest) => {
    const setup = await fixture(subtest);
    const { app, wsUrl } = await setup.start();
    const controller = await setup.connect(wsUrl);
    const patch = async (id, program) => {
      controller.send({ type: 'patch', id, patch: { modules: { program } } });
      return controller.waitFor((message) => message.type === 'state' && message.id === id);
    };
    const shown = await patch('show-ticket', { visible: true, autoHideAfterTear: action !== 'disabled' });
    controller.send({ type: 'program:ticket-set', id: 'tear-ticket', cycle: shown.stage.ticket.cycle, torn: true });
    await controller.waitFor((message) => message.id === 'tear-ticket');
    if (action === 'restore') {
      controller.send({ type: 'program:ticket-set', id: 'restore-ticket', cycle: shown.stage.ticket.cycle, torn: false });
      await controller.waitFor((message) => message.id === 'restore-ticket');
    } else if (action === 'change') {
      const next = shown.settings.modules.program.items.find((item) => item.id !== shown.settings.modules.program.selectedId);
      controller.send({ type: 'program:manage', id: 'change-program', payload: { action: 'select', id: next.id } });
      await controller.waitFor((message) => message.type === 'state' && message.id === 'change-program');
    } else if (action === 'reappear') {
      await patch('hide-ticket', { visible: false });
      await patch('reshow-ticket', { visible: true });
    } else if (action === 'opt-out') {
      await patch('auto-hide-off', { autoHideAfterTear: false });
      await patch('auto-hide-on-again', { autoHideAfterTear: true });
    } else if (action === 'close') await setup.stop(app);
    await new Promise((resolve) => setTimeout(resolve, 1150));
    assert.equal(app.getState().settings.modules.program.visible, true, `${action} prevents the old tear from hiding the current program`);
  })));
});

test('program:ticket-set hideAfter tears and hides even when autoHideAfterTear is off, surviving unrelated patches and cancelling on restore', async (t) => {
  const setup = await fixture(t);
  const { app, wsUrl } = await setup.start();
  const controller = await setup.connect(wsUrl);
  const overlay = await setup.connect(wsUrl);
  await overlay.waitFor((message) => message.type === 'state');
  controller.send({ type: 'patch', id: 'show-manual-ticket', patch: { modules: { program: { visible: true, autoHideAfterTear: false } } } });
  const shown = await controller.waitFor((message) => message.type === 'state' && message.id === 'show-manual-ticket');

  // 非法 hideAfter 参数被拒绝
  controller.send({ type: 'program:ticket-set', id: 'bad-hide-after', cycle: shown.stage.ticket.cycle, torn: true, hideAfter: 'yes' });
  assert.equal((await controller.waitFor((message) => message.id === 'bad-hide-after')).type, 'error');

  // 触发定时到期的强撕票隐藏，即使 autoHideAfterTear 为 false 且期间有其他模块更新，动画结束后仍自动隐藏
  controller.send({ type: 'program:ticket-set', id: 'timed-tear', cycle: shown.stage.ticket.cycle, torn: true, hideAfter: true });
  const torn = await overlay.waitFor((message) => message.type === 'program:ticket' && message.id === 'timed-tear');
  assert.equal(app.getState().settings.modules.program.visible, true);
  controller.send({ type: 'patch', id: 'unrelated-patch', patch: { modules: { ticker: { visible: true } } } });
  await controller.waitFor((message) => message.type === 'state' && message.id === 'unrelated-patch');
  const hidden = await overlay.waitFor((message) => message.type === 'state' && !message.settings.modules.program.visible);
  assert.ok(Date.now() - torn.ticket.tornAt >= 1050, 'waits for tear animation before hiding');
  assert.equal(hidden.settings.modules.program.autoHideAfterTear, false, 'preserves user autoHideAfterTear preference');

  // 撕票动画期间恢复票根（例如重新定时或转常驻）会取消自动隐藏
  controller.send({ type: 'patch', id: 'reshow-manual-ticket', patch: { modules: { program: { visible: true } } } });
  const reshown = await controller.waitFor((message) => message.type === 'state' && message.id === 'reshow-manual-ticket');
  controller.send({ type: 'program:ticket-set', id: 'timed-tear-2', cycle: reshown.stage.ticket.cycle, torn: true, hideAfter: true });
  await overlay.waitFor((message) => message.type === 'program:ticket' && message.id === 'timed-tear-2');
  controller.send({ type: 'program:ticket-set', id: 'timed-restore-2', cycle: reshown.stage.ticket.cycle, torn: false });
  await overlay.waitFor((message) => message.type === 'program:ticket' && message.id === 'timed-restore-2');
  await new Promise((resolve) => setTimeout(resolve, 1150));
  assert.equal(app.getState().settings.modules.program.visible, true, 'restoring ticket cancels forced timed hide');
});

test('director notes sync across clients, persist across restart, validate limits and clear on full reset', async (t) => {
  const setup = await fixture(t);
  const first = await setup.start();
  const clientA = await setup.connect(first.wsUrl);
  const clientB = await setup.connect(first.wsUrl);
  await clientA.waitFor((m) => m.type === 'state');
  await clientB.waitFor((m) => m.type === 'state');

  // A 端写入多行便签，B 端立即收到规范化后的内容
  clientA.send({ type: 'patch', id: 'notes-1', patch: { notes: '第3个节目后校领导致辞\r\n注意提前切机位' } });
  const syncedB = await clientB.waitFor((m) => m.type === 'state' && m.id === 'notes-1');
  assert.equal(syncedB.settings.notes, '第3个节目后校领导致辞\n注意提前切机位');

  // 校验非法类型、超长与控制字符
  for (const [index, bad] of [123, null, 'x'.repeat(3001), 'bad\u0007bell'].entries()) {
    const id = `bad-notes-${index}`;
    clientA.send({ type: 'patch', id, patch: { notes: bad } });
    assert.equal((await clientA.waitFor((m) => m.id === id)).type, 'error');
  }

  // 重启服务后仍持久保留便签
  await setup.stop(first.app);
  assert.equal(JSON.parse(await readFile(setup.settingsPath, 'utf8')).notes, '第3个节目后校领导致辞\n注意提前切机位');
  const second = await setup.start();
  const clientC = await setup.connect(second.wsUrl);
  const initialC = await clientC.waitFor((m) => m.type === 'state');
  assert.equal(initialC.settings.notes, '第3个节目后校领导致辞\n注意提前切机位');

  // 清空便签同步到其他客户端
  clientC.send({ type: 'patch', id: 'notes-clear', patch: { notes: '' } });
  const clearedC = await clientC.waitFor((m) => m.type === 'state' && m.id === 'notes-clear');
  assert.equal(clearedC.settings.notes, '');

  // settings:reset(all) 同样清空便签
  clientC.send({ type: 'patch', id: 'notes-before-reset', patch: { notes: '临时备注' } });
  await clientC.waitFor((m) => m.type === 'state' && m.id === 'notes-before-reset');
  clientC.send({ type: 'settings:reset', id: 'reset-all-notes', payload: { scope: 'all' } });
  const afterReset = await clientC.waitFor((m) => m.type === 'state' && m.id === 'reset-all-notes');
  assert.equal(afterReset.settings.notes ?? '', '');
});

test('lyrics display style, alignment and karaoke toggle default cleanly for older settings, validate, sync and persist', async (t) => {
  const setup = await fixture(t);
  const legacy = structuredClone(DEFAULT_SETTINGS);
  delete legacy.modules.lyrics.lyricStyle;
  delete legacy.modules.lyrics.lyricAlign;
  delete legacy.modules.lyrics.lyricKaraoke;
  await writeFile(setup.settingsPath, JSON.stringify(legacy, null, 2) + '\n');
  const first = await setup.start();
  const control = await setup.connect(first.wsUrl);
  const overlay = await setup.connect(first.wsUrl);
  const init = await control.waitFor((m) => m.type === 'state');
  assert.equal(init.settings.modules.lyrics.lyricStyle, 'bar');
  assert.equal(init.settings.modules.lyrics.lyricAlign, 'left');
  assert.equal(init.settings.modules.lyrics.lyricKaraoke, true);

  control.send({ type: 'patch', id: 'apple-on', patch: { modules: { lyrics: { lyricStyle: 'apple', lyricAlign: 'center', lyricKaraoke: false, boxWidth: 680 } } } });
  const synced = await overlay.waitFor((m) => m.type === 'state' && m.id === 'apple-on');
  assert.equal(synced.settings.modules.lyrics.lyricStyle, 'apple');
  assert.equal(synced.settings.modules.lyrics.lyricAlign, 'center');
  assert.equal(synced.settings.modules.lyrics.lyricKaraoke, false);
  assert.equal(synced.settings.modules.lyrics.boxWidth, 680);

  control.send({ type: 'patch', id: 'bad-style', patch: { modules: { lyrics: { lyricStyle: 'vertical-neon' } } } });
  assert.equal((await control.waitFor((m) => m.id === 'bad-style')).type, 'error');
  control.send({ type: 'patch', id: 'bad-align', patch: { modules: { lyrics: { lyricAlign: 'justify' } } } });
  assert.equal((await control.waitFor((m) => m.id === 'bad-align')).type, 'error');
  control.send({ type: 'patch', id: 'bad-karaoke', patch: { modules: { lyrics: { lyricKaraoke: 'off' } } } });
  assert.equal((await control.waitFor((m) => m.id === 'bad-karaoke')).type, 'error');

  await setup.stop(first.app);
  const disk = JSON.parse(await readFile(setup.settingsPath, 'utf8'));
  assert.equal(disk.modules.lyrics.lyricStyle, 'apple');
  assert.equal(disk.modules.lyrics.lyricAlign, 'center');
  assert.equal(disk.modules.lyrics.lyricKaraoke, false);
});

test('manual confirmation, stepping, and clear produce complete display states', async (t) => {
  const setup = await fixture(t);
  const { wsUrl } = await setup.start();
  const client = await setup.connect(wsUrl);
  const manual = (action, value = null) => lyricCommand(client, 'lyrics:manual', { action, value });
  const loaded = await manual('load', ['第一句', '第二句']);
  assert.equal(loaded.manual.current, '第一句');
  assert.equal(loaded.manual.next, '第二句');
  const edited = await manual('commit', '<b>改字</b>');
  assert.equal(edited.manual.current, '<b>改字</b>');
  assert.equal(edited.manual.next, '第二句');
  assert.equal(Object.hasOwn(edited.manual, 'lines'), false);
  assert.equal((await manual('step', 1)).manual.current, '第二句');
  const cleared = await manual('clear');
  assert.deepEqual(cleared.manual, { current: '', next: '', index: null, autoSeconds: 0, remaining: null });
});

test('manual auto timer stays independent of source and stops at the last line', async (t) => {
  const setup = await fixture(t);
  const { wsUrl } = await setup.start();
  const client = await setup.connect(wsUrl);
  await lyricCommand(client, 'lyrics:manual', { action: 'load', value: ['one', 'two'] });
  const scheduled = await lyricCommand(client, 'lyrics:manual', { action: 'auto', value: 5 });
  assert.ok(scheduled.manual.remaining > 4900);
  await lyricCommand(client, 'lyrics:onair', { source: 'timeline' });
  const result = await client.waitFor((message) => message.type === 'lyrics:state' && message.manual.current === 'two', 6500);
  assert.equal(result.source, 'timeline');
  assert.equal(result.manual.remaining, null);
  assert.equal(result.manual.next, '');
});

test('reconnect gets full state and restart restores the paused checkpoint push', async (t) => {
  const setup = await fixture(t);
  const first = await setup.start();
  const client = await setup.connect(first.wsUrl);
  await lyricCommand(client, 'lyrics:load', { doc: demoDoc });
  await lyricCommand(client, 'lyrics:manual', { action: 'load', value: ['手动', '下一句'] });
  await lyricCommand(client, 'lyrics:manual', { action: 'commit', value: '已确认' });
  await lyricCommand(client, 'lyrics:transport', { action: 'seek', value: 3000 });
  await lyricCommand(client, 'lyrics:onair', { source: 'timeline' });
  await lyricCommand(client, 'lyrics:transport', { action: 'play', value: null });
  client.close();
  const reconnected = await setup.connect(first.wsUrl);
  const live = await reconnected.waitFor((message) => message.type === 'lyrics:state');
  assert.equal(live.armed, true);
  assert.equal(live.transport.playing, true);
  assert.deepEqual(live.doc, demoDoc);
  assert.deepEqual(live.manual.lines, ['手动', '下一句']);
  const clock = createLyricsClock();
  clock.apply(live);
  assert.equal(clock.position(performance.now() + 60000), live.transport.end);
  await setup.stop(first.app);
  const next = await setup.start();
  const nextClient = await setup.connect(next.wsUrl);
  const restarted = await nextClient.waitFor((message) => message.type === 'lyrics:state');
  assert.equal(restarted.armed, true);
  assert.equal(restarted.source, 'timeline');
  assert.equal(restarted.transport.playing, false);
  assert.ok(restarted.transport.position >= live.transport.position);
  assert.equal(restarted.manual.current, '已确认');
  assert.deepEqual(restarted.doc, demoDoc);
});

test('stopping the push survives a restart', async (t) => {
  const setup = await fixture(t);
  const first = await setup.start();
  const client = await setup.connect(first.wsUrl);
  await lyricCommand(client, 'lyrics:onair', { source: 'manual' });
  const stopped = await lyricCommand(client, 'lyrics:onair', { source: null });
  assert.equal(stopped.armed, false);
  await setup.stop(first.app);
  const restarted = await setup.start();
  const reconnect = await setup.connect(restarted.wsUrl);
  const idle = await reconnect.waitFor((message) => message.type === 'lyrics:state');
  assert.equal(idle.armed, false, 'a stopped push stays stopped after a restart');
  assert.equal(idle.source, 'manual');
});

test('settings without a lyrics module get a backup before lyrics migration and malformed lyrics preserve the file', async (t) => {
  const setup = await fixture(t);
  const base = structuredClone(DEFAULT_SETTINGS);
  delete base.modules.lyrics;
  const original = JSON.stringify(base, null, 2);
  await writeFile(setup.settingsPath, original);
  const { app } = await setup.start();
  const migrated = JSON.parse(await readFile(setup.settingsPath, 'utf8'));
  assert.equal(await readFile(`${setup.settingsPath}.pre-lyrics.bak`, 'utf8'), original);
  assert.deepEqual(migrated.modules.lyrics.doc, []);
  for (const id of ['logo', 'hosts', 'program']) assert.deepEqual(migrated.modules[id], base.modules[id]);
  await setup.stop(app);
  migrated.modules.lyrics.transport.rate = 2;
  const corrupt = JSON.stringify(migrated);
  await writeFile(setup.settingsPath, corrupt);
  await assert.rejects(setup.start(), /速率/);
  assert.equal(await readFile(setup.settingsPath, 'utf8'), corrupt);
});

test('a settings file whose song is missing from the library starts with no song and reports the skip', async (t) => {
  const setup = await fixture(t);
  const first = await setup.start();
  const client = await setup.connect(first.wsUrl);
  await client.waitFor((message) => message.type === 'lyrics:songs');
  await lyricCommand(client, 'lyrics:load', { title: '缺失测试', doc: demoDoc }, 'save-missing');
  const saved = await client.waitFor((message) => message.type === 'lyrics:songs' && message.activeId);
  assert.equal(saved.skipped, undefined);
  await setup.stop(first.app);
  const config = path.join(setup.directory, 'config', 'lyrics');
  await unlink(path.join(config, '缺失测试.lrc'));
  await rmdir(config);
  const before = await readFile(setup.settingsPath, 'utf8');

  const warnings = [];
  const warn = console.warn;
  console.warn = (...args) => warnings.push(args.join(' '));
  let after;
  try {
    after = await setup.start();
  } finally {
    console.warn = warn;
  }
  assert.ok(warnings.some((line) => line.includes('[提示]') && line.includes(saved.activeId)));
  const lyrics = after.app.getState().settings.modules.lyrics;
  assert.equal(lyrics.song, undefined);
  assert.deepEqual(lyrics.doc, []);
  assert.equal(lyrics.x, DEFAULT_SETTINGS.modules.lyrics.x);
  assert.equal(await readFile(setup.settingsPath, 'utf8'), before, 'startup does not rewrite settings.json');

  const fresh = await setup.connect(after.wsUrl);
  const catalog = await fresh.waitFor((message) => message.type === 'lyrics:songs');
  assert.equal(catalog.activeId, null);
  assert.equal(catalog.skipped.id, saved.activeId);
  assert.match(catalog.skipped.message, /已跳过/u);

  await lyricCommand(fresh, 'lyrics:load', { title: '重新导入', doc: demoDoc }, 'reimport');
  const reloaded = await fresh.waitFor((message) => message.type === 'lyrics:songs' && message.activeId);
  assert.equal(reloaded.skipped, undefined);
  assert.equal(reloaded.songs.length, 1);
});

test('the hosts caption style defaults for older files, syncs to every client, and rejects unknown values', async (t) => {
  const setup = await fixture(t);
  const legacy = structuredClone(DEFAULT_SETTINGS);
  delete legacy.modules.hosts.style;
  delete legacy.modules.hosts.customColors;
  await writeFile(setup.settingsPath, JSON.stringify(legacy));
  const before = await readFile(setup.settingsPath, 'utf8');
  const first = await setup.start();
  const controller = await setup.connect(first.wsUrl);
  const overlay = await setup.connect(first.wsUrl);
  const initial = await controller.waitFor((message) => message.type === 'state');
  assert.equal(initial.settings.modules.hosts.style, 'h');
  assert.equal(initial.settings.modules.hosts.customColors, false);
  assert.equal(await readFile(setup.settingsPath, 'utf8'), before, 'a missing style does not rewrite the file');

  controller.send({ type: 'patch', id: 'style-g', patch: { modules: { hosts: { style: 'g', customColors: true } } } });
  const synced = await overlay.waitFor((message) => message.type === 'state' && message.settings.modules.hosts.style === 'g');
  assert.equal(synced.settings.modules.hosts.customColors, true);
  assert.equal(synced.settings.modules.hosts.label, legacy.modules.hosts.label);

  for (const style of ['neon', 'gala']) {
    controller.send({ type: 'patch', id: `style-${style}`, patch: { modules: { hosts: { style } } } });
    assert.equal((await controller.waitFor((message) => message.id === `style-${style}`)).type, 'error');
  }
  await controller.waitFor((message) => message.type === 'saved');
  assert.equal(JSON.parse(await readFile(setup.settingsPath, 'utf8')).modules.hosts.style, 'g');
  await setup.stop(first.app);

  const older = JSON.parse(await readFile(setup.settingsPath, 'utf8'));
  older.modules.hosts.style = 'yanzhou';
  await writeFile(setup.settingsPath, JSON.stringify(older));
  const second = await setup.start();
  assert.equal(second.app.getState().settings.modules.hosts.style, 'h', 'a v7 style name falls back to the first style');
});
test('the activity mark text defaults for older files, migrates the legacy kicker and rejects over-long text', async (t) => {
  const setup = await fixture(t);
  const legacy = structuredClone(DEFAULT_SETTINGS);
  delete legacy.modules.eventMark.showMark;
  delete legacy.modules.eventMark.label;
  delete legacy.modules.eventMark.textColor;
  delete legacy.modules.eventMark.title;
  await writeFile(setup.settingsPath, JSON.stringify(legacy));
  const before = await readFile(setup.settingsPath, 'utf8');
  const first = await setup.start();
  const client = await setup.connect(first.wsUrl);
  const initial = await client.waitFor((message) => message.type === 'state');
  assert.equal(initial.settings.modules.eventMark.label, '烟洲中学');
  assert.equal(initial.settings.modules.eventMark.title, '第四届歌手大赛');
  assert.equal(await readFile(setup.settingsPath, 'utf8'), before, 'missing activity mark text does not rewrite the file');

  client.send({ type: 'patch', id: 'mark-text', patch: { modules: { eventMark: { label: '烟洲中学 · 艺术节', title: '第十届校园歌手大赛' } } } });
  const synced = await client.waitFor((message) => message.id === 'mark-text' && message.type === 'state');
  assert.equal(synced.settings.modules.eventMark.label, '烟洲中学 · 艺术节');
  assert.equal(synced.settings.modules.eventMark.title, '第十届校园歌手大赛');
  await client.waitFor((message) => message.type === 'saved');
  assert.equal(JSON.parse(await readFile(setup.settingsPath, 'utf8')).modules.eventMark.title, '第十届校园歌手大赛');

  for (const [key, value] of [['title', 'x'.repeat(81)], ['label', 'x'.repeat(41)]]) {
    client.send({ type: 'patch', id: `mark-${key}`, patch: { modules: { eventMark: { [key]: value } } } });
    assert.equal((await client.waitFor((message) => message.id === `mark-${key}`)).type, 'error', `an over-long ${key} is rejected`);
  }
  client.send({ type: 'patch', id: 'mark-empty', patch: { modules: { eventMark: { label: '' } } } });
  const empty = await client.waitFor((message) => message.id === 'mark-empty' && message.type === 'state');
  assert.equal(empty.settings.modules.eventMark.label, '');
  assert.equal(empty.settings.modules.eventMark.title, '第十届校园歌手大赛');
  await setup.stop(first.app);
});
test('a v5 settings file that stored the activity mark kicker loads as the label', async (t) => {
  const setup = await fixture(t);
  const legacy = structuredClone(DEFAULT_SETTINGS);
  delete legacy.modules.eventMark.label;
  legacy.modules.eventMark.kicker = '烟洲中学 · 艺术节';
  await writeFile(setup.settingsPath, JSON.stringify(legacy));
  const first = await setup.start();
  const client = await setup.connect(first.wsUrl);
  const initial = await client.waitFor((message) => message.type === 'state');
  assert.equal(initial.settings.modules.eventMark.label, '烟洲中学 · 艺术节');
  assert.equal(Object.hasOwn(initial.settings.modules.eventMark, 'kicker'), false, 'the legacy key is dropped');
  const migratedFile = JSON.parse(await readFile(setup.settingsPath, 'utf8'));
  assert.equal(migratedFile.modules.eventMark.label, '烟洲中学 · 艺术节', 'the legacy kicker is written back as label');
  assert.equal(Object.hasOwn(migratedFile.modules.eventMark, 'kicker'), false);
  client.send({ type: 'patch', id: 'mark-kicker', patch: { modules: { eventMark: { kicker: 'x' } } } });
  assert.equal((await client.waitFor((message) => message.id === 'mark-kicker')).type, 'error', 'kicker is no longer an accepted field');
  await setup.stop(first.app);
});
test('a program card style saved by the v10 preview is ignored without rewriting the file, and is no longer accepted', async (t) => {
  const setup = await fixture(t);
  for (const cardStyle of ['ticket', 'classic']) {
    const legacy = structuredClone(DEFAULT_SETTINGS);
    legacy.modules.program.cardStyle = cardStyle;
    const before = JSON.stringify(legacy, null, 2) + '\n';
    await writeFile(setup.settingsPath, before);
    const app = await setup.start();
    const client = await setup.connect(app.wsUrl);
    const initial = await client.waitFor((message) => message.type === 'state');
    assert.equal(Object.hasOwn(initial.settings.modules.program, 'cardStyle'), false);
    assert.equal(await readFile(setup.settingsPath, 'utf8'), before, `a stored cardStyle "${cardStyle}" does not rewrite the file`);
    client.send({ type: 'patch', id: 'card-style', patch: { modules: { program: { cardStyle: 'ticket' } } } });
    assert.equal((await client.waitFor((message) => message.id === 'card-style')).type, 'error');
    await setup.stop(app.app);
  }
});

test('the show order follows when modules go on screen and is broadcast but never written to disk', async (t) => {
  const setup = await fixture(t);
  const base = structuredClone(DEFAULT_SETTINGS);
  base.modules.hosts.visible = false;
  base.modules.program.visible = false;
  base.modules.eventMark.visible = false;
  await writeFile(setup.settingsPath, JSON.stringify(base));
  const first = await setup.start();
  const controller = await setup.connect(first.wsUrl);
  const overlay = await setup.connect(first.wsUrl);
  const initial = await controller.waitFor((message) => message.type === 'state');
  await overlay.waitFor((message) => message.type === 'state');
  assert.deepEqual(initial.stage.showOrder, ['logo', 'lyrics']);

  const patch = async (id, modules) => {
    controller.send({ type: 'patch', id, patch: { modules } });
    return overlay.waitFor((message) => message.type === 'state' && message.id === id);
  };
  assert.deepEqual((await patch('show-program', { program: { visible: true } })).stage.showOrder, ['logo', 'lyrics', 'program']);
  assert.deepEqual((await patch('show-hosts', { hosts: { visible: true } })).stage.showOrder, ['logo', 'lyrics', 'program', 'hosts']);
  assert.deepEqual((await patch('move-program', { program: { x: 300 } })).stage.showOrder, ['logo', 'lyrics', 'program', 'hosts'], 'moving is not appearing');
  assert.deepEqual((await patch('hide-program', { program: { visible: false } })).stage.showOrder, ['logo', 'lyrics', 'hosts']);
  assert.deepEqual((await patch('reshow-program', { program: { visible: true } })).stage.showOrder, ['logo', 'lyrics', 'hosts', 'program']);

  // A host caption slot that comes on screen counts as the host captions appearing again.
  controller.send({ type: 'hosts:manage', id: 'slot-off', payload: { action: 'slot', index: 1, patch: { hidden: true } } });
  const slotOff = await overlay.waitFor((message) => message.type === 'state' && message.id === 'slot-off');
  assert.deepEqual(slotOff.stage.showOrder, ['logo', 'lyrics', 'hosts', 'program'], 'hiding one caption keeps the order');
  controller.send({ type: 'hosts:manage', id: 'slot-on', payload: { action: 'slot', index: 1, patch: { hidden: false } } });
  const slotState = await overlay.waitFor((message) => message.type === 'state' && message.id === 'slot-on');
  assert.deepEqual(slotState.stage.showOrder, ['logo', 'lyrics', 'program', 'hosts']);

  await controller.waitFor((message) => message.type === 'saved' && message.revision >= slotState.revision);
  const persisted = JSON.parse(await readFile(setup.settingsPath, 'utf8'));
  assert.equal(Object.hasOwn(persisted, 'stage'), false);
  assert.equal(Object.hasOwn(persisted, 'showOrder'), false);
});

test('the auto-avoid switch defaults to on for older files, syncs, persists and rejects malformed values', async (t) => {
  const setup = await fixture(t);
  const before = JSON.stringify(DEFAULT_SETTINGS, null, 2) + '\n';
  await writeFile(setup.settingsPath, before);
  const first = await setup.start();
  const controller = await setup.connect(first.wsUrl);
  const overlay = await setup.connect(first.wsUrl);
  const initial = await controller.waitFor((message) => message.type === 'state');
  await overlay.waitFor((message) => message.type === 'state');
  assert.equal(initial.settings.layout, undefined, 'no layout means auto-avoid is on');
  assert.equal(await readFile(setup.settingsPath, 'utf8'), before, 'an older file is not rewritten');

  controller.send({ type: 'patch', id: 'avoid-off', patch: { layout: { autoAvoid: false } } });
  const off = await overlay.waitFor((message) => message.type === 'state' && message.id === 'avoid-off');
  assert.deepEqual(off.settings.layout, { autoAvoid: false });
  await controller.waitFor((message) => message.type === 'saved' && message.revision >= off.revision);
  assert.deepEqual(JSON.parse(await readFile(setup.settingsPath, 'utf8')).layout, { autoAvoid: false });

  for (const [id, patch] of [['bad-type', { layout: { autoAvoid: 'yes' } }], ['bad-key', { layout: { gap: 4 } }], ['mixed', { layout: { autoAvoid: true }, modules: { logo: { x: 1 } } }]]) {
    controller.send({ type: 'patch', id, patch });
    assert.equal((await controller.waitFor((message) => message.id === id)).type, 'error', id);
  }
  await setup.stop(first.app);

  const second = await setup.start();
  assert.deepEqual(second.app.getState().settings.layout, { autoAvoid: false }, 'the switch survives a restart');
  await setup.stop(second.app);
  const broken = JSON.parse(await readFile(setup.settingsPath, 'utf8'));
  broken.layout = { autoAvoid: 1 };
  await writeFile(setup.settingsPath, JSON.stringify(broken));
  await assert.rejects(setup.start());
});

test('management initializes once, backs up old settings, and keeps empty libraries after restart', async (t) => {
  const setup = await fixture(t);
  const old = structuredClone(DEFAULT_SETTINGS);
  delete old.modules.hosts.people;
  delete old.modules.hosts.slots;
  delete old.modules.program.items;
  delete old.modules.program.selectedId;
  await writeFile(setup.settingsPath, JSON.stringify(old));
  const first = await setup.start();
  const snapshot = first.app.getState().settings;
  assert.equal(snapshot.modules.hosts.people.length, 4);
  assert.equal(snapshot.modules.program.items.length, 13);
  assert.equal(snapshot.modules.hosts.visible, false);
  assert.deepEqual(JSON.parse(await readFile(setup.settingsPath + '.pre-management.bak', 'utf8')), old);
  const client = await setup.connect(first.wsUrl);
  await client.waitFor((m) => m.type === 'state');
  for (const kind of ['hosts', 'program']) {
    const key = kind === 'hosts' ? 'people' : 'items';
    for (const item of snapshot.modules[kind][key]) {
      const id = 'delete-' + item.id;
      client.send({ type: kind + ':manage', id, payload: { action: 'delete', id: item.id } });
      await client.waitFor((m) => m.type === 'management:result' && m.id === id);
    }
  }
  await setup.stop(first.app);
  const after = await setup.start();
  assert.deepEqual(after.app.getState().settings.modules.hosts.people, []);
  assert.deepEqual(after.app.getState().settings.modules.program.items, []);
});

test('management keeps independent slots and current program identities across save, delete and reconnect', async (t) => {
  const setup = await fixture(t);
  const first = await setup.start();
  const client = await setup.connect(first.wsUrl);
  await client.waitFor((m) => m.type === 'state');
  let sequence = 0;
  const manage = async (kind, payload) => {
    const id = 'manage-' + ++sequence;
    client.send({ type: kind + ':manage', id, payload });
    await client.waitFor((m) => m.type === 'management:result' && m.id === id);
  };
  const people = first.app.getState().settings.modules.hosts.people;
  await manage('hosts', { action: 'slot', index: 2, patch: { personId: people[3].id, style: 'i', hidden: false } });
  await manage('hosts', { action: 'slot', index: 2, patch: { accentColor: '#FFFFFF', textColor: '#123456', customColors: true } });
  client.send({ type: 'patch', id: 'count', patch: { modules: { hosts: { slotCount: 1 } } } });
  await client.waitFor((m) => m.type === 'state' && m.id === 'count');
  assert.equal(first.app.getState().settings.modules.hosts.slots[2].personId, people[3].id);
  await manage('hosts', { action: 'save', item: { ...people[3], name: '新姓名', title: '新头衔' } });
  await manage('hosts', { action: 'delete', id: people[0].id });
  let module = first.app.getState().settings.modules.hosts;
  assert.equal(module.slots[0].personId, null);
  assert.equal(module.slots[0].hidden, true);
  assert.equal(module.slots[2].personId, people[3].id);
  assert.equal(module.slots[2].style, 'i');
  const items = first.app.getState().settings.modules.program.items;
  await manage('program', { action: 'select', id: items[2].id });
  await manage('program', { action: 'delete', id: items[0].id });
  assert.equal(first.app.getState().settings.modules.program.selectedId, items[2].id);
  await manage('program', { action: 'save', item: { ...items[2], title: '新节目标题' } });
  assert.equal(first.app.getState().settings.modules.program.current, '新节目标题');
  await manage('program', { action: 'delete', id: items[2].id });
  assert.equal(first.app.getState().settings.modules.program.selectedId, items[3].id);
  await manage('program', { action: 'select', id: items.at(-1).id });
  await manage('program', { action: 'navigate', direction: 1 });
  assert.equal(first.app.getState().settings.modules.program.next, '');
  await setup.stop(first.app);
  const after = await setup.start();
  const fresh = await setup.connect(after.wsUrl);
  const snapshot = await fresh.waitFor((m) => m.type === 'state');
  assert.equal(snapshot.settings.modules.hosts.slots[2].textColor, '#123456');
  assert.equal(snapshot.settings.modules.program.selectedId, items.at(-1).id);
  assert.equal(snapshot.settings.modules.hosts.people.find((p) => p.id === people[3].id).title, '新头衔');
});

test('management rejects malformed and concurrent changes atomically and preserves playout on disk failure', async (t) => {
  const { rename, rmdir } = await import('node:fs/promises');
  const setup = await fixture(t);
  const first = await setup.start();
  const client = await setup.connect(first.wsUrl);
  await client.waitFor((m) => m.type === 'state');
  const previous = first.app.getState().settings;
  const invalid = [
    { action: 'slot', index: 0, patch: { personId: 'missing' } },
    { action: 'slot', index: -1, patch: { hidden: false } },
    { action: 'slot', index: 0, patch: { style: 'unknown', hidden: false } },
    { action: 'save', item: { id: 'bad', name: '' } },
    { action: 'delete', id: 'missing' },
    { action: 'navigate', index: 0, direction: 2 },
  ];
  for (const [i, payload] of invalid.entries()) {
    client.send({ type: 'hosts:manage', id: 'invalid-' + i, payload });
    await client.waitFor((m) => m.type === 'error' && m.id === 'invalid-' + i);
    assert.deepEqual(first.app.getState().settings, previous);
  }
  const backup = setup.settingsPath + '.failure-test';
  await rename(setup.settingsPath, backup);
  await mkdir(setup.settingsPath);
  try {
    client.send({ type: 'hosts:manage', id: 'disk-failure', payload: { action: 'delete', id: previous.modules.hosts.people[0].id } });
    await client.waitFor((m) => m.type === 'error' && m.id === 'disk-failure');
    assert.deepEqual(first.app.getState().settings, previous);
  } finally { await rmdir(setup.settingsPath); await rename(backup, setup.settingsPath); }
  const other = await setup.connect(first.wsUrl);
  await other.waitFor((m) => m.type === 'state');
  client.send({ type: 'hosts:manage', id: 'concurrent-a', payload: { action: 'save', item: { id: 'new-a', name: '甲' } } });
  other.send({ type: 'hosts:manage', id: 'concurrent-b', payload: { action: 'save', item: { id: 'new-b', name: '乙' } } });
  await client.waitFor((m) => m.type === 'management:result' && m.id === 'concurrent-a');
  await other.waitFor((m) => m.type === 'management:result' && m.id === 'concurrent-b');
  const disk = JSON.parse(await readFile(setup.settingsPath, 'utf8'));
  assert.ok(disk.modules.hosts.people.some((p) => p.id === 'new-a'));
  assert.ok(disk.modules.hosts.people.some((p) => p.id === 'new-b'));
});

test('program reorder keeps the current programme by identity, persists, syncs and drives navigation', async (t) => {
  const setup = await fixture(t);
  const first = await setup.start();
  const client = await setup.connect(first.wsUrl);
  const other = await setup.connect(first.wsUrl);
  await client.waitFor((m) => m.type === 'state');
  await other.waitFor((m) => m.type === 'state');
  let sequence = 0;
  const manage = async (payload) => {
    const id = 'order-' + ++sequence;
    client.send({ type: 'program:manage', id, payload });
    return client.waitFor((m) => (m.type === 'management:result' || m.type === 'error') && m.id === id);
  };
  const items = first.app.getState().settings.modules.program.items;
  const ids = items.map((item) => item.id);
  await manage({ action: 'select', id: ids[1] });
  // 把第二个（当前节目）挪到最后，把最后一个挪到最前。
  const order = [ids.at(-1), ids[0], ...ids.slice(2, -1), ids[1]];
  assert.equal((await manage({ action: 'reorder', order })).type, 'management:result');
  const program = first.app.getState().settings.modules.program;
  assert.deepEqual(program.items.map((item) => item.id), order);
  assert.equal(program.selectedId, ids[1], 'the programme on air stays the same');
  assert.equal(program.current, items[1].title);
  assert.equal(program.next, '', 'it is now last, so there is no next programme');
  const synced = await other.waitFor((m) => m.type === 'state' && m.settings.modules.program.items[0].id === ids.at(-1));
  assert.equal(synced.settings.modules.program.selectedId, ids[1]);
  const disk = JSON.parse(await readFile(setup.settingsPath, 'utf8'));
  assert.deepEqual(disk.modules.program.items.map((item) => item.id), order);
  // 拖动后编号按新顺序重排（原数据里的两个 07 也一并理顺），当前节目编号跟着更新。
  assert.deepEqual(disk.modules.program.items.map((item) => item.number), order.map((_, i) => String(i + 1).padStart(2, '0')));
  assert.equal(new Set(disk.modules.program.items.map((item) => item.number)).size, order.length);
  assert.equal(disk.modules.program.items.find((item) => item.id === ids[1]).number, String(order.length).padStart(2, '0'));
  await manage({ action: 'navigate', direction: -1 });
  assert.equal(first.app.getState().settings.modules.program.selectedId, order.at(-2), '← follows the new order');
  // 不是完整排列的请求被拒绝，已保存的顺序不变。
  for (const bad of [order.slice(1), [...order.slice(1), order[1]], [...order.slice(0, -1), 'program-missing']]) {
    const reply = await manage({ action: 'reorder', order: bad });
    assert.equal(reply.type, 'error');
  }
  assert.deepEqual(first.app.getState().settings.modules.program.items.map((item) => item.id), order);
  await setup.stop(first.app);
  const after = await setup.start();
  assert.deepEqual(after.app.getState().settings.modules.program.items.map((item) => item.id), order);
  assert.equal(after.app.getState().settings.modules.program.selectedId, order.at(-2));
});

test('a no-op programme step or repeated slot edit does not rewrite the file or bump the revision', async (t) => {
  const setup = await fixture(t);
  const first = await setup.start();
  const client = await setup.connect(first.wsUrl);
  await client.waitFor((m) => m.type === 'state');
  const items = first.app.getState().settings.modules.program.items;
  client.send({ type: 'program:manage', id: 'to-last', payload: { action: 'select', id: items.at(-1).id } });
  await client.waitFor((m) => m.type === 'management:result' && m.id === 'to-last');
  const revision = first.app.getState().revision;
  const bytes = await readFile(setup.settingsPath);
  client.send({ type: 'program:manage', id: 'past-end', payload: { action: 'navigate', direction: 1 } });
  const reply = await client.waitFor((m) => (m.type === 'management:result' || m.type === 'error') && m.id === 'past-end');
  assert.equal(reply.type, 'management:result');
  assert.equal(first.app.getState().revision, revision);
  assert.equal(first.app.getState().settings.modules.program.selectedId, items.at(-1).id);
  assert.deepEqual(await readFile(setup.settingsPath), bytes);
  const hosts = first.app.getState().settings.modules.hosts;
  client.send({ type: 'hosts:manage', id: 'same-slot', payload: { action: 'slot', index: 0, patch: { hidden: hosts.slots[0].hidden } } });
  await client.waitFor((m) => m.type === 'management:result' && m.id === 'same-slot');
  assert.equal(first.app.getState().revision, revision);
  assert.deepEqual(await readFile(setup.settingsPath), bytes);
});

test('single programme moves and their undo reject a stale order without overwriting another client', async (t) => {
  const setup = await fixture(t);
  const { app, wsUrl } = await setup.start();
  const client = await setup.connect(wsUrl);
  const programme = () => app.getState().settings.modules.program;
  const original = programme().items.map(({ id }) => id);
  const other = await setup.connect(wsUrl);
  client.send({ type: 'program:manage', id: 'move', payload: { action: 'reorder', order: original, move: { id: original[0], to: 1 } } });
  await client.waitFor((message) => message.type === 'management:result' && message.id === 'move');
  const moved = [original[1], original[0], ...original.slice(2)];
  assert.deepEqual(programme().items.map(({ id }) => id), moved);
  const revision = app.getState().revision;
  other.send({ type: 'program:manage', id: 'stale', payload: { action: 'reorder', order: original, move: { id: original[0], to: 2 } } });
  await other.waitFor((message) => message.type === 'error' && message.id === 'stale');
  assert.equal(app.getState().revision, revision);
  client.send({ type: 'program:manage', id: 'undo', payload: { action: 'reorder', order: moved, move: { id: original[0], to: 0 } } });
  await client.waitFor((message) => message.type === 'management:result' && message.id === 'undo');
  assert.deepEqual(programme().items.map(({ id }) => id), original);
});

test('manual auto-advance cancels cleanly when timeline seeks to the last line and settings reboot safely', async (t) => {
  const setup = await fixture(t);
  const first = await setup.start();
  const client = await setup.connect(first.wsUrl);
  await client.waitFor((m) => m.type === 'state');
  const line = (start, text) => ({ start, text, tokens: [], credit: false });
  client.send({ type: 'lyrics:onair', id: 'on-tl', payload: { source: 'timeline' } });
  await client.waitFor((m) => m.type === 'lyrics:state' && m.id === 'on-tl');
  client.send({ type: 'lyrics:load', id: 'load-2', payload: { title: 'TwoLine', doc: [line(1000, 'Line 1'), line(3000, 'Line 2')] } });
  await client.waitFor((m) => m.type === 'lyrics:state' && m.id === 'load-2');
  client.send({ type: 'lyrics:manual', id: 'auto-5', payload: { action: 'auto', value: 5 } });
  await client.waitFor((m) => m.type === 'lyrics:state' && m.id === 'auto-5');
  client.send({ type: 'lyrics:transport', id: 'seek-last', payload: { action: 'seek', value: 3100 } });
  const synced = await client.waitFor((m) => m.type === 'lyrics:state' && m.id === 'seek-last');
  assert.equal(synced.manual.index, 1);
  assert.equal(synced.manual.current, 'Line 2');
  assert.equal(synced.manual.autoSeconds, 0);
  client.send({ type: 'lyrics:onair', id: 'on-man', payload: { source: 'manual' } });
  const manState = await client.waitFor((m) => m.type === 'lyrics:state' && m.id === 'on-man');
  assert.equal(manState.manual.index, 1);
  assert.equal(manState.manual.current, 'Line 2');
  client.close();
  await first.app.close();
  const rebooted = await createPackagingServer({ settingsPath: setup.settingsPath, saveDelayMs: 30 });
  await rebooted.close();
});

test('program auto-cue reports missing when a linked .lrc file is deleted externally', async (t) => {
  const setup = await fixture(t);
  const { app, wsUrl } = await setup.start();
  const client = await setup.connect(wsUrl);
  await client.waitFor((m) => m.type === 'state');
  const line = (start, text) => ({ start, text, tokens: [], credit: false });
  client.send({ type: 'lyrics:save', id: 'save-b', payload: { title: 'Song Missing', doc: [line(1000, 'B1')] } });
  const songsMsg = await client.waitFor((m) => m.type === 'lyrics:songs' && m.songs.some((s) => s.title === 'Song Missing'));
  const songB = songsMsg.songs.find((s) => s.title === 'Song Missing');
  client.send({ type: 'program:manage', id: 'prog-b', payload: { action: 'save', item: { id: 'prog-missing', number: '99', title: 'MissingProg', songId: songB.id } } });
  await client.waitFor((m) => m.type === 'management:result' && m.id === 'prog-b');
  const { unlink } = await import('node:fs/promises');
  await unlink(path.join(path.dirname(setup.settingsPath), 'config', 'lyrics', 'Song Missing.lrc'));
  client.send({ type: 'program:manage', id: 'sel-b', payload: { action: 'select', id: 'prog-missing' } });
  const cue = await client.waitFor((m) => m.type === 'program:lyric-cue' && m.songId === songB.id);
  assert.equal(cue.status, 'missing');
  client.close();
  await app.close();
});

test('diagnostics, settings export, settings:import, and tiered settings:reset work atomically while preserving songs', async (t) => {
  const setup = await fixture(t);
  const { app, url, wsUrl } = await setup.start();
  const control = await setup.connect(`${wsUrl}?role=control`);
  const overlay = await setup.connect(`${wsUrl}?role=overlay`);
  const lyrics = await setup.connect(`${wsUrl}?role=lyrics`);
  await control.waitFor((m) => m.type === 'state');
  await control.waitFor((m) => m.type === 'lyrics:songs');

  // 保存一首曲库歌曲并绑定节目，确保后续重置不会删除磁盘歌曲
  control.send({
    type: 'lyrics:save',
    id: 'save-diag-song',
    payload: { title: '保留测试曲', doc: [{ start: 1000, text: '第一句', tokens: [], credit: false }] },
  });
  const savedSongs = await control.waitFor((m) => m.type === 'lyrics:songs' && m.songs.some((s) => s.title === '保留测试曲'));
  const keptSong = savedSongs.songs.find((s) => s.title === '保留测试曲');

  // 1. GET /api/diagnostics 准确回报角色分布与曲库统计
  const diagRes = await fetch(`${url}/api/diagnostics`);
  assert.equal(diagRes.status, 200);
  const diag = await diagRes.json();
  assert.equal(diag.ok, true);
  assert.equal(diag.clients.overlay, 1);
  assert.equal(diag.clients.control, 1);
  assert.equal(diag.clients.lyrics, 1);
  assert.equal(diag.library.songCount, 1);

  // 2. GET /api/settings/export 返回带附件头的合法配置 JSON
  const expRes = await fetch(`${url}/api/settings/export`);
  assert.equal(expRes.status, 200);
  assert.match(expRes.headers.get('content-disposition') || '', /attachment/);
  const exported = await expRes.json();
  assert.ok(exported.modules && exported.modules.logo);

  // 修改坐标与文案用于验证分级重置
  control.send({ type: 'patch', id: 'move-logo', patch: { modules: { logo: { x: 420, y: 210, title: '自定义校徽标题' } } } });
  await control.waitFor((m) => m.type === 'state' && m.id === 'move-logo');

  // 3. settings:reset layout 仅重置坐标/缩放，保留自定义文案与曲库
  control.send({ type: 'settings:reset', id: 'reset-layout', payload: { scope: 'layout' } });
  const layoutRes = await control.waitFor((m) => m.type === 'settings:result' && m.id === 'reset-layout');
  assert.equal(layoutRes.ok, true);
  const afterLayout = await control.waitFor((m) => m.type === 'state' && m.id === 'reset-layout');
  assert.equal(afterLayout.settings.modules.logo.x, 112);
  assert.equal(afterLayout.settings.modules.logo.y, 70);
  assert.equal(afterLayout.settings.modules.logo.title, '自定义校徽标题');
  await control.waitFor((m) => m.type === 'lyrics:songs');

  // 4. settings:reset all 清空全部配置、全部开关默认关闭、数值恢复默认，同时保留磁盘歌曲
  control.send({ type: 'settings:reset', id: 'reset-all', payload: { scope: 'all' } });
  const allRes = await control.waitFor((m) => m.type === 'settings:result' && m.id === 'reset-all');
  assert.equal(allRes.ok, true);
  const afterAll = await control.waitFor((m) => m.type === 'state' && m.id === 'reset-all');
  const cleared = afterAll.settings;
  for (const modId of Object.keys(cleared.modules)) {
    assert.equal(cleared.modules[modId].visible, false, `${modId}.visible should be false`);
    assert.equal(cleared.modules[modId].scale, 1, `${modId}.scale should reset to 1`);
    assert.equal(cleared.modules[modId].opacity, 100, `${modId}.opacity should reset to 100`);
  }
  assert.equal(cleared.layout.autoAvoid, false);
  assert.equal(cleared.modules.logo.showMark, false);
  assert.equal(cleared.modules.logo.title, '');
  assert.equal(cleared.modules.logo.subtitle, '');
  assert.equal(cleared.modules.logo.x, 112);
  assert.equal(cleared.modules.logo.y, 70);
  assert.equal(cleared.modules.logo.weight, 500);
  assert.equal(cleared.modules.eventMark.showMark, false);
  assert.equal(cleared.modules.eventMark.label, '');
  assert.equal(cleared.modules.eventMark.title, '');
  assert.equal(cleared.modules.eventMark.x, 1460);
  assert.equal(cleared.modules.eventMark.y, 928);
  assert.deepEqual(cleared.modules.hosts.people, []);
  assert.ok(cleared.modules.hosts.slots.every((s) => s.personId === null && s.hidden === true && s.customColors === false));
  assert.equal(cleared.modules.hosts.customColors, false);
  assert.deepEqual(cleared.modules.program.items, []);
  assert.equal(cleared.modules.program.selectedId, null);
  assert.equal(cleared.modules.program.autoHideAfterTear, false);
  assert.equal(cleared.modules.program.autoLoadLyrics, false);
  assert.equal(cleared.modules.ticker.text, '');
  assert.deepEqual(cleared.modules.ticker.presets, []);
  assert.equal(cleared.modules.ticker.speed, 90);
  assert.equal(cleared.modules.ticker.boxWidth, 1728);
  assert.deepEqual(cleared.modules.scoreboard.entries, []);
  assert.deepEqual(cleared.modules.scoreboard.awards.tiers, []);
  assert.deepEqual(cleared.modules.scoreboard.awards.pool, []);
  assert.equal(cleared.modules.scoreboard.awards.title, '');
  assert.equal(cleared.modules.scoreboard.topCount, 5);
  assert.equal(cleared.curtain.mode, 'off');
  assert.equal(cleared.curtain.showMark, false);
  assert.equal(cleared.curtain.showCountdown, false);
  assert.equal(cleared.curtain.blackShowText, false);
  assert.equal(cleared.curtain.title, '');
  assert.equal(cleared.curtain.blackTitle, '');
  assert.equal(cleared.curtain.countdown.target, '');
  const songsAfterAll = await control.waitFor((m) => m.type === 'lyrics:songs');
  assert.ok(songsAfterAll.songs.some((s) => s.id === keptSong.id));
  const diagAfterAll = await (await fetch(`${url}/api/diagnostics`)).json();
  assert.equal(diagAfterAll.library.songCount, 1);

  // 5. settings:import 导入导出快照（支持包裹 { settings } 格式）并拒绝畸形数据
  exported.modules.logo.x = 333;
  control.send({ type: 'settings:import', id: 'imp-ok', payload: { settings: exported } });
  const impRes = await control.waitFor((m) => m.type === 'settings:result' && m.id === 'imp-ok');
  assert.equal(impRes.ok, true);
  const afterImp = await control.waitFor((m) => m.type === 'state' && m.id === 'imp-ok');
  assert.equal(afterImp.settings.modules.logo.x, 333);

  control.send({ type: 'settings:import', id: 'imp-bad', payload: { settings: { version: 99, modules: {} } } });
  const badRes = await control.waitFor((m) => m.type === 'error' && m.id === 'imp-bad');
  assert.ok(badRes.message);
  assert.equal(app.getState().settings.modules.logo.x, 333);

  control.close();
  overlay.close();
  lyrics.close();
  await app.close();
});

test('regression: settings:import syncs lyrics session & legacy management; settings:reset(all) stops ASR', async (t) => {
  const { EventEmitter } = await import('node:events');
  const setup = await fixture(t, {
    asr: {
      apiKey: 'test-key-only',
      connect() {
        const fake = new EventEmitter();
        fake.readyState = 1;
        fake.send = (raw) => {
          const pkt = JSON.parse(raw);
          if (pkt.type === 'session.update') setImmediate(() => fake.emit('message', Buffer.from(JSON.stringify({ type: 'session.updated' })), false));
          if (pkt.type === 'session.finish') setImmediate(() => fake.emit('message', Buffer.from(JSON.stringify({ type: 'session.finished' })), false));
        };
        fake.close = () => { fake.readyState = 3; setImmediate(() => fake.emit('close')); };
        fake.terminate = fake.close;
        fake.ping = () => {};
        setImmediate(() => fake.emit('open'));
        return fake;
      },
    },
  });
  const { app, wsUrl } = await setup.start();
  const control = await setup.connect(`${wsUrl}?role=control`);
  await control.waitFor((m) => m.type === 'state');

  // 1. 导入带歌词的配置前先重置，验证导入后新连接收到的是导入歌词且后续操作不覆盖清空
  const doc = [
    { start: 0, text: '导入第一句', tokens: [], credit: false },
    { start: 30000, text: '导入第二句', tokens: [], credit: false },
    { start: 60000, text: '导入第三句', tokens: [], credit: false },
  ];
  const withLyrics = structuredClone(app.getState().settings);
  withLyrics.modules.lyrics.doc = doc;
  withLyrics.modules.lyrics.armed = true;
  withLyrics.modules.lyrics.source = 'timeline';
  withLyrics.modules.lyrics.manual = { lines: null, index: 0, current: '导入第一句', autoSeconds: 0 };

  control.send({ type: 'settings:reset', id: 'rst-before-imp', payload: { scope: 'all' } });
  await control.waitFor((m) => m.type === 'settings:result' && m.id === 'rst-before-imp');

  control.send({ type: 'settings:import', id: 'imp-lyrics', payload: { settings: withLyrics } });
  await control.waitFor((m) => m.type === 'settings:result' && m.id === 'imp-lyrics');

  const overlay = await setup.connect(`${wsUrl}?role=overlay`);
  const overlayLyrics = await overlay.waitFor((m) => m.type === 'lyrics:state' && Array.isArray(m.doc));
  assert.equal(overlayLyrics.armed, true);
  assert.equal(overlayLyrics.doc.length, 3);
  await lyricCommand(control, 'lyrics:transport', { action: 'seek', value: 1000 });
  assert.equal(app.getState().settings.modules.lyrics.doc.length, 3);
  overlay.close();

  // 2. 导入缺失 people/items 的旧版配置应自动初始化管理资料，后续 program:manage 不崩
  const legacyV3 = structuredClone(DEFAULT_SETTINGS);
  legacyV3.version = 3;
  delete legacyV3.modules.hosts.people;
  delete legacyV3.modules.hosts.slots;
  delete legacyV3.modules.hosts.activeSlot;
  delete legacyV3.modules.program.items;
  delete legacyV3.modules.program.selectedId;
  delete legacyV3.modules.program.autoHideAfterTear;
  delete legacyV3.modules.program.autoLoadLyrics;
  delete legacyV3.modules.ticker;
  delete legacyV3.modules.scoreboard;
  delete legacyV3.layout;
  delete legacyV3.curtain;
  control.send({ type: 'settings:import', id: 'imp-v3', payload: { settings: legacyV3 } });
  const v3Res = await control.waitFor((m) => m.type === 'settings:result' && m.id === 'imp-v3');
  assert.equal(v3Res.ok, true);
  control.send({ type: 'program:manage', id: 'nav-after-v3', payload: { action: 'navigate', direction: 1 } });
  const navRes = await control.waitFor((m) => m.id === 'nav-after-v3' && (m.type === 'management:result' || m.type === 'error'));
  assert.equal(navRes.type, 'management:result');

  // 3. ASR 采集中执行 settings:reset(all) 必须停止采集
  const audio = new WebSocket(`${wsUrl.replace(/\/ws$/, '/asr')}?owner=speech&options=1`, { origin: wsUrl.replace(/^ws/, 'http').replace(/\/ws$/, '') });
  await new Promise((resolve) => audio.once('open', resolve));
  audio.send(JSON.stringify({ model: 'qwen3-asr-flash-realtime', hotwords: '' }));
  await control.waitFor((m) => m.type === 'lyrics:asr' && m.phase === 'listening');
  control.send({ type: 'settings:reset', id: 'rst-stop-asr', payload: { scope: 'all' } });
  await control.waitFor((m) => m.type === 'settings:result' && m.id === 'rst-stop-asr');
  await control.waitFor((m) => m.type === 'lyrics:asr' && m.phase === 'idle');
  audio.close();
  control.close();
  await app.close();
});

test('regression: slow remote cover does not block stage:clear/curtain, manual auto does not hijack timeline, scoreboard bulk 100 items passes', async (t) => {
  const setup = await fixture(t, {
    coverFetch: async () => {
      await new Promise((r) => setTimeout(r, 900));
      return { ok: false, status: 504 };
    },
  });
  const { app, wsUrl } = await setup.start();
  const control = await setup.connect(`${wsUrl}?role=control`);
  await control.waitFor((m) => m.type === 'state');

  // 1. 慢封面不阻塞应急清屏和黑幕
  control.send({
    type: 'lyrics:save',
    id: 'slow-cover-save',
    payload: {
      title: '慢封面测试',
      coverUrl: 'https://y.gtimg.cn/slow.png',
      doc: [{ start: 0, text: '第一句', tokens: [], credit: false }],
    },
  });
  await new Promise((r) => setTimeout(r, 40));
  const t0 = Date.now();
  control.send({ type: 'patch', id: 'fast-black', patch: { curtain: { mode: 'black' } } });
  await control.waitFor((m) => m.type === 'state' && m.id === 'fast-black');
  const elapsed = Date.now() - t0;
  assert.ok(elapsed < 300, `curtain black was blocked for ${elapsed}ms by slow cover fetch`);
  await control.waitFor((m) => m.type === 'lyrics:saved' && m.id === 'slow-cover-save', 4000);

  // 2. manual auto timer 在 timeline 播放期间不拉扯走表进度
  await lyricCommand(control, 'lyrics:load', {
    title: '不劫持进度测试',
    doc: [
      { start: 0, text: '第一句', tokens: [], credit: false },
      { start: 30000, text: '第二句', tokens: [], credit: false },
      { start: 60000, text: '第三句', tokens: [], credit: false },
    ],
  });
  await lyricCommand(control, 'lyrics:manual', { action: 'auto', value: 5 });
  await lyricCommand(control, 'lyrics:onair', { source: 'timeline' });
  await lyricCommand(control, 'lyrics:transport', { action: 'play', value: null });
  await control.waitFor((m) => m.type === 'lyrics:state' && m.manual.current === '第二句', 6500);
  const afterAuto = await lyricCommand(control, 'lyrics:transport', { action: 'pause', value: null });
  assert.ok(afterAuto.transport.position < 15000, `timeline hijacked to ${afterAuto.transport.position}ms`);

  // 3. scoreboard:manage 批量添加 100 条合法中文条目（>16 KiB）不被拒收，>128 KiB 仍被拒绝
  const items = Array.from({ length: 100 }, (_, i) => ({
    label: `高二(${i + 1})班 · 最长班级合唱展示名称测试条目`,
    detail: `《这是一首用于验证批量粘贴超过十六KB载荷上限的测试曲目第${i + 1}首》`,
  }));
  const payload = JSON.stringify({ type: 'scoreboard:manage', id: 'bulk-100', payload: { action: 'awards-add-items', items } });
  assert.ok(Buffer.byteLength(payload) > 16 * 1024 && Buffer.byteLength(payload) < 128 * 1024);
  control.send(JSON.parse(payload));
  const bulkRes = await control.waitFor((m) => m.id === 'bulk-100' && (m.type === 'management:result' || m.type === 'error'));
  assert.equal(bulkRes.type, 'management:result');

  const hugeItems = Array.from({ length: 100 }, (_, i) => ({ label: 'A'.repeat(700) + i, detail: 'B'.repeat(700) }));
  control.send({ type: 'scoreboard:manage', id: 'bulk-huge', payload: { action: 'awards-add-items', items: hugeItems } });
  const hugeRes = await control.waitFor((m) => m.id === 'bulk-huge');
  assert.equal(hugeRes.type, 'error');
  assert.match(hugeRes.message, /128 KiB/);

  control.close();
  await app.close();
});

test('regression: lyrics library duplicate save returns coverUrl', async (t) => {
  const [{ openLyricLibrary }, { rm }] = await Promise.all([
    import('../server/lyrics-library.js'),
    import('node:fs/promises'),
  ]);
  const dir = await mkdtemp(path.join(tmpdir(), 'yanzhou-lib-cover-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const library = await openLyricLibrary(dir);
  const doc = [{ start: 0, text: '封面测试句', tokens: [], credit: false }];
  const saveKey = '0123456789abcdef0123456789abcdef';
  const saved = await library.save('封面曲', doc, undefined, saveKey, '测试歌手');
  const coverUrl = await library.saveCover(saved.id, Buffer.from([137, 80, 78, 71]), '.png');
  const dup = await library.save('封面曲', doc, undefined, saveKey, '测试歌手');
  assert.equal(dup.id, saved.id);
  assert.equal(dup.coverUrl, coverUrl);
});
