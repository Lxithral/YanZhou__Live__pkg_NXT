import { createModuleLayer } from '../core/module-layer.js';

const STYLE_ID = 'yanzhou-ticker-renderer-style';
export const DEFAULT_TICKER_BOX_WIDTH = 1728;
export const MIN_TICKER_BOX_WIDTH = 480;
export const MAX_TICKER_BOX_WIDTH = 1920;
const BAR_WIDTH = DEFAULT_TICKER_BOX_WIDTH;
const BAR_HEIGHT = 56;
const REPEAT_PAUSE_MS = 420;

export function clampTickerBoxWidth(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return DEFAULT_TICKER_BOX_WIDTH;
  return Math.round(Math.min(MAX_TICKER_BOX_WIDTH, Math.max(MIN_TICKER_BOX_WIDTH, numeric)));
}

const STYLES = `
.ticker-board .ticker-shell {
  position: relative;
  display: flex;
  align-items: stretch;
  width: ${BAR_WIDTH}px;
  height: ${BAR_HEIGHT}px;
  border-radius: 10px;
  overflow: hidden;
  background:
    linear-gradient(180deg, rgba(255, 241, 210, 0.12) 0%, rgba(255, 241, 210, 0.02) 46%, rgba(0, 0, 0, 0) 50%),
    linear-gradient(100deg,
      color-mix(in srgb, var(--ticker-accent, #772B2C) 38%, #16090C) 0%,
      rgba(36, 15, 21, 0.94) 24%,
      rgba(22, 13, 18, 0.93) 62%,
      rgba(44, 17, 23, 0.94) 88%,
      color-mix(in srgb, var(--ticker-accent, #772B2C) 44%, #1A0A0E) 100%);
  box-shadow:
    inset 0 0 0 1.5px rgba(238, 204, 138, 0.68),
    inset 0 1px 0 1.5px rgba(255, 242, 208, 0.28),
    inset 0 -10px 18px rgba(10, 2, 4, 0.36),
    0 10px 26px rgba(10, 2, 5, 0.52);
  font-family: 'MiSans', 'Microsoft YaHei', sans-serif;
}
/* 底部鎏金流光细线 */
.ticker-board .ticker-shell::before {
  content: '';
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: 2.5px;
  background: linear-gradient(90deg,
    rgba(246, 221, 162, 0.95) 0%,
    rgba(218, 172, 102, 0.85) 28%,
    rgba(255, 241, 202, 0.96) 54%,
    rgba(212, 161, 94, 0.72) 82%,
    rgba(246, 221, 162, 0.35) 100%);
  z-index: 4;
  pointer-events: none;
}
/* 右端校徽微水印装饰 */
.ticker-board .ticker-shell::after {
  content: '';
  position: absolute;
  right: 12px;
  top: 50%;
  width: 72px;
  height: 72px;
  transform: translateY(-50%);
  background: url('/assets/yanzhou-watermark.png') center / contain no-repeat;
  opacity: 0.1;
  z-index: 0;
  pointer-events: none;
}
/* 左侧斜切红金标签徽章 */
.ticker-board .ticker-tag-wrap {
  position: relative;
  flex: none;
  display: inline-flex;
  align-items: stretch;
  z-index: 3;
  padding-right: 14px;
  margin-right: -4px;
}
.ticker-board .ticker-tag-wrap[hidden] { display: none; }
.ticker-board .ticker-tag {
  position: relative;
  display: inline-flex;
  align-items: center;
  gap: 10px;
  padding: 0 28px 0 20px;
  background:
    linear-gradient(180deg, rgba(255, 236, 198, 0.22) 0%, rgba(255, 236, 198, 0.03) 48%, rgba(0, 0, 0, 0.14) 100%),
    linear-gradient(135deg,
      color-mix(in srgb, var(--ticker-accent, #772B2C) 82%, #D44736) 0%,
      var(--ticker-accent, #772B2C) 52%,
      color-mix(in srgb, var(--ticker-accent, #772B2C) 68%, #2E070D) 100%);
  clip-path: polygon(0 0, 100% 0, calc(100% - 14px) 100%, 0 100%);
  color: #FFF4DA;
  font-size: 16.5px;
  font-weight: 700;
  letter-spacing: 0.16em;
  white-space: nowrap;
  text-shadow: 0 1px 3px rgba(34, 6, 10, 0.72);
  box-shadow: inset 0 1px 0 rgba(255, 240, 204, 0.35);
}
/* 标签内鎏金菱形光点 */
.ticker-board .ticker-tag-gem {
  flex: none;
  width: 8px;
  height: 8px;
  transform: rotate(45deg);
  border-radius: 1.5px;
  background: linear-gradient(135deg, #FFF7DC 0%, #E7BE72 62%, #B8833A 100%);
  box-shadow: 0 0 8px rgba(246, 217, 148, 0.85), 0 0 0 1px rgba(255, 245, 216, 0.45);
}
/* 标签右侧斜切金条分隔与副装饰条 */
.ticker-board .ticker-tag-trim {
  position: absolute;
  top: 0;
  bottom: 0;
  right: 8px;
  width: 18px;
  background: linear-gradient(180deg, #FFF0C8 0%, #DFB468 48%, #9B6E30 100%);
  clip-path: polygon(14px 0, 18px 0, 4px 100%, 0 100%);
  pointer-events: none;
  filter: drop-shadow(0 0 6px rgba(240, 202, 130, 0.45));
}
.ticker-board .ticker-tag-trim-sub {
  position: absolute;
  top: 7px;
  bottom: 7px;
  right: 1px;
  width: 15px;
  background: linear-gradient(180deg, rgba(245, 222, 168, 0.62), rgba(212, 165, 92, 0.2));
  clip-path: polygon(11px 0, 14px 0, 3px 100%, 0 100%);
  pointer-events: none;
}

.ticker-board .ticker-viewport {
  position: relative;
  z-index: 2;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: flex-start;
  overflow: hidden;
  padding: 0 24px;
}
.ticker-board .ticker-viewport.is-scrolling {
  padding: 0;
  -webkit-mask-image: linear-gradient(to right, transparent 0, #000 34px, #000 calc(100% - 34px), transparent 100%);
  mask-image: linear-gradient(to right, transparent 0, #000 34px, #000 calc(100% - 34px), transparent 100%);
}
.ticker-board .ticker-track {
  flex: none;
  display: inline-flex;
  align-items: center;
  white-space: nowrap;
  color: var(--ticker-text, #FAF3E6);
  font-size: 22px;
  font-weight: 560;
  line-height: 1.2;
  letter-spacing: 0.05em;
  text-shadow: 0 1px 4px rgba(10, 2, 5, 0.72), 0 0 14px rgba(244, 214, 150, 0.14);
  will-change: transform;
}
.ticker-board .ticker-copy {
  display: inline-flex;
  align-items: center;
  flex: none;
}
.ticker-board .ticker-sep {
  display: inline-block;
  margin: 0 22px;
  font-size: 13px;
  color: #EBC982;
  text-shadow: 0 0 8px rgba(235, 201, 130, 0.55);
}
.ticker-board .ticker-viewport.is-static { justify-content: flex-start; }
.ticker-board .ticker-shell.is-reveal .ticker-tag-wrap {
  animation: ticker-tag-in 420ms cubic-bezier(.22, 1, .36, 1) both;
}
.ticker-board .ticker-shell.is-reveal .ticker-tag-gem {
  animation: ticker-gem-pulse 640ms ease-out 140ms both;
}
.ticker-board .ticker-viewport.is-static .ticker-track.is-text-swap {
  animation: ticker-text-swap 300ms cubic-bezier(.22, 1, .36, 1) both;
}
@keyframes ticker-tag-in {
  from { opacity: 0; transform: translate3d(-18px, 0, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes ticker-gem-pulse {
  0% { transform: rotate(45deg) scale(.6); box-shadow: 0 0 0 rgba(246, 217, 148, 0); }
  45% { transform: rotate(45deg) scale(1.32); box-shadow: 0 0 14px rgba(255, 228, 152, 0.95); }
  100% { transform: rotate(45deg) scale(1); box-shadow: 0 0 8px rgba(246, 217, 148, 0.85), 0 0 0 1px rgba(255, 245, 216, 0.45); }
}
@keyframes ticker-text-swap {
  from { opacity: 0; transform: translate3d(14px, 0, 0); }
  to { opacity: 1; transform: translate3d(0, 0, 0); }
}
@media (prefers-reduced-motion: reduce) {
  .ticker-board .ticker-shell.is-reveal *,
  .ticker-board .ticker-track.is-text-swap { animation: none !important; }
}
`;

function installStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLES;
  document.head.append(style);
}

function splitTickerLines(raw) {
  return String(raw ?? '')
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function createTickerRenderer(container, { sample = false } = {}) {
  installStyles();
  const layer = createModuleLayer(container, {
    className: 'ticker-board',
    bodyHTML: `<div class="ticker-shell">
      <div class="ticker-tag-wrap">
        <span class="ticker-tag"><span class="ticker-tag-gem" aria-hidden="true"></span><span class="ticker-tag-text"></span></span>
        <span class="ticker-tag-trim" aria-hidden="true"></span>
        <span class="ticker-tag-trim-sub" aria-hidden="true"></span>
      </div>
      <div class="ticker-viewport"><div class="ticker-track"><span class="ticker-copy"></span></div></div>
    </div>`,
  });
  const shell = layer.body.querySelector('.ticker-shell');
  const tagWrap = layer.body.querySelector('.ticker-tag-wrap');
  const tagText = layer.body.querySelector('.ticker-tag-text');
  const viewport = layer.body.querySelector('.ticker-viewport');
  const track = layer.body.querySelector('.ticker-track');
  const copy = layer.body.querySelector('.ticker-copy');

  let animation = null;
  let animKey = '';
  let lastSettings = null;
  let boxWidth = DEFAULT_TICKER_BOX_WIDTH;
  let lastLinesKey = '';
  let lastVisible = false;
  let disposed = false;

  function flashClass(el, cls, ms = 680) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    clearTimeout(el[`_t_${cls}`]);
    el[`_t_${cls}`] = setTimeout(() => el.classList.remove(cls), ms);
  }

  function renderLines(lines) {
    const key = lines.join('\u0000');
    if (key === lastLinesKey) return;
    lastLinesKey = key;
    const nodes = [];
    lines.forEach((line, index) => {
      if (index > 0) {
        const sep = document.createElement('span');
        sep.className = 'ticker-sep';
        sep.setAttribute('aria-hidden', 'true');
        sep.textContent = '◆';
        nodes.push(sep);
      }
      nodes.push(document.createTextNode(line));
    });
    copy.replaceChildren(...nodes);
  }

  function applyBarWidth(settings) {
    boxWidth = clampTickerBoxWidth(settings?.boxWidth);
    if (shell.style.width !== `${boxWidth}px`) shell.style.width = `${boxWidth}px`;
    layer.element.dataset.boxWidth = String(boxWidth);
  }

  function stopScroll() {
    animation?.cancel();
    animation = null;
    animKey = '';
    track.style.transform = '';
    viewport.classList.remove('is-scrolling');
  }

  function syncMotion(linesKey, mode, speed) {
    if (disposed || layer.element.hidden || !linesKey) {
      stopScroll();
      return;
    }
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (mode !== 'scroll' || reduced) {
      stopScroll();
      viewport.classList.add('is-static');
      track.style.fontSize = '';
      if (viewport.clientWidth > 0 && copy.offsetWidth > viewport.clientWidth - 48) {
        const size = Math.max(14, Math.floor(22 * (viewport.clientWidth - 48) / copy.offsetWidth));
        track.style.fontSize = `${size}px`;
      }
      return;
    }
    viewport.classList.remove('is-static');
    track.style.fontSize = '';
    viewport.classList.add('is-scrolling');

    const vpWidth = viewport.clientWidth;
    const textWidth = copy.offsetWidth;
    if (!(vpWidth > 0 && textWidth > 0)) {
      stopScroll();
      return;
    }

    // 单条完整右进左出：从视口最右端外侧进入，完全滑出左端消失并停顿片刻后再从右侧重复
    const rate = Math.max(30, Math.min(240, Number(speed) || 90));
    const key = `${linesKey}|${vpWidth}|${textWidth}|${rate}`;
    if (key === animKey && animation) return;
    animation?.cancel();
    animKey = key;

    const totalDistance = vpWidth + textWidth;
    const moveMs = Math.max(1500, Math.round((totalDistance / rate) * 1000));
    const totalMs = moveMs + REPEAT_PAUSE_MS;
    const moveRatio = moveMs / totalMs;

    animation = track.animate([
      { transform: `translate3d(${vpWidth}px, 0, 0)`, offset: 0 },
      { transform: `translate3d(${-textWidth}px, 0, 0)`, offset: moveRatio },
      { transform: `translate3d(${-textWidth}px, 0, 0)`, offset: 1 },
    ], { duration: totalMs, iterations: Infinity, easing: 'linear' });
  }

  const resync = () => {
    if (disposed || !lastSettings) return;
    const lines = splitTickerLines(lastSettings.text);
    const activeLines = lines.length ? lines : (sample ? ['底部滚动公告将在这里显示'] : []);
    syncMotion(activeLines.join('\u0000'), lastSettings.scrollMode || 'scroll', lastSettings.speed);
  };

  const resizeObserver = typeof ResizeObserver === 'function' ? new ResizeObserver(resync) : null;
  resizeObserver?.observe(viewport);
  document.fonts?.ready.then(resync);

  function getPositionLimits() {
    const scale = Number(lastSettings?.scale) || 1;
    return {
      minX: 0,
      maxX: Math.max(0, Math.floor(1920 - boxWidth * scale)),
      minY: 0,
      maxY: Math.max(0, Math.floor(1080 - BAR_HEIGHT * scale)),
    };
  }

  return {
    element: layer.element,
    body: layer.body,
    getPositionLimits,
    getBounds() {
      const scale = Number(lastSettings?.scale) || 1;
      return { width: boxWidth * scale, height: BAR_HEIGHT * scale };
    },
    update(settings, { constrain = true } = {}) {
      boxWidth = clampTickerBoxWidth(settings.boxWidth);
      const scale = Number(settings.scale) || 1;
      const maxX = Math.max(0, Math.floor(1920 - boxWidth * scale));
      const maxY = Math.max(0, Math.floor(1080 - BAR_HEIGHT * scale));
      const x = constrain ? Math.min(maxX, Math.max(0, Number(settings.x) || 0)) : settings.x;
      const y = constrain ? Math.min(maxY, Math.max(0, Number(settings.y) || 0)) : settings.y;
      lastSettings = { ...settings, boxWidth, x, y };
      const label = String(settings.label ?? '').trim();
      const lines = splitTickerLines(settings.text);
      const activeLines = lines.length ? lines : (sample ? ['底部滚动公告将在这里显示'] : []);
      const plainText = activeLines.join(' · ');
      const visible = Boolean(settings.visible) && activeLines.length > 0;
      const justAppeared = visible && !lastVisible;
      const nextLinesKey = activeLines.join('\u0000');
      const textChanged = visible && nextLinesKey !== lastLinesKey;
      lastVisible = visible;

      tagText.textContent = label;
      tagWrap.hidden = !label;
      renderLines(activeLines);
      layer.element.style.setProperty('--ticker-accent', settings.accentColor || '#772B2C');
      layer.element.style.setProperty('--ticker-text', settings.textColor || '#FAF3E6');
      layer.element.setAttribute('aria-label', [label, plainText].filter(Boolean).join(' · ') || '底部公告条');
      applyBarWidth(lastSettings);
      layer.update({ ...lastSettings, visible });
      // 每次从隐藏重新上屏时，重置滚动起点到最右侧并播放左侧徽章出场光效
      if (justAppeared) {
        stopScroll();
        flashClass(shell, 'is-reveal', 820);
      } else if (textChanged && (settings.scrollMode || 'scroll') === 'static') {
        flashClass(track, 'is-text-swap', 340);
      }
      syncMotion(nextLinesKey, settings.scrollMode || 'scroll', settings.speed);
      requestAnimationFrame(() => {
        if (disposed || !lastSettings) return;
        applyBarWidth(lastSettings);
        resync();
      });
    },
    dispose() {
      disposed = true;
      resizeObserver?.disconnect();
      stopScroll();
    },
  };
}
