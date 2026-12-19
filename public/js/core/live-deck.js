import { enhanceGuardedButton } from './dawn-ui.js';

const LAYER_ITEMS = [
  { id: 'logo', label: 'Logo', key: '1' },
  { id: 'eventMark', label: '角标', key: '2' },
  { id: 'hosts', label: '人物', key: '3' },
  { id: 'program', label: '节目', key: '4' },
  { id: 'lyrics', label: '歌词', key: '5' },
  { id: 'speech', label: '语音', key: '6' },
  { id: 'countdown', label: '倒计时', key: '7' },
  { id: 'ticker', label: '公告', key: '8' },
  { id: 'scoreboard', label: '评分', key: '9' },
];

const HELP_ROWS = [
  { keys: ['点击'], desc: '开启 / 关闭导播显隐热键（无倒计时，聚焦输入框或独立热键区时自动让路）' },
  { keys: ['1', '–', '9'], desc: '切换 9 个图层显隐（Logo / 角标 / 人物 / 节目 / 歌词 / 语音 / 倒计时 / 公告 / 评分）' },
  { keys: ['Esc'], desc: '关闭导播显隐热键' },
];

const CLEAR_CONFIRM_MS = 2500;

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
 * 现场导播条 + 纯粹显隐导播热键（主控台与歌词台共用）。
 * - 未激活时绝不响应任何键盘按键，避免误触；
 * - 单击「导播热键」进入激活态，再次单击、按 Esc、收起导播条或切走窗口时关闭；
 * - 激活后仅响应数字键 1–9 切换 9 个包装图层显隐（聚焦输入框、打开弹窗或独立热键区时自动让路）；
 * - 与页面原有独立热键区（.stage-hotkeys / #manual-hotkeys）完全独立、互不冲突。
 */
export function createLiveDeck({
  mount,
  onToggleModule,
  onExclusiveCaption,
  onNavigateProgram,
  onTearTicket,
  onCycleHost,
  onLyricTransport,
  onLyricManual,
  onLyricSource,
  onClearSpeech,
  onEmergencyClear,
  onNotify = () => {},
}) {
  if (!mount) return { update() {}, destroy() {} };

  let connected = false;
  let settings = null;
  let stage = null;
  let lyricClock = null;
  let speechState = null;
  let hotkeysActive = false;
  let clearConfirmTimer = 0;
  let clearArmed = false;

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

  // 1. 九图层 Tally 开关（保留 1–9 显隐快捷键角标）
  const layerGroup = el('div', 'deck-group');
  layerGroup.append(el('span', 'deck-label', '图层'));
  const layerButtons = new Map();
  for (const item of LAYER_ITEMS) {
    const btn = el('button', 'deck-btn deck-tally');
    btn.type = 'button';
    btn.dataset.deckModule = item.id;
    btn.setAttribute('aria-pressed', 'false');
    btn.title = `${item.label}（激活导播热键后按 ${item.key} 切换显隐）`;
    btn.append(el('span', 'deck-dot'), el('span', 'deck-btn-text', item.label), el('kbd', 'deck-key', item.key));
    btn.addEventListener('click', () => triggerToggle(item.id));
    layerGroup.append(btn);
    layerButtons.set(item.id, btn);
  }

  // 2. 节目与票根（鼠标点击操作）
  const programGroup = el('div', 'deck-group');
  const progPrev = makeBtn({ label: '◀', title: '上一节目', onClick: () => triggerProgram(-1) });
  const progReadout = el('div', 'deck-readout');
  const progSub = el('small', '', '当前节目');
  const progTitle = el('strong', '', '—');
  progReadout.append(progSub, progTitle);
  const progNext = makeBtn({ label: '▶', title: '下一节目', onClick: () => triggerProgram(1) });
  const tearBtn = makeBtn({ label: '撕票', title: '撕开 / 恢复票根', onClick: () => triggerTear() });
  programGroup.append(progPrev.btn, progReadout, progNext.btn, tearBtn.btn);

  // 3. 主持人切换
  const hostGroup = el('div', 'deck-group');
  const hostBtn = makeBtn({ label: '换主持', title: '循环切换当前主持人', onClick: () => triggerHost() });
  hostGroup.append(hostBtn.btn);

  // 4. 字幕互斥切换（关 | 歌词 | 主持）+ 歌词播控 + 语音清屏
  const CAP_MODES = [
    { id: 'off', label: '关', title: '同时隐藏歌词字幕与主持语音字幕' },
    { id: 'lyrics', label: '歌词', title: '仅显示 05 歌词字幕，自动隐藏 06 语音字幕', hasDot: true },
    { id: 'speech', label: '主持', title: '仅显示 06 语音字幕（主持字幕），自动隐藏 05 歌词字幕', hasDot: true },
  ];
  const captionSwitch = el('div', 'deck-caption-switch');
  captionSwitch.setAttribute('role', 'group');
  captionSwitch.setAttribute('aria-label', '字幕互斥切换（歌词与主持字幕不同时出现）');
  captionSwitch.title = '互斥切换：歌词字幕与主持语音字幕不同时出现';
  const captionPill = el('span', 'deck-cap-pill');
  captionPill.setAttribute('aria-hidden', 'true');
  captionSwitch.append(captionPill);
  const captionButtons = new Map();
  for (const item of CAP_MODES) {
    const btn = el('button', 'deck-cap-btn');
    btn.type = 'button';
    btn.dataset.capMode = item.id;
    btn.title = item.title;
    btn.setAttribute('aria-pressed', 'false');
    if (item.hasDot) btn.append(el('span', 'deck-cap-dot'));
    btn.append(el('span', '', item.label));
    btn.addEventListener('click', () => triggerExclusiveCaption(item.id));
    captionSwitch.append(btn);
    captionButtons.set(item.id, btn);
  }

  const lyricGroup = el('div', 'deck-group');
  const lyricPlay = makeBtn({ label: '播放', className: 'is-primary', title: '歌词播放/暂停（手动源时切下一句）', onClick: () => triggerLyricPrimary() });
  const lyricBack = makeBtn({ label: '−0.5s', title: '时间轴 −0.5s / 手动上一句', onClick: () => triggerLyricStep(-1) });
  const lyricFwd = makeBtn({ label: '+0.5s', title: '时间轴 +0.5s / 手动下一句', onClick: () => triggerLyricStep(1) });
  const lyricSrcBtn = makeBtn({ label: '待推送', title: '切换歌词输出源（时间轴 / 手动 / 停推）', onClick: () => triggerLyricSourceCycle() });
  const speechClearBtn = makeBtn({ label: '清字幕', title: '清空语音字幕（手动源时同时清手动句）', onClick: () => triggerClearCaption() });
  lyricGroup.append(captionSwitch, lyricPlay.btn, lyricBack.btn, lyricFwd.btn, lyricSrcBtn.btn, speechClearBtn.btn);

  // 5. 右侧：导播显隐热键开关（点击激活 / 再次点击或 Esc 关闭，仅控制 1–9 显隐） + 速查 + 应急清屏
  const utilityGroup = el('div', 'deck-group');
  const hotkeyPad = el('button', 'deck-hotkey-pad');
  hotkeyPad.type = 'button';
  const hotkeyLabel = el('span', 'deck-hotkey-label', '导播热键 · 点击激活');
  hotkeyPad.append(hotkeyLabel);
  hotkeyPad.setAttribute('aria-pressed', 'false');
  hotkeyPad.setAttribute('aria-label', '导播显隐热键：点击开启或关闭，按 1–9 切换图层显隐，按 Esc 退出');
  hotkeyPad.dataset.hotkeyMode = 'idle';
  hotkeyPad.title = '点击激活 1–9 图层显隐热键；再次点击、按 Esc 或切走窗口关闭';

  function setHotkeysActive(next) {
    const canActivate = document.hasFocus() && !document.hidden && !mount.hidden;
    const active = Boolean(next && canActivate);
    hotkeysActive = active;

    hotkeyPad.dataset.hotkeyMode = active ? 'active' : 'idle';
    mount.classList.toggle('is-hotkeys-active', active);
    hotkeyPad.classList.toggle('is-active', active);
    hotkeyPad.setAttribute('aria-pressed', String(active));
    hotkeyLabel.textContent = active ? '导播热键 · 1–9 显隐' : '导播热键 · 点击激活';
    hotkeyPad.title = active
      ? '显隐热键已激活（按 1–9 切换图层显隐）；再次点击、按 Esc 或切走窗口关闭'
      : '点击激活 1–9 图层显隐热键；再次点击、按 Esc 或切走窗口关闭';
  }

  function deactivate() {
    if (hotkeysActive) setHotkeysActive(false);
    if (document.activeElement === hotkeyPad) hotkeyPad.blur();
  }

  hotkeyPad.addEventListener('click', () => {
    setHotkeysActive(!hotkeysActive);
  });

  const helpBtn = makeBtn({ label: '?', title: '查看导播显隐热键说明', onClick: () => toggleHelp() });
  const clearBtn = makeBtn({
    label: '应急清屏',
    className: 'is-danger',
    title: '一键撤下人物、节目、歌词、语音、公告和评分卡，保留角标与倒计时；首次点击掀开保险盖，2.5 秒内再点确认执行',
    onClick: () => triggerEmergencyClear(),
  });
  enhanceGuardedButton(clearBtn.btn, { confirmMs: CLEAR_CONFIRM_MS });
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

  // 快捷键速查弹窗（精简为显隐热键说明）
  const helpDialog = el('dialog', 'deck-help-dialog');
  helpDialog.setAttribute('aria-label', '导播显隐热键');
  const helpHead = el('div', 'deck-help-head');
  helpHead.append(el('h2', '', '导播显隐热键'));
  const helpClose = el('button', 'button', '关闭');
  helpClose.type = 'button';
  helpClose.addEventListener('click', () => helpDialog.close());
  helpHead.append(helpClose);
  const helpNote = el('p', 'deck-help-note', '单击底栏「导播热键」开启后，数字键 1–9 直接控制 9 个包装图层显隐（无倒计时，聚焦输入框、弹窗或独立热键区时自动让路）。再次点击热键按钮、按 Esc、收起导播条或切走窗口时关闭。');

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
  helpDialog.append(helpHead, helpNote, helpGrid);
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

  function triggerExclusiveCaption(mode) {
    if (!connected || !settings?.modules?.lyrics || !settings?.modules?.speech) return;
    const showLyrics = mode === 'lyrics';
    const showSpeech = mode === 'speech';
    if (onExclusiveCaption) {
      onExclusiveCaption(mode);
    } else {
      if (Boolean(settings.modules.lyrics.visible) !== showLyrics) onToggleModule?.('lyrics', showLyrics);
      if (Boolean(settings.modules.speech.visible) !== showSpeech) onToggleModule?.('speech', showSpeech);
    }
    const labels = {
      off: '字幕已关闭（歌词与主持均隐藏）',
      lyrics: '已切换：仅显示歌词字幕',
      speech: '已切换：仅显示主持语音字幕',
    };
    onNotify(labels[mode] || '');
  }

  function triggerProgram(direction) {
    if (!connected || !settings?.modules?.program) return;
    const items = settings.modules.program.items ?? [];
    const index = items.findIndex(({ id }) => id === settings.modules.program.selectedId);
    if ((direction < 0 && index <= 0) || (direction > 0 && index >= items.length - 1)) return;
    onNavigateProgram?.(direction);
  }

  function triggerTear() {
    if (!connected || !settings?.modules?.program || !stage?.ticket) return;
    const program = settings.modules.program;
    if (!program.visible || !(program.current || program.next)) return;
    onTearTicket?.(stage.ticket.cycle, stage.ticket.tornAt === null);
  }

  function triggerHost() {
    if (!connected || !settings?.modules?.hosts) return;
    const hosts = settings.modules.hosts;
    const list = activeHostList(hosts);
    if (list.length < 2) return;
    const currentPos = list.findIndex((entry) => entry.index === (hosts.activeSlot ?? 0));
    const nextEntry = list[(currentPos + 1) % list.length];
    onCycleHost?.(nextEntry.index, nextEntry.person);
  }

  function triggerLyricPrimary() {
    if (!connected || !lyricClock?.state) return;
    if (isManualMode()) {
      if (lyricClock.state.manual?.next) onLyricManual?.('step', 1);
      return;
    }
    if (!lyricClock.doc?.length) return;
    const playing = lyricClock.state.transport.playing && lyricClock.position() < lyricClock.state.transport.end;
    onLyricTransport?.(playing ? 'pause' : 'play', null);
  }

  function triggerLyricStep(direction) {
    if (!connected || !lyricClock?.state) return;
    if (isManualMode()) {
      onLyricManual?.('step', direction);
    } else if (lyricClock.doc?.length) {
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

  function triggerClearCaption() {
    if (!connected) return;
    if (isManualMode() && lyricClock?.state?.manual?.current) {
      onLyricManual?.('clear', null);
    }
    onClearSpeech?.();
  }

  function triggerEmergencyClear() {
    if (!connected) return;
    if (!clearArmed) {
      clearArmed = true;
      clearBtn.text.textContent = '确认清屏';
      clearBtn.btn.classList.remove('is-confirming');
      void clearBtn.btn.offsetWidth;
      clearBtn.btn.classList.add('is-confirming');
      onNotify('保险盖已掀开，2.5 秒内再点一次执行应急清屏');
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

    // 字幕互斥三态胶囊（关 | 歌词 | 主持）
    const lyricsVis = Boolean(modules?.lyrics?.visible);
    const speechVis = Boolean(modules?.speech?.visible);
    const capMode = lyricsVis && speechVis ? 'both' : lyricsVis ? 'lyrics' : speechVis ? 'speech' : 'off';
    const capIdx = capMode === 'off' ? 0 : capMode === 'lyrics' ? 1 : capMode === 'speech' ? 2 : -1;
    captionSwitch.dataset.capState = capMode;
    if (capIdx >= 0) {
      captionPill.style.opacity = '1';
      captionPill.style.transform = `translate3d(${capIdx * 100}%, 0, 0)`;
    } else {
      captionPill.style.opacity = '0';
    }
    for (const item of CAP_MODES) {
      const btn = captionButtons.get(item.id);
      const isSelected = capMode === item.id;
      const isOnAir = (item.id === 'lyrics' && lyricsVis) || (item.id === 'speech' && speechVis);
      btn.disabled = !connected || !modules?.lyrics || !modules?.speech;
      btn.classList.toggle('is-active', isSelected);
      btn.classList.toggle('is-live', isOnAir);
      btn.setAttribute('aria-pressed', String(isSelected));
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
    if (!hotkeysActive || !document.hasFocus() || mount.hidden) return;
    if (event.isComposing || event.keyCode === 229 || event.ctrlKey || event.altKey || event.metaKey) return;
    if (document.querySelector('dialog[open]')) return;

    const target = event.target;
    if (isEditableElement(target)) return;
    if (target instanceof HTMLElement && target.closest('.stage-hotkeys, .hotkey-area')) return;

    const key = event.key;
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
      event.preventDefault();
      event.stopPropagation();
      triggerToggle(LAYER_ITEMS[Number(key) - 1].id, true);
    }
  }

  // 窗口失去焦点或切到其他标签页时，自动退出所有热键激活态，杜绝切回窗口后误触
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

  const mountObserver = new MutationObserver(() => {
    if (mount.hidden && hotkeysActive) deactivate();
  });
  mountObserver.observe(mount, { attributes: true, attributeFilter: ['hidden'] });

  window.addEventListener('keydown', handleDeckKey, true);
  window.addEventListener('blur', onWindowDeactivate);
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
      mountObserver.disconnect();
      window.removeEventListener('keydown', handleDeckKey, true);
      window.removeEventListener('blur', onWindowDeactivate);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      helpDialog.remove();
    },
  };
}
