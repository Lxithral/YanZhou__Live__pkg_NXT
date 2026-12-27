import { createModuleLayer } from '../core/module-layer.js';
import { onClockSync, serverNow } from '../core/server-clock.js';

const STYLE_ID = 'yanzhou-countdown-renderer-style';

// 人眼自然防穿帮缓流下限：0.55×（约每 1.82 秒跳 1 秒），避免低剩时强拖显得卡死
export const MIN_STEALTH_PACE = 0.55;
export const MAX_STEALTH_PACE = 1;

const STYLES = `
.countdown-board .countdown-stack { display: grid; justify-items: center; row-gap: 10px; color: var(--countdown-color, #F4F0E8); }
.countdown-board .countdown-label { font-size: 32px; font-weight: 580; letter-spacing: .2em; padding-left: .2em; opacity: .86; white-space: nowrap; text-shadow: 0 2px 12px rgba(0,0,0,.5); }
.countdown-board .countdown-label[hidden] { display: none; }
.countdown-board .countdown-value { display: flex; align-items: baseline; font-size: 92px; font-weight: 620; line-height: 1; font-variant-numeric: tabular-nums; text-shadow: 0 4px 18px rgba(0,0,0,.54); }
.countdown-board .countdown-number { min-width: 1.32em; text-align: center; }
.countdown-board .countdown-unit { font-size: 30px; font-weight: 560; letter-spacing: .06em; opacity: .8; margin: 0 .32em 0 .08em; }
.countdown-board .countdown-unit:last-child { margin-right: 0; }
`;

function installStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLES;
  document.head.append(style);
}

const pad = (value) => String(value).padStart(2, '0');

export function formatLocalDateTime(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export function formatClockMMSS(ms) {
  const totalSeconds = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
  return `${pad(Math.floor(totalSeconds / 60))}:${pad(totalSeconds % 60)}`;
}

/** 支持 datetime-local（2026-11-27T19:30）、纯日期（2027-01-01，按本地零点算）和只写钟点（19:30 / 19:30:00，按服务端当日算）。 */
export function parseCountdownTarget(value, nowMs = serverNow()) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const clock = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/u.exec(text);
  if (clock) {
    const h = Number(clock[1]);
    const m = Number(clock[2]);
    const s = Number(clock[3] ?? 0);
    if (h > 23 || m > 59 || s > 59) return null;
    const now = new Date(nowMs);
    return new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, m, s);
  }
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(text);
  if (dateOnly) {
    const year = Number(dateOnly[1]);
    const month = Number(dateOnly[2]);
    const day = Number(dateOnly[3]);
    const d = new Date(year, month - 1, day, 0, 0, 0);
    if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
    return d;
  }
  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function isValidStretch(stretch) {
  return Boolean(
    stretch &&
    typeof stretch === 'object' &&
    Number.isFinite(stretch.anchorAt) &&
    Number.isFinite(stretch.anchorDisplayMs) &&
    Number.isFinite(stretch.realEndAt) &&
    Number.isFinite(stretch.pace) &&
    stretch.pace >= MIN_STEALTH_PACE &&
    stretch.pace <= MAX_STEALTH_PACE &&
    stretch.anchorDisplayMs >= 0
  );
}

/**
 * 确定性计算当前倒计时显示剩余、真实剩余与当前流速（全端共享，毫秒级严格同步）。
 */
export function computeCountdownState(module, nowMs = serverNow()) {
  const targetDate = parseCountdownTarget(module?.target, nowMs);
  if (isValidStretch(module?.stretch)) {
    const { anchorAt, anchorDisplayMs, realEndAt, pace } = module.stretch;
    const elapsed = Math.max(0, nowMs - anchorAt);
    const displayMs = Math.max(0, anchorDisplayMs - elapsed * pace);
    const realMs = Math.max(0, realEndAt - nowMs);
    return {
      hasTarget: true,
      displayMs,
      realMs,
      pace,
      isStretched: displayMs > 0 && pace < 0.999,
      finished: displayMs <= 0,
    };
  }
  if (!targetDate) {
    return { hasTarget: false, displayMs: 0, realMs: 0, pace: 1, isStretched: false, finished: false };
  }
  const remMs = Math.max(0, targetDate.getTime() - nowMs);
  return {
    hasTarget: true,
    displayMs: remMs,
    realMs: remMs,
    pace: 1,
    isStretched: false,
    finished: remMs <= 0,
  };
}

/**
 * 暗延 +N 分钟：保持屏幕上当前显示的剩余时间零回跳，通过温和放慢流速摊薄延长时间。
 * 流速受 MIN_STEALTH_PACE (0.55×) 防穿帮下限保护，不会卡死。
 */
export function computeStealthDelayPatch(module, addMinutes, nowMs = serverNow()) {
  const mins = Number(addMinutes);
  if (!Number.isFinite(mins) || mins <= 0) return { ok: false, reason: '无效延时分钟数' };
  const cur = computeCountdownState(module, nowMs);
  if (!cur.hasTarget || cur.displayMs <= 1000) {
    return { ok: false, reason: '请先设置有效的未来目标时间后再暗延' };
  }
  const addMs = Math.round(mins * 60_000);
  const desiredRealMs = cur.realMs + addMs;
  const rawPace = cur.displayMs / desiredRealMs;
  const pace = Math.max(MIN_STEALTH_PACE, Math.min(MAX_STEALTH_PACE, rawPace));
  const clamped = rawPace < MIN_STEALTH_PACE - 1e-6;
  const actualRealMs = Math.round(cur.displayMs / pace);
  const gainedMs = Math.max(0, actualRealMs - cur.realMs);
  const stretch = {
    anchorAt: Math.round(nowMs),
    anchorDisplayMs: Math.round(cur.displayMs),
    realEndAt: Math.round(nowMs + actualRealMs),
    pace: Number(pace.toFixed(4)),
  };
  return {
    ok: true,
    patch: { stretch },
    clamped,
    pace: stretch.pace,
    displayMs: cur.displayMs,
    realMs: actualRealMs,
    gainedMs,
  };
}

/**
 * 计算当前倒计时按 0.55× 防穿帮下限最多还能自然多拖的毫秒数，以及当前已多拖的毫秒数。
 */
export function computeStealthMaxExtraMs(module, nowMs = serverNow()) {
  const cur = computeCountdownState(module, nowMs);
  if (!cur.hasTarget || cur.displayMs <= 1000) {
    return {
      hasTarget: cur.hasTarget,
      displayMs: cur.displayMs,
      realMs: cur.realMs,
      curExtraMs: 0,
      maxExtraMs: 0,
      pace: cur.pace,
      isStretched: cur.isStretched,
    };
  }
  const maxExtraMs = Math.max(0, Math.round(cur.displayMs * (1 / MIN_STEALTH_PACE - 1)));
  const curExtraMs = Math.max(0, Math.min(maxExtraMs, Math.round(cur.realMs - cur.displayMs)));
  return {
    hasTarget: true,
    displayMs: cur.displayMs,
    realMs: cur.realMs,
    curExtraMs,
    maxExtraMs,
    pace: cur.pace,
    isStretched: cur.isStretched,
  };
}

/**
 * 按滑块/横拖指定的「总额外多拖秒数」计算暗延补丁（0 秒自动平滑恢复常速，数字零跳变）。
 */
export function computeStealthExtraPatch(module, extraSeconds, nowMs = serverNow()) {
  const sec = Number(extraSeconds);
  if (!Number.isFinite(sec) || sec < 0) return { ok: false, reason: '无效暗延秒数' };
  const cur = computeCountdownState(module, nowMs);
  if (!cur.hasTarget || cur.displayMs <= 1000) {
    return { ok: false, reason: '请先设置有效的未来目标时间后再暗延' };
  }
  if (sec < 1) {
    const resumed = computeResumeNormalPatch(module, nowMs);
    return resumed.ok ? { ...resumed, resumed: true, clamped: false, pace: 1, realMs: cur.displayMs, extraMs: 0 } : { ok: false, reason: '当前无需恢复' };
  }
  const desiredExtraMs = Math.round(sec * 1000);
  const desiredRealMs = cur.displayMs + desiredExtraMs;
  const rawPace = cur.displayMs / desiredRealMs;
  const pace = Math.max(MIN_STEALTH_PACE, Math.min(MAX_STEALTH_PACE, rawPace));
  const clamped = rawPace < MIN_STEALTH_PACE - 1e-6;
  const actualRealMs = Math.round(cur.displayMs / pace);
  const actualExtraMs = Math.max(0, actualRealMs - Math.round(cur.displayMs));
  const stretch = {
    anchorAt: Math.round(nowMs),
    anchorDisplayMs: Math.round(cur.displayMs),
    realEndAt: Math.round(nowMs + actualRealMs),
    pace: Number(pace.toFixed(4)),
  };
  return {
    ok: true,
    resumed: false,
    patch: { stretch },
    clamped,
    pace: stretch.pace,
    displayMs: cur.displayMs,
    realMs: actualRealMs,
    extraMs: actualExtraMs,
  };
}

/**
 * 一键恢复常速：从当前屏幕显示的剩余秒数平滑接管回 1.0×，数字绝不跳变。
 */
export function computeResumeNormalPatch(module, nowMs = serverNow()) {
  const cur = computeCountdownState(module, nowMs);
  if (!cur.hasTarget) return { ok: false };
  const displayedSeconds = Math.max(0, Math.ceil(cur.displayMs / 1000));
  const targetMs = (Math.floor(nowMs / 1000) + displayedSeconds) * 1000;
  const nextTarget = formatLocalDateTime(targetMs);
  return {
    ok: true,
    patch: { target: nextTarget, stretch: null },
    displayMs: cur.displayMs,
  };
}

export function createCountdownRenderer(container) {
  installStyles();
  const layer = createModuleLayer(container, {
    className: 'countdown-board',
    bodyHTML: `<div class="countdown-stack">
      <div class="countdown-label" hidden></div>
      <div class="countdown-value" role="timer">
        <span class="countdown-number" data-part="minutes">--</span><span class="countdown-unit">分</span><span class="countdown-number" data-part="seconds">--</span><span class="countdown-unit">秒</span>
      </div>
    </div>`,
  });
  const label = layer.body.querySelector('.countdown-label');
  const minutesEl = layer.body.querySelector('[data-part="minutes"]');
  const secondsEl = layer.body.querySelector('[data-part="seconds"]');
  let module = null;
  let disposed = false;
  let timer = 0;

  function scheduleNext(displayMs, pace) {
    clearTimeout(timer);
    timer = 0;
    if (disposed || displayMs <= 0) return;
    // 对齐整秒翻页边界（按当前流速换算真实等待毫秒），让 PGM、局部放大、遥测和 OBS 同毫秒切秒
    const nextDisplayFlip = (displayMs % 1000) || 1000;
    const realWait = Math.ceil(nextDisplayFlip / Math.max(MIN_STEALTH_PACE, pace || 1));
    timer = setTimeout(tick, Math.min(2400, realWait + 15));
  }

  function tick() {
    clearTimeout(timer);
    timer = 0;
    if (disposed || !module) return;
    let minutes = '--';
    let seconds = '--';
    const state = computeCountdownState(module);
    if (state.hasTarget) {
      const totalSeconds = Math.max(0, Math.ceil(state.displayMs / 1000));
      minutes = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
      seconds = pad(totalSeconds % 60);
    }
    if (minutesEl.textContent !== minutes) minutesEl.textContent = minutes;
    if (secondsEl.textContent !== seconds) secondsEl.textContent = seconds;
    if (module.visible && state.hasTarget) scheduleNext(state.displayMs, state.pace);
  }

  const offSync = onClockSync(() => {
    if (module?.visible) tick();
  });
  const onVisible = () => { if (!document.hidden && module?.visible) tick(); };
  document.addEventListener('visibilitychange', onVisible);
  document.fonts?.ready.then(tick);

  return {
    element: layer.element,
    body: layer.body,
    update(settings) {
      module = settings;
      layer.update(settings);
      layer.element.style.setProperty('--countdown-color', settings.textColor || '#F4F0E8');
      const text = String(settings.label ?? '').trim();
      label.textContent = text;
      label.hidden = !text;
      tick();
    },
    getBounds: () => layer.getBounds(),
    dispose() {
      disposed = true;
      clearTimeout(timer);
      offSync();
      document.removeEventListener('visibilitychange', onVisible);
    },
  };
}
