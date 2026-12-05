import { createModuleLayer } from '../core/module-layer.js';
import { markLimitedWidth } from './corner-limit.js';

const STYLE_ID = 'yanzhou-ticker-renderer-style';
const BAR_WIDTH = 1728;
const BAR_HEIGHT = 52;
const COPY_GAP = 72;

const STYLES = `
.ticker-board .ticker-shell {
  display: flex;
  align-items: stretch;
  width: ${BAR_WIDTH}px;
  height: ${BAR_HEIGHT}px;
  border-radius: 6px;
  overflow: hidden;
  background: linear-gradient(180deg, rgba(28, 16, 18, 0.9), rgba(18, 11, 13, 0.92));
  box-shadow: inset 0 1px 0 rgba(245, 226, 188, 0.36), inset 0 -1px 0 rgba(212, 171, 120, 0.28), 0 8px 20px rgba(0, 0, 0, 0.42);
  font-family: 'MiSans', 'Microsoft YaHei', sans-serif;
}
.ticker-board .ticker-tag {
  flex: none;
  display: inline-flex;
  align-items: center;
  padding: 0 18px;
  background: var(--ticker-accent, #772B2C);
  color: #F6E6C6;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: 0.14em;
  white-space: nowrap;
  border-right: 1px solid rgba(245, 226, 188, 0.38);
}
.ticker-board .ticker-tag[hidden] { display: none; }
.ticker-board .ticker-viewport {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  overflow: hidden;
  padding: 0 24px;
}
.ticker-board .ticker-viewport.is-scrolling {
  padding: 0;
  -webkit-mask-image: linear-gradient(to right, transparent 0, #000 32px, #000 calc(100% - 32px), transparent 100%);
  mask-image: linear-gradient(to right, transparent 0, #000 32px, #000 calc(100% - 32px), transparent 100%);
}
.ticker-board .ticker-track {
  display: inline-flex;
  align-items: center;
  white-space: nowrap;
  color: var(--ticker-text, #F4F0E8);
  font-size: 22px;
  font-weight: 550;
  line-height: 1.2;
  letter-spacing: 0.04em;
  text-shadow: 0 1px 4px rgba(0, 0, 0, 0.48);
  will-change: transform;
}
.ticker-board .ticker-copy { display: inline-block; flex: none; }
.ticker-board .ticker-copy + .ticker-copy { display: none; }
.ticker-board .ticker-viewport.is-scrolling .ticker-copy { padding-right: ${COPY_GAP}px; }
.ticker-board .ticker-viewport.is-scrolling .ticker-copy + .ticker-copy { display: inline-block; }
.ticker-board .ticker-viewport.is-static { justify-content: flex-start; }
`;

function installStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLES;
  document.head.append(style);
}

function normalizeTickerText(raw) {
  return String(raw ?? '')
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .join('　·　');
}

export function createTickerRenderer(container, { sample = false } = {}) {
  installStyles();
  const layer = createModuleLayer(container, {
    className: 'ticker-board',
    bodyHTML: `<div class="ticker-shell">
      <span class="ticker-tag"></span>
      <div class="ticker-viewport"><div class="ticker-track"><span class="ticker-copy"></span><span class="ticker-copy" aria-hidden="true"></span></div></div>
    </div>`,
  });
  const shell = layer.body.querySelector('.ticker-shell');
  const tag = layer.body.querySelector('.ticker-tag');
  const viewport = layer.body.querySelector('.ticker-viewport');
  const track = layer.body.querySelector('.ticker-track');
  const copies = [...layer.body.querySelectorAll('.ticker-copy')];

  let animation = null;
  let animKey = '';
  let lastSettings = null;
  let disposed = false;

  function applyBarWidth(settings) {
    const scale = Number(settings?.scale) || 1;
    const mark = container.querySelector('.event-mark-board');
    let width = BAR_WIDTH;
    if (mark && !mark.hidden) {
      const top = Number(settings?.y) || 0;
      const bottom = top + BAR_HEIGHT * scale;
      const markTop = mark.offsetTop;
      const markBottom = markTop + mark.offsetHeight;
      if (markBottom > top && markTop < bottom) {
        const available = markLimitedWidth(container, layer.element, BAR_WIDTH * scale);
        width = Math.max(360, Math.round(available / scale));
      }
    }
    if (shell.style.width !== `${width}px`) shell.style.width = `${width}px`;
  }

  function stopScroll() {
    animation?.cancel();
    animation = null;
    animKey = '';
    viewport.classList.remove('is-scrolling');
  }

  function syncMotion(text, mode, speed) {
    if (disposed || layer.element.hidden || !text) {
      stopScroll();
      return;
    }
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (mode !== 'scroll' || reduced) {
      stopScroll();
      viewport.classList.add('is-static');
      track.style.fontSize = '';
      if (viewport.clientWidth > 0 && copies[0].offsetWidth > viewport.clientWidth - 48) {
        const size = Math.max(14, Math.floor(22 * (viewport.clientWidth - 48) / copies[0].offsetWidth));
        track.style.fontSize = `${size}px`;
      }
      return;
    }
    viewport.classList.remove('is-static');
    track.style.fontSize = '';
    viewport.classList.add('is-scrolling');
    const distance = copies[0].offsetWidth;
    const rate = Math.max(30, Math.min(240, Number(speed) || 90));
    const key = `${text}|${distance}|${rate}`;
    if (key === animKey && animation) return;
    animation?.cancel();
    if (!(distance > 0)) {
      animKey = '';
      animation = null;
      return;
    }
    animKey = key;
    const duration = Math.max(1200, Math.round((distance / rate) * 1000));
    animation = track.animate([
      { transform: 'translate3d(0, 0, 0)' },
      { transform: `translate3d(${-distance}px, 0, 0)` },
    ], { duration, iterations: Infinity, easing: 'linear' });
  }

  document.fonts?.ready.then(() => {
    if (!disposed && lastSettings) {
      const text = normalizeTickerText(lastSettings.text) || (sample ? '底部滚动公告将在这里显示' : '');
      syncMotion(text, lastSettings.scrollMode || 'scroll', lastSettings.speed);
    }
  });

  return {
    element: layer.element,
    body: layer.body,
    update(settings) {
      lastSettings = settings;
      const label = String(settings.label ?? '').trim();
      const text = normalizeTickerText(settings.text) || (sample ? '底部滚动公告将在这里显示' : '');
      const visible = Boolean(settings.visible) && Boolean(text);
      tag.textContent = label;
      tag.hidden = !label;
      for (const copy of copies) {
        if (copy.textContent !== text) copy.textContent = text;
      }
      layer.element.style.setProperty('--ticker-accent', settings.accentColor || '#772B2C');
      layer.element.style.setProperty('--ticker-text', settings.textColor || '#F4F0E8');
      layer.element.setAttribute('aria-label', [label, text].filter(Boolean).join(' · ') || '底部公告条');
      layer.update({ ...settings, visible });
      applyBarWidth(settings);
      syncMotion(text, settings.scrollMode || 'scroll', settings.speed);
      requestAnimationFrame(() => {
        if (disposed || !lastSettings) return;
        const before = shell.style.width;
        applyBarWidth(lastSettings);
        if (shell.style.width !== before) {
          const nextText = normalizeTickerText(lastSettings.text) || (sample ? '底部滚动公告将在这里显示' : '');
          syncMotion(nextText, lastSettings.scrollMode || 'scroll', lastSettings.speed);
        }
      });
    },
    getBounds: () => layer.getBounds(),
    dispose() {
      disposed = true;
      stopScroll();
    },
  };
}
