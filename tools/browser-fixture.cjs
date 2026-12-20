const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const WebSocket = require('ws');

const ROOT = path.resolve(__dirname, '..');
const OUTPUT_DIR = path.join(__dirname, '.tmp');
const MODULE_IDS = ['logo', 'hosts', 'program', 'lyrics', 'speech', 'eventMark', 'countdown', 'ticker', 'scoreboard'];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(probe, label, timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (true) {
    const result = await probe();
    if (result) return result;
    if (Date.now() >= deadline) throw new Error(`Timed out: ${label}`);
    await delay(75);
  }
}

async function fetchJson(url, options = {}) {
  const response = await fetch(url, { ...options, signal: AbortSignal.timeout(4000) });
  if (!response.ok) throw new Error(`${url} returned HTTP ${response.status}`);
  return response.json();
}

async function findBrowser() {
  const names = process.platform === 'win32' ? [
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google/Chrome/Application/chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
    path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Microsoft/Edge/Application/msedge.exe'),
    ...(process.env.LOCALAPPDATA ? [path.join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe')] : []),
  ] : process.platform === 'darwin' ? [
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  ] : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  const candidates = process.env.BROWSER_PATH ? [path.resolve(process.env.BROWSER_PATH)] : names;
  for (const candidate of candidates) {
    try { if ((await fs.stat(candidate)).isFile()) return candidate; } catch (error) {
      if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
    }
  }
  throw new Error('Chrome/Edge was not found. Set BROWSER_PATH to the browser executable.');
}

async function connect(url) {
  const socket = new WebSocket(url, { handshakeTimeout: 8000 });
  const pending = new Map();
  const eventWaiters = new Set();
  const errors = [];
  let nextId = 0;
  const rejectPending = (error) => {
    for (const request of pending.values()) { clearTimeout(request.timer); request.reject(error); }
    pending.clear();
    for (const waiter of eventWaiters) { clearTimeout(waiter.timer); waiter.reject(error); }
    eventWaiters.clear();
  };
  socket.on('error', (error) => rejectPending(error));
  socket.on('close', () => rejectPending(new Error('DevTools connection closed')));
  socket.on('message', (raw) => {
    const message = JSON.parse(String(raw));
    if (message.id) {
      const request = pending.get(message.id);
      if (!request) return;
      pending.delete(message.id);
      clearTimeout(request.timer);
      if (message.error) request.reject(new Error(`${request.method}: ${message.error.message}`));
      else request.resolve(message.result);
      return;
    }
    const data = message.params;
    for (const waiter of eventWaiters) {
      if (waiter.method === message.method) {
        eventWaiters.delete(waiter);
        clearTimeout(waiter.timer);
        waiter.resolve(data);
      }
    }
    if (message.method === 'Runtime.exceptionThrown') errors.push(data.exceptionDetails.exception?.description || data.exceptionDetails.text);
    if (message.method === 'Log.entryAdded' && data.entry.level === 'error') errors.push(data.entry.text);
    if (message.method === 'Runtime.consoleAPICalled' && data.type === 'error') errors.push(data.args.map((arg) => arg.value ?? arg.description).join(' '));
    if (message.method === 'Network.loadingFailed' && !data.canceled) errors.push(`${data.type}: ${data.errorText}`);
  });
  await once(socket, 'open');
  return {
    errors,
    send(method, params = {}) {
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timed out`)); }, 10000);
        pending.set(id, { method, resolve, reject, timer });
        socket.send(JSON.stringify({ id, method, params }), (error) => {
          if (!error) return;
          clearTimeout(timer); pending.delete(id); reject(error);
        });
      });
    },
    onceEvent(method, timeoutMs = 10000) {
      return new Promise((resolve, reject) => {
        const waiter = { method, resolve, reject, timer: null };
        waiter.timer = setTimeout(() => { eventWaiters.delete(waiter); reject(new Error(`${method} timed out`)); }, timeoutMs);
        eventWaiters.add(waiter);
      });
    },
    close() { rejectPending(new Error('DevTools client closed')); socket.terminate(); },
  };
}

async function openPage(devtools, url, { width = 1920, height = 1080, transparent = false, initScript = '' } = {}) {
  const target = await fetchJson(`${devtools}/json/new?about:blank`, { method: 'PUT' });
  const client = await connect(target.webSocketDebuggerUrl);
  try {
    for (const domain of ['Page', 'Runtime', 'Log', 'Network']) await client.send(`${domain}.enable`);
    if (initScript) await client.send('Page.addScriptToEvaluateOnNewDocument', { source: initScript });
    await client.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    if (transparent) await client.send('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
    const evaluate = async (expression) => {
      await client.send('Page.bringToFront');
      const value = await client.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (value.exceptionDetails) throw new Error(value.exceptionDetails.exception?.description || value.exceptionDetails.text);
      return value.result.value;
    };
    const page = {
      ...client, evaluate,
      wait(expression, label = expression, timeoutMs) { return waitFor(() => evaluate(expression), label, timeoutMs); },
      async click(selector) {
        await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled) throw new Error('Unavailable control: ' + ${JSON.stringify(selector)}); el.scrollIntoView({block:'nearest'}); el.click(); })()`);
      },
      async fill(selector, value, event = 'input') {
        await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); if (!el || el.disabled) throw new Error('Unavailable field: ' + ${JSON.stringify(selector)}); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event(${JSON.stringify(event)}, {bubbles:true})); })()`);
      },
      async settle() {
        await evaluate(`(async () => { await document.fonts.ready; await Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().endTime < 2000).map(a => a.finished.catch(() => {}))); await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); })()`);
      },
      async screenshot(file, { fullPage = false } = {}) {
        await page.settle();
        const shot = await client.send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: fullPage });
        await fs.mkdir(path.dirname(file), { recursive: true });
        await fs.writeFile(file, Buffer.from(shot.data, 'base64'));
      },
      async resize(width, height) {
        await client.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
        await page.settle();
      },
      async theme(value) { await page.click(`[data-theme-option="${value}"]`); await page.settle(); },
    };
    const loaded = client.onceEvent('Page.loadEventFired', 10000);
    await client.send('Page.navigate', { url });
    await loaded;
    await page.wait(`document.readyState === 'complete'`, 'page load');
    if (url.endsWith('/control.html')) await page.wait(`document.getElementById('connectionText')?.textContent.includes('已连接')`, 'control connection');
    if (url.endsWith('/lyrics.html')) await page.wait(`document.getElementById('connection')?.textContent.includes('已连接')`, 'lyrics connection');
    if (url.endsWith('/dock.html')) await page.wait(`document.getElementById('dockConnection')?.classList.contains('connected')`, 'dock connection');
    if (url.endsWith('/overlay.html')) await page.wait(`document.querySelectorAll('#overlay-canvas > .module-layer').length === ${MODULE_IDS.length}`, 'overlay renderers');
    await page.settle();
    return page;
  } catch (error) { client.close(); throw error; }
}

async function command(base, type, payload, extra = {}) {
  const socket = new WebSocket(`${base.replace('http:', 'ws:')}/ws`, { origin: base, handshakeTimeout: 5000 });
  const id = `browser-${Date.now()}-${Math.random()}`;
  try {
    // Listen before opening: replies may arrive immediately after send().
    const reply = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`${type} acknowledgement timed out`)), 6000);
      socket.on('message', (raw) => {
        const message = JSON.parse(String(raw));
        if (message.id !== id) return;
        clearTimeout(timer);
        if (message.type === 'error') reject(new Error(message.message));
        else resolve(message);
      });
      socket.on('error', (error) => { clearTimeout(timer); reject(error); });
      socket.once('open', () => socket.send(JSON.stringify({ type, id, ...(payload !== undefined && { payload }), ...extra })));
    });
    return await reply;
  } finally { socket.terminate(); }
}

async function seedFixture(base) {
  const lines = ['让青春在这里闪耀', '让歌声飞向更远的地方', '把此刻写进我们的篇章', '在烟洲遇见每一束光', '携手奔向明天的方向', '让梦想在舞台中央绽放', '把热爱汇成星河', '唱出属于我们的回响'];
  const doc = lines.map((text, index) => ({ start: index * 12000, text, tokens: [], credit: false, ...(index === lines.length - 1 && { end: 100000 }) }));
  await command(base, 'lyrics:load', { title: '青春的回响', artist: '烟洲校园合唱团 · 演示', doc });
  await command(base, 'lyrics:manual', { action: 'select', value: 2 });
  await command(base, 'lyrics:onair', { source: 'manual' });
}

async function runBrowserTask(name, task) {
  await fs.mkdir(OUTPUT_DIR, { recursive: true });
  const browserPath = await findBrowser();
  // Only this newly created directory is ever removed. No production settings,
  // library, credentials or existing browser profile is opened by these tools.
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'yanzhou-browser-'));
  const profile = path.join(directory, 'profile');
  const pages = [];
  let app, browser, browserClient, browserExit, launchError;
  try {
    const { createPackagingServer, DEFAULT_SETTINGS } = await import(pathToFileURL(path.join(ROOT, 'server/server.js')).href);
    const settings = structuredClone(DEFAULT_SETTINGS);
    const people = [
      { id: 'demo-host-1', name: '林知夏', title: '校园主持人', bio: '校园艺术节主持人。' },
      { id: 'demo-host-2', name: '陈星河', title: '校园主持人', bio: '校园艺术节主持人。' },
      { id: 'demo-host-3', name: '周予安', title: '学生代表', bio: '青春的舞台，从这里出发。' },
      { id: 'demo-host-4', name: '许清和', title: '特邀嘉宾', bio: '与同学们共赴音乐之约。' },
    ];
    settings.modules.hosts.people = people;
    settings.modules.hosts.slots.forEach((slot, index) => { slot.personId = people[index].id; slot.hidden = false; });
    Object.assign(settings.modules.hosts, { visible: true, slotCount: 4, activeSlot: 0 });
    const items = [
      ['开场舞', '星河序曲', '烟洲舞蹈社'], ['合唱', '青春的回响', '校园合唱团'],
      ['器乐', '追光', '烟洲民乐团'], ['舞蹈', '向阳而生', '高二年级'],
      ['独唱', '少年心事', '校园十佳歌手'], ['朗诵', '写给未来的信', '文学社'],
    ].map(([type, title, performer], index) => ({ id: `demo-program-${index + 1}`, number: String(index + 1).padStart(2, '0'), type, title, performer, desc: '校园艺术节 · 节目演示', cover: '' }));
    Object.assign(settings.modules.program, { visible: true, items, selectedId: items[1].id, current: items[1].title, next: items[2].title });
    Object.assign(settings.modules.eventMark, { x: 1340 });
    Object.assign(settings.modules.ticker, {
      scrollMode: 'static',
      label: '现场通知',
      text: '欢迎收看烟洲中学校园艺术节直播 · 请将手机调至静音',
      presets: ['欢迎收看烟洲中学校园艺术节直播 · 请将手机调至静音', '中场休息 10 分钟，精彩节目稍后继续'],
    });
    const scores = items.slice(0, 4).map((item, index) => ({ id: `demo-score-${index + 1}`, name: item.performer, subtitle: item.type, song: item.title, score: 96.5 - index * 1.5, note: '' }));
    Object.assign(settings.modules.scoreboard, { entries: scores, selectedId: scores[0].id, boardTitle: '校园歌手大赛 · 实时得分榜' });
    Object.assign(settings.modules.countdown, { visible: true, target: new Date(Date.now() + 1800000).toISOString() });
    await fs.writeFile(path.join(directory, 'settings.json'), JSON.stringify(settings, null, 2));
    const makeMockCover = (c1, c2, label) =>
      `data:image/svg+xml;charset=utf-8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${c1}"/><stop offset="100%" stop-color="${c2}"/></linearGradient></defs><rect width="120" height="120" rx="18" fill="url(#g)"/><circle cx="60" cy="60" r="34" fill="rgba(0,0,0,.22)"/><circle cx="60" cy="60" r="10" fill="rgba(255,255,255,.85)"/><text x="60" y="106" text-anchor="middle" fill="#fff" font-family="sans-serif" font-size="14" font-weight="700">${label}</text></svg>`)}`;
    const mockLxMusic = {
      async search({ query, source = 'all' }) {
        const catalog = [
          {
            source: 'kg', sourceLabel: '酷狗', id: 'MOCK_KG_1', hash: 'MOCK_KG_1',
            title: '海阔天空', artist: 'Beyond', album: '乐与怒', durationMs: 324000, durationText: '05:24',
            cover: makeMockCover('#fe4d00', '#18181f', 'BEYOND'),
          },
          {
            source: 'wy', sourceLabel: '网易云', id: 'MOCK_WY_1',
            title: '追光', artist: '烟洲民乐团', album: '校园艺术节现场', durationMs: 215000, durationText: '03:35',
            cover: makeMockCover('#e11d48', '#2a121b', '追光'),
          },
          {
            source: 'tx', sourceLabel: 'QQ', id: 'MOCK_TX_1',
            title: '海阔天空（校园合唱版）', artist: 'Beyond / 烟洲合唱团', album: '粤语经典', durationMs: 318000, durationText: '05:18',
            cover: makeMockCover('#10b981', '#0f2922', '合唱版'),
          },
        ];
        const q = String(query || '').trim().toLowerCase();
        const bySource = source === 'all' ? catalog : catalog.filter((t) => t.source === source);
        const matched = bySource.filter((t) => !q || t.title.toLowerCase().includes(q) || t.artist.toLowerCase().includes(q));
        const list = matched.length ? matched : bySource;
        return {
          query,
          source,
          page: 1,
          list,
          sources: {
            wy: { ok: true, count: list.filter((t) => t.source === 'wy').length, ms: 18 },
            tx: { ok: true, count: list.filter((t) => t.source === 'tx').length, ms: 22 },
            kw: { ok: true, count: 0, ms: 15 },
            kg: { ok: true, count: list.filter((t) => t.source === 'kg').length, ms: 20 },
            mg: { ok: true, count: 0, ms: 16 },
          },
        };
      },
      async getLyric({ source, id }) {
        if (id === 'MOCK_WY_1') {
          return {
            source, sourceLabel: '网易云', id,
            rawLrc: '[00:01.000]作词：烟洲校园\n[00:12.000]穿过清晨微风 向着光芒奔跑\n[00:22.000]少年眼里有星河万丈',
            wordLrc: '[00:12.000]<00:12.000>穿<00:12.500>过<00:13.000>清晨微风 向着光芒奔跑\n[00:22.000]<00:22.000>少<00:22.500>年<00:23.000>眼里有星河万丈',
            tlyric: '',
            rlyric: '',
            hasWordTiming: true,
            hasTranslation: false,
            hasPhonetic: false,
          };
        }
        return {
          source, sourceLabel: source === 'tx' ? 'QQ' : '酷狗', id,
          rawLrc: [
            '[00:00.000]海阔天空 - Beyond',
            '[00:02.000]词：黄家驹',
            '[00:18.850]今天我 寒夜里看雪飘过 (gam1 tin1 ngo5)',
            '[00:25.500]怀着冷却了的心窝飘远方',
            '[00:32.000]Oh yeah',
            '[00:36.000]原谅我这一生不羁放纵爱自由',
            '[00:38.000]Forgive me for loving freedom all my life',
          ].join('\n'),
          wordLrc: [
            '[00:18.850]<00:18.850>今<00:19.200>天<00:19.600>我 寒夜里看雪飘过 (gam1 tin1 ngo5)',
            '[00:25.500]<00:25.500>怀<00:26.000>着<00:26.500>冷却了的心窝飘远方',
            '[00:32.000]Oh yeah',
            '[00:36.000]<00:36.000>原<00:37.000>谅我这一生不羁放纵爱自由',
            '[00:38.000]Forgive me for loving freedom all my life',
          ].join('\n'),
          tlyric: '[00:18.850]Today I watch the snow in the cold night\n[00:25.500]Drifting afar with a cooled heart',
          rlyric: '[00:18.850]gam1 tin1 ngo5 hon4 je6 leoi5 hon3 syut3 piu1 gwo3\n[00:25.500]waai4 zoek6 laang5 koek3 liu5 dik1 sam1 wo1',
          hasWordTiming: true,
          hasTranslation: true,
          hasPhonetic: true,
        };
      },
    };
    app = await createPackagingServer({ settingsPath: path.join(directory, 'settings.json'), rootDir: ROOT, lxMusic: mockLxMusic, asr: { apiKey: '', connect() { throw new Error('Cloud connections are disabled in browser checks'); } } });
    const address = await app.listen(0, '127.0.0.1');
    const base = `http://127.0.0.1:${address.port}`;
    await seedFixture(base);
    await fs.mkdir(profile);
    browser = spawn(browserPath, ['--headless=new', '--disable-gpu', '--no-first-run', '--no-default-browser-check', '--no-proxy-server', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--force-device-scale-factor=1', 'about:blank'], { stdio: 'ignore' });
    browser.on('error', (error) => { launchError = error; });
    browserExit = new Promise((resolve) => { browser.once('exit', resolve); browser.once('error', resolve); });
    const port = await waitFor(async () => {
      if (launchError) throw launchError;
      if (browser.exitCode !== null) throw new Error(`Browser exited with code ${browser.exitCode}`);
      try { return Number((await fs.readFile(path.join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]) || false; }
      catch (error) { if (!['ENOENT', 'EBUSY', 'EACCES', 'EPERM'].includes(error.code)) throw error; return false; }
    }, 'browser DevTools startup', 15000);
    const devtools = `http://127.0.0.1:${port}`;
    browserClient = await connect((await fetchJson(`${devtools}/json/version`)).webSocketDebuggerUrl);
    console.log(`${name}: ${path.basename(browserPath)}; isolated fixture on ${base}`);
    await task({
      base, output: OUTPUT_DIR, modules: MODULE_IDS,
      state: () => fetchJson(`${base}/api/state`),
      command: (type, payload, extra) => command(base, type, payload, extra),
      patch: (module, values) => command(base, 'patch', undefined, { patch: { modules: { [module]: values } } }),
      async page(route, options) { const page = await openPage(devtools, `${base}/${route}`, options); pages.push(page); return page; },
    });
    for (const page of pages) {
      if (page.errors.length) throw new Error(`Browser errors:\n${page.errors.join('\n')}`);
    }
  } catch (error) {
    await Promise.allSettled(pages.map((page, index) => page.screenshot(path.join(OUTPUT_DIR, `${name}-failure-${index + 1}.png`))));
    throw error;
  } finally {
    for (const page of pages) page.close();
    if (browserClient) { await browserClient.send('Browser.close').catch(() => {}); browserClient.close(); }
    if (browser) {
      const exited = await Promise.race([browserExit.then(() => true), delay(4000).then(() => false)]);
      if (!exited) { browser.kill(); await Promise.race([browserExit, delay(2000)]); }
    }
    if (app) await app.close();
    // Check the resolved absolute target before deleting a generated fixture.
    const target = path.resolve(directory);
    if (path.dirname(target) !== path.resolve(os.tmpdir()) || !path.basename(target).startsWith('yanzhou-browser-')) throw new Error(`Unexpected cleanup target: ${target}`);
    await fs.rm(target, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

module.exports = { ROOT, OUTPUT_DIR, MODULE_IDS, runBrowserTask, waitFor, fetchJson };
