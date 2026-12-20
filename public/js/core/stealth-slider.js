import {
  computeStealthExtraPatch,
  computeStealthMaxExtraMs,
  formatClockMMSS,
  MIN_STEALTH_PACE,
} from '../render/countdown-renderer.js';

const MAX_EXTRA_FACTOR = (1 / MIN_STEALTH_PACE) - 1;

/**
 * 计算常用暗延按钮对应的「限定分钟微调区间」（单位：秒）：
 * +1 分 -> [00:00, 01:00]
 * +2 分 -> [01:00, 02:00]
 * +3 分 -> [02:00, 03:00]
 * +5 分 -> [03:00, 05:00]
 */
export function getStealthButtonBracket(mins, maxSec) {
  const safeMax = Math.max(0, Math.floor(Number(maxSec) || 0));
  let rawLo = 0;
  let rawHi = 60;
  if (mins <= 1) {
    rawLo = 0;
    rawHi = 60;
  } else if (mins === 2) {
    rawLo = 60;
    rawHi = 120;
  } else if (mins === 3) {
    rawLo = 120;
    rawHi = 180;
  } else {
    rawLo = 180;
    rawHi = Math.max(300, Math.round(mins * 60));
  }
  const hi = Math.min(safeMax, rawHi);
  const lo = Math.min(hi, rawLo);
  return { lo, hi, rawLo, rawHi, capped: safeMax < rawHi, exhausted: safeMax <= rawLo && rawLo > 0 };
}

/**
 * 由连续流速 pace 直接映射到滑块比例 [0, 1]，彻底避免 curExtraMs 与 maxExtraMs
 * 各自每秒整数取整导致的滑块左右 1–2px 无故抖动。
 */
export function computeStealthVisualRatio(info) {
  if (!info?.hasTarget || info.maxExtraMs <= 0) return 0;
  if (info.isStretched && Number.isFinite(info.pace) && info.pace > 0 && info.pace < 0.9999) {
    const raw = ((1 / info.pace) - 1) / MAX_EXTRA_FACTOR;
    return Math.max(0, Math.min(1, raw));
  }
  if (info.curExtraMs > 0) {
    return Math.max(0, Math.min(1, info.curExtraMs / info.maxExtraMs));
  }
  return 0;
}

/**
 * DawnUI 一体化「常用暗延整键拖入滑杆 + 连续防抖微调」交互引擎：
 * - 单击常用按钮：立刻叠加暗延，并以丝滑 rAF 缓动过渡滑块进度；
 * - 按住拖起常用按钮：整颗按钮化作浮起胶囊跟随指针，只有拖入下方滑杆感应区后才进入编辑，
 *   且拖动范围严格限定在该按钮对应的分钟区间内；未拖入滑杆即松手则自动回弹取消；
 * - 直接拖动下方滑块：支持 00:00 ~ 上限全段自由微调。
 */
export function bindStealthSlider({
  box,
  range,
  bubble,
  extraLabel,
  maxLabel,
  buttons,
  compact = false,
  getCountdown,
  isReady,
  onQuickAdd,
  onCommitExtra,
}) {
  if (!box || !range) return { sync() {}, isScrubbing: () => false };

  range.step = 'any';

  // 将滑杆与分钟区间高亮带包入零内边距轨道盒，确保横向与纵向 0px 精准对齐圆点中心
  const sliderWrap = range.closest('.cd-stealth-slider-wrap') || range.parentElement;
  let trackBox = range.closest('.cd-stealth-track-box');
  if (!trackBox && range.parentElement) {
    trackBox = document.createElement('div');
    trackBox.className = 'cd-stealth-track-box';
    range.parentElement.insertBefore(trackBox, range);
    trackBox.append(range);
  }
  let bracketBar = trackBox?.querySelector('.cd-stealth-bracket');
  if (!bracketBar && trackBox) {
    bracketBar = document.createElement('span');
    bracketBar.className = 'cd-stealth-bracket';
    bracketBar.setAttribute('aria-hidden', 'true');
    bracketBar.hidden = true;
    trackBox.insertBefore(bracketBar, range);
  }

  let scrubbing = false;
  let draftSec = 0;
  let lastMaxSec = 0;
  let lastDisplayMs = 0;
  let displayedRatio = 0;
  let ratioAnimFrame = 0;
  let initialized = false;
  let suppressNextClickBtn = null;

  function stopRatioAnim() {
    if (ratioAnimFrame) {
      cancelAnimationFrame(ratioAnimFrame);
      ratioAnimFrame = 0;
    }
  }

  function applyRatioVisual(ratio, maxSec) {
    const r = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
    const safeMax = Math.max(1, Number(maxSec) || 1);
    displayedRatio = r;
    range.max = String(safeMax);
    range.value = (r * safeMax).toFixed(4);
    range.style.setProperty('--stealth-ratio', r.toFixed(5));
    range.style.setProperty('--stealth-fill', `${(r * 100).toFixed(2)}%`);
  }

  function animateToRatio(targetRatio, maxSec) {
    const dest = Math.max(0, Math.min(1, Number.isFinite(targetRatio) ? targetRatio : 0));
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (!initialized || reduced || Math.abs(dest - displayedRatio) < 0.004) {
      stopRatioAnim();
      applyRatioVisual(dest, maxSec);
      initialized = true;
      return;
    }
    stopRatioAnim();
    const from = displayedRatio;
    const duration = Math.min(340, Math.max(190, Math.round(180 + Math.abs(dest - from) * 180)));
    const startAt = performance.now();
    const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
    const step = (now) => {
      const t = Math.min(1, (now - startAt) / duration);
      const cur = from + (dest - from) * easeOutCubic(t);
      applyRatioVisual(cur, maxSec);
      if (t < 1) {
        ratioAnimFrame = requestAnimationFrame(step);
      } else {
        ratioAnimFrame = 0;
        applyRatioVisual(dest, maxSec);
      }
    };
    ratioAnimFrame = requestAnimationFrame(step);
  }

  function setBracketVisual(bracket, maxSec) {
    if (!bracketBar) return;
    if (!bracket || maxSec <= 0) {
      bracketBar.hidden = true;
      return;
    }
    const loRatio = Math.max(0, Math.min(1, bracket.lo / maxSec));
    const hiRatio = Math.max(loRatio, Math.min(1, bracket.hi / maxSec));
    bracketBar.style.setProperty('--br-lo', loRatio.toFixed(5));
    bracketBar.style.setProperty('--br-hi', hiRatio.toFixed(5));
    bracketBar.hidden = false;
  }

  function renderBubble(sec, bracket = null) {
    if (!bubble) return;
    if (!scrubbing) {
      bubble.hidden = true;
      return;
    }
    bubble.hidden = false;
    const rangeTag = bracket
      ? `[${formatClockMMSS(bracket.lo * 1000)}–${formatClockMMSS(bracket.hi * 1000)}] `
      : '';
    if (sec < 1) {
      bubble.textContent = compact ? `${rangeTag}松手恢复常速` : `${rangeTag}松手恢复常速 1.00×`;
      bubble.dataset.tone = 'normal';
      return;
    }
    const realMs = lastDisplayMs + sec * 1000;
    const pace = Math.max(MIN_STEALTH_PACE, Math.min(1, lastDisplayMs / Math.max(1, realMs)));
    const secPerTick = (1 / pace).toFixed(2);
    const extraStr = formatClockMMSS(sec * 1000);
    const realStr = formatClockMMSS(realMs);
    bubble.dataset.tone = 'stretch';
    bubble.textContent = compact
      ? `${rangeTag}+${extraStr} · 实剩 ${realStr}`
      : `${rangeTag}多拖 +${extraStr} · 实剩 ${realStr} · ${secPerTick}s/跳`;
  }

  function enterScrub(initialSec, bracket = null) {
    const info = computeStealthMaxExtraMs(getCountdown());
    lastDisplayMs = info.displayMs;
    lastMaxSec = Math.max(0, Math.floor(info.maxExtraMs / 1000));
    if (lastMaxSec <= 0) return false;
    stopRatioAnim();
    scrubbing = true;
    const lo = bracket ? bracket.lo : 0;
    const hi = bracket ? bracket.hi : lastMaxSec;
    draftSec = Math.max(lo, Math.min(hi, Math.round(initialSec)));
    applyRatioVisual(lastMaxSec > 0 ? draftSec / lastMaxSec : 0, lastMaxSec);
    setBracketVisual(bracket, lastMaxSec);
    box.classList.add('is-scrubbing');
    if (extraLabel) extraLabel.textContent = `预览 +${formatClockMMSS(draftSec * 1000)}`;
    renderBubble(draftSec, bracket);
    return true;
  }

  function updateScrub(nextSec, bracket = null) {
    if (!scrubbing) return;
    const lo = bracket ? bracket.lo : 0;
    const hi = bracket ? bracket.hi : lastMaxSec;
    draftSec = Math.max(lo, Math.min(hi, Math.round(nextSec)));
    applyRatioVisual(lastMaxSec > 0 ? draftSec / lastMaxSec : 0, lastMaxSec);
    if (extraLabel) extraLabel.textContent = `预览 +${formatClockMMSS(draftSec * 1000)}`;
    renderBubble(draftSec, bracket);
  }

  function finishScrub(commit) {
    if (!scrubbing) return;
    const finalSec = draftSec;
    scrubbing = false;
    box.classList.remove('is-scrubbing');
    setBracketVisual(null, 0);
    for (const btn of buttons) btn.classList.remove('is-scrubbing');
    if (bubble) bubble.hidden = true;
    if (commit && isReady()) {
      onCommitExtra(finalSec);
    } else {
      sync();
    }
  }

  // 滑块本身：直接拖动支持全区间 00:00 ~ 上限 自由微调
  range.addEventListener('pointerdown', () => {
    if (range.disabled) return;
    enterScrub(Number(range.value) || 0, null);
  });
  range.addEventListener('input', () => {
    if (range.disabled) return;
    const val = Number(range.value) || 0;
    if (!scrubbing) enterScrub(val, null);
    else updateScrub(val, null);
  });
  range.addEventListener('change', () => {
    if (scrubbing) finishScrub(true);
    else if (!range.disabled && isReady()) onCommitExtra(Math.round(Number(range.value) || 0));
  });
  range.addEventListener('pointercancel', () => finishScrub(false));
  range.addEventListener('pointerup', () => {
    setTimeout(() => { if (scrubbing) finishScrub(false); }, 0);
  });
  range.addEventListener('blur', () => {
    if (scrubbing) finishScrub(false);
  });
  range.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && scrubbing) {
      event.preventDefault();
      finishScrub(false);
    }
  });

  // 常用按钮：短按立即叠加并播放滑杆丝滑动效；拖起整颗按钮并拖入滑杆感应区后，进入对应分钟区间微调
  for (const btn of buttons) {
    const mins = Number(btn.dataset.cdStealth ?? btn.dataset.curtainCdStealth ?? btn.dataset.dockStealth) || 1;
    let drag = null;

    function createGhost(sourceRect) {
      const ghost = document.createElement('div');
      ghost.className = 'cd-stealth-drag-ghost';
      ghost.textContent = btn.textContent.trim();
      ghost.style.width = `${Math.round(sourceRect.width)}px`;
      ghost.style.height = `${Math.round(sourceRect.height)}px`;
      ghost.style.left = `${Math.round(sourceRect.left)}px`;
      ghost.style.top = `${Math.round(sourceRect.top)}px`;
      document.body.append(ghost);
      return ghost;
    }

    function removeGhost(ghost, returnRect, immediate = false) {
      if (!ghost) return;
      if (immediate || !returnRect) {
        ghost.remove();
        return;
      }
      ghost.classList.add('is-returning');
      ghost.style.left = `${Math.round(returnRect.left)}px`;
      ghost.style.top = `${Math.round(returnRect.top)}px`;
      ghost.style.opacity = '0';
      ghost.style.transform = 'scale(.94)';
      setTimeout(() => ghost.remove(), 210);
    }

    function isOverSliderZone(clientX, clientY, alreadyDocked) {
      const targetEl = sliderWrap || range;
      const r = targetEl.getBoundingClientRect();
      const padX = alreadyDocked ? 36 : 10;
      const padTop = alreadyDocked ? 28 : 12;
      const padBottom = alreadyDocked ? 56 : 16;
      return clientX >= r.left - padX && clientX <= r.right + padX
        && clientY >= r.top - padTop && clientY <= r.bottom + padBottom;
    }

    function clientXToBracketSec(clientX, bracket, maxSec) {
      const r = range.getBoundingClientRect();
      const usableW = Math.max(1, r.width - 14);
      const ratio = Math.max(0, Math.min(1, (clientX - (r.left + 7)) / usableW));
      const rawSec = ratio * maxSec;
      return Math.max(bracket.lo, Math.min(bracket.hi, Math.round(rawSec)));
    }

    btn.addEventListener('pointerdown', (event) => {
      if (btn.disabled || !isReady() || event.button !== 0) return;
      const info = computeStealthMaxExtraMs(getCountdown());
      const maxSec = Math.floor(info.maxExtraMs / 1000);
      if (maxSec <= 0) return;
      const rect = btn.getBoundingClientRect();
      drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
        originRect: rect,
        maxSec,
        bracket: getStealthButtonBracket(mins, maxSec),
        lifted: false,
        docked: false,
        ghost: null,
      };
      try { btn.setPointerCapture(event.pointerId); } catch {}
    });

    btn.addEventListener('pointermove', (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.lifted) {
        if (Math.hypot(dx, dy) < 7) return;
        drag.lifted = true;
        btn.classList.add('is-drag-origin');
        box.classList.add('is-drop-ready');
        drag.ghost = createGhost(drag.originRect);
      }

      if (drag.ghost) {
        drag.ghost.style.left = `${Math.round(event.clientX - drag.offsetX)}px`;
        drag.ghost.style.top = `${Math.round(event.clientY - drag.offsetY)}px`;
      }

      const overSlider = isOverSliderZone(event.clientX, event.clientY, drag.docked);
      if (overSlider && !drag.docked) {
        drag.docked = true;
        btn.classList.add('is-scrubbing');
        drag.ghost?.classList.add('is-docked');
        const initialSec = clientXToBracketSec(event.clientX, drag.bracket, drag.maxSec);
        enterScrub(initialSec, drag.bracket);
      } else if (overSlider && drag.docked) {
        const nextSec = clientXToBracketSec(event.clientX, drag.bracket, drag.maxSec);
        updateScrub(nextSec, drag.bracket);
      } else if (!overSlider && drag.docked) {
        // 向上拖离滑杆区域：临时退出编辑，防止误触提交
        drag.docked = false;
        btn.classList.remove('is-scrubbing');
        drag.ghost?.classList.remove('is-docked');
        finishScrub(false);
      }
    });

    const endDrag = (allowCommit) => {
      if (!drag) return;
      const state = drag;
      drag = null;
      try { if (btn.hasPointerCapture?.(state.pointerId)) btn.releasePointerCapture(state.pointerId); } catch {}
      btn.classList.remove('is-drag-origin', 'is-scrubbing');
      box.classList.remove('is-drop-ready');
      if (state.lifted) {
        suppressNextClickBtn = btn;
        setTimeout(() => { if (suppressNextClickBtn === btn) suppressNextClickBtn = null; }, 60);
        if (state.docked && allowCommit) {
          removeGhost(state.ghost, null, true);
          finishScrub(true);
        } else {
          removeGhost(state.ghost, btn.getBoundingClientRect(), false);
          if (scrubbing) finishScrub(false);
        }
      }
    };

    btn.addEventListener('pointerup', (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      endDrag(true);
    });
    btn.addEventListener('pointercancel', (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      endDrag(false);
    });
    btn.addEventListener('lostpointercapture', (event) => {
      if (drag && event.pointerId === drag.pointerId) endDrag(false);
    });

    btn.addEventListener('click', () => {
      if (suppressNextClickBtn === btn) {
        suppressNextClickBtn = null;
        return;
      }
      if (btn.disabled || !isReady()) return;
      onQuickAdd(mins);
    });
  }

  function sync() {
    if (scrubbing) return;
    const cd = getCountdown();
    const info = computeStealthMaxExtraMs(cd);
    const maxSec = Math.max(0, Math.floor(info.maxExtraMs / 1000));
    const curSec = Math.max(0, Math.min(maxSec, Math.round(info.curExtraMs / 1000)));
    const enabled = Boolean(isReady() && info.hasTarget && maxSec >= 1);
    lastMaxSec = maxSec;
    lastDisplayMs = info.displayMs;

    range.disabled = !enabled;
    const targetRatio = enabled ? computeStealthVisualRatio(info) : 0;
    animateToRatio(targetRatio, Math.max(1, maxSec));

    if (extraLabel) {
      extraLabel.textContent = enabled && curSec > 0 ? `当前 +${formatClockMMSS(curSec * 1000)}` : '当前常速';
    }
    if (maxLabel) {
      maxLabel.textContent = enabled ? `上限 +${formatClockMMSS(maxSec * 1000)}` : '上限 --:--';
    }
    if (bubble) bubble.hidden = true;
  }

  return {
    sync,
    isScrubbing: () => scrubbing,
  };
}

export { computeStealthExtraPatch };
