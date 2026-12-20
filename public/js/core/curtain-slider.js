export const CURTAIN_STOPS = Object.freeze(['crimson', 'off', 'black']);
export const CURTAIN_GATE_STATES = Object.freeze(['crimson-cd', 'crimson', 'off', 'black']);
export const CURTAIN_DUAL_GATE_STATES = Object.freeze(['crimson-cd', 'off-copy', 'crimson', 'off', 'black']);

// 单岔「└」形 1D 轨道坐标 s ∈ [0, 3]（保留给 OBS 停靠面板与既有测试兼容）：
// s = 0: 计时 (0, 0) | s = 1: 朱红拐角 (0, 1) | s = 2: 关 (1, 1) | s = 3: 黑幕 (2, 1)
const STATE_TO_S = Object.freeze({
  'crimson-cd': 0,
  crimson: 1,
  off: 2,
  black: 3,
});
const S_TO_STATE = Object.freeze(['crimson-cd', 'crimson', 'off', 'black']);

// 双岔机械滑道 2D 坐标（x ∈ [0, 2], y ∈ [0, 1]）：
// - 水平主轨：y = 1, x ∈ [0, 2]（朱红 0,1 ↔ 关 1,1 ↔ 黑幕 2,1）
// - 左竖岔（朱红上方）：x = 0, y ∈ [0, 1]（计时 0,0 ↕ 朱红 0,1）
// - 中竖岔（关上方）：x = 1, y ∈ [0, 1]（文案 1,0 ↕ 关 1,1）
// 两竖岔间存在物理凹谷槽壁，绝不可横向跨槽直跳；黑幕无上岔。
const STATE_TO_XY = Object.freeze({
  'crimson-cd': Object.freeze({ x: 0, y: 0 }),
  'off-copy': Object.freeze({ x: 1, y: 0 }),
  crimson: Object.freeze({ x: 0, y: 1 }),
  off: Object.freeze({ x: 1, y: 1 }),
  black: Object.freeze({ x: 2, y: 1 }),
});

// 1:1 跟手滑轨参数：轻触防抖阈值 + 零滞后中点切档（applyMagneticDetent 保留默认强磁吸指数供兼容单测）
const DRAG_START_PX = 5;
const DETENT_EXP = 2.6;
const COMMIT_HYSTERESIS = 0.5;

function gatePosToSvgPoint(pos) {
  return {
    x: Math.round((35 + pos.x * 72) * 10) / 10,
    y: Math.round((13 + pos.y * 22) * 10) / 10,
  };
}

export function normalizeCurtainMode(mode) {
  return CURTAIN_STOPS.includes(mode) ? mode : 'off';
}

export function curtainToGateState(curtain) {
  const mode = normalizeCurtainMode(curtain?.mode);
  if (mode === 'crimson' && curtain?.showCountdown) return 'crimson-cd';
  return mode;
}

export function gateStateToPatch(gateState) {
  if (gateState === 'crimson-cd') return { mode: 'crimson', showCountdown: true };
  const mode = normalizeCurtainMode(gateState);
  return { mode, showCountdown: false };
}

export function stateToGateXY(state) {
  return STATE_TO_XY[state] || STATE_TO_XY.off;
}

export function railParamToXY(rawS) {
  const s = Math.max(0, Math.min(3, Number.isFinite(rawS) ? rawS : 2));
  if (s <= 1) return { x: 0, y: s };
  return { x: s - 1, y: 1 };
}

export function railParamToState(rawS) {
  const idx = Math.max(0, Math.min(3, Math.round(Number.isFinite(rawS) ? rawS : 2)));
  return S_TO_STATE[idx];
}

/**
 * 强磁吸卡位手感映射：
 * 离开档位时有明显磁铁吸住的阻尼感，越过半格中线后迅速弹入下一档。
 */
export function applyMagneticDetent(rawPos, min = 0, max = 3, exp = DETENT_EXP) {
  const clamped = Math.max(min, Math.min(max, Number.isFinite(rawPos) ? rawPos : min));
  const nearest = Math.round(clamped);
  const delta = clamped - nearest;
  const eased = Math.sign(delta) * (Math.pow(Math.abs(delta) * 2, exp) / 2);
  return Math.max(min, Math.min(max, nearest + eased));
}

export function gateXYToState(pos, { hasOffCopy = false, originState = null } = {}) {
  const x = Number.isFinite(pos?.x) ? pos.x : 1;
  const y = Number.isFinite(pos?.y) ? pos.y : 1;
  const EPS = 1e-3;
  // 在左竖岔（朱红 ↕ 计时）
  if (x <= EPS && y < 1 - EPS) {
    if (originState === 'crimson') return y <= 1 - COMMIT_HYSTERESIS ? 'crimson-cd' : 'crimson';
    if (originState === 'crimson-cd') return y >= COMMIT_HYSTERESIS ? 'crimson' : 'crimson-cd';
    return y < 0.5 ? 'crimson-cd' : 'crimson';
  }
  // 在中竖岔（关 ↕ 文案）
  if (hasOffCopy && Math.abs(x - 1) <= EPS && y < 1 - EPS) {
    if (originState === 'off') return y <= 1 - COMMIT_HYSTERESIS ? 'off-copy' : 'off';
    if (originState === 'off-copy') return y >= COMMIT_HYSTERESIS ? 'off' : 'off-copy';
    return y < 0.5 ? 'off-copy' : 'off';
  }
  // 在水平主轨（朱红 0 ↔ 关 1 ↔ 黑幕 2）
  if (originState === 'crimson' && x < COMMIT_HYSTERESIS) return 'crimson';
  if (originState === 'off') {
    if (x <= 1 - COMMIT_HYSTERESIS) return 'crimson';
    if (x >= 1 + COMMIT_HYSTERESIS) return 'black';
    return 'off';
  }
  if (originState === 'black' && x > 2 - COMMIT_HYSTERESIS) return 'black';
  if (x < 0.5) return 'crimson';
  if (x > 1.5) return 'black';
  return 'off';
}

export function applyDualGateDetent(pos, { hasOffCopy = false } = {}) {
  const x = Number.isFinite(pos?.x) ? pos.x : 1;
  const y = Number.isFinite(pos?.y) ? pos.y : 1;
  const EPS = 1e-4;
  if (x <= EPS && y < 1 - EPS) {
    return { x: 0, y: applyMagneticDetent(y, 0, 1) };
  }
  if (hasOffCopy && Math.abs(x - 1) <= EPS && y < 1 - EPS) {
    return { x: 1, y: applyMagneticDetent(y, 0, 1) };
  }
  return { x: applyMagneticDetent(x, 0, 2), y: 1 };
}

/**
 * 单岔「└」形导槽推进（保留兼容接口）
 */
export function stepAlongLGate(currentS, dx, dy) {
  const pos = railParamToXY(currentS);
  const next = stepAlongDualGate(pos, dx, dy, { hasOffCopy: false });
  if (next.x <= 1e-4 && next.y < 1) return next.y;
  return 1 + next.x;
}

/**
 * 独立双岔机械导槽切线推进（绝不穿墙跳档、绝不横跨凹谷）：
 * - 左竖岔 (x === 0, y < 1)：仅响应 dy（计时 ↕ 朱红），横向晃动顶在左岔槽壁上不动；
 * - 中竖岔 (x === 1, y < 1，仅当启用文案岔)：仅响应 dy（文案 ↕ 关），横向晃动顶在槽壁上不动；
 * - 水平主轨 (y === 1, x ∈ [0, 2])：水平推进朱红 ↔ 关 ↔ 黑幕；
 *   仅在朱红拐角 (x ≈ 0) 向上推可进「计时」，仅在关节点 (x ≈ 1) 明确向上推可进「文案」；
 *   黑幕 (x === 2) 无上岔，向上顶在顶壁不动。
 */
export function stepAlongDualGate(pos, dx, dy, { hasOffCopy = false } = {}) {
  let x = Math.max(0, Math.min(2, Number.isFinite(pos?.x) ? pos.x : 1));
  let y = Math.max(0, Math.min(1, Number.isFinite(pos?.y) ? pos.y : 1));
  const moveX = Number.isFinite(dx) ? dx : 0;
  const moveY = Number.isFinite(dy) ? dy : 0;
  const EPS = 1e-4;

  // 1. 左竖岔内（计时 ↕ 朱红）
  if (x <= EPS && y < 1 - EPS) {
    const nextY = y + moveY;
    if (nextY >= 1) {
      y = 1;
      x = moveX > 0 ? Math.min(2, moveX) : 0;
    } else {
      x = 0;
      y = Math.max(0, nextY);
    }
    return { x, y };
  }

  // 2. 中竖岔内（文案 ↕ 关）
  if (hasOffCopy && Math.abs(x - 1) <= EPS && y < 1 - EPS) {
    const nextY = y + moveY;
    if (nextY >= 1) {
      y = 1;
      x = Math.max(0, Math.min(2, 1 + moveX));
    } else {
      x = 1;
      y = Math.max(0, nextY);
    }
    return { x, y };
  }

  // 3. 水平主轨（y === 1）
  y = 1;
  // 位于朱红拐角，向上意图清晰则拐进左竖岔「计时」
  if (x <= 0.14 && moveY < 0 && Math.abs(moveY) >= Math.abs(moveX) * 0.95) {
    return { x: 0, y: Math.max(0, 1 + moveY) };
  }
  // 位于关节点，向上意图清晰则拐进中竖岔「文案」
  if (hasOffCopy && Math.abs(x - 1) <= 0.14 && moveY < 0 && Math.abs(moveY) >= Math.abs(moveX) * 1.15) {
    return { x: 1, y: Math.max(0, 1 + moveY) };
  }

  const nextX = x + moveX;
  if (nextX <= 0) {
    // 顺着横轨撞到朱红拐角时，若有明显向上分量则顺势拐入左竖岔
    if (moveY < 0 && Math.abs(moveY) >= Math.abs(moveX) * 0.65) {
      return { x: 0, y: Math.max(0, 1 + moveY) };
    }
    return { x: 0, y: 1 };
  }
  return { x: Math.min(2, nextX), y: 1 };
}

/**
 * 1:1 跟手轨道投影：将鼠标实时期望坐标贴合到双岔机械导槽，
 * 做到指哪滑哪、无阻尼滞后、顺滑拐弯，同时保持两竖岔间物理槽壁隔离（绝不横向穿墙）。
 */
export function followDualGateCursor(
  prevPos,
  desiredPos,
  {
    hasOffCopy = false,
    originState = null,
    totalDxPx = 0,
    totalDyPx = 0,
    stepDyPx = 0,
  } = {},
) {
  const px = Math.max(0, Math.min(2, Number.isFinite(prevPos?.x) ? prevPos.x : 1));
  const py = Math.max(0, Math.min(1, Number.isFinite(prevPos?.y) ? prevPos.y : 1));
  const tx = Math.max(0, Math.min(2, Number.isFinite(desiredPos?.x) ? desiredPos.x : px));
  const ty = Math.max(0, Math.min(1, Number.isFinite(desiredPos?.y) ? desiredPos.y : py));
  const EPS = 1e-4;

  // 1. 当前在左竖岔（计时 ↕ 朱红）
  if (px <= EPS && py < 1 - EPS) {
    if (ty >= 0.8) {
      return tx > 0.08 ? { x: tx, y: 1 } : { x: 0, y: ty };
    }
    return { x: 0, y: ty };
  }

  // 2. 当前在中竖岔（文案 ↕ 关）
  if (hasOffCopy && Math.abs(px - 1) <= EPS && py < 1 - EPS) {
    if (ty >= 0.8) {
      return Math.abs(tx - 1) > 0.08 ? { x: tx, y: 1 } : { x: 1, y: ty };
    }
    return { x: 1, y: ty };
  }

  // 3. 当前在水平主轨（朱红 0 ↔ 关 1 ↔ 黑幕 2）
  // 3a. 拐入左竖岔「计时」：从朱红直接上推从第 1px 即跟手进入，或从主轨斜向左上一气呵成拐入
  const upwardFromCrimson = originState === 'crimson'
    && tx <= 0.22
    && ty < 0.98
    && totalDyPx < 0
    && Math.abs(totalDyPx) >= Math.abs(totalDxPx) * 0.85;
  if (upwardFromCrimson || (tx <= 0.28 && ty < 0.68)) {
    return { x: 0, y: ty };
  }

  // 3b. 拐入中竖岔「文案」：从「关」明确上推时零延迟直上，左右水平横滑过「关」时不会被轻微手抖勾住
  if (hasOffCopy && Math.abs(tx - 1) <= 0.26) {
    const upwardFromOff = originState === 'off'
      && ty < 0.98
      && totalDyPx < 0
      && Math.abs(totalDyPx) >= Math.abs(totalDxPx) * 1.05;
    const deliberateHoverCopy = Math.abs(tx - 1) <= 0.22 && ty <= 0.55 && stepDyPx <= 1;
    if (upwardFromOff || deliberateHoverCopy) {
      return { x: 1, y: ty };
    }
  }

  return { x: tx, y: 1 };
}

/**
 * 构造严格沿机械导槽行走的折线路径点，用于点击切换与弹窗关闭回位动画（绝不斜穿槽壁或横越凹谷）。
 */
export function buildGateWaypoints(fromPos, toState) {
  const start = {
    x: Math.max(0, Math.min(2, Number.isFinite(fromPos?.x) ? fromPos.x : 1)),
    y: Math.max(0, Math.min(1, Number.isFinite(fromPos?.y) ? fromPos.y : 1)),
  };
  const end = stateToGateXY(toState);
  const pts = [start];
  const push = (px, py) => {
    const prev = pts[pts.length - 1];
    if (Math.hypot(px - prev.x, py - prev.y) > 1e-4) pts.push({ x: px, y: py });
  };
  const sameCol = Math.abs(start.x - end.x) < 1e-3;
  if (sameCol) {
    push(end.x, end.y);
    return pts;
  }
  // 跨列必先退回水平主轨 y = 1，再沿主轨平移至目标列，再上行至目标竖岔
  if (start.y < 1 - 1e-4) push(start.x, 1);
  push(end.x, 1);
  if (end.y < 1 - 1e-4) push(end.x, end.y);
  return pts;
}

function samplePolyline(pts, t) {
  if (pts.length <= 1) return pts[0] || { x: 1, y: 1 };
  const segLens = [];
  let total = 0;
  for (let i = 1; i < pts.length; i += 1) {
    const len = Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    segLens.push(len);
    total += len;
  }
  if (total <= 1e-5) return pts[pts.length - 1];
  let dist = Math.max(0, Math.min(1, t)) * total;
  for (let i = 0; i < segLens.length; i += 1) {
    if (dist <= segLens[i] || i === segLens.length - 1) {
      const ratio = segLens[i] > 1e-5 ? dist / segLens[i] : 1;
      return {
        x: pts[i].x + (pts[i + 1].x - pts[i].x) * ratio,
        y: pts[i].y + (pts[i + 1].y - pts[i].y) * ratio,
      };
    }
    dist -= segLens[i];
  }
  return pts[pts.length - 1];
}

export function bindCurtainSlider({
  root,
  thumb,
  buttons,
  slideOnly = false,
  onSelect,
  onOpenCopy,
  onCloseCopy,
}) {
  if (!root || !thumb || !buttons?.length) {
    return {
      sync() {},
      setDisabled() {},
      setCopyOpen() {},
      getState() { return 'off'; },
    };
  }

  root.classList.toggle('is-slide-only', Boolean(slideOnly));
  const guideTrace = root.querySelector('.curtain-guide-trace');

  const byState = new Map();
  for (const btn of buttons) {
    const state = btn.dataset.curtainState || btn.dataset.curtainMode || 'off';
    if (Object.hasOwn(STATE_TO_XY, state)) byState.set(state, btn);
  }
  const hasOffCopy = byState.has('off-copy');

  // DawnUI 08·手感「液态导航 Prism Dock」2D 光学放大层（3 列 × 2 行镜像，随透镜反向平移）
  let magLayer = thumb.querySelector('.curtain-lens-mag');
  if (!magLayer) {
    magLayer = document.createElement('span');
    magLayer.className = 'curtain-lens-mag';
    magLayer.setAttribute('aria-hidden', 'true');
    const gridSlots = [
      'crimson-cd', hasOffCopy ? 'off-copy' : null, null,
      'crimson', 'off', 'black',
    ];
    for (const st of gridSlots) {
      const cell = document.createElement('b');
      if (st && byState.has(st)) {
        cell.className = `curtain-lens-cell is-${st}`;
        cell.dataset.lensState = st;
        cell.innerHTML = byState.get(st).innerHTML;
      } else {
        cell.className = 'curtain-lens-cell is-empty';
      }
      magLayer.append(cell);
    }
    thumb.replaceChildren(magLayer);
  }
  const magCells = [...magLayer.querySelectorAll('.curtain-lens-cell[data-lens-state]')];

  let liveState = 'off'; // 真实的服务器直播幕布档位（不含临时 UI 态 off-copy）
  let visualState = 'off'; // 当前滑块呈现的档位（含 off-copy）
  let currentPos = { ...STATE_TO_XY.off };
  let copyOpen = false;
  let disabled = false;
  let drag = null;
  let railAnimFrame = 0;
  let nudgeAnimFrame = 0;
  let guideResetTimer = 0;
  let detentPulseTimer = 0;
  let suppressNextClick = false;
  let suppressClickTimer = 0;

  function armSuppressSyntheticClick() {
    suppressNextClick = true;
    clearTimeout(suppressClickTimer);
    suppressClickTimer = setTimeout(() => {
      suppressClickTimer = 0;
      suppressNextClick = false;
    }, 60);
  }
  function clearSuppressSyntheticClick() {
    suppressNextClick = false;
    clearTimeout(suppressClickTimer);
    suppressClickTimer = 0;
  }

  function stopRailAnim() {
    if (railAnimFrame) {
      cancelAnimationFrame(railAnimFrame);
      railAnimFrame = 0;
      root.classList.remove('is-rail-anim');
    }
  }

  function stopGuideAnim() {
    if (nudgeAnimFrame) {
      cancelAnimationFrame(nudgeAnimFrame);
      nudgeAnimFrame = 0;
    }
    clearTimeout(guideResetTimer);
    guideResetTimer = 0;
    root.classList.remove('is-nudge-anim');
    for (const btn of byState.values()) btn.classList.remove('is-guide-target');
    if (guideTrace) {
      guideTrace.classList.remove('is-animating');
      guideTrace.setAttribute('d', '');
    }
  }

  /**
   * 仅滑动防误触引导动效：
   * 点击任意槽位时不触发切幕，而是让液态玻璃滑块沿机械导槽向目标方向轻微位移并弹性回位，
   * 同步在 SVG 导槽上扫过一道指向目标档位的流光轨迹，并在下方给出极简轻提示。
   */
  function playTapSlideGuide(targetState) {
    stopRailAnim();
    stopGuideAnim();
    const basePos = { ...stateToGateXY(visualState) };
    const sameStop = targetState === visualState;
    const pts = sameStop ? [basePos] : buildGateWaypoints(basePos, targetState);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;

    if (!sameStop) {
      byState.get(targetState)?.classList.add('is-guide-target');
      if (guideTrace && pts.length >= 2) {
        const d = pts
          .map((p, idx) => {
            const sp = gatePosToSvgPoint(p);
            return `${idx === 0 ? 'M' : 'L'} ${sp.x},${sp.y}`;
          })
          .join(' ');
        guideTrace.setAttribute('d', d);
        const totalLen = Math.max(24, Math.ceil(guideTrace.getTotalLength?.() || 96));
        guideTrace.style.setProperty('--trace-len', String(totalLen));
        guideTrace.classList.remove('is-animating');
        void guideTrace.getBoundingClientRect();
        guideTrace.classList.add('is-animating');
      }
    } else if (guideTrace) {
      const fallbackPath = visualState === 'crimson-cd'
        ? 'M 35,13 L 35,35'
        : visualState === 'off-copy'
          ? 'M 107,13 L 107,35'
          : visualState === 'crimson'
            ? 'M 35,35 L 107,35'
            : visualState === 'black'
              ? 'M 179,35 L 107,35'
              : 'M 35,35 L 179,35';
      guideTrace.setAttribute('d', fallbackPath);
      const totalLen = Math.max(24, Math.ceil(guideTrace.getTotalLength?.() || 96));
      guideTrace.style.setProperty('--trace-len', String(totalLen));
      guideTrace.classList.remove('is-animating');
      void guideTrace.getBoundingClientRect();
      guideTrace.classList.add('is-animating');
    }

    if (!reduced) {
      root.classList.add('is-nudge-anim');
      let dirX = 0;
      let dirY = 0;
      if (!sameStop && pts.length >= 2) {
        const dx = pts[1].x - pts[0].x;
        const dy = pts[1].y - pts[0].y;
        const len = Math.hypot(dx, dy) || 1;
        dirX = dx / len;
        dirY = dy / len;
      } else if (visualState === 'crimson-cd' || visualState === 'off-copy') {
        dirY = 1;
      } else if (visualState === 'crimson') {
        dirX = 1;
      } else {
        dirX = -1;
      }

      const ampX = sameStop ? 0.12 : 0.17;
      const ampY = sameStop ? 0.18 : 0.26;
      const duration = sameStop ? 400 : 460;
      const startAt = performance.now();

      const tick = (now) => {
        const t = Math.min(1, (now - startAt) / duration);
        let factor = 0;
        if (sameStop && visualState === 'off') {
          factor = Math.sin(t * Math.PI * 2) * (1 - t) * 0.9;
        } else if (t < 0.34) {
          const u = t / 0.34;
          factor = 1 - Math.pow(1 - u, 3);
        } else if (t < 0.46) {
          factor = 1;
        } else {
          const u = (t - 0.46) / 0.54;
          factor = Math.cos(u * Math.PI * 0.5) * (1 - u * 0.15);
        }
        const nudged = stepAlongDualGate(basePos, dirX * ampX * factor, dirY * ampY * factor, { hasOffCopy });
        currentPos = nudged;
        applyVisualPos(nudged, visualState, { dragging: false, held: false });
        if (t < 1) {
          nudgeAnimFrame = requestAnimationFrame(tick);
        } else {
          nudgeAnimFrame = 0;
          root.classList.remove('is-nudge-anim');
          currentPos = { ...basePos };
          applyVisualPos(basePos, visualState, { dragging: false, held: false });
        }
      };
      nudgeAnimFrame = requestAnimationFrame(tick);
    }

    guideResetTimer = setTimeout(() => {
      guideResetTimer = 0;
      for (const btn of byState.values()) btn.classList.remove('is-guide-target');
      guideTrace?.classList.remove('is-animating');
    }, 660);
  }

  function triggerDetentPulse() {
    clearTimeout(detentPulseTimer);
    thumb.classList.remove('is-detent-click');
    void thumb.offsetWidth;
    thumb.classList.add('is-detent-click');
    detentPulseTimer = setTimeout(() => {
      detentPulseTimer = 0;
      thumb.classList.remove('is-detent-click');
    }, 180);
  }

  function applyVisualPos(pos, previewState, { dragging = false, held = false } = {}) {
    const st = Object.hasOwn(STATE_TO_XY, previewState) ? previewState : gateXYToState(pos, { hasOffCopy });
    const mode = st === 'crimson-cd' ? 'crimson' : (st === 'off-copy' ? 'off' : st);
    const x = Math.max(0, Math.min(2, Number.isFinite(pos?.x) ? pos.x : 1));
    const y = Math.max(0, Math.min(1, Number.isFinite(pos?.y) ? pos.y : 1));

    root.style.setProperty('--curtain-x', String(x));
    root.style.setProperty('--curtain-y', String(y));
    root.dataset.state = st;
    root.dataset.mode = mode;
    root.dataset.countdown = String(st === 'crimson-cd');
    root.dataset.copyOpen = String(st === 'off-copy');
    root.dataset.dragging = String(dragging);
    root.classList.toggle('is-dragging', dragging);
    root.classList.toggle('is-held', held);

    for (const [btnState, btn] of byState) {
      const active = btnState === st;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-checked', String(active));
      btn.tabIndex = active ? 0 : -1;
      const bPos = stateToGateXY(btnState);
      const dist = Math.hypot(x - bPos.x, y - bPos.y);
      const proximity = Math.max(0, 1 - dist);
      btn.style.setProperty('--stop-scale', (1 + (held ? 0.08 : 0.035) * proximity).toFixed(4));
    }
    for (const cell of magCells) {
      cell.classList.toggle('is-active', cell.dataset.lensState === st);
    }
  }

  function animateAlongGate(fromPos, toState, { forceRailAnim = false } = {}) {
    stopRailAnim();
    const targetXY = stateToGateXY(toState);
    const pts = buildGateWaypoints(fromPos, toState);
    const totalDist = pts.reduce((acc, p, i) => (
      i === 0 ? 0 : acc + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y)
    ), 0);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (reduced || totalDist < 1e-3) {
      currentPos = { ...targetXY };
      applyVisualPos(targetXY, toState, { dragging: false, held: false });
      return;
    }
    // 只有跨拐角或显式要求轨道滑行动画（如文案弹窗关闭回位）时使用 rAF 严格沿轨插值；
    // 单直段切换则交给 CSS 弹簧，或同样沿轨平滑走完
    if (pts.length <= 2 && !forceRailAnim) {
      currentPos = { ...targetXY };
      applyVisualPos(targetXY, toState, { dragging: false, held: false });
      return;
    }
    root.classList.add('is-rail-anim');
    const duration = Math.min(420, Math.round(210 + totalDist * 95));
    const startAt = performance.now();
    const easeOutQuart = (t) => 1 - Math.pow(1 - t, 4);
    const step = (now) => {
      const t = Math.min(1, (now - startAt) / duration);
      const pos = samplePolyline(pts, easeOutQuart(t));
      currentPos = pos;
      applyVisualPos(pos, t < 0.84 ? gateXYToState(pos, { hasOffCopy }) : toState, { dragging: false, held: false });
      if (t < 1) {
        railAnimFrame = requestAnimationFrame(step);
      } else {
        railAnimFrame = 0;
        root.classList.remove('is-rail-anim');
        currentPos = { ...targetXY };
        applyVisualPos(targetXY, toState, { dragging: false, held: false });
        triggerDetentPulse();
      }
    };
    railAnimFrame = requestAnimationFrame(step);
  }

  function sync(curtainOrState, { immediate = false } = {}) {
    const nextLive = typeof curtainOrState === 'string'
      ? (Object.hasOwn(STATE_TO_S, curtainOrState) ? curtainOrState : 'off')
      : curtainToGateState(curtainOrState);
    liveState = nextLive;
    // 文案弹窗开启期间，滑块保持在「文案」上岔，不被服务端定时刷新强行拽回
    if (copyOpen && hasOffCopy) return;
    // 点击引导轻移期间，若服务端广播仍是当前档位则不打断引导回弹动画
    if (nudgeAnimFrame && !immediate && nextLive === visualState) return;
    if (nextLive !== visualState) stopGuideAnim();
    const prevPos = { ...currentPos };
    visualState = nextLive;
    if (drag?.brokenOut) return;
    if (immediate) {
      stopRailAnim();
      currentPos = { ...stateToGateXY(nextLive) };
      root.classList.add('is-no-anim');
      applyVisualPos(currentPos, nextLive, { dragging: false, held: Boolean(drag) });
      void thumb.offsetWidth;
      root.classList.remove('is-no-anim');
      return;
    }
    animateAlongGate(prevPos, nextLive);
  }

  function setCopyOpen(open, { animate = true } = {}) {
    if (!hasOffCopy) return;
    const next = Boolean(open);
    if (next === copyOpen && (next ? visualState === 'off-copy' : visualState === liveState)) return;
    copyOpen = next;
    const prevPos = { ...currentPos };
    if (copyOpen) {
      visualState = 'off-copy';
      if (animate) {
        animateAlongGate(prevPos, 'off-copy', { forceRailAnim: true });
      } else {
        stopRailAnim();
        currentPos = { ...STATE_TO_XY['off-copy'] };
        applyVisualPos(currentPos, 'off-copy', { dragging: false, held: false });
      }
    } else {
      visualState = liveState;
      if (animate) {
        animateAlongGate(prevPos, liveState, { forceRailAnim: true });
      } else {
        stopRailAnim();
        currentPos = { ...stateToGateXY(liveState) };
        applyVisualPos(currentPos, liveState, { dragging: false, held: false });
      }
    }
  }

  function setDisabled(nextDisabled) {
    disabled = Boolean(nextDisabled);
    root.classList.toggle('is-disabled', disabled);
    root.setAttribute('aria-disabled', String(disabled));
    for (const btn of byState.values()) btn.disabled = disabled;
    if (disabled && drag) cancelDrag();
  }

  function commitState(nextState, { fromDrag = false } = {}) {
    const next = Object.hasOwn(STATE_TO_XY, nextState) ? nextState : 'off';
    const prevPos = { ...currentPos };

    if (next === 'off-copy' && hasOffCopy) {
      const wasOpen = copyOpen;
      copyOpen = true;
      visualState = 'off-copy';
      if (fromDrag) {
        stopRailAnim();
        currentPos = { ...STATE_TO_XY['off-copy'] };
        applyVisualPos(currentPos, 'off-copy', { dragging: false, held: false });
        triggerDetentPulse();
      } else {
        animateAlongGate(prevPos, 'off-copy', { forceRailAnim: true });
      }
      if (!wasOpen) onOpenCopy?.();
      return;
    }

    const wasCopyOpen = copyOpen;
    if (wasCopyOpen) copyOpen = false;
    const changed = next !== liveState;
    liveState = next;
    visualState = next;
    if (fromDrag) {
      stopRailAnim();
      currentPos = { ...stateToGateXY(next) };
      applyVisualPos(currentPos, next, { dragging: false, held: false });
      if (changed || wasCopyOpen) triggerDetentPulse();
    } else {
      animateAlongGate(prevPos, next, { forceRailAnim: wasCopyOpen });
    }
    if (wasCopyOpen) onCloseCopy?.();
    if (changed) onSelect?.(gateStateToPatch(next), next);
  }

  function cancelDrag() {
    if (!drag) return;
    const prev = drag;
    drag = null;
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
    if (prev.captured) {
      try { root.releasePointerCapture(prev.pointerId); } catch {}
    }
    currentPos = { ...stateToGateXY(visualState) };
    applyVisualPos(currentPos, visualState, { dragging: false, held: false });
  }

  function measureGateGeometry() {
    const crimsonRect = byState.get('crimson')?.getBoundingClientRect();
    const offRect = byState.get('off')?.getBoundingClientRect();
    const cdRect = byState.get('crimson-cd')?.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    const pad = 3;
    const fallbackColStep = Math.max(1, (rootRect.width - pad * 2) / 3);
    const fallbackRowStep = Math.max(1, (rootRect.height - pad * 2) / 2);

    const baseX = crimsonRect
      ? crimsonRect.left + crimsonRect.width / 2
      : rootRect.left + pad + fallbackColStep / 2;
    const colStep = crimsonRect && offRect
      ? Math.max(1, (offRect.left + offRect.width / 2) - baseX)
      : fallbackColStep;
    const baseY = cdRect
      ? cdRect.top + cdRect.height / 2
      : rootRect.top + pad + fallbackRowStep / 2;
    const rowStep = cdRect && crimsonRect
      ? Math.max(1, (crimsonRect.top + crimsonRect.height / 2) - baseY)
      : fallbackRowStep;

    return { baseX, baseY, colStep, rowStep };
  }

  function onPointerMove(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const totalDx = event.clientX - drag.startX;
    const totalDy = event.clientY - drag.startY;
    const distPx = Math.hypot(totalDx, totalDy);

    // 轻触防抖死区（仅 5px）：区分轻点与真滑动，突破即刻进入 1:1 跟手追踪，不吞掉任何行程
    if (!drag.brokenOut) {
      if (distPx < DRAG_START_PX) return;
      drag.brokenOut = true;
      drag.movedEnoughToSuppressClick = true;
      stopRailAnim();
      try {
        root.setPointerCapture(event.pointerId);
        drag.captured = true;
      } catch {}
    }

    const stepDyPx = event.clientY - drag.lastY;
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;

    // 1:1 像素映射：以按下时的抓点偏移为基准，滑块中心严格贴合鼠标指针沿导槽实时移动
    const desiredPos = {
      x: (event.clientX - drag.grabOffsetX - drag.baseX) / drag.colStep,
      y: (event.clientY - drag.grabOffsetY - drag.baseY) / drag.rowStep,
    };
    const nextPos = followDualGateCursor(drag.rawPos, desiredPos, {
      hasOffCopy,
      originState: drag.originState,
      totalDxPx: totalDx,
      totalDyPx: totalDy,
      stepDyPx,
    });
    drag.rawPos = nextPos;
    const nextTarget = gateXYToState(nextPos, { hasOffCopy, originState: drag.originState });
    if (nextTarget !== drag.targetState) {
      drag.targetState = nextTarget;
      triggerDetentPulse();
    }
    currentPos = nextPos;
    applyVisualPos(nextPos, nextTarget, { dragging: true, held: true });
  }

  function onPointerUp(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const state = drag;
    drag = null;
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
    if (state.captured) {
      try { root.releasePointerCapture(state.pointerId); } catch {}
    }
    if (!state.brokenOut) {
      currentPos = { ...stateToGateXY(visualState) };
      applyVisualPos(currentPos, visualState, { dragging: false, held: false });
      if (slideOnly) {
        armSuppressSyntheticClick();
        playTapSlideGuide(visualState);
      }
      return;
    }
    armSuppressSyntheticClick();
    stopGuideAnim();
    commitState(state.targetState, { fromDrag: true });
  }

  function onPointerCancel(event) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    cancelDrag();
  }

  root.addEventListener('pointerdown', (event) => {
    clearSuppressSyntheticClick();
    if (disabled || event.button !== 0) return;
    const downBtn = event.target.closest?.('[data-curtain-state], [data-curtain-mode]');
    let downState = downBtn?.dataset.curtainState || downBtn?.dataset.curtainMode;
    // 若点在当前激活滑块边缘的 6px 容错带上，同样允许直接抓起滑动，手感更顺手
    if (!downState) {
      const activeRect = byState.get(visualState)?.getBoundingClientRect();
      if (
        activeRect
        && event.clientX >= activeRect.left - 6
        && event.clientX <= activeRect.right + 6
        && event.clientY >= activeRect.top - 6
        && event.clientY <= activeRect.bottom + 6
      ) {
        downState = visualState;
      }
    }
    if (downState !== visualState) return;
    stopGuideAnim();
    const geom = measureGateGeometry();
    const startPos = { ...stateToGateXY(visualState) };
    const startCenterX = geom.baseX + startPos.x * geom.colStep;
    const startCenterY = geom.baseY + startPos.y * geom.rowStep;
    drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      lastX: event.clientX,
      lastY: event.clientY,
      grabOffsetX: event.clientX - startCenterX,
      grabOffsetY: event.clientY - startCenterY,
      baseX: geom.baseX,
      baseY: geom.baseY,
      colStep: geom.colStep,
      rowStep: geom.rowStep,
      startPos,
      rawPos: { ...startPos },
      originState: visualState,
      targetState: visualState,
      brokenOut: false,
      movedEnoughToSuppressClick: false,
      captured: false,
    };
    applyVisualPos(startPos, visualState, { dragging: false, held: true });
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerCancel);
  });

  for (const [btnState, btn] of byState) {
    btn.addEventListener('click', () => {
      if (disabled) return;
      if (suppressNextClick) {
        clearSuppressSyntheticClick();
        return;
      }
      if (slideOnly) {
        playTapSlideGuide(btnState);
        return;
      }
      if (btnState === 'off-copy' && copyOpen) {
        // 再次点击「文案」关闭弹窗并平滑回位
        setCopyOpen(false, { animate: true });
        onCloseCopy?.();
        return;
      }
      commitState(btnState, { fromDrag: false });
    });
    btn.addEventListener('keydown', (event) => {
      if (disabled) return;
      let nextState = null;
      if (event.key === 'ArrowLeft') {
        if (visualState === 'black') nextState = 'off';
        else if (visualState === 'off') nextState = 'crimson';
      } else if (event.key === 'ArrowRight') {
        if (visualState === 'crimson-cd' || visualState === 'crimson') nextState = 'off';
        else if (visualState === 'off') nextState = 'black';
      } else if (event.key === 'ArrowUp') {
        if (visualState === 'crimson') nextState = 'crimson-cd';
        else if (visualState === 'off' && hasOffCopy) nextState = 'off-copy';
      } else if (event.key === 'ArrowDown') {
        if (visualState === 'crimson-cd') nextState = 'crimson';
        else if (visualState === 'off-copy') nextState = liveState;
      } else if (event.key === 'Home') {
        nextState = 'crimson-cd';
      } else if (event.key === 'End') {
        nextState = 'black';
      }
      if (!nextState) return;
      event.preventDefault();
      commitState(nextState, { fromDrag: false });
      byState.get(nextState)?.focus();
    });
  }

  sync('off', { immediate: true });

  return {
    sync,
    setDisabled,
    setCopyOpen,
    getState() { return visualState; },
    getLiveState() { return liveState; },
  };
}
