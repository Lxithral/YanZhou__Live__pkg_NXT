import { animateModuleElement, createModuleLayer } from '../core/module-layer.js';
import { timelineIndex } from '../lyrics/lyrics-model.js';

const STYLE_ID = 'yanzhou-lyrics-renderer-style';
export const DEFAULT_LYRICS_BOX_WIDTH = 1440;
export const MIN_LYRICS_BOX_WIDTH = 480;
export const MAX_LYRICS_BOX_WIDTH = 1760;
const BOARD_HEIGHT = 168;
const FONT_SIZE = 52;
const TRANSLATION_SIZE = Math.round(FONT_SIZE * 0.6);
const SCROLL_SPEED_PX_S = 115;
const HOLD_START_MS = 800;
const HOLD_END_MS = 1100;
const RETURN_MS = 450;

const STYLES = `
.lyrics-board .module-body {
  position: relative;
  width: ${DEFAULT_LYRICS_BOX_WIDTH}px;
  height: ${BOARD_HEIGHT}px;
  display: grid;
  align-items: stretch;
  box-sizing: border-box;
}
.lyrics-board .lyrics-viewport {
  position: relative;
  width: 100%;
  height: 100%;
  padding: 0 28px;
  box-sizing: border-box;
  overflow: hidden;
  display: grid;
  align-items: center;
}
.lyrics-board :is(.lyrics-text, .lyrics-outgoing-text) {
  display: grid;
  justify-items: stretch;
  align-content: center;
  row-gap: 4px;
  width: 100%;
  min-width: 0;
}
.lyrics-board .lyrics-scroll-clip {
  position: relative;
  width: 100%;
  min-width: 0;
  overflow: hidden;
  display: flex;
  justify-content: center;
  align-items: center;
}
.lyrics-board .lyrics-scroll-clip.is-empty { display: none; }
.lyrics-board .lyrics-scroll-clip.is-overflowing {
  justify-content: flex-start;
  mask-image: linear-gradient(90deg, transparent 0, #000 28px, #000 calc(100% - 28px), transparent 100%);
  -webkit-mask-image: linear-gradient(90deg, transparent 0, #000 28px, #000 calc(100% - 28px), transparent 100%);
}
.lyrics-board :is(.lyrics-main, .lyrics-translation) {
  display: inline-block;
  flex: none;
  white-space: pre;
  line-height: 1.38;
  color: var(--lyrics-text);
  text-shadow: 0 2px 12px rgba(0, 0, 0, .55);
  will-change: transform;
}
.lyrics-board .lyrics-main {
  font-size: ${FONT_SIZE}px;
  font-weight: 650;
}
.lyrics-board .lyrics-translation {
  font-size: ${TRANSLATION_SIZE}px;
  font-weight: 600;
  color: color-mix(in srgb, var(--lyrics-text) 82%, transparent);
}
.lyrics-board .lyrics-outgoing {
  position: absolute;
  inset: 0;
  padding: 0 28px;
  box-sizing: border-box;
  display: grid;
  align-items: center;
  pointer-events: none;
}
`;

export function clampLyricsBoxWidth(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return DEFAULT_LYRICS_BOX_WIDTH;
  return Math.round(Math.min(MAX_LYRICS_BOX_WIDTH, Math.max(MIN_LYRICS_BOX_WIDTH, numeric)));
}

/**
 * 计算超长歌词在固定限宽框内的水平滚动偏移（px）。
 * - 文本未超宽（overflow <= 2）：返回 0，居中静态展示。
 * - 时间轴模式：按当前句真实时长做首尾短停 + 中段匀速平移，PGM 与 OBS 毫秒级同步。
 * - 手动/暂停模式：按舒适阅读速度（115 px/s）首停 → 滑至句尾 → 尾停 → 柔和回卷循环。
 */
export function computeLyricsScrollOffset({
  overflow = 0,
  mode = 'manual',
  elapsedMs = 0,
  lineDurationMs = 0,
  playing = false,
} = {}) {
  if (!(overflow > 2)) return 0;
  const elapsed = Math.max(0, Number(elapsedMs) || 0);
  if (mode === 'timeline' && lineDurationMs > 800 && (playing || elapsed > 200)) {
    const leadMs = Math.min(850, lineDurationMs * 0.16);
    const tailMs = Math.min(850, lineDurationMs * 0.16);
    const scrollMs = Math.max(400, lineDurationMs - leadMs - tailMs);
    const progress = Math.min(1, Math.max(0, (elapsed - leadMs) / scrollMs));
    return Math.round(overflow * progress * 10) / 10;
  }
  const scrollMs = Math.max(600, (overflow / SCROLL_SPEED_PX_S) * 1000);
  const cycleMs = HOLD_START_MS + scrollMs + HOLD_END_MS + RETURN_MS;
  const t = elapsed % cycleMs;
  if (t < HOLD_START_MS) return 0;
  if (t < HOLD_START_MS + scrollMs) {
    return Math.round(overflow * ((t - HOLD_START_MS) / scrollMs) * 10) / 10;
  }
  if (t < HOLD_START_MS + scrollMs + HOLD_END_MS) return overflow;
  const u = (t - HOLD_START_MS - scrollMs - HOLD_END_MS) / RETURN_MS;
  const eased = u < 0.5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2;
  return Math.round(overflow * (1 - eased) * 10) / 10;
}

export function createLyricsRenderer(container, { sample = false } = {}) {
  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = STYLES;
    document.head.append(style);
  }
  const layer = createModuleLayer(container, {
    className: 'lyrics-board',
    bodyHTML:
      '<div class="lyrics-viewport">' +
        '<div class="lyrics-text">' +
          '<div class="lyrics-scroll-clip is-main"><span class="lyrics-main"></span></div>' +
          '<div class="lyrics-scroll-clip is-trans is-empty"><span class="lyrics-translation"></span></div>' +
        '</div>' +
      '</div>',
  });
  layer.element.setAttribute('aria-label', '歌词字幕');
  const viewport = layer.body.firstElementChild;
  const line = viewport.firstElementChild;
  const mainClip = line.children[0];
  const main = mainClip.firstElementChild;
  const transClip = line.children[1];
  const translation = transClip.firstElementChild;

  let module = null;
  let boxWidth = DEFAULT_LYRICS_BOX_WIDTH;
  let disposed = false;
  let clock = null;
  let raf = 0;
  let lastText = '';
  let lastTranslation = '';
  let lastSource = null;
  let lastItems = null;
  let lastIndex = null;
  let lineEnteredAt = performance.now();
  let mainOverflow = 0;
  let transOverflow = 0;
  let outgoing = null;

  function clearTransition() {
    outgoing?.remove();
    outgoing = null;
    line.getAnimations().forEach((animation) => animation.cancel());
    line.style.animation = '';
  }

  function applyScrollTransform(clip, span, overflow, offsetPx) {
    const isOverflow = overflow > 2;
    clip.classList.toggle('is-overflowing', isOverflow);
    const nextTransform = isOverflow && offsetPx > 0 ? `translate3d(${-offsetPx}px, 0, 0)` : '';
    if (span.style.transform !== nextTransform) span.style.transform = nextTransform;
  }

  function measureOverflow() {
    if (!module || disposed) return;
    main.style.transform = '';
    translation.style.transform = '';
    const clipW = mainClip.clientWidth || Math.max(200, boxWidth - 56);
    mainOverflow = main.textContent.trim() ? Math.max(0, Math.ceil(main.scrollWidth - clipW)) : 0;
    const transClipW = transClip.clientWidth || clipW;
    transOverflow = translation.textContent.trim() ? Math.max(0, Math.ceil(translation.scrollWidth - transClipW)) : 0;
    const anyOverflow = String(mainOverflow > 2 || transOverflow > 2);
    if (layer.element.dataset.overflowing !== anyOverflow) {
      layer.element.dataset.overflowing = anyOverflow;
    }
  }

  function applyCurrentScroll({ mode, position, lineStart, lineDurationMs, playing }) {
    const useTimelineClock = mode === 'timeline' && lineDurationMs > 800 && (playing || (position - lineStart) > 200);
    const elapsedMs = useTimelineClock ? Math.max(0, position - lineStart) : Math.max(0, performance.now() - lineEnteredAt);
    const mainOffset = computeLyricsScrollOffset({
      overflow: mainOverflow,
      mode: useTimelineClock ? 'timeline' : 'manual',
      elapsedMs,
      lineDurationMs,
      playing,
    });
    const transOffset = computeLyricsScrollOffset({
      overflow: transOverflow,
      mode: useTimelineClock ? 'timeline' : 'manual',
      elapsedMs,
      lineDurationMs,
      playing,
    });
    applyScrollTransform(mainClip, main, mainOverflow, mainOffset);
    applyScrollTransform(transClip, translation, transOverflow, transOffset);
  }

  function draw() {
    cancelAnimationFrame(raf);
    raf = 0;
    if (!module || disposed) return false;

    const state = clock?.state;
    const selected = state?.armed ? state.source : null;
    let text = '';
    let sub = '';
    let position = 0;
    let items = null;
    let index = null;
    let lineStart = 0;
    let lineDurationMs = 0;
    let playing = false;

    if (sample && !selected) {
      text = '歌词将在这里显示';
    } else if (selected === 'timeline') {
      position = clock.position();
      items = clock.doc;
      index = timelineIndex(clock.doc, position, state.transport.end);
      const current = clock.doc[index];
      const nextLine = clock.doc[index + 1];
      text = current?.text ?? '';
      sub = current?.translation ?? '';
      lineStart = current?.start ?? 0;
      const lineEnd = nextLine?.start ?? state.transport.end ?? 0;
      lineDurationMs = current && lineEnd > lineStart ? lineEnd - lineStart : 0;
      playing = Boolean(state.transport.playing && position < state.transport.end);
    } else if (selected === 'manual') {
      text = typeof state.manual?.current === 'string' ? state.manual.current : '';
      items = clock.lines;
      index = state.manual.index;
    }

    const changed = lastText !== text || lastTranslation !== sub || lastSource !== selected ||
      lastItems !== items || lastIndex !== index;
    const previous = lastText;
    const switching = Boolean(lastSource && selected && lastSource !== selected && previous && text);
    const stepping = lastSource === selected && items === lastItems &&
      Number.isInteger(index) && Number.isInteger(lastIndex) && Math.abs(index - lastIndex) === 1;
    const scrolling = stepping && module.animation.enter === 'none' && module.animation.exit === 'none' && previous && text;
    const direction = index > lastIndex ? 1 : -1;

    if (changed) {
      const previousOpacity = switching ? getComputedStyle(line).opacity : '1';
      clearTransition();
      if (previous && text && (switching || scrolling || (stepping && module.animation.exit !== 'none'))) {
        outgoing = document.createElement('div');
        outgoing.className = 'lyrics-outgoing';
        outgoing.setAttribute('aria-hidden', 'true');
        const oldLine = line.cloneNode(true);
        oldLine.className = 'lyrics-outgoing-text';
        oldLine.style.animation = 'none';
        outgoing.append(oldLine);
        viewport.append(outgoing);
        const departing = outgoing;
        if (switching) oldLine.animate([{ opacity: previousOpacity }, { opacity: 0 }], { duration: 300, fill: 'forwards' });
        else if (scrolling) oldLine.animate([
          { opacity: 1, transform: 'translateY(0)' },
          { opacity: 0, transform: `translateY(${-direction * 52}px)` },
        ], { duration: 220, easing: 'cubic-bezier(.2,.68,.28,1)', fill: 'forwards' });
        else animateModuleElement(oldLine, 'exit', module.animation);
        const finish = () => {
          if (outgoing !== departing) return;
          departing.remove();
          outgoing = null;
        };
        const animation = oldLine.getAnimations()[0];
        if (animation) animation.finished.then(finish, finish);
        else finish();
      }
      lineEnteredAt = performance.now();
    }

    const hasContent = String(Boolean(text.trim()));
    if (layer.element.dataset.hasContent !== hasContent) layer.element.dataset.hasContent = hasContent;
    lastText = text;
    lastTranslation = sub;
    lastSource = selected;
    lastItems = items;
    lastIndex = index;

    if (main.textContent !== text) main.textContent = text;
    if (translation.textContent !== sub) translation.textContent = sub;
    transClip.classList.toggle('is-empty', !sub.trim());

    if (changed) {
      measureOverflow();
      if (switching) line.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
      else if (scrolling) line.animate([
        { opacity: 0, transform: `translateY(${direction * 52}px)` },
        { opacity: 1, transform: 'translateY(0)' },
      ], { duration: 220, easing: 'cubic-bezier(.2,.68,.28,1)' });
      else if (text && previous && selected && stepping) animateModuleElement(line, 'enter', module.animation);
    }

    applyCurrentScroll({ mode: selected || 'manual', position, lineStart, lineDurationMs, playing });

    const needsScrollTick = (mainOverflow > 2 || transOverflow > 2) && Boolean(text.trim());
    if ((playing || needsScrollTick) && module.visible && layer.element.isConnected) {
      raf = requestAnimationFrame(draw);
    }
    return changed;
  }

  document.fonts?.load(`650 ${FONT_SIZE}px MiSans`).then(() => {
    if (!disposed && module && !layer.element.hidden) {
      measureOverflow();
      draw();
    }
  }, () => {});

  function getPositionLimits() {
    const scale = Number(module?.scale) || 1;
    return {
      minX: 0,
      maxX: Math.max(0, Math.floor(1920 - boxWidth * scale)),
      minY: 0,
      maxY: Math.max(0, Math.floor(1080 - BOARD_HEIGHT * scale)),
    };
  }

  return {
    ...layer,
    getPositionLimits,
    getBounds() {
      const scale = Number(module?.scale) || 1;
      return { width: boxWidth * scale, height: BOARD_HEIGHT * scale };
    },
    getCaptionRects() {
      if (layer.element.dataset.hasContent !== 'true') return [];
      return [{ x: 0, y: 0, w: boxWidth, h: BOARD_HEIGHT }];
    },
    update(settings, { constrain = true } = {}) {
      const nextWidth = clampLyricsBoxWidth(settings.boxWidth);
      const widthChanged = nextWidth !== boxWidth;
      boxWidth = nextWidth;
      const scale = Number(settings.scale) || 1;
      const maxX = Math.max(0, Math.floor(1920 - boxWidth * scale));
      const maxY = Math.max(0, Math.floor(1080 - BOARD_HEIGHT * scale));
      const x = constrain ? Math.min(maxX, Math.max(0, settings.x)) : settings.x;
      const y = constrain ? Math.min(maxY, Math.max(0, settings.y)) : settings.y;
      module = { ...settings, boxWidth, x, y };
      if (layer.body.style.width !== `${boxWidth}px`) layer.body.style.width = `${boxWidth}px`;
      if (layer.body.style.height !== `${BOARD_HEIGHT}px`) layer.body.style.height = `${BOARD_HEIGHT}px`;
      layer.element.dataset.boxWidth = String(boxWidth);
      viewport.dataset.boxWidth = String(boxWidth);
      const wasHidden = layer.element.hidden;
      if (!settings.visible || settings.immediate) clearTransition();
      layer.update(module);
      layer.element.style.setProperty('--lyrics-accent', settings.accentColor);
      layer.element.style.setProperty('--lyrics-text', settings.textColor);
      if (widthChanged || (wasHidden && !layer.element.hidden)) {
        measureOverflow();
      }
      draw();
    },
    updateLyrics(nextClock) {
      clock = nextClock;
      draw();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      clearTransition();
    },
  };
}
