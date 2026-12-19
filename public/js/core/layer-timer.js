const DEFAULT_SECONDS = 10;
const HOLD_OPEN_MS = 180;
const DRAG_OPEN_PX = 6;
const EXPIRING_MS = 3000;
const START_GRACE_MS = 450;

const TIMER_ICON_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="9" r="5"/><path d="M8 6.3V9l1.8 1.2M6.2 2h3.6M8 2v2"/></svg>';

const SCRUB_STOPS = [
  { id: 'cancel', label: '取消', bubble: '松手取消', seconds: 0, tone: 'cancel' },
  { id: '5', label: '5s', bubble: '5 秒', seconds: 5, tone: 'timed' },
  { id: '10', label: '10s', bubble: '10 秒', seconds: 10, tone: 'timed' },
  { id: '15', label: '15s', bubble: '15 秒', seconds: 15, tone: 'timed' },
  { id: '20', label: '20s', bubble: '20 秒', seconds: 20, tone: 'timed' },
  { id: '30', label: '30s', bubble: '30 秒', seconds: 30, tone: 'timed' },
  { id: '60', label: '60s', bubble: '60 秒', seconds: 60, tone: 'timed' },
  { id: 'pin', label: '常驻', bubble: '常驻上屏', seconds: -1, tone: 'pin' },
];

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * 左栏图层卡片「定时上屏」控制器：
 * - 单击小按钮：空闲态默认上屏 10s 自动下屏；倒计时中单击立即按本次时长续期。
 * - 长按（~180ms）或按住向右拖出（不松手）：弹出向右展开的磁吸档位胶囊轨
 *   （取消 · 5s · 10s · 15s · 20s · 30s · 60s · 常驻），实时磁吸高亮与气泡跟随，松手即按该档位执行。
 * - 外部（隐藏按钮 / 底栏 / 场景切换 / 应急清屏）将图层隐藏时自动清除对应倒计时。
 */
export function createLayerTimers({
  moduleIds,
  allModuleIds = moduleIds,
  getModuleName,
  isReady,
  isVisible,
  onSetVisible,
  onNotify = () => {},
  holdOpenMs = HOLD_OPEN_MS,
}) {
  const enabledSet = new Set(moduleIds);
  const entries = new Map();
  let disposed = false;
  let activeScrub = null; // { moduleId, pointerId, startX, startY, opened, holdTimer, stopIndex }

  // 共享悬浮磁吸选时胶囊轨（挂载到 body，避免被左栏 overflow 裁切）
  const rail = el('div', 'timer-scrub-rail');
  rail.hidden = true;
  rail.setAttribute('role', 'presentation');
  rail.setAttribute('aria-hidden', 'true');

  const bubble = el('div', 'timer-scrub-bubble');
  const bubbleText = el('span', 'timer-scrub-bubble-text', '');
  bubble.append(bubbleText);

  const track = el('div', 'timer-scrub-track');
  const fill = el('span', 'timer-scrub-fill');
  const pill = el('span', 'timer-scrub-pill');
  track.append(fill, pill);

  const stopEls = SCRUB_STOPS.map((stop, index) => {
    const item = el('span', `timer-scrub-stop is-${stop.tone}`, stop.label);
    item.dataset.scrubStop = stop.id;
    item.style.setProperty('--i', String(index));
    track.append(item);
    return item;
  });

  rail.append(bubble, track);
  document.body.append(rail);

  let railCloseTimer = 0;

  function clearTimers(state) {
    clearTimeout(state.timerId);
    state.timerId = 0;
    clearInterval(state.tickId);
    state.tickId = 0;
    state.deadline = 0;
  }

  function flashCardAnim(card, className, ms = 380) {
    clearTimeout(card[`_${className}`]);
    card.classList.remove('is-timer-launch', 'is-timer-renew', 'is-timer-pin-pop');
    void card.offsetWidth;
    card.classList.add(className);
    card[`_${className}`] = setTimeout(() => card.classList.remove(className), ms);
  }

  function updateButtonMeta(moduleId) {
    const entry = entries.get(moduleId);
    if (!entry) return;
    const name = getModuleName(moduleId);
    const { state } = entry;
    if (state.active) {
      entry.btn.title = `${name} 定时上屏中：单击续期 ${state.durationSeconds}s；长按拖动重选时长或常驻；点「隐藏」立即下屏`;
      entry.btn.setAttribute('aria-label', `${name} 定时上屏中，剩余 ${entry.label.textContent}，单击续期，长按拖动选时长`);
    } else {
      entry.btn.title = `单击定时上屏 ${name}（默认 ${DEFAULT_SECONDS}s）；长按不松手向右拖动选时长或常驻`;
      entry.btn.setAttribute('aria-label', `定时上屏${name}（单击默认${DEFAULT_SECONDS}秒，长按拖动选时长）`);
    }
  }

  function updateReadout(moduleId) {
    const entry = entries.get(moduleId);
    if (!entry || !entry.state.active) return;
    const remainMs = Math.max(0, entry.state.deadline - performance.now());
    const remainSec = Math.max(1, Math.ceil(remainMs / 1000));
    const text = `${remainSec}s`;
    if (entry.label.textContent !== text) entry.label.textContent = text;
    const expiring = remainMs <= EXPIRING_MS;
    entry.card.classList.toggle('is-timer-expiring', expiring);
    entry.btn.classList.toggle('is-expiring', expiring);
    updateButtonMeta(moduleId);
  }

  function cancel(moduleId) {
    const entry = entries.get(moduleId);
    if (!entry) return;
    const { state, card, btn, icon, label, bar } = entry;
    clearTimers(state);
    if (!state.active) return;
    state.active = false;
    state.startedAt = 0;
    state.durationSeconds = DEFAULT_SECONDS;
    card.classList.remove('is-timed', 'is-timer-expiring');
    btn.classList.remove('is-active', 'is-expiring');
    btn.setAttribute('aria-pressed', 'false');
    icon.hidden = false;
    label.hidden = true;
    label.textContent = '';
    bar.style.animation = 'none';
    updateButtonMeta(moduleId);
  }

  function startTimed(moduleId, seconds = DEFAULT_SECONDS, { isRenew = false } = {}) {
    const entry = entries.get(moduleId);
    if (!entry || !isReady()) return;
    const { state, card, btn, icon, label, bar } = entry;
    const durationMs = seconds * 1000;
    const now = performance.now();

    if (!isVisible(moduleId)) onSetVisible(moduleId, true);

    clearTimers(state);
    state.active = true;
    state.durationSeconds = seconds;
    state.startedAt = now;
    state.deadline = now + durationMs;

    card.classList.add('is-timed');
    btn.classList.add('is-active');
    btn.setAttribute('aria-pressed', 'true');
    icon.hidden = true;
    label.hidden = false;
    updateReadout(moduleId);

    bar.style.animation = 'none';
    void bar.offsetWidth;
    bar.style.animation = `module-timer-drain ${durationMs}ms linear forwards`;

    flashCardAnim(card, isRenew ? 'is-timer-renew' : 'is-timer-launch', isRenew ? 320 : 420);

    state.tickId = setInterval(() => updateReadout(moduleId), 150);
    state.timerId = setTimeout(() => {
      if (disposed || !state.active) return;
      if (!isReady()) {
        cancel(moduleId);
        onNotify(`连接已断开，「${getModuleName(moduleId)}」定时下屏未执行`);
        return;
      }
      cancel(moduleId);
      if (isVisible(moduleId)) onSetVisible(moduleId, false);
    }, durationMs);

    if (isRenew) {
      onNotify(`「${getModuleName(moduleId)}」已续期至 ${seconds}s`);
    }
  }

  function pinModule(moduleId) {
    const entry = entries.get(moduleId);
    if (!entry || !isReady()) return;
    const wasTimed = entry.state.active;
    if (!isVisible(moduleId)) onSetVisible(moduleId, true);
    cancel(moduleId);
    flashCardAnim(entry.card, 'is-timer-pin-pop', 380);
    onNotify(wasTimed
      ? `「${getModuleName(moduleId)}」已转为常驻上屏`
      : `「${getModuleName(moduleId)}」已常驻上屏`);
  }

  function updateScrubVisual(stopIndex, { animateTick = true } = {}) {
    const stop = SCRUB_STOPS[stopIndex];
    const stopEl = stopEls[stopIndex];
    if (!stop || !stopEl) return;

    const trackRect = track.getBoundingClientRect();
    const elRect = stopEl.getBoundingClientRect();
    const relLeft = elRect.left - trackRect.left;
    const width = elRect.width;
    const centerX = relLeft + width / 2;

    rail.dataset.tone = stop.tone;
    pill.style.width = `${width}px`;
    pill.style.transform = `translate3d(${relLeft}px, 0, 0)`;

    // 连续填充条：从 5s 刻度起拉到当前选中档位右缘；在「取消」时归零
    if (stopIndex === 0) {
      fill.style.left = `${relLeft}px`;
      fill.style.width = '0px';
      fill.style.opacity = '0';
    } else {
      const startLeft = stopEls[1].getBoundingClientRect().left - trackRect.left;
      fill.style.left = `${startLeft}px`;
      fill.style.width = `${Math.max(0, relLeft + width - startLeft)}px`;
      fill.style.opacity = '1';
    }

    bubble.style.transform = `translate3d(${centerX}px, 0, 0)`;
    bubbleText.textContent = stop.bubble;
    if (animateTick) {
      bubble.classList.remove('is-tick');
      void bubble.offsetWidth;
      bubble.classList.add('is-tick');
    }

    for (let i = 0; i < stopEls.length; i += 1) {
      stopEls[i].classList.toggle('is-active', i === stopIndex);
      stopEls[i].classList.toggle('is-passed', i > 0 && i < stopIndex);
    }
  }

  function hitTestStop(clientX) {
    // 直接按每个档位真实几何边界命中，保证在任意视口宽度下所见即所选
    for (let i = 0; i < stopEls.length; i += 1) {
      const rect = stopEls[i].getBoundingClientRect();
      if (clientX <= rect.right) return i;
    }
    return stopEls.length - 1;
  }

  function openScrubRail(moduleId, clientX) {
    const entry = entries.get(moduleId);
    if (!entry || !activeScrub || activeScrub.moduleId !== moduleId) return;
    activeScrub.opened = true;
    entry.btn.classList.remove('is-holding');
    entry.btn.classList.add('is-scrubbing');
    entry.card.classList.add('is-scrubbing');

    clearTimeout(railCloseTimer);
    rail.hidden = false;
    rail.classList.remove('is-closing');
    rail.classList.add('is-open');

    const btnRect = entry.btn.getBoundingClientRect();
    const railRect = rail.getBoundingClientRect();
    const idealLeft = btnRect.left - 6;
    const clampedLeft = Math.max(8, Math.min(window.innerWidth - railRect.width - 8, idealLeft));
    const idealTop = btnRect.top + btnRect.height / 2 - railRect.height / 2;
    const clampedTop = Math.max(44, Math.min(window.innerHeight - railRect.height - 8, idealTop));
    rail.style.left = `${Math.round(clampedLeft)}px`;
    rail.style.top = `${Math.round(clampedTop)}px`;

    const idx = hitTestStop(clientX);
    activeScrub.stopIndex = idx;
    updateScrubVisual(idx, { animateTick: false });
  }

  function closeScrubRail(immediate = false) {
    clearTimeout(railCloseTimer);
    if (rail.hidden) return;
    rail.classList.remove('is-open');
    if (immediate) {
      rail.classList.remove('is-closing');
      rail.hidden = true;
      return;
    }
    rail.classList.add('is-closing');
    railCloseTimer = setTimeout(() => {
      rail.classList.remove('is-closing');
      rail.hidden = true;
    }, 150);
  }

  function abortScrub() {
    if (!activeScrub) return;
    const { moduleId, holdTimer } = activeScrub;
    clearTimeout(holdTimer);
    const entry = entries.get(moduleId);
    entry?.btn.classList.remove('is-holding', 'is-scrubbing');
    entry?.card.classList.remove('is-scrubbing');
    activeScrub = null;
    closeScrubRail(false);
  }

  function onGlobalPointerMove(event) {
    if (!activeScrub || event.pointerId !== activeScrub.pointerId) return;
    const dx = event.clientX - activeScrub.startX;
    const dy = event.clientY - activeScrub.startY;
    if (!activeScrub.opened) {
      if (Math.hypot(dx, dy) >= DRAG_OPEN_PX) {
        clearTimeout(activeScrub.holdTimer);
        activeScrub.holdTimer = 0;
        openScrubRail(activeScrub.moduleId, event.clientX);
      }
      return;
    }
    const nextIdx = hitTestStop(event.clientX);
    if (nextIdx !== activeScrub.stopIndex) {
      activeScrub.stopIndex = nextIdx;
      updateScrubVisual(nextIdx, { animateTick: true });
    }
  }

  function onGlobalPointerEnd(event, cancelled = false) {
    if (!activeScrub || event.pointerId !== activeScrub.pointerId) return;
    const scrub = activeScrub;
    clearTimeout(scrub.holdTimer);
    activeScrub = null;

    const entry = entries.get(scrub.moduleId);
    if (!entry) {
      closeScrubRail(true);
      return;
    }

    entry.btn.classList.remove('is-holding', 'is-scrubbing');
    entry.card.classList.remove('is-scrubbing');
    entry.state.ignoreNextClick = true;
    clearTimeout(entry.state.ignoreClickTimer);
    entry.state.ignoreClickTimer = setTimeout(() => { entry.state.ignoreNextClick = false; }, 140);

    if (cancelled) {
      closeScrubRail(false);
      return;
    }

    if (!scrub.opened) {
      // 短按单击：空闲态默认 10s，定时中沿用本次时长续期
      if (entry.state.active) {
        startTimed(scrub.moduleId, entry.state.durationSeconds || DEFAULT_SECONDS, { isRenew: true });
      } else {
        startTimed(scrub.moduleId, DEFAULT_SECONDS, { isRenew: false });
      }
      return;
    }

    const finalIdx = hitTestStop(event.clientX);
    const stop = SCRUB_STOPS[finalIdx] ?? SCRUB_STOPS[0];
    closeScrubRail(false);

    if (stop.seconds === 0) return; // 取消
    if (stop.seconds < 0) {
      pinModule(scrub.moduleId);
    } else {
      startTimed(scrub.moduleId, stop.seconds, { isRenew: entry.state.active && stop.seconds === entry.state.durationSeconds });
    }
  }

  function onDocKeyDown(event) {
    if (event.key === 'Escape' && activeScrub) {
      event.preventDefault();
      event.stopPropagation();
      abortScrub();
    }
  }

  function onWindowBlur() {
    if (activeScrub) abortScrub();
  }

  const onGlobalPointerUp = (event) => onGlobalPointerEnd(event, false);
  const onGlobalPointerCancel = (event) => onGlobalPointerEnd(event, true);
  window.addEventListener('pointermove', onGlobalPointerMove);
  window.addEventListener('pointerup', onGlobalPointerUp);
  window.addEventListener('pointercancel', onGlobalPointerCancel);
  document.addEventListener('keydown', onDocKeyDown, true);
  window.addEventListener('blur', onWindowBlur);

  function mountCard(moduleId) {
    const toggle = document.querySelector(`[data-module-visibility="${moduleId}"]`);
    const card = toggle?.closest('.module-card');
    if (!toggle || !card) return;

    const actions = el('div', 'module-actions');
    card.append(actions);

    if (!enabledSet.has(moduleId)) {
      actions.append(toggle);
      return;
    }

    card.classList.add('has-timer');

    const btn = el('button', 'module-timer');
    btn.type = 'button';
    btn.dataset.moduleTimer = moduleId;
    btn.setAttribute('aria-pressed', 'false');

    const ring = el('span', 'module-timer-ring');
    ring.setAttribute('aria-hidden', 'true');
    const icon = el('span', 'module-timer-icon');
    icon.innerHTML = TIMER_ICON_SVG;
    const label = el('span', 'module-timer-label', '');
    label.hidden = true;
    btn.append(ring, icon, label);

    actions.append(btn, toggle);

    const bar = el('span', 'module-timer-bar');
    bar.setAttribute('aria-hidden', 'true');
    card.append(bar);

    const entry = {
      card,
      btn,
      icon,
      label,
      bar,
      state: {
        active: false,
        durationSeconds: DEFAULT_SECONDS,
        startedAt: 0,
        deadline: 0,
        timerId: 0,
        tickId: 0,
        ignoreNextClick: false,
        ignoreClickTimer: 0,
      },
    };
    entries.set(moduleId, entry);
    updateButtonMeta(moduleId);

    btn.addEventListener('pointerdown', (event) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      if (btn.disabled || !isReady()) return;
      event.preventDefault();
      if (activeScrub) abortScrub();
      clearTimeout(entry.state.ignoreClickTimer);
      entry.state.ignoreNextClick = false;

      btn.classList.add('is-holding');
      try { btn.setPointerCapture(event.pointerId); } catch {}

      const holdTimer = setTimeout(() => {
        if (!activeScrub || activeScrub.moduleId !== moduleId || activeScrub.opened) return;
        openScrubRail(moduleId, event.clientX);
      }, holdOpenMs);

      activeScrub = {
        moduleId,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        opened: false,
        holdTimer,
        stopIndex: 0,
      };
    });

    // 兼容键盘 Enter/Space 或脚本直接触发 click()
    btn.addEventListener('click', () => {
      if (entry.state.ignoreNextClick) {
        entry.state.ignoreNextClick = false;
        clearTimeout(entry.state.ignoreClickTimer);
        return;
      }
      if (!isReady()) return;
      if (entry.state.active) {
        startTimed(moduleId, entry.state.durationSeconds || DEFAULT_SECONDS, { isRenew: true });
      } else {
        startTimed(moduleId, DEFAULT_SECONDS, { isRenew: false });
      }
    });
  }

  for (const moduleId of allModuleIds) mountCard(moduleId);

  return {
    sync(modules, ready = true) {
      const now = performance.now();
      for (const [moduleId, entry] of entries) {
        entry.btn.disabled = !ready;
        if (entry.state.active && modules?.[moduleId] && !modules[moduleId].visible &&
            now - entry.state.startedAt > START_GRACE_MS) {
          cancel(moduleId);
        }
      }
    },
    cancel,
    cancelAll() {
      for (const moduleId of entries.keys()) cancel(moduleId);
    },
    isActive: (moduleId) => Boolean(entries.get(moduleId)?.state.active),
    destroy() {
      disposed = true;
      abortScrub();
      clearTimeout(railCloseTimer);
      for (const entry of entries.values()) {
        clearTimers(entry.state);
        clearTimeout(entry.state.ignoreClickTimer);
      }
      window.removeEventListener('pointermove', onGlobalPointerMove);
      window.removeEventListener('pointerup', onGlobalPointerUp);
      window.removeEventListener('pointercancel', onGlobalPointerCancel);
      document.removeEventListener('keydown', onDocKeyDown, true);
      window.removeEventListener('blur', onWindowBlur);
      rail.remove();
    },
  };
}
