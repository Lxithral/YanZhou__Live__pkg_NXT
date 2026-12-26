/**
 * 全站共享服务端时钟同步（PGM / 局部放大 / 左栏遥测 / OBS 输出端统一校时）。
 * - 收到含 serverNow 的 state 消息时立即做粗校时；
 * - 收到 time:sync 往返响应时按 RTT/2 补偿精校时；
 * - 任意时钟更新后通知已订阅的倒计时渲染器重新对齐整秒跳动相位。
 */
let offsetMs = 0;
let bestRtt = Infinity;
let lastRtt = null;
let hasRttSync = false;
const listeners = new Set();

function notify() {
  for (const fn of listeners) {
    try { fn(offsetMs); } catch {}
  }
}

export function serverNow() {
  return Date.now() + offsetMs;
}

export function clockOffset() {
  return offsetMs;
}

export function clockRtt() {
  return lastRtt;
}

export function onClockSync(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** 从服务端广播的 serverNow 字段做单向粗同步（尚未完成 RTT 精校时或漂移较大时采用）。 */
export function syncFromServerTime(serverTime) {
  if (typeof serverTime !== 'number' || !Number.isFinite(serverTime)) return;
  const estimate = serverTime - Date.now();
  if (!hasRttSync || Math.abs(estimate - offsetMs) > 1500) {
    const changed = Math.abs(estimate - offsetMs) > 25;
    offsetMs = estimate;
    if (changed) notify();
  }
}

/** 从 time:sync 往返响应做 RTT/2 精确校时。 */
export function handleTimeSyncPong(message) {
  const sent = Number(message?.clientSentAt);
  const srv = Number(message?.serverNow);
  if (!Number.isFinite(sent) || !Number.isFinite(srv)) return;
  const received = Date.now();
  const rtt = Math.max(0, received - sent);
  if (rtt > 5000) return;
  lastRtt = Math.round(rtt);
  const estimate = srv - (sent + rtt / 2);
  // 优先采用更低 RTT 的测量，或平滑追踪较小的时钟微漂
  if (!hasRttSync || rtt <= bestRtt + 40 || Math.abs(estimate - offsetMs) > 500) {
    bestRtt = Math.min(bestRtt, rtt);
    const prev = offsetMs;
    offsetMs = !hasRttSync || Math.abs(estimate - offsetMs) > 500
      ? estimate
      : offsetMs * 0.6 + estimate * 0.4;
    hasRttSync = true;
    if (Math.abs(offsetMs - prev) > 15) notify();
  }
}

export function sendTimeSync(send) {
  try {
    send({ type: 'time:sync', clientSentAt: Date.now() });
  } catch {}
}

/** 绑定到 WebSocket 连接生命周期：连上立刻校时 2 次，之后每 30 秒复校一次。 */
export function startClockSync(send) {
  bestRtt = Infinity;
  sendTimeSync(send);
  const quick = setTimeout(() => sendTimeSync(send), 600);
  const periodic = setInterval(() => sendTimeSync(send), 30_000);
  return () => {
    clearTimeout(quick);
    clearInterval(periodic);
  };
}
