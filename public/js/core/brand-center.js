/**
 * 左上角校徽 · 居中 macOS / DawnUI 左右分栏全局设置与调试中心
 *
 * - 点击左上角校徽后，沿非线性弹簧曲线从校徽原地飞入并展开至屏幕正中央；关闭时缩回校徽，全程支持中途打断反向回弹。
 * - 左侧 192px 磨砂图标导航栏（3 项精简分类）：
 *    1. config 配置管理（导入/导出、本机场景快照、简洁二次确认分级重置）
 *    2. access 播前与接入（4 项播前巡检红绿灯 + OBS / 局域网地址一键复制）
 *    3. debug  音频与调试（60fps Qwen 麦克风实时声波电平、2×2 细线遥测、快捷键速查）
 */
import { flashCopyDone } from './dawn-ui.js';
import { clockOffset, clockRtt } from './server-clock.js';

const SNAPSHOT_STORAGE_KEY = 'yzb:settings-snapshots-v1';
const MAX_SNAPSHOTS = 12;
const CONFIRM_MS = 2600;
const REDUCED_MOTION = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

const TAB_TITLES = {
  config: '配置管理',
  access: '播前与接入',
  debug: '音频与调试',
};

const TAB_ALIASES = {
  preflight: 'access',
  obs: 'access',
};

function formatShortTime(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatUptime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

function loadSnapshots() {
  try {
    const raw = localStorage.getItem(SNAPSHOT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => x && x.id && x.settings) : [];
  } catch {
    return [];
  }
}

function saveSnapshots(list) {
  try {
    localStorage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(list.slice(0, MAX_SNAPSHOTS)));
    return true;
  } catch {
    return false;
  }
}

function cloneJson(value) {
  try {
    return structuredClone(value);
  } catch {
    return JSON.parse(JSON.stringify(value));
  }
}

function buildExportFilename() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `yanzhou-settings-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}.json`;
}

export function createBrandCenter({
  triggerBtn,
  pageRole = 'control',
  getSettings,
  isConnected,
  sendCommand,
  micGuard,
  onToast,
  onDiagnostics,
} = {}) {
  if (!triggerBtn) return { open() {}, close() {}, handleResult() {}, refreshDiagnostics() {} };

  let openState = false;
  let activeAnims = [];
  let activeTab = 'config';
  let latestDiag = null;
  let diagPollTimer = 0;
  let diagInFlight = null;
  let toastPillTimer = 0;

  const confirmTimers = new Map();
  const pendingRequests = new Map();

  // 实时麦克风监视器状态（仅在 debug 页签打开且激活时占用音频轨）
  let micMonitorStream = null;
  let micMonitorCtx = null;
  let micMonitorAnalyser = null;
  let micMonitorData = null;
  let micMonitorRaf = 0;
  let micMonitorActive = false;
  let micMonitorBusy = false;
  let micPeakHold = 0;
  let micPeakDecayAt = 0;

  const overlay = document.createElement('div');
  overlay.className = 'bc-overlay';
  overlay.id = 'brandCenterOverlay';
  overlay.hidden = true;
  overlay.innerHTML = `
    <div class="bc-backdrop" id="brandCenterBackdrop" aria-hidden="true"></div>
    <section class="bc-card" id="brandCenterCard" role="dialog" aria-modal="true" aria-labelledby="bcMainTitle" tabindex="-1">
      <div class="bc-shell" id="brandCenterInner">
        <aside class="bc-rail" aria-label="设置导航">
          <div class="bc-rail-head">
            <span class="bc-rail-title">设置</span>
          </div>
          <nav class="bc-nav" id="bcTabs" role="tablist" aria-orientation="vertical" aria-label="设置分类">
            <button type="button" role="tab" class="bc-nav-btn active" data-bc-tab="config" aria-selected="true">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.2h11M2.5 8h11M2.5 11.8h11"/><circle cx="5.5" cy="4.2" r="1.4" fill="currentColor" stroke="none"/><circle cx="10.8" cy="8" r="1.4" fill="currentColor" stroke="none"/><circle cx="7" cy="11.8" r="1.4" fill="currentColor" stroke="none"/></svg>
              <span>配置管理</span>
            </button>
            <button type="button" role="tab" class="bc-nav-btn" data-bc-tab="access" aria-selected="false">
              <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="1.5" fill="currentColor" stroke="none"/><path d="M5.1 5.1a4.1 4.1 0 0 0 0 5.8M10.9 5.1a4.1 4.1 0 0 1 0 5.8M2.9 3a7.1 7.1 0 0 0 0 10M13.1 3a7.1 7.1 0 0 1 0 10"/></svg>
              <span>播前与接入</span>
            </button>
            <button type="button" role="tab" class="bc-nav-btn" data-bc-tab="debug" aria-selected="false">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.8 8.5h2.4l1.5-4.3 2.3 7.6 1.9-5.1 1.4 1.8h2.9"/></svg>
              <span>音频与调试</span>
            </button>
          </nav>
          <div class="bc-rail-fun" aria-hidden="true">
            <img class="bc-rail-gif" src="/assets/A13.gif" alt="" draggable="false">
          </div>
          <div class="bc-rail-foot">
            <span class="bc-ws-dot" id="bcWsPill">连接中</span>
            <span class="bc-rev-tag" id="bcRevTag"></span>
          </div>
        </aside>

        <div class="bc-main">
          <header class="bc-main-head">
            <h2 class="bc-main-title" id="bcMainTitle">配置管理</h2>
            <span class="bc-feedback" id="bcConfigStatus" role="status" hidden></span>
            <button type="button" class="bc-close-btn" id="bcCloseBtn" aria-label="关闭设置中心">
              <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.2 4.2l7.6 7.6M11.8 4.2l-7.6 7.6"/></svg>
            </button>
          </header>

          <div class="bc-main-body">
            <!-- 1. 配置管理 -->
            <div class="bc-pane" data-bc-pane="config">
              <div class="bc-group">
                <div class="bc-group-head"><span class="bc-group-label">配置文件</span></div>
                <div class="bc-list">
                  <div class="bc-row">
                    <div class="bc-row-copy"><strong>导出配置</strong><span>settings.json</span></div>
                    <button type="button" class="bc-row-btn is-primary" id="bcExportBtn">导出</button>
                  </div>
                  <div class="bc-row">
                    <div class="bc-row-copy"><strong>导入配置</strong><span>覆盖当前配置</span></div>
                    <button type="button" class="bc-row-btn" id="bcImportBtn">选择文件</button>
                    <input type="file" id="bcImportFile" accept=".json,application/json" hidden>
                  </div>
                </div>
              </div>

              <div class="bc-group">
                <div class="bc-group-head"><span class="bc-group-label">场景快照</span></div>
                <div class="bc-list">
                  <form class="bc-row bc-snap-form" id="bcSnapForm">
                    <input type="text" class="bc-input bc-inline-input" id="bcSnapName" maxlength="32" placeholder="输入快照名称，如：彩排 / 晚会" aria-label="快照名称">
                    <button type="submit" class="bc-row-btn is-dawn" id="bcSnapSaveBtn">保存</button>
                  </form>
                  <ul class="bc-snap-list" id="bcSnapList" aria-label="已保存的本机快照列表"></ul>
                </div>
              </div>

              <div class="bc-group">
                <div class="bc-group-head"><span class="bc-group-label">重置</span></div>
                <div class="bc-list">
                  <div class="bc-row">
                    <div class="bc-row-copy"><strong>重置画面布局</strong><span>仅坐标与缩放</span></div>
                    <button type="button" class="bc-row-btn is-caution" id="bcResetLayoutBtn">重置</button>
                  </div>
                  <div class="bc-row">
                    <div class="bc-row-copy"><strong>清空所有配置</strong><span>开关全关 · 数值归默认 · 保留曲库</span></div>
                    <button type="button" class="bc-row-btn is-danger" id="bcResetAllBtn">清空配置</button>
                  </div>
                </div>
              </div>
            </div>

            <!-- 2. 播前与接入 -->
            <div class="bc-pane" data-bc-pane="access" hidden>
              <div class="bc-group">
                <div class="bc-group-head">
                  <span class="bc-group-label" id="bcPreflightSummary">播前巡检</span>
                  <button type="button" class="bc-link-btn" id="bcRecheckBtn">重新检测</button>
                </div>
                <ul class="bc-list bc-check-list" id="bcCheckList" aria-label="播前检查项"></ul>
              </div>

              <div class="bc-group">
                <div class="bc-group-head">
                  <span class="bc-group-label">接入地址</span>
                  <span class="bc-group-meta">1920×1080 · 60fps</span>
                </div>
                <ul class="bc-list bc-url-list" id="bcUrlList"></ul>
              </div>
            </div>

            <!-- 3. 音频与调试 -->
            <div class="bc-pane" data-bc-pane="debug" hidden>
              <div class="bc-group">
                <div class="bc-group-head">
                  <span class="bc-group-label">Qwen 麦克风监测</span>
                  <div class="bc-head-tools">
                    <span class="bc-mic-badge" id="bcMicBadge">待机</span>
                    <button type="button" class="bc-link-btn" id="bcMicToggleBtn">开启监听</button>
                  </div>
                </div>
                <div class="bc-list bc-mic-panel">
                  <canvas class="bc-mic-canvas" id="bcMicCanvas" width="520" height="86" aria-label="麦克风实时音频波形"></canvas>
                  <div class="bc-mic-meter-track" aria-hidden="true">
                    <div class="bc-mic-meter-fill" id="bcMicMeterFill"></div>
                    <div class="bc-mic-meter-peak" id="bcMicMeterPeak"></div>
                  </div>
                  <div class="bc-mic-meta">
                    <span id="bcMicDevice">默认麦克风</span>
                    <strong id="bcMicDb">-∞ dB</strong>
                  </div>
                </div>
              </div>

              <div class="bc-group">
                <div class="bc-group-head">
                  <span class="bc-group-label">运行遥测</span>
                  <button type="button" class="bc-link-btn" id="bcRefreshDiagBtn">刷新</button>
                </div>
                <div class="bc-list bc-telemetry-grid" id="bcTelemetryGrid"></div>
              </div>

              <div class="bc-group">
                <div class="bc-group-head"><span class="bc-group-label">快捷键</span></div>
                <div class="bc-list bc-hotkey-list">
                  <div class="bc-hk-row"><span>微调选中图层 1 px</span><span class="bc-hk-keys"><kbd>↑</kbd><kbd>↓</kbd><kbd>←</kbd><kbd>→</kbd></span></div>
                  <div class="bc-hk-row"><span>快移选中图层 10 px</span><span class="bc-hk-keys"><kbd>Shift</kbd><kbd>方向键</kbd></span></div>
                  <div class="bc-hk-row"><span>导播条快速开关图层</span><span class="bc-hk-keys"><kbd>点击激活</kbd><kbd>1~9</kbd></span></div>
                  <div class="bc-hk-row"><span>歌词台手动切句 / 清屏</span><span class="bc-hk-keys"><kbd>Enter</kbd><kbd>→</kbd><kbd>Esc</kbd></span></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  `;
  document.body.append(overlay);

  const backdrop = overlay.querySelector('#brandCenterBackdrop');
  const card = overlay.querySelector('#brandCenterCard');
  const inner = overlay.querySelector('#brandCenterInner');
  const closeBtn = overlay.querySelector('#bcCloseBtn');
  const mainTitle = overlay.querySelector('#bcMainTitle');
  const wsPill = overlay.querySelector('#bcWsPill');
  const revTag = overlay.querySelector('#bcRevTag');
  const tabBtns = [...overlay.querySelectorAll('[data-bc-tab]')];
  const panes = [...overlay.querySelectorAll('[data-bc-pane]')];

  const exportBtn = overlay.querySelector('#bcExportBtn');
  const importBtn = overlay.querySelector('#bcImportBtn');
  const importFile = overlay.querySelector('#bcImportFile');
  const configStatus = overlay.querySelector('#bcConfigStatus');
  const snapForm = overlay.querySelector('#bcSnapForm');
  const snapNameInput = overlay.querySelector('#bcSnapName');
  const snapListEl = overlay.querySelector('#bcSnapList');
  const resetLayoutBtn = overlay.querySelector('#bcResetLayoutBtn');
  const resetAllBtn = overlay.querySelector('#bcResetAllBtn');

  const preflightSummary = overlay.querySelector('#bcPreflightSummary');
  const recheckBtn = overlay.querySelector('#bcRecheckBtn');
  const checkListEl = overlay.querySelector('#bcCheckList');

  const micCanvas = overlay.querySelector('#bcMicCanvas');
  const micBadge = overlay.querySelector('#bcMicBadge');
  const micToggleBtn = overlay.querySelector('#bcMicToggleBtn');
  const micMeterFill = overlay.querySelector('#bcMicMeterFill');
  const micMeterPeak = overlay.querySelector('#bcMicMeterPeak');
  const micDeviceEl = overlay.querySelector('#bcMicDevice');
  const micDbEl = overlay.querySelector('#bcMicDb');
  const refreshDiagBtn = overlay.querySelector('#bcRefreshDiagBtn');
  const telemetryGrid = overlay.querySelector('#bcTelemetryGrid');

  const urlListEl = overlay.querySelector('#bcUrlList');

  function setConfigStatus(text, tone = '') {
    clearTimeout(toastPillTimer);
    if (!text) {
      configStatus.hidden = true;
      configStatus.textContent = '';
      return;
    }
    configStatus.textContent = text;
    configStatus.className = `bc-feedback${tone ? ` is-${tone}` : ''}`;
    configStatus.hidden = false;
    toastPillTimer = setTimeout(() => {
      configStatus.hidden = true;
    }, 3200);
  }

  function disarmConfirm(btn, defaultLabel) {
    const t = confirmTimers.get(btn);
    if (t) clearTimeout(t);
    confirmTimers.delete(btn);
    btn.classList.remove('is-confirming');
    btn.textContent = defaultLabel;
  }

  function armOrConfirm(btn, defaultLabel, confirmLabel, onConfirm) {
    if (btn.classList.contains('is-confirming')) {
      disarmConfirm(btn, defaultLabel);
      onConfirm();
      return;
    }
    btn.classList.add('is-confirming');
    btn.textContent = confirmLabel;
    const timer = setTimeout(() => disarmConfirm(btn, defaultLabel), CONFIRM_MS);
    confirmTimers.set(btn, timer);
  }

  function renderWsPill() {
    const online = Boolean(isConnected?.());
    wsPill.textContent = online ? '已连接' : '重连中';
    wsPill.className = `bc-ws-dot${online ? ' is-online' : ' is-offline'}`;
    if (revTag) revTag.textContent = latestDiag ? `r${latestDiag.revision}` : '';
  }

  /* ─────────────── 1. 配置管理：快照 ─────────────── */
  function renderSnapshots() {
    const list = loadSnapshots();
    if (!list.length) {
      const empty = document.createElement('li');
      empty.className = 'bc-snap-empty';
      empty.textContent = '暂无快照';
      snapListEl.replaceChildren(empty);
      return;
    }
    const frag = document.createDocumentFragment();
    for (const snap of list) {
      const li = document.createElement('li');
      li.className = 'bc-snap-item';

      const meta = document.createElement('div');
      meta.className = 'bc-snap-meta';
      const title = document.createElement('strong');
      title.textContent = snap.name || '未命名快照';
      const sub = document.createElement('span');
      sub.textContent = formatShortTime(snap.savedAt);
      meta.append(title, sub);

      const actions = document.createElement('div');
      actions.className = 'bc-snap-actions';
      const applyBtn = document.createElement('button');
      applyBtn.type = 'button';
      applyBtn.className = 'bc-snap-btn is-apply';
      applyBtn.textContent = '恢复';
      applyBtn.addEventListener('click', () => {
        sendSettingsCommand('settings:import', { settings: snap.settings }, `已恢复「${snap.name}」`);
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'bc-snap-btn is-del';
      delBtn.setAttribute('aria-label', `删除快照 ${snap.name}`);
      delBtn.textContent = '×';
      delBtn.addEventListener('click', () => {
        const next = loadSnapshots().filter((item) => item.id !== snap.id);
        saveSnapshots(next);
        renderSnapshots();
        setConfigStatus(`已删除「${snap.name}」`);
      });
      actions.append(applyBtn, delBtn);
      li.append(meta, actions);
      frag.append(li);
    }
    snapListEl.replaceChildren(frag);
  }

  function sendSettingsCommand(type, payload, successLabel) {
    if (!isConnected?.()) {
      setConfigStatus('服务未连接', 'error');
      return;
    }
    const id = `bc-${crypto.randomUUID()}`;
    pendingRequests.set(id, successLabel);
    const ok = sendCommand?.({ type, id, payload });
    if (!ok) {
      pendingRequests.delete(id);
      setConfigStatus('发送失败', 'error');
      return;
    }
    setConfigStatus('正在同步…');
  }

  /* ─────────────── 2. 播前与接入 ─────────────── */
  function renderPreflight() {
    const micSnap = micGuard?.getSnapshot?.() || { isLocal: false, state: 'unsupported' };
    const diag = latestDiag;

    const checks = [];

    if (!micSnap.isLocal) {
      checks.push({ tone: 'info', title: '本机麦克风', detail: '局域网远端访问', action: null });
    } else if (micSnap.state === 'granted') {
      checks.push({ tone: 'ok', title: '本机麦克风', detail: '已授权', action: null });
    } else if (micSnap.state === 'denied') {
      checks.push({
        tone: 'error',
        title: '本机麦克风',
        detail: '已被浏览器拦截',
        action: { label: '重试', run: () => micGuard?.requestNow?.('manual-preflight') },
      });
    } else {
      checks.push({
        tone: 'warn',
        title: '本机麦克风',
        detail: '等待授权',
        action: { label: '申请', run: () => micGuard?.requestNow?.('manual-preflight') },
      });
    }

    if (diag?.asr?.configured) {
      const mText = diag.asr.model === 'qwen3-asr-flash-realtime' ? 'Qwen3 实时' : 'Qwen 3.1 流式';
      checks.push({ tone: 'ok', title: '百炼语音密钥', detail: `已配置 · ${mText}`, action: null });
    } else {
      checks.push({ tone: 'warn', title: '百炼语音密钥', detail: diag ? '未配置' : '检测中…', action: null });
    }

    const overlayCount = diag?.clients?.overlay ?? 0;
    if (overlayCount > 0) {
      checks.push({ tone: 'ok', title: 'OBS 画面输出端', detail: `已接入 ${overlayCount} 路`, action: null });
    } else {
      checks.push({
        tone: 'warn',
        title: 'OBS 画面输出端',
        detail: '未检测到接入',
        action: { label: '打开', href: '/overlay.html' },
      });
    }

    const lib = diag?.library;
    const totalPrograms = lib?.programCount ?? 0;
    const boundPrograms = lib?.boundPrograms ?? 0;
    const songCount = lib?.songCount ?? 0;
    if (!diag) {
      checks.push({ tone: 'info', title: '节目配词', detail: '检测中…', action: null });
    } else if (totalPrograms === 0) {
      checks.push({ tone: 'info', title: '节目配词', detail: `曲库 ${songCount} 首`, action: null });
    } else if (boundPrograms >= totalPrograms) {
      checks.push({ tone: 'ok', title: '节目配词', detail: `${boundPrograms}/${totalPrograms} 已关联 · 曲库 ${songCount} 首`, action: null });
    } else {
      checks.push({
        tone: 'warn',
        title: '节目配词',
        detail: `${boundPrograms}/${totalPrograms} 已关联 · 曲库 ${songCount} 首`,
        action: pageRole === 'control' ? { label: '歌词台', href: '/lyrics.html' } : null,
      });
    }

    const okCount = checks.filter((c) => c.tone === 'ok' || c.tone === 'info').length;
    preflightSummary.textContent = okCount === checks.length
      ? `播前巡检 · ${checks.length}/${checks.length} 就绪`
      : `播前巡检 · ${okCount}/${checks.length} 就绪`;

    const frag = document.createDocumentFragment();
    for (const item of checks) {
      const li = document.createElement('li');
      li.className = `bc-row bc-check-item is-${item.tone}`;
      const left = document.createElement('div');
      left.className = 'bc-check-left';
      const dot = document.createElement('i');
      dot.className = 'bc-check-dot';
      dot.setAttribute('aria-hidden', 'true');
      const title = document.createElement('strong');
      title.textContent = item.title;
      left.append(dot, title);

      const right = document.createElement('div');
      right.className = 'bc-check-right';
      const detail = document.createElement('span');
      detail.textContent = item.detail;
      right.append(detail);

      if (item.action) {
        if (item.action.href) {
          const link = document.createElement('a');
          link.className = 'bc-row-btn is-sm';
          link.href = item.action.href;
          if (item.action.href === '/overlay.html') {
            link.target = '_blank';
            link.rel = 'noopener';
          }
          link.textContent = item.action.label;
          right.append(link);
        } else if (item.action.run) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'bc-row-btn is-sm';
          btn.textContent = item.action.label;
          btn.addEventListener('click', item.action.run);
          right.append(btn);
        }
      }
      li.append(left, right);
      frag.append(li);
    }
    checkListEl.replaceChildren(frag);
  }

  function renderObsUrls() {
    const diag = latestDiag;
    const localOrigin = location.origin;
    const lanOrigin = diag?.lanAddress && diag?.port
      ? `${location.protocol}//${diag.lanAddress}:${diag.port}`
      : localOrigin;

    const entries = [
      { label: 'OBS 画面源', url: `${localOrigin}/overlay.html` },
      { label: 'OBS 停靠面板', url: `${localOrigin}/dock.html` },
      { label: '局域网主控台', url: `${lanOrigin}/control.html` },
      { label: '局域网歌词台', url: `${lanOrigin}/lyrics.html` },
    ];

    const frag = document.createDocumentFragment();
    for (const entry of entries) {
      const li = document.createElement('li');
      li.className = 'bc-row bc-url-item';
      const copy = document.createElement('div');
      copy.className = 'bc-url-copy';
      const label = document.createElement('strong');
      label.textContent = entry.label;
      const code = document.createElement('code');
      code.textContent = entry.url;
      copy.append(label, code);

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'bc-copy-btn';
      btn.textContent = '复制';
      btn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(entry.url);
          flashCopyDone(btn, '已复制');
          onToast?.(`已复制 ${entry.label}：${entry.url}`);
        } catch {
          onToast?.(`${entry.label}：${entry.url}`);
        }
      });
      li.append(copy, btn);
      frag.append(li);
    }
    urlListEl.replaceChildren(frag);
  }

  /* ─────────────── 3. 音频与调试 ─────────────── */
  function drawIdleMicCanvas(labelText = '开启监听后显示实时波形') {
    const ctx = micCanvas.getContext('2d');
    if (!ctx) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = micCanvas.clientWidth || 520;
    const h = micCanvas.clientHeight || 86;
    if (micCanvas.width !== Math.round(w * dpr) || micCanvas.height !== Math.round(h * dpr)) {
      micCanvas.width = Math.round(w * dpr);
      micCanvas.height = Math.round(h * dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const isLight = document.documentElement.dataset.theme === 'light';
    ctx.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    ctx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.42)' : 'rgba(255, 255, 255, 0.36)';
    ctx.font = '500 11.5px MiSans, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(labelText, w / 2, h / 2 - 11);
  }

  function stopMicMonitor() {
    if (micMonitorRaf) {
      cancelAnimationFrame(micMonitorRaf);
      micMonitorRaf = 0;
    }
    micMonitorActive = false;
    micPeakHold = 0;
    if (micMonitorStream) {
      for (const track of micMonitorStream.getTracks()) {
        try { track.stop(); } catch {}
      }
      micMonitorStream = null;
    }
    if (micMonitorCtx) {
      try { micMonitorCtx.close(); } catch {}
      micMonitorCtx = null;
    }
    micMonitorAnalyser = null;
    micMonitorData = null;
    micBadge.textContent = '待机';
    micBadge.className = 'bc-mic-badge';
    micToggleBtn.textContent = '开启监听';
    micMeterFill.style.width = '0%';
    micMeterPeak.style.left = '0%';
    micDbEl.textContent = '-∞ dB';
    if (openState && activeTab === 'debug') drawIdleMicCanvas();
  }

  async function startMicMonitor({ userTriggered = false } = {}) {
    if (micMonitorActive || micMonitorBusy) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      micBadge.textContent = '不支持';
      micDeviceEl.textContent = '浏览器不支持音频采音';
      drawIdleMicCanvas('当前环境不支持麦克风接口');
      return;
    }
    if (!userTriggered && navigator.webdriver) {
      drawIdleMicCanvas('自动测试环境 · 波形待机');
      return;
    }
    const snap = micGuard?.getSnapshot?.();
    if (!userTriggered && snap?.state !== 'granted') {
      drawIdleMicCanvas('尚未授权麦克风 · 点击右上角开启监听');
      return;
    }
    micMonitorBusy = true;
    micBadge.textContent = '连接中';
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      if (!openState || activeTab !== 'debug') {
        for (const t of stream.getTracks()) t.stop();
        micMonitorBusy = false;
        return;
      }
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtor();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);

      micMonitorStream = stream;
      micMonitorCtx = ctx;
      micMonitorAnalyser = analyser;
      micMonitorData = new Uint8Array(analyser.fftSize);
      micMonitorActive = true;
      micMonitorBusy = false;

      const track = stream.getAudioTracks()[0];
      micDeviceEl.textContent = track?.label || '默认麦克风输入';
      micBadge.textContent = '监听中';
      micBadge.className = 'bc-mic-badge is-live';
      micToggleBtn.textContent = '停止监听';

      const drawLoop = () => {
        if (!micMonitorActive || !micMonitorAnalyser || !micMonitorData) return;
        micMonitorAnalyser.getByteTimeDomainData(micMonitorData);

        let sumSq = 0;
        for (let i = 0; i < micMonitorData.length; i += 1) {
          const v = (micMonitorData[i] - 128) / 128;
          sumSq += v * v;
        }
        const rms = Math.sqrt(sumSq / micMonitorData.length);
        const db = rms > 0.0001 ? Math.max(-60, Math.min(0, 20 * Math.log10(rms))) : -60;
        const pct = Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
        const now = performance.now();
        if (pct >= micPeakHold) {
          micPeakHold = pct;
          micPeakDecayAt = now + 520;
        } else if (now > micPeakDecayAt) {
          micPeakHold = Math.max(pct, micPeakHold - 0.9);
        }

        micMeterFill.style.width = `${pct.toFixed(1)}%`;
        micMeterPeak.style.left = `${Math.min(99, micPeakHold).toFixed(1)}%`;
        micDbEl.textContent = rms > 0.0002 ? `${db.toFixed(1)} dB` : '-∞ dB';

        const c2d = micCanvas.getContext('2d');
        if (c2d) {
          const dpr = Math.min(2, window.devicePixelRatio || 1);
          const w = micCanvas.clientWidth || 520;
          const h = micCanvas.clientHeight || 86;
          if (micCanvas.width !== Math.round(w * dpr) || micCanvas.height !== Math.round(h * dpr)) {
            micCanvas.width = Math.round(w * dpr);
            micCanvas.height = Math.round(h * dpr);
          }
          c2d.setTransform(dpr, 0, 0, dpr, 0, 0);
          c2d.clearRect(0, 0, w, h);

          const isLight = document.documentElement.dataset.theme === 'light';
          c2d.strokeStyle = isLight ? 'rgba(15, 23, 42, 0.07)' : 'rgba(255, 255, 255, 0.07)';
          c2d.lineWidth = 1;
          c2d.beginPath();
          c2d.moveTo(0, h / 2);
          c2d.lineTo(w, h / 2);
          c2d.stroke();

          const grad = c2d.createLinearGradient(0, 0, w, 0);
          grad.addColorStop(0, '#34d399');
          grad.addColorStop(0.55, '#fe4d00');
          grad.addColorStop(1, '#fb7185');
          c2d.strokeStyle = grad;
          c2d.lineWidth = 1.8;
          c2d.beginPath();
          const step = w / (micMonitorData.length - 1);
          for (let i = 0; i < micMonitorData.length; i += 1) {
            const norm = (micMonitorData[i] - 128) / 128;
            const y = h / 2 + norm * (h * 0.42);
            if (i === 0) c2d.moveTo(0, y);
            else c2d.lineTo(i * step, y);
          }
          c2d.stroke();
        }
        micMonitorRaf = requestAnimationFrame(drawLoop);
      };
      micMonitorRaf = requestAnimationFrame(drawLoop);
    } catch {
      micMonitorBusy = false;
      micBadge.textContent = '未授权';
      micBadge.className = 'bc-mic-badge is-warn';
      micDeviceEl.textContent = '未获得麦克风访问权限';
      drawIdleMicCanvas('请先在浏览器地址栏允许麦克风访问');
    }
  }

  function renderTelemetry() {
    const diag = latestDiag;
    const rtt = clockRtt();
    const offset = Math.round(clockOffset());
    const clients = diag?.clients || { total: 0, overlay: 0, control: 0, lyrics: 0, dock: 0 };
    const cells = [
      {
        label: 'WebSocket',
        value: isConnected?.() ? '在线' : '重连中',
        sub: rtt !== null ? `RTT ${rtt} ms · 校时 ${offset >= 0 ? '+' : ''}${offset} ms` : '等待 RTT 测量',
      },
      {
        label: 'Qwen 引擎',
        value: diag?.asr?.model === 'qwen3-asr-flash-realtime' ? 'Qwen3 实时' : 'Qwen 3.1 流式',
        sub: diag?.asr?.phase === 'listening' || diag?.asr?.phase === 'loading'
          ? `采音中 · ${diag.asr.owner || 'speech'}`
          : (diag?.asr?.configured ? '待机 · 密钥就绪' : '待机 · 未配 Key'),
      },
      {
        label: '在线终端',
        value: `${clients.total} 台`,
        sub: `输出 ${clients.overlay} · 主控 ${clients.control} · 歌词 ${clients.lyrics} · 停靠 ${clients.dock}`,
      },
      {
        label: '服务与配置',
        value: diag ? `rev #${diag.revision}` : '—',
        sub: diag ? `已落盘 #${diag.savedRevision} · 运行 ${formatUptime(diag.uptimeSeconds)}` : '拉取中…',
      },
    ];

    const frag = document.createDocumentFragment();
    for (const item of cells) {
      const div = document.createElement('div');
      div.className = 'bc-tele-cell';
      const label = document.createElement('span');
      label.className = 'bc-tele-label';
      label.textContent = item.label;
      const val = document.createElement('strong');
      val.className = 'bc-tele-val';
      val.textContent = item.value;
      const sub = document.createElement('small');
      sub.className = 'bc-tele-sub';
      sub.textContent = item.sub;
      div.append(label, val, sub);
      frag.append(div);
    }
    telemetryGrid.replaceChildren(frag);
  }

  /* ─────────────── 诊断轮询 ─────────────── */
  async function refreshDiagnostics() {
    if (diagInFlight) return diagInFlight;
    diagInFlight = fetch('/api/diagnostics', { cache: 'no-store' })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data) {
          latestDiag = data;
          onDiagnostics?.(data);
          if (openState) {
            renderWsPill();
            renderPreflight();
            renderTelemetry();
            renderObsUrls();
          }
        }
        return data;
      })
      .catch(() => null)
      .finally(() => {
        diagInFlight = null;
      });
    return diagInFlight;
  }

  /* ─────────────── 侧栏分类切换 ─────────────── */
  function setTab(nextTab) {
    const mapped = TAB_ALIASES[nextTab] || nextTab;
    const valid = ['config', 'access', 'debug'].includes(mapped) ? mapped : 'config';
    activeTab = valid;
    if (mainTitle) mainTitle.textContent = TAB_TITLES[valid] || '设置';
    for (const btn of tabBtns) {
      const on = btn.dataset.bcTab === valid;
      btn.classList.toggle('active', on);
      btn.setAttribute('aria-selected', String(on));
    }
    for (const pane of panes) {
      pane.hidden = pane.dataset.bcPane !== valid;
    }
    if (valid === 'debug') {
      renderTelemetry();
      drawIdleMicCanvas();
      startMicMonitor({ userTriggered: false });
    } else {
      stopMicMonitor();
    }
    if (valid === 'access') {
      renderPreflight();
      renderObsUrls();
    }
    if (valid === 'config') renderSnapshots();
  }

  /* ─────────────── 校徽 → 居中窗口 非线性飞入变形动画（随时可打断） ─────────────── */
  function cancelActiveAnims() {
    for (const anim of activeAnims) {
      try {
        anim.onfinish = null;
        anim.cancel();
      } catch {}
    }
    activeAnims = [];
  }

  function computeMorphVector() {
    const origin = triggerBtn.getBoundingClientRect();
    const target = card.getBoundingClientRect();
    const dx = (origin.left + origin.width / 2) - (target.left + target.width / 2);
    const dy = (origin.top + origin.height / 2) - (target.top + target.height / 2);
    const sx = Math.max(0.04, origin.width / Math.max(1, target.width));
    const sy = Math.max(0.04, origin.height / Math.max(1, target.height));
    return { dx, dy, sx, sy };
  }

  function open({ tab = null } = {}) {
    if (openState) {
      if (tab) setTab(tab);
      return;
    }
    cancelActiveAnims();
    openState = true;
    triggerBtn.setAttribute('aria-expanded', 'true');

    renderWsPill();
    renderSnapshots();
    renderPreflight();
    renderTelemetry();
    renderObsUrls();
    setTab(tab || activeTab);

    overlay.hidden = false;
    overlay.classList.add('is-open');
    refreshDiagnostics();
    clearInterval(diagPollTimer);
    diagPollTimer = setInterval(refreshDiagnostics, 4000);

    if (REDUCED_MOTION() || typeof card.animate !== 'function') {
      triggerBtn.classList.add('is-morphed');
      card.focus({ preventScroll: true });
      return;
    }

    const { dx, dy, sx, sy } = computeMorphVector();
    triggerBtn.classList.add('is-morphed');
    const a1 = backdrop.animate(
      [{ opacity: 0 }, { opacity: 1 }],
      { duration: 220, easing: 'cubic-bezier(.22, 1, .36, 1)', fill: 'both' },
    );
    const a2 = inner.animate(
      [
        { opacity: 0, transform: 'scale(.98)' },
        { opacity: 1, transform: 'scale(1)' },
      ],
      { duration: 240, delay: 90, easing: 'cubic-bezier(.22, 1, .36, 1)', fill: 'both' },
    );
    const morph = card.animate(
      [
        {
          transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`,
          borderRadius: '44px',
          opacity: 0.72,
          offset: 0,
        },
        {
          transform: 'translate3d(0, 0, 0) scale(1.015, 1.012)',
          borderRadius: '17px',
          opacity: 1,
          offset: 0.64,
        },
        {
          transform: 'translate3d(0, 0, 0) scale(1, 1)',
          borderRadius: '18px',
          opacity: 1,
          offset: 1,
        },
      ],
      { duration: 400, easing: 'cubic-bezier(.22, 1.12, .34, 1)', fill: 'both' },
    );
    activeAnims = [a1, a2, morph];
    morph.onfinish = () => {
      cancelActiveAnims();
      card.focus({ preventScroll: true });
    };
  }

  function close() {
    if (!openState) return;
    cancelActiveAnims();
    openState = false;
    clearInterval(diagPollTimer);
    diagPollTimer = 0;
    stopMicMonitor();
    disarmConfirm(resetLayoutBtn, '重置');
    disarmConfirm(resetAllBtn, '清空配置');
    triggerBtn.setAttribute('aria-expanded', 'false');

    const finishClose = () => {
      cancelActiveAnims();
      overlay.classList.remove('is-open');
      overlay.hidden = true;
      triggerBtn.classList.remove('is-morphed');
      if (!REDUCED_MOTION() && typeof triggerBtn.animate === 'function') {
        triggerBtn.animate(
          [
            { transform: 'scale(.86)' },
            { transform: 'scale(1.08)', offset: 0.58 },
            { transform: 'scale(1)' },
          ],
          { duration: 240, easing: 'cubic-bezier(.22, 1.2, .36, 1)' },
        );
      }
      triggerBtn.focus({ preventScroll: true });
    };

    if (REDUCED_MOTION() || typeof card.animate !== 'function') {
      finishClose();
      return;
    }

    const { dx, dy, sx, sy } = computeMorphVector();
    const c1 = inner.animate(
      [{ opacity: 1 }, { opacity: 0 }],
      { duration: 100, easing: 'ease-out', fill: 'both' },
    );
    const c2 = backdrop.animate(
      [{ opacity: 1 }, { opacity: 0 }],
      { duration: 220, easing: 'ease-out', fill: 'both' },
    );
    const rev = card.animate(
      [
        { transform: 'translate3d(0, 0, 0) scale(1, 1)', borderRadius: '18px', opacity: 1 },
        { transform: `translate3d(${dx}px, ${dy}px, 0) scale(${sx}, ${sy})`, borderRadius: '44px', opacity: 0.18 },
      ],
      { duration: 255, easing: 'cubic-bezier(.42, 0, .24, 1)', fill: 'both' },
    );
    activeAnims = [c1, c2, rev];
    rev.onfinish = finishClose;
  }

  /* ─────────────── 事件绑定 ─────────────── */
  triggerBtn.addEventListener('click', () => {
    if (openState) close();
    else open();
  });
  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('click', close);
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && openState) {
      event.preventDefault();
      close();
    }
  });

  for (const btn of tabBtns) {
    btn.addEventListener('click', () => setTab(btn.dataset.bcTab));
  }

  exportBtn.addEventListener('click', async () => {
    try {
      const res = await fetch('/api/settings/export', { cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
      const href = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = href;
      a.download = buildExportFilename();
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(href), 1000);
      setConfigStatus('已导出 settings.json', 'ok');
      onToast?.('已导出 settings.json');
    } catch {
      setConfigStatus('导出失败', 'error');
    }
  });

  importBtn.addEventListener('click', () => {
    importFile.value = '';
    importFile.click();
  });

  importFile.addEventListener('change', async () => {
    const file = importFile.files?.[0];
    if (!file) return;
    if (file.size > 240 * 1024) {
      setConfigStatus('文件超过 240 KiB', 'error');
      return;
    }
    try {
      const parsed = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== 'object' || !parsed.modules) {
        setConfigStatus('配置格式无效', 'error');
        return;
      }
      sendSettingsCommand('settings:import', { settings: parsed }, `已导入「${file.name}」`);
    } catch {
      setConfigStatus('JSON 解析失败', 'error');
    }
  });

  snapForm.addEventListener('submit', (event) => {
    event.preventDefault();
    const cur = getSettings?.();
    if (!cur || !cur.modules) {
      setConfigStatus('尚未连接配置', 'error');
      return;
    }
    const name = snapNameInput.value.trim() || `快照 ${formatShortTime(Date.now())}`;
    const list = loadSnapshots();
    list.unshift({
      id: crypto.randomUUID(),
      name,
      savedAt: Date.now(),
      settings: cloneJson(cur),
    });
    if (saveSnapshots(list)) {
      snapNameInput.value = '';
      renderSnapshots();
      setConfigStatus(`已保存「${name}」`, 'ok');
      onToast?.(`已保存快照「${name}」`);
    } else {
      setConfigStatus('本地存储空间不足', 'error');
    }
  });

  resetLayoutBtn.addEventListener('click', () => {
    armOrConfirm(resetLayoutBtn, '重置', '确认重置', () => {
      sendSettingsCommand('settings:reset', { scope: 'layout' }, '已重置画面布局');
    });
  });

  resetAllBtn.addEventListener('click', () => {
    armOrConfirm(resetAllBtn, '清空配置', '确认清空', () => {
      sendSettingsCommand('settings:reset', { scope: 'all' }, '已清空所有配置（保留曲库）');
    });
  });

  recheckBtn.addEventListener('click', () => {
    refreshDiagnostics();
    renderPreflight();
  });

  refreshDiagBtn.addEventListener('click', () => {
    refreshDiagnostics();
    renderTelemetry();
  });

  micToggleBtn.addEventListener('click', () => {
    if (micMonitorActive) stopMicMonitor();
    else startMicMonitor({ userTriggered: true });
  });

  window.addEventListener('yzb:mic-granted', () => {
    if (openState) {
      renderPreflight();
      if (activeTab === 'debug' && !micMonitorActive) {
        startMicMonitor({ userTriggered: false });
      }
    }
  });

  function handleResult(msg) {
    if (!msg || !msg.id || !pendingRequests.has(msg.id)) return false;
    const label = pendingRequests.get(msg.id);
    pendingRequests.delete(msg.id);
    if (msg.ok === false || msg.type === 'error') {
      const errText = msg.message || '操作被服务端拒绝';
      setConfigStatus(errText, 'error');
      onToast?.(errText);
    } else {
      if (msg.action === 'reset' && msg.scope === 'all') {
        try {
          localStorage.removeItem(SNAPSHOT_STORAGE_KEY);
          localStorage.removeItem('yanzhou:custom-scenes-v2');
          localStorage.removeItem('yanzhou:rack-tab-v1');
          localStorage.removeItem('yanzhou:director-notes-v1');
          localStorage.removeItem('yanzhou-asr-options');
          localStorage.removeItem('yanzhou-asr-options-lyrics');
          localStorage.removeItem('yanzhou-asr-options-speech');
        } catch {}
        renderSnapshots();
        window.dispatchEvent(new CustomEvent('yzb:config-cleared'));
      }
      setConfigStatus(label || '已同步生效', 'ok');
      onToast?.(label || '已同步生效');
      refreshDiagnostics();
    }
    return true;
  }

  return {
    open,
    close,
    isOpen: () => openState,
    handleResult,
    refreshDiagnostics,
    syncConnection: () => { if (openState) { renderWsPill(); renderTelemetry(); } },
  };
}
