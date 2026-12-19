const LAYER_ITEMS = [
  { id: 'logo', label: 'Logo', key: '1' },
  { id: 'hosts', label: '人物', key: '2' },
  { id: 'program', label: '节目', key: '3' },
  { id: 'lyrics', label: '歌词', key: '4' },
  { id: 'speech', label: '语音', key: '5' },
  { id: 'eventMark', label: '角标', key: '6' },
  { id: 'countdown', label: '倒计时', key: '7' },
  { id: 'ticker', label: '公告', key: '8' },
  { id: 'scoreboard', label: '评分', key: '9' },
];

const HELP_ROWS = [
  { keys: ['点击'], desc: '激活导播热键（无按键定时自动回落，按键自动续期）' },
  { keys: ['长按 0.5s'], desc: '进入常驻热键模式（不自动回落；再点热键区或按 Esc 退出）' },
  { keys: ['1', '–', '9'], desc: '切换 9 个图层显隐（Logo/人物/节目/歌词/语音/角标/倒计时/公告/评分）' },
  { keys: ['['], desc: '上一节目（自动预载关联歌词）' },
  { keys: [']'], desc: '下一节目（自动预载关联歌词）' },
  { keys: ['T'], desc: '撕开 / 恢复节目票根（带 500ms 防抖）' },
  { keys: ['H'], desc: '切换下一位主持人' },
  { keys: ['Space'], desc: '歌词播放 / 暂停（手动源时切下一句）' },
  { keys: ['←', '→'], desc: '时间轴微调 ±0.5s / 手动模式切上、下一句' },
  { keys: ['Shift', 'C'], desc: '清屏语音字幕（手动源时同时清手动句）' },
  { keys: ['⌫ / Del', '×2'], desc: '2.5 秒内连按两次删除键（或连点两次按钮）确认应急清屏（防误触）' },
  { keys: ['Esc'], desc: '立即退出热键激活 / 常驻状态' },
];

const TEAR_COOLDOWN_MS = 500;
const CLEAR_CONFIRM_MS = 2500;
const LONG_PRESS_MS = 500;
const FALLBACK_STORAGE_KEY = 'yanzhou-deck-hotkey-timeout';
const FALLBACK_OPTIONS = [5, 10, 15, 30];
const DEFAULT_FALLBACK_SECONDS = 10;

function readFallbackSeconds() {
  try {
    const raw = Number(localStorage.getItem(FALLBACK_STORAGE_KEY));
    return FALLBACK_OPTIONS.includes(raw) ? raw : DEFAULT_FALLBACK_SECONDS;
  } catch {
    return DEFAULT_FALLBACK_SECONDS;
  }
}

function saveFallbackSeconds(seconds) {
  try { localStorage.setItem(FALLBACK_STORAGE_KEY, String(seconds)); } catch {}
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function isEditableElement(target) {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]'));
}

function hasVisibleHosts(hosts) {
  const index = Math.min(3, Math.max(0, Math.trunc(Number(hosts?.activeSlot) || 0)));
  const slot = hosts?.slots?.[index];
  return Boolean(hosts?.visible && index < (hosts.slotCount ?? 0) && slot && !slot.hidden &&
    hosts.people?.some(({ id }) => id === slot.personId));
}

function activeHostList(hosts) {
  if (!hosts) return [];
  const people = hosts.people ?? [];
  const limit = Math.max(1, Math.min(4, hosts.slotCount ?? 4));
  const result = [];
  for (let index = 0; index < limit; index += 1) {
    const slot = hosts.slots?.[index];
    if (!slot || slot.hidden || !slot.personId) continue;
    const person = people.find(({ id }) => id === slot.personId);
    if (person) result.push({ index, person });
  }
  return result;
}

/**
 * 现场导播条 + 「点击定时激活（默认 10s 自动回落）/ 长按常驻」独立导播热键（主控台与歌词台共用）。
 * - 未激活时绝不响应任何键盘按键，避免误触；
 * - 单击激活后默认 10 秒无操作自动回落（每次触发导播键自动续期），点别处/按 Esc/失焦同样退出；
 * - 长按 0.5 秒进入常驻模式，不自动回落且页内点按其他控件不退出（输入表单与独立热键区自动让路），
 *   再次点击热键区、按 Esc、隐藏导播条或切走窗口时退出；
 * - 与页面原有独立热键区（.stage-hotkeys / #manual-hotkeys）完全独立、互不冲突。
 */
export function createLiveDeck({
  mount,
  onToggleModule,
  onNavigateProgram,
  onTearTicket,
  onCycleHost,
  onLyricTransport,
  onLyricManual,
  onLyricSource,
  onClearSpeech,
  onEmergencyClear,
  onNotify = () => {},
  autoFallbackMs,
  longPressMs = LONG_PRESS_MS,
}) {
  if (!mount) return { update() {}, destroy() {} };

  let connected = false;
  let settings = null;
  let stage = null;
  let lyricClock = null;
  let speechState = null;
  // idle | timed | pinned
  let hotkeyMode = 'idle';
  let fallbackSeconds = readFallbackSeconds();
  let fallbackDeadline = 0;
  let fallbackTimer = 0;
  let fallbackTickTimer = 0;
  let pressTimer = 0;
  let pressActive = false;
  let pressPointerId = null;
  let pressTriggeredPin = false;
  let pressOriginMode = 'idle';
  let ignoreNextClick = false;
  let ignoreClickTimer = 0;
  let pinPopTimer = 0;
  let lastTearAt = 0;
  let clearConfirmTimer = 0;
  let clearArmed = false;

  const getFallbackMs = () => (
    typeof autoFallbackMs === 'number' && autoFallbackMs > 0
      ? autoFallbackMs
      : fallbackSeconds * 1000
  );

  mount.className = 'live-deck';
  mount.setAttribute('role', 'region');
  mount.setAttribute('aria-label', '现场导播快捷条');

  function flashButton(btn) {
    if (!btn) return;
    btn.classList.remove('is-flash');
    void btn.offsetWidth;
    btn.classList.add('is-flash');
    clearTimeout(btn._flashTimer);
    btn._flashTimer = setTimeout(() => btn.classList.remove('is-flash'), 180);
  }

  function makeBtn({ label, key, className = '', title = '', onClick }) {
    const btn = el('button', `deck-btn ${className}`.trim());
    btn.type = 'button';
    if (title) btn.title = title;
    const text = el('span', 'deck-btn-text', label);
    btn.append(text);
    if (key) btn.append(el('kbd', 'deck-key', key));
    btn.addEventListener('click', onClick);
    return { btn, text };
  }

  // 1. 九图层 Tally 开关
  const layerGroup = el('div', 'deck-group');
  layerGroup.append(el('span', 'deck-label', '图层'));
  const layerButtons = new Map();
  for (const item of LAYER_ITEMS) {
    const btn = el('button', 'deck-btn deck-tally');
    btn.type = 'button';
    btn.dataset.deckModule = item.id;
    btn.setAttribute('aria-pressed', 'false');
    btn.title = `${item.label}（激活导播热键后按 ${item.key}）`;
    btn.append(el('span', 'deck-dot'), el('span', 'deck-btn-text', item.label), el('kbd', 'deck-key', item.key));
    btn.addEventListener('click', () => triggerToggle(item.id));
    layerGroup.append(btn);
    layerButtons.set(item.id, btn);
  }

  // 2. 节目与票根
  const programGroup = el('div', 'deck-group');
  const progPrev = makeBtn({ label: '◀', key: '[', title: '上一节目（激活热键后按 [）', onClick: () => triggerProgram(-1) });
  const progReadout = el('div', 'deck-readout');
  const progSub = el('small', '', '当前节目');
  const progTitle = el('strong', '', '—');
  progReadout.append(progSub, progTitle);
  const progNext = makeBtn({ label: '▶', key: ']', title: '下一节目（激活热键后按 ]）', onClick: () => triggerProgram(1) });
  const tearBtn = makeBtn({ label: '撕票', key: 'T', title: '撕开 / 恢复票根（激活热键后按 T）', onClick: () => triggerTear(false) });
  programGroup.append(progPrev.btn, progReadout, progNext.btn, tearBtn.btn);

  // 3. 主持人切换
  const hostGroup = el('div', 'deck-group');
  const hostBtn = makeBtn({ label: '换主持', key: 'H', title: '循环切换当前主持人（激活热键后按 H）', onClick: () => triggerHost() });
  hostGroup.append(hostBtn.btn);

  // 4. 歌词播控 + 语音清屏
  const lyricGroup = el('div', 'deck-group');
  const lyricPlay = makeBtn({ label: '播放', key: 'Space', className: 'is-primary', title: '歌词播放/暂停，手动源时切下一句（激活热键后按 Space）', onClick: () => triggerLyricPrimary() });
  const lyricBack = makeBtn({ label: '−0.5s', key: '←', title: '时间轴 −0.5s / 手动上一句（激活热键后按 ←）', onClick: () => triggerLyricStep(-1) });
  const lyricFwd = makeBtn({ label: '+0.5s', key: '→', title: '时间轴 +0.5s / 手动下一句（激活热键后按 →）', onClick: () => triggerLyricStep(1) });
  const lyricSrcBtn = makeBtn({ label: '待推送', title: '切换歌词输出源（时间轴 / 手动 / 停推）', onClick: () => triggerLyricSourceCycle() });
  const speechClearBtn = makeBtn({ label: '清字幕', key: 'Shift+C', title: '清空语音字幕（激活热键后按 Shift+C）', onClick: () => triggerClearCaption() });
  lyricGroup.append(lyricPlay.btn, lyricBack.btn, lyricFwd.btn, lyricSrcBtn.btn, speechClearBtn.btn);

  // 5. 右侧：导播热键激活框（点击定时自动回落 / 长按常驻） + 速查 + 应急清屏
  const utilityGroup = el('div', 'deck-group');
  const hotkeyPad = el('div', 'deck-hotkey-pad');
  const hotkeyCharge = el('span', 'deck-hotkey-charge');
  hotkeyCharge.setAttribute('aria-hidden', 'true');
  const hotkeyLabel = el('span', 'deck-hotkey-label', '导播热键 · 点击激活');
  const hotkeyBadge = el('span', 'deck-hotkey-badge', '');
  hotkeyBadge.hidden = true;
  const hotkeyBar = el('span', 'deck-hotkey-bar');
  hotkeyBar.setAttribute('aria-hidden', 'true');
  hotkeyPad.append(hotkeyCharge, hotkeyLabel, hotkeyBadge, hotkeyBar);
  hotkeyPad.style.setProperty('--deck-hold-ms', `${longPressMs}ms`);
  hotkeyPad.tabIndex = 0;
  hotkeyPad.setAttribute('role', 'button');
  hotkeyPad.setAttribute('aria-pressed', 'false');
  hotkeyPad.setAttribute('aria-label', '导播热键激活区：单击激活并定时自动回落，长按常驻，按 Esc 退出');
  hotkeyPad.dataset.hotkeyMode = 'idle';

  function updatePadTitle() {
    if (hotkeyMode === 'pinned') {
      hotkeyPad.title = '导播热键已常驻（不自动回落）；点击此处、按 Esc 或切走窗口退出';
    } else if (hotkeyMode === 'timed') {
      hotkeyPad.title = `导播热键已激活（${fallbackSeconds} 秒无按键自动回落，长按 0.5 秒常驻，点击或按 Esc 退出）`;
    } else {
      hotkeyPad.title = `单击激活导播热键（${fallbackSeconds} 秒无按键自动回落）；长按 0.5 秒常驻`;
    }
  }
  updatePadTitle();

  function clearFallbackTimers() {
    clearTimeout(fallbackTimer);
    fallbackTimer = 0;
    clearInterval(fallbackTickTimer);
    fallbackTickTimer = 0;
    fallbackDeadline = 0;
    hotkeyPad.classList.remove('is-expiring');
    hotkeyBar.style.animation = 'none';
  }

  function updateCountdownReadout() {
    if (hotkeyMode !== 'timed') return;
    const remainMs = Math.max(0, fallbackDeadline - performance.now());
    const remainSec = Math.max(1, Math.ceil(remainMs / 1000));
    const text = `${remainSec}s`;
    if (hotkeyBadge.textContent !== text) hotkeyBadge.textContent = text;
    hotkeyPad.classList.toggle('is-expiring', remainMs <= 3000);
  }

  function armFallbackTimer() {
    clearFallbackTimers();
    if (hotkeyMode !== 'timed') return;
    const durationMs = getFallbackMs();
    fallbackDeadline = performance.now() + durationMs;
    updateCountdownReadout();

    // 底部倒计时细条平滑收缩，与定时回落精准同步
    hotkeyBar.style.animation = 'none';
    void hotkeyBar.offsetWidth;
    hotkeyBar.style.animation = `deck-hotkey-drain ${durationMs}ms linear forwards`;

    fallbackTickTimer = setInterval(updateCountdownReadout, 200);
    fallbackTimer = setTimeout(() => {
      if (hotkeyMode === 'timed') deactivate();
    }, durationMs);
  }

  function clearLongPress() {
    clearTimeout(pressTimer);
    pressTimer = 0;
    pressActive = false;
    pressPointerId = null;
    hotkeyPad.classList.remove('is-pressing');
  }

  function triggerPinFeedback() {
    clearTimeout(pinPopTimer);
    hotkeyPad.classList.remove('is-pin-pop');
    void hotkeyPad.offsetWidth;
    hotkeyPad.classList.add('is-pin-pop');
    pinPopTimer = setTimeout(() => hotkeyPad.classList.remove('is-pin-pop'), 320);
  }

  function setHotkeyMode(nextMode) {
    const canActivate = document.hasFocus() && !document.hidden && !mount.hidden;
    const resolved = nextMode !== 'idle' && canActivate ? nextMode : 'idle';
    const prevMode = hotkeyMode;
    hotkeyMode = resolved;

    const active = resolved !== 'idle';
    const pinned = resolved === 'pinned';

    if (!active) {
      disarmClearConfirm();
      clearFallbackTimers();
    } else if (pinned) {
      clearFallbackTimers();
    } else {
      armFallbackTimer();
    }

    hotkeyPad.dataset.hotkeyMode = resolved;
    mount.classList.toggle('is-hotkeys-active', active);
    mount.classList.toggle('is-hotkeys-pinned', pinned);
    hotkeyPad.classList.toggle('is-active', active);
    hotkeyPad.classList.toggle('is-pinned', pinned);
    hotkeyPad.setAttribute('aria-pressed', String(active));

    if (pinned) {
      hotkeyLabel.textContent = '导播热键';
      hotkeyBadge.textContent = '常驻';
      hotkeyBadge.hidden = false;
    } else if (active) {
      hotkeyLabel.textContent = '导播热键';
      hotkeyBadge.hidden = false;
      updateCountdownReadout();
    } else {
      hotkeyLabel.textContent = '导播热键 · 点击激活';
      hotkeyBadge.textContent = '';
      hotkeyBadge.hidden = true;
    }
    updatePadTitle();

    if (pinned && prevMode !== 'pinned') {
      triggerPinFeedback();
      onNotify('导播热键已常驻（点击热键区或按 Esc 退出）');
    }
  }

  function deactivate() {
    clearLongPress();
    if (hotkeyMode !== 'idle') setHotkeyMode('idle');
    if (document.activeElement === hotkeyPad) hotkeyPad.blur();
  }

  hotkeyPad.addEventListener('focus', () => {
    // 键盘 Tab 或脚本聚焦时进入定时激活态；若已常驻则保持常驻
    if (hotkeyMode === 'idle') setHotkeyMode('timed');
  });

  hotkeyPad.addEventListener('blur', () => {
    // 常驻模式下点按页内其他控件不退出常驻（输入控件在 keydown 中自动让路）
    if (hotkeyMode === 'timed') {
      clearLongPress();
      setHotkeyMode('idle');
    }
  });

  hotkeyPad.addEventListener('mousedown', (event) => {
    if (event.button !== 0) return;
    // 已激活状态下阻止浏览器默认 blur/re-focus 抖动，交由 pointer 周期统一处理短按退出 / 长按常驻
    if (hotkeyMode !== 'idle') event.preventDefault();
  });

  hotkeyPad.addEventListener('pointerdown', (event) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    clearTimeout(ignoreClickTimer);
    ignoreNextClick = false;
    clearLongPress();
    pressActive = true;
    pressPointerId = event.pointerId;
    pressOriginMode = hotkeyMode;
    pressTriggeredPin = false;

    if (pressOriginMode !== 'pinned') {
      hotkeyPad.classList.remove('is-pressing');
      void hotkeyPad.offsetWidth;
      hotkeyPad.classList.add('is-pressing');
      pressTimer = setTimeout(() => {
        pressTimer = 0;
        if (!pressActive) return;
        pressTriggeredPin = true;
        hotkeyPad.classList.remove('is-pressing');
        if (document.activeElement !== hotkeyPad) hotkeyPad.focus({ preventScroll: true });
        setHotkeyMode('pinned');
      }, longPressMs);
    }
  });

  function finishPointerPress(event, cancelled = false) {
    if (!pressActive) return;
    if (event && pressPointerId !== null && event.pointerId !== pressPointerId) return;
    const origin = pressOriginMode;
    const didPin = pressTriggeredPin;
    clearLongPress();
    ignoreNextClick = true;
    clearTimeout(ignoreClickTimer);
    ignoreClickTimer = setTimeout(() => { ignoreNextClick = false; }, 120);
    if (cancelled || didPin) return;

    if (origin === 'idle') {
      // 未激活时短按：进入定时激活态并确保聚焦
      if (document.activeElement !== hotkeyPad) hotkeyPad.focus({ preventScroll: true });
      if (hotkeyMode !== 'timed') setHotkeyMode('timed');
    } else {
      // 定时激活或常驻态下短按：立即退出
      deactivate();
    }
  }

  hotkeyPad.addEventListener('pointerup', (event) => finishPointerPress(event, false));
  hotkeyPad.addEventListener('pointercancel', (event) => finishPointerPress(event, true));
  hotkeyPad.addEventListener('pointerleave', (event) => {
    if (pressActive && event.pointerType === 'mouse') finishPointerPress(event, true);
  });
  hotkeyPad.addEventListener('click', () => {
    // 兼容无 pointer 事件的脚本/辅助技术点击；真实指针操作已在 pointerup 处理
    if (ignoreNextClick) {
      ignoreNextClick = false;
      clearTimeout(ignoreClickTimer);
      return;
    }
    if (hotkeyMode === 'idle') {
      if (document.activeElement !== hotkeyPad) hotkeyPad.focus({ preventScroll: true });
      if (hotkeyMode !== 'timed') setHotkeyMode('timed');
    } else {
      deactivate();
    }
  });

  const helpBtn = makeBtn({ label: '?', title: '查看导播快捷键速查表与自动回落设置', onClick: () => toggleHelp() });
  const clearBtn = makeBtn({
    label: '应急清屏',
    key: '⌫×2',
    className: 'is-danger',
    title: '一键撤下人物、节目、歌词、语音、公告和评分卡，保留角标与倒计时；2.5 秒内连点两次按钮或连按两次 Backspace / Delete 才执行',
    onClick: () => triggerEmergencyClear(),
  });
  utilityGroup.append(hotkeyPad, helpBtn.btn, clearBtn.btn);

  mount.replaceChildren(
    layerGroup,
    el('span', 'deck-sep'),
    programGroup,
    el('span', 'deck-sep'),
    hostGroup,
    el('span', 'deck-sep'),
    lyricGroup,
    el('span', 'deck-spacer'),
    utilityGroup,
  );

  // 快捷键速查弹窗（含自动回落时长选项，默认 10s）
  const helpDialog = el('dialog', 'deck-help-dialog');
  helpDialog.setAttribute('aria-label', '导播快捷键速查');
  const helpHead = el('div', 'deck-help-head');
  helpHead.append(el('h2', '', '导播快捷键'));
  const helpClose = el('button', 'button', '关闭');
  helpClose.type = 'button';
  helpClose.addEventListener('click', () => helpDialog.close());
  helpHead.append(helpClose);
  const helpNote = el('p', 'deck-help-note', '单击底栏「导播热键」激活，无操作默认 10 秒后自动回落（每次按键自动续期）；长按 0.5 秒进入常驻模式，切页内按钮不退出（聚焦输入框或独立热键区时自动让路）。再次点击热键区、按 Esc 或切走窗口均可随时退出。');

  const timeoutBar = el('div', 'deck-timeout-bar');
  timeoutBar.append(el('span', 'deck-timeout-label', '定时自动回落'));
  const timeoutChoices = el('div', 'deck-timeout-choices');
  timeoutChoices.setAttribute('role', 'group');
  timeoutChoices.setAttribute('aria-label', '导播热键自动回落时长');
  const timeoutButtons = new Map();
  function syncTimeoutButtons() {
    for (const [sec, btn] of timeoutButtons) {
      const selected = sec === fallbackSeconds;
      btn.classList.toggle('is-selected', selected);
      btn.setAttribute('aria-pressed', String(selected));
    }
    updatePadTitle();
  }
  for (const sec of FALLBACK_OPTIONS) {
    const btn = el('button', 'deck-timeout-opt', `${sec} 秒`);
    btn.type = 'button';
    btn.dataset.fallbackSeconds = String(sec);
    btn.addEventListener('click', () => {
      fallbackSeconds = sec;
      saveFallbackSeconds(sec);
      syncTimeoutButtons();
      if (hotkeyMode === 'timed') armFallbackTimer();
    });
    timeoutChoices.append(btn);
    timeoutButtons.set(sec, btn);
  }
  syncTimeoutButtons();
  timeoutBar.append(timeoutChoices);

  const helpGrid = el('dl', 'deck-help-grid');
  for (const row of HELP_ROWS) {
    const item = el('div', 'deck-help-row');
    const dt = el('dt');
    for (const key of row.keys) {
      if (key === '–') dt.append(document.createTextNode('–'));
      else dt.append(el('kbd', '', key));
    }
    item.append(dt, el('dd', '', row.desc));
    helpGrid.append(item);
  }
  helpDialog.append(helpHead, helpNote, timeoutBar, helpGrid);
  helpDialog.addEventListener('click', (event) => {
    if (event.target === helpDialog) helpDialog.close();
  });
  document.body.append(helpDialog);

  function disarmClearConfirm() {
    clearTimeout(clearConfirmTimer);
    clearConfirmTimer = 0;
    if (clearArmed) {
      clearArmed = false;
      clearBtn.text.textContent = '应急清屏';
      clearBtn.btn.classList.remove('is-confirming');
    }
  }

  function toggleHelp() {
    if (helpDialog.open) helpDialog.close();
    else {
      deactivate();
      helpDialog.showModal();
    }
  }

  function isManualMode() {
    const st = lyricClock?.state;
    return Boolean(st?.armed && st.source === 'manual');
  }

  function triggerToggle(moduleId, fromKey = false) {
    if (!connected || !settings?.modules?.[moduleId]) return;
    const next = !settings.modules[moduleId].visible;
    if (fromKey) flashButton(layerButtons.get(moduleId));
    onToggleModule?.(moduleId, next);
  }

  function triggerProgram(direction, fromKey = false) {
    if (!connected || !settings?.modules?.program) return;
    const items = settings.modules.program.items ?? [];
    const index = items.findIndex(({ id }) => id === settings.modules.program.selectedId);
    if ((direction < 0 && index <= 0) || (direction > 0 && index >= items.length - 1)) return;
    if (fromKey) flashButton(direction < 0 ? progPrev.btn : progNext.btn);
    onNavigateProgram?.(direction);
  }

  function triggerTear(fromKey = false) {
    if (!connected || !settings?.modules?.program || !stage?.ticket) return;
    const program = settings.modules.program;
    if (!program.visible || !(program.current || program.next)) return;
    const now = performance.now();
    if (fromKey && now - lastTearAt < TEAR_COOLDOWN_MS) return;
    lastTearAt = now;
    if (fromKey) flashButton(tearBtn.btn);
    onTearTicket?.(stage.ticket.cycle, stage.ticket.tornAt === null);
  }

  function triggerHost(fromKey = false) {
    if (!connected || !settings?.modules?.hosts) return;
    const hosts = settings.modules.hosts;
    const list = activeHostList(hosts);
    if (list.length < 2) return;
    const currentPos = list.findIndex((entry) => entry.index === (hosts.activeSlot ?? 0));
    const nextEntry = list[(currentPos + 1) % list.length];
    if (fromKey) flashButton(hostBtn.btn);
    onCycleHost?.(nextEntry.index, nextEntry.person);
  }

  function triggerLyricPrimary(fromKey = false) {
    if (!connected || !lyricClock?.state) return;
    if (isManualMode()) {
      if (lyricClock.state.manual?.next) {
        if (fromKey) flashButton(lyricPlay.btn);
        onLyricManual?.('step', 1);
      }
      return;
    }
    if (!lyricClock.doc?.length) return;
    const playing = lyricClock.state.transport.playing && lyricClock.position() < lyricClock.state.transport.end;
    if (fromKey) flashButton(lyricPlay.btn);
    onLyricTransport?.(playing ? 'pause' : 'play', null);
  }

  function triggerLyricStep(direction, fromKey = false) {
    if (!connected || !lyricClock?.state) return;
    if (isManualMode()) {
      if (fromKey) flashButton(direction < 0 ? lyricBack.btn : lyricFwd.btn);
      onLyricManual?.('step', direction);
    } else if (lyricClock.doc?.length) {
      if (fromKey) flashButton(direction < 0 ? lyricBack.btn : lyricFwd.btn);
      onLyricTransport?.('nudge', direction > 0 ? 500 : -500);
    }
  }

  function triggerLyricSourceCycle() {
    if (!connected || !lyricClock?.state) return;
    const st = lyricClock.state;
    const current = st.armed ? st.source : null;
    const next = current === null ? 'timeline' : current === 'timeline' ? 'manual' : null;
    onLyricSource?.(next);
  }

  function triggerClearCaption(fromKey = false) {
    if (!connected) return;
    if (fromKey) flashButton(speechClearBtn.btn);
    if (isManualMode() && lyricClock?.state?.manual?.current) {
      onLyricManual?.('clear', null);
    }
    onClearSpeech?.();
  }

  function triggerEmergencyClear() {
    if (!connected) return;
    // 鼠标与键盘都走 2.5 秒内二次确认：清屏会撤下整场包装，单次点击太容易手滑
    if (!clearArmed) {
      clearArmed = true;
      clearBtn.text.textContent = '再确认';
      clearBtn.btn.classList.add('is-confirming');
      onNotify('2.5 秒内再点一次「再确认」（或再按一次删除键）执行应急清屏');
      clearTimeout(clearConfirmTimer);
      clearConfirmTimer = setTimeout(disarmClearConfirm, CLEAR_CONFIRM_MS);
      return;
    }
    disarmClearConfirm();
    flashButton(clearBtn.btn);
    onEmergencyClear?.();
  }

  function render() {
    const modules = settings?.modules;
    for (const item of LAYER_ITEMS) {
      const btn = layerButtons.get(item.id);
      const mod = modules?.[item.id];
      const showing = item.id === 'hosts' ? hasVisibleHosts(mod) : Boolean(mod?.visible);
      btn.disabled = !connected || !mod;
      btn.classList.toggle('is-live', showing);
      btn.classList.toggle('is-armed', Boolean(mod?.visible) && !showing);
      btn.setAttribute('aria-pressed', String(Boolean(mod?.visible)));
    }

    // 节目单状态
    const program = modules?.program;
    const items = program?.items ?? [];
    const index = items.findIndex(({ id }) => id === program?.selectedId);
    const currentItem = items[index];
    progSub.textContent = currentItem
      ? `节目 ${currentItem.number || String(index + 1).padStart(2, '0')} / ${items.length}`
      : '节目单';
    progTitle.textContent = currentItem?.title || program?.current || '—';
    progReadout.title = currentItem ? `${currentItem.title}${items[index + 1] ? ` · 下一个：${items[index + 1].title}` : ''}` : '';
    progPrev.btn.disabled = !connected || index <= 0;
    progNext.btn.disabled = !connected || !items.length || index >= items.length - 1;

    const torn = Boolean(program?.visible && Number.isFinite(stage?.ticket?.tornAt));
    tearBtn.text.textContent = torn ? '复原' : '撕票';
    tearBtn.btn.classList.toggle('is-active', torn);
    tearBtn.btn.disabled = !connected || !stage?.ticket || !program?.visible || !(program.current || program.next);

    // 主持人状态
    const hosts = modules?.hosts;
    const hostList = activeHostList(hosts);
    const activeHost = hostList.find((entry) => entry.index === (hosts?.activeSlot ?? 0)) ?? hostList[0];
    hostBtn.text.textContent = activeHost ? `主持:${activeHost.person.name}` : '换主持';
    hostBtn.btn.disabled = !connected || hostList.length < 2;

    // 歌词播控状态
    const lState = lyricClock?.state;
    const manualMode = isManualMode();
    const hasDoc = Boolean(lyricClock?.doc?.length);
    const playing = Boolean(lState?.transport?.playing && lyricClock.position() < lState.transport.end);

    if (manualMode) {
      lyricPlay.text.textContent = '下一句';
      lyricPlay.btn.disabled = !connected || !lState?.manual?.next;
      lyricBack.text.textContent = '上句';
      lyricFwd.text.textContent = '下句';
      lyricBack.btn.disabled = !connected || !lyricClock?.lines?.length;
      lyricFwd.btn.disabled = !connected || !lyricClock?.lines?.length;
    } else {
      lyricPlay.text.textContent = playing ? '暂停' : '播放';
      lyricPlay.btn.disabled = !connected || !hasDoc;
      lyricBack.text.textContent = '−0.5s';
      lyricFwd.text.textContent = '+0.5s';
      lyricBack.btn.disabled = !connected || !hasDoc;
      lyricFwd.btn.disabled = !connected || !hasDoc;
    }

    const src = lState?.armed ? lState.source : null;
    lyricSrcBtn.text.textContent = src === 'timeline' ? '源:时间轴' : src === 'manual' ? '源:手动' : '源:待推送';
    lyricSrcBtn.btn.classList.toggle('is-active', Boolean(src));
    lyricSrcBtn.btn.disabled = !connected || !lState;

    const hasCaption = Boolean(speechState?.text?.trim()) || Boolean(manualMode && lState?.manual?.current);
    speechClearBtn.btn.disabled = !connected;
    speechClearBtn.btn.classList.toggle('is-active', hasCaption);

    clearBtn.btn.disabled = !connected;
  }

  function handleDeckKey(event) {
    if (hotkeyMode === 'idle' || !document.hasFocus() || mount.hidden) return;
    if (event.isComposing || event.keyCode === 229 || event.ctrlKey || event.altKey || event.metaKey) return;

    // 定时模式仅在焦点位于热键框时响应；常驻模式全页有效，但主动让路给输入框、弹窗、独立热键区与画布方向键
    if (hotkeyMode === 'timed') {
      if (event.target !== hotkeyPad) return;
      if (document.querySelector('dialog[open]')) {
        deactivate();
        return;
      }
    } else {
      if (document.querySelector('dialog[open]')) return;
      const target = event.target;
      if (isEditableElement(target)) return;
      if (target instanceof HTMLElement && target.closest('.stage-hotkeys, .hotkey-area')) return;
      if (target instanceof HTMLElement && target.id === 'previewStage' &&
          (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) return;
    }

    const key = event.key;
    const consume = () => {
      event.preventDefault();
      event.stopPropagation();
      if (hotkeyMode === 'timed') armFallbackTimer();
    };

    if (key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      deactivate();
      return;
    }
    if (key === '?') {
      event.preventDefault();
      event.stopPropagation();
      toggleHelp();
      return;
    }
    if (!event.shiftKey && /^[1-9]$/u.test(key)) {
      if (event.repeat) return;
      consume();
      triggerToggle(LAYER_ITEMS[Number(key) - 1].id, true);
      return;
    }
    if (!event.shiftKey && (key === '[' || key === '【')) {
      if (event.repeat) return;
      consume();
      triggerProgram(-1, true);
      return;
    }
    if (!event.shiftKey && (key === ']' || key === '】')) {
      if (event.repeat) return;
      consume();
      triggerProgram(1, true);
      return;
    }
    if (!event.shiftKey && (key === 't' || key === 'T')) {
      if (event.repeat) return;
      consume();
      triggerTear(true);
      return;
    }
    if (!event.shiftKey && (key === 'h' || key === 'H')) {
      if (event.repeat) return;
      consume();
      triggerHost(true);
      return;
    }
    if (!event.shiftKey && key === ' ') {
      if (event.repeat) return;
      consume();
      triggerLyricPrimary(true);
      return;
    }
    if (!event.shiftKey && (key === 'ArrowLeft' || key === 'ArrowRight')) {
      consume();
      triggerLyricStep(key === 'ArrowRight' ? 1 : -1, true);
      return;
    }
    if (event.shiftKey && (key === 'C' || key === 'c')) {
      if (event.repeat) return;
      consume();
      triggerClearCaption(true);
      return;
    }
    if (!event.shiftKey && (key === 'Backspace' || key === 'Delete')) {
      if (event.repeat) return;
      consume();
      triggerEmergencyClear();
    }
  }

  // 窗口失去焦点或切到其他标签页时，自动退出所有热键激活态（含底栏与原有独立热键区），杜绝切回窗口后误触
  function onWindowDeactivate() {
    deactivate();
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && focused.matches('.stage-hotkeys, .hotkey-area')) {
      focused.blur();
    }
  }

  function onVisibilityChange() {
    if (document.hidden) onWindowDeactivate();
  }

  function onStorageChange({ key }) {
    if (key !== FALLBACK_STORAGE_KEY) return;
    fallbackSeconds = readFallbackSeconds();
    syncTimeoutButtons();
    if (hotkeyMode === 'timed') armFallbackTimer();
  }

  const mountObserver = new MutationObserver(() => {
    if (mount.hidden && hotkeyMode !== 'idle') deactivate();
  });
  mountObserver.observe(mount, { attributes: true, attributeFilter: ['hidden'] });

  window.addEventListener('keydown', handleDeckKey, true);
  window.addEventListener('blur', onWindowDeactivate);
  window.addEventListener('storage', onStorageChange);
  document.addEventListener('visibilitychange', onVisibilityChange);
  render();

  return {
    update(next = {}) {
      if (Object.hasOwn(next, 'connected')) connected = Boolean(next.connected);
      if (Object.hasOwn(next, 'settings')) settings = next.settings;
      if (Object.hasOwn(next, 'stage')) stage = next.stage;
      if (Object.hasOwn(next, 'lyricClock')) lyricClock = next.lyricClock;
      if (Object.hasOwn(next, 'speechState')) speechState = next.speechState;
      render();
    },
    destroy() {
      deactivate();
      disarmClearConfirm();
      clearTimeout(ignoreClickTimer);
      clearTimeout(pinPopTimer);
      mountObserver.disconnect();
      window.removeEventListener('keydown', handleDeckKey, true);
      window.removeEventListener('blur', onWindowDeactivate);
      window.removeEventListener('storage', onStorageChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      helpDialog.remove();
    },
  };
}
