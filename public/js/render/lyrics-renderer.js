import { animateModuleElement, createModuleLayer } from '../core/module-layer.js';
import { timelineIndex } from '../lyrics/lyrics-model.js';

const STYLE_ID = 'yanzhou-lyrics-renderer-style';
export const DEFAULT_LYRICS_BOX_WIDTH = 1440;
export const MIN_LYRICS_BOX_WIDTH = 480;
export const MAX_LYRICS_BOX_WIDTH = 1760;
const BAR_BOARD_HEIGHT = 168;
export const APPLE_BOARD_HEIGHT = 560;
const APPLE_ANCHOR_Y = 172;
const APPLE_PRELUDE_OFFSET_Y = 46;
const APPLE_LINE_GAP = 28;
const APPLE_WINDOW_BEFORE = 2;
const APPLE_WINDOW_AFTER = 5;
const FONT_SIZE = 52;
const TRANSLATION_SIZE = Math.round(FONT_SIZE * 0.6);
const APPLE_FONT_SIZE = 46;
const APPLE_TRANSLATION_SIZE = 26;
const SCROLL_SPEED_PX_S = 115;
const HOLD_START_MS = 800;
const HOLD_END_MS = 1100;
const RETURN_MS = 450;

const APPLE_SAMPLE_ITEMS = Object.freeze([
  { text: '感受停在我发端的指尖', translation: '', tokens: [] },
  {
    text: '如何瞬间冻结时间',
    translation: 'Freeze the moment right here in time',
    tokens: [...'如何瞬间冻结时间'].map((ch, idx) => ({ start: idx * 320, text: ch })),
  },
  { text: '记住望着我坚定的双眼', translation: '', tokens: [] },
  { text: '也许已经没有明天', translation: '', tokens: [] },
  { text: '面对浩瀚的星海', translation: '', tokens: [] },
]);

const STYLES = `
.lyrics-board .module-body {
  position: relative;
  width: ${DEFAULT_LYRICS_BOX_WIDTH}px;
  height: ${BAR_BOARD_HEIGHT}px;
  display: grid;
  align-items: stretch;
  box-sizing: border-box;
}
.lyrics-board .lyrics-viewport[hidden],
.lyrics-board .am-viewport[hidden] { display: none !important; }

/* ═══════════════ 经典横条模式（单行） ═══════════════ */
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

/* ═══════════════ Apple Music 纵向滚动模式（纯透明无底） ═══════════════ */
.lyrics-board .am-viewport {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  box-sizing: border-box;
  background: transparent;
  font-family: 'MiSans', 'SF Pro Display', 'PingFang SC', 'Microsoft YaHei', sans-serif;
  mask-image: linear-gradient(180deg, transparent 0%, #000 14%, #000 80%, transparent 100%);
  -webkit-mask-image: linear-gradient(180deg, transparent 0%, #000 14%, #000 80%, transparent 100%);
}
.lyrics-board .am-stage {
  position: relative;
  width: 100%;
  height: 100%;
}
.lyrics-board .am-line {
  position: absolute;
  left: 28px;
  right: 28px;
  top: 0;
  box-sizing: border-box;
  text-align: left;
  transform-origin: left center;
  opacity: var(--am-opacity, 0);
  filter: blur(var(--am-blur, 0px));
  transform: translate3d(0, var(--am-y, 0px), 0) scale(var(--am-scale, 0.94));
  transition:
    transform 640ms cubic-bezier(.22, 1.04, .36, 1) var(--am-delay, 0ms),
    opacity 460ms cubic-bezier(.22, 1, .36, 1) var(--am-delay, 0ms),
    filter 480ms cubic-bezier(.22, 1, .36, 1) var(--am-delay, 0ms);
  will-change: transform, opacity, filter;
}
.lyrics-board[data-lyric-align="center"] .am-line {
  text-align: center;
  transform-origin: center center;
}
.lyrics-board[data-lyric-align="right"] .am-line {
  text-align: right;
  transform-origin: right center;
}
.lyrics-board .am-line.is-instant {
  transition: none !important;
}
.lyrics-board .am-line-main {
  font-size: ${APPLE_FONT_SIZE}px;
  font-weight: 700;
  line-height: 1.28;
  letter-spacing: -0.015em;
  white-space: pre-wrap;
  word-break: keep-all;
  overflow-wrap: break-word;
  color: color-mix(in srgb, var(--lyrics-text) 88%, transparent);
  text-shadow: 0 2px 10px rgba(0, 0, 0, .62), 0 6px 24px rgba(0, 0, 0, .38);
  transition: color 360ms ease, text-shadow 360ms ease;
}
.lyrics-board .am-line.is-active .am-line-main {
  color: var(--lyrics-accent);
  text-shadow:
    0 0 26px color-mix(in srgb, var(--lyrics-accent) 44%, transparent),
    0 2px 10px rgba(0, 0, 0, .62),
    0 6px 22px rgba(0, 0, 0, .38);
}
.lyrics-board .am-line.has-tokens .am-line-main {
  color: color-mix(in srgb, var(--lyrics-text) 36%, transparent);
  text-shadow: 0 2px 10px rgba(0, 0, 0, .54);
}
.lyrics-board .am-line.has-tokens:not(.is-active):not(.is-past) .am-line-main {
  color: color-mix(in srgb, var(--lyrics-text) 84%, transparent);
}
.lyrics-board .am-word {
  position: relative;
  display: inline-block;
  vertical-align: baseline;
  transform: translate3d(0, var(--lift, 0px), 0);
  transition: transform 220ms cubic-bezier(.22, 1, .36, 1);
  will-change: transform;
}
.lyrics-board .am-word::after {
  content: attr(data-text);
  position: absolute;
  inset: -16px 0;
  padding: 16px 0;
  color: var(--lyrics-accent);
  pointer-events: none;
  opacity: 0;
  text-shadow:
    0 0 18px color-mix(in srgb, var(--lyrics-accent) 44%, transparent),
    0 2px 10px rgba(0, 0, 0, .48);
}
.lyrics-board .am-line.is-active .am-word.is-lit::after,
.lyrics-board .am-line.is-past .am-word::after {
  opacity: 1;
  -webkit-mask-image: none;
  mask-image: none;
}
.lyrics-board .am-line.is-active .am-word.is-sweeping::after {
  opacity: 1;
  -webkit-mask-image: linear-gradient(90deg, #000 calc(var(--p, 0) * 118% - 18%), transparent calc(var(--p, 0) * 118%));
  mask-image: linear-gradient(90deg, #000 calc(var(--p, 0) * 118% - 18%), transparent calc(var(--p, 0) * 118%));
}
.lyrics-board .am-line.is-past .am-word::after {
  text-shadow: 0 2px 10px rgba(0, 0, 0, .48);
}
.lyrics-board .am-line-trans {
  margin-top: 6px;
  font-size: ${APPLE_TRANSLATION_SIZE}px;
  font-weight: 600;
  line-height: 1.32;
  white-space: pre-wrap;
  word-break: keep-all;
  overflow-wrap: break-word;
  color: color-mix(in srgb, var(--lyrics-text) 74%, transparent);
  text-shadow: 0 2px 10px rgba(0, 0, 0, .58);
}
.lyrics-board .am-line.is-active .am-line-trans {
  color: color-mix(in srgb, var(--lyrics-accent) 84%, transparent);
}
.lyrics-board .am-line-trans[hidden] { display: none; }

/* Apple Music 前奏 / 长间奏三点呼吸指示 */
.lyrics-board .am-dots {
  position: absolute;
  left: 28px;
  right: 28px;
  top: 0;
  display: flex;
  align-items: center;
  gap: 12px;
  height: 28px;
  opacity: 0;
  pointer-events: none;
  transform: translate3d(0, var(--am-dots-y, 172px), 0);
  transition: opacity 360ms ease, transform 520ms cubic-bezier(.22, 1, .36, 1);
}
.lyrics-board[data-lyric-align="center"] .am-dots { justify-content: center; }
.lyrics-board[data-lyric-align="right"] .am-dots { justify-content: flex-end; }
.lyrics-board .am-dots.is-visible { opacity: 1; }
.lyrics-board .am-dot {
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: var(--lyrics-accent);
  opacity: var(--dot-o, 0.25);
  transform: scale(var(--dot-s, 0.85));
  box-shadow: 0 0 14px color-mix(in srgb, var(--lyrics-accent) 45%, transparent), 0 2px 8px rgba(0, 0, 0, .5);
  will-change: transform, opacity;
}

@media (prefers-reduced-motion: reduce) {
  .lyrics-board .am-line {
    transition-duration: 180ms;
    transition-delay: 0ms !important;
  }
  .lyrics-board .am-word { transform: none !important; transition: none; }
}
`;

export function normalizeLyricStyle(value) {
  return value === 'apple' ? 'apple' : 'bar';
}

export function normalizeLyricAlign(value) {
  return ['left', 'center', 'right'].includes(value) ? value : 'left';
}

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

/**
 * 计算 Apple Music 逐字扫光进度与微浮高度。
 * 末字时长受当前句平均字速约束，避免遇到长间奏时最后一字拖曳十余秒。
 */
export function computeTokenProgress(tokens, positionMs, lineEndMs) {
  if (!Array.isArray(tokens) || !tokens.length) return [];
  const pos = Number(positionMs) || 0;
  const gaps = [];
  for (let i = 0; i < tokens.length - 1; i += 1) {
    const d = tokens[i + 1].start - tokens[i].start;
    if (d > 40 && d < 2500) gaps.push(d);
  }
  const avgDuration = gaps.length ? gaps.reduce((sum, v) => sum + v, 0) / gaps.length : 420;
  const lastCap = Math.max(650, Math.min(1800, avgDuration * 2.2));

  return tokens.map((token, i) => {
    const start = token.start;
    const isLast = i === tokens.length - 1;
    const rawSpan = isLast
      ? Math.max(220, (Number(lineEndMs) || start + lastCap) - start)
      : Math.max(80, tokens[i + 1].start - start);
    const duration = isLast ? Math.min(rawSpan, lastCap) : Math.min(rawSpan, 2600);
    const progress = pos <= start ? 0 : Math.min(1, (pos - start) / Math.max(80, duration));
    const peakLift = duration >= 650 ? 3.4 : 2.2;
    const lift = progress > 0 && progress < 1
      ? -(peakLift * Math.sin(progress * Math.PI))
      : progress >= 1 ? -0.8 : 0;
    return {
      progress: Math.round(progress * 1000) / 1000,
      lift: Math.round(lift * 100) / 100,
      end: start + duration,
    };
  });
}

/**
 * 计算前奏 / 长间奏三点呼吸指示状态（每点亮度与缩放）。
 */
export function computeInterludeDots(positionMs, gapStartMs, gapEndMs) {
  const span = gapEndMs - gapStartMs;
  const remain = gapEndMs - positionMs;
  if (!(span >= 2800) || positionMs < gapStartMs || remain <= 280) {
    return { visible: false, dots: [] };
  }
  const overall = Math.min(1, Math.max(0, (positionMs - gapStartMs) / Math.max(1, span - 320)));
  const fadeOut = remain < 750 ? Math.max(0, (remain - 280) / 470) : 1;
  const pulse = 0.5 + 0.5 * Math.sin((positionMs / 560) * Math.PI);
  const dots = [0, 1, 2].map((idx) => {
    const segStart = idx / 3;
    const segProgress = Math.min(1, Math.max(0, (overall - segStart) * 3));
    const opacity = (0.24 + 0.72 * segProgress + 0.08 * pulse * (1 - segProgress)) * fadeOut;
    const scale = 0.82 + 0.24 * segProgress + 0.05 * pulse;
    return {
      opacity: Math.round(opacity * 1000) / 1000,
      scale: Math.round(scale * 1000) / 1000,
    };
  });
  return { visible: true, dots };
}

function appleLineStyle(delta) {
  if (delta === 0) return { opacity: 1, scale: 1.03, blur: 0 };
  if (delta === -1) return { opacity: 0.26, scale: 0.92, blur: 2.2 };
  if (delta <= -2) return { opacity: 0, scale: 0.89, blur: 4 };
  if (delta === 1) return { opacity: 0.52, scale: 0.95, blur: 0.7 };
  if (delta === 2) return { opacity: 0.32, scale: 0.92, blur: 1.8 };
  if (delta === 3) return { opacity: 0.17, scale: 0.89, blur: 2.8 };
  return { opacity: 0, scale: 0.87, blur: 4 };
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
      '</div>' +
      '<div class="am-viewport" hidden>' +
        '<div class="am-stage">' +
          '<div class="am-dots" aria-hidden="true">' +
            '<span class="am-dot"></span><span class="am-dot"></span><span class="am-dot"></span>' +
          '</div>' +
        '</div>' +
      '</div>',
  });
  layer.element.setAttribute('aria-label', '歌词字幕');
  const viewport = layer.body.children[0];
  const appleViewport = layer.body.children[1];
  const appleStage = appleViewport.firstElementChild;
  const appleDots = appleStage.firstElementChild;
  const appleDotEls = [...appleDots.children];

  const line = viewport.firstElementChild;
  const mainClip = line.children[0];
  const main = mainClip.firstElementChild;
  const transClip = line.children[1];
  const translation = transClip.firstElementChild;

  let module = null;
  let lyricStyle = 'bar';
  let lyricAlign = 'left';
  let lyricKaraoke = true;
  let boxWidth = DEFAULT_LYRICS_BOX_WIDTH;
  let disposed = false;
  let clock = null;
  let raf = 0;

  // 横条模式状态
  let lastText = '';
  let lastTranslation = '';
  let lastSource = null;
  let lastItems = null;
  let lastIndex = null;
  let lineEnteredAt = performance.now();
  let mainOverflow = 0;
  let transOverflow = 0;
  let outgoing = null;

  // Apple Music 模式池化节点与零重排帧缓存
  const applePool = new Map();
  let appleItemsRef = null;
  let appleManualSignature = '';
  let appleLastIndex = null;
  let appleLastDotsMode = 'none';
  let appleForceInstant = true;
  let appleLayoutDirty = true;
  let appleCachedY = new Map();
  let appleCachedH = new Map();

  function boardHeight() {
    return lyricStyle === 'apple' ? APPLE_BOARD_HEIGHT : BAR_BOARD_HEIGHT;
  }

  function clearTransition() {
    outgoing?.remove();
    outgoing = null;
    line.getAnimations().forEach((animation) => animation.cancel());
    line.style.animation = '';
  }

  function clearApplePool() {
    for (const entry of applePool.values()) entry.el.remove();
    applePool.clear();
    appleItemsRef = null;
    appleManualSignature = '';
    appleLastIndex = null;
    appleLastDotsMode = 'none';
    appleForceInstant = true;
    appleLayoutDirty = true;
    appleCachedY.clear();
    appleCachedH.clear();
    appleDots.classList.remove('is-visible');
  }

  function applyScrollTransform(clip, span, overflow, offsetPx) {
    const isOverflow = overflow > 2;
    clip.classList.toggle('is-overflowing', isOverflow);
    const nextTransform = isOverflow && offsetPx > 0 ? `translate3d(${-offsetPx}px, 0, 0)` : '';
    if (span.style.transform !== nextTransform) span.style.transform = nextTransform;
  }

  function measureOverflow() {
    if (!module || disposed || lyricStyle === 'apple') return;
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

  function buildAppleLineEntry(item, useTokens) {
    const el = document.createElement('div');
    el.className = 'am-line is-instant';
    const mainEl = document.createElement('div');
    mainEl.className = 'am-line-main';
    const transEl = document.createElement('div');
    transEl.className = 'am-line-trans';
    el.append(mainEl, transEl);

    const tokens = useTokens && Array.isArray(item.tokens) && item.tokens.length ? item.tokens : null;
    const tokenEls = [];
    if (tokens) {
      el.classList.add('has-tokens');
      for (const token of tokens) {
        if (/^\s+$/u.test(token.text)) {
          mainEl.append(document.createTextNode(token.text));
          tokenEls.push(null);
        } else {
          const span = document.createElement('span');
          span.className = 'am-word';
          span.dataset.text = token.text;
          span.textContent = token.text;
          mainEl.append(span);
          tokenEls.push(span);
        }
      }
    } else {
      mainEl.textContent = item.text || '';
    }

    const transText = item.translation || '';
    transEl.textContent = transText;
    transEl.hidden = !transText.trim();

    appleStage.append(el);
    return {
      el,
      mainEl,
      transEl,
      tokenEls,
      tokens,
      signature: `${item.text || ''}\u0000${transText}\u0000${tokens ? tokens.length : 0}`,
    };
  }

  function drawApple() {
    const state = clock?.state;
    const selected = state?.armed ? state.source : null;
    let items = [];
    let activeIndex = -1;
    let position = 0;
    let end = 0;
    let playing = false;
    let isSample = false;
    let listKey = null;
    let manualSig = '';

    if (sample && !selected) {
      items = APPLE_SAMPLE_ITEMS;
      listKey = APPLE_SAMPLE_ITEMS;
      activeIndex = 1;
      position = 1480;
      end = 2800;
      isSample = true;
    } else if (selected === 'timeline') {
      position = clock.position();
      end = state.transport.end ?? 0;
      items = clock.doc ?? [];
      listKey = items;
      activeIndex = timelineIndex(items, position, end);
      playing = Boolean(state.transport.playing && position < end);
    } else if (selected === 'manual') {
      const manualText = typeof state.manual?.current === 'string' ? state.manual.current : '';
      const rawLines = clock.lines ?? [];
      const docMatching = clock.usesDocument && clock.doc?.length === rawLines.length;
      items = rawLines.map((lineText, idx) => ({
        text: idx === state.manual?.index && manualText ? manualText : lineText,
        translation: docMatching ? (clock.doc[idx]?.translation ?? '') : '',
        tokens: [],
      }));
      if (state.manual?.index === null && manualText.trim()) {
        items = [{ text: manualText, translation: '', tokens: [] }];
        activeIndex = 0;
      } else {
        activeIndex = Number.isInteger(state.manual?.index) ? state.manual.index : -1;
      }
      listKey = rawLines;
      manualSig = `${state.manual?.index}\u0000${manualText}\u0000${rawLines.length}`;
    }

    const hasContent = Boolean(items.length && (isSample || selected === 'timeline' || activeIndex >= 0));
    const hasContentStr = String(hasContent);
    if (layer.element.dataset.hasContent !== hasContentStr) layer.element.dataset.hasContent = hasContentStr;
    if (layer.element.dataset.overflowing !== 'false') layer.element.dataset.overflowing = 'false';

    if (!hasContent) {
      clearApplePool();
      if (main.textContent) main.textContent = '';
      return false;
    }

    // 同步当前句纯文本到 .lyrics-main，保持查询兼容
    const activeText = items[activeIndex]?.text ?? '';
    if (main.textContent !== activeText) main.textContent = activeText;

    // 计算当前是否处于前奏或长间奏，展示 Apple Music 呼吸三点
    let dotsState = { visible: false, dots: [] };
    let dotsMode = 'none';
    if (selected === 'timeline' && items.length) {
      if (activeIndex < 0 && items[0].start > 0) {
        dotsState = computeInterludeDots(position, 0, items[0].start);
        if (dotsState.visible) dotsMode = 'prelude';
      } else if (activeIndex >= 0 && activeIndex < items.length - 1) {
        const cur = items[activeIndex];
        const nextLine = items[activeIndex + 1];
        const curTokens = cur.tokens?.length ? computeTokenProgress(cur.tokens, position, nextLine.start) : null;
        const sungEnd = curTokens?.length ? curTokens.at(-1).end : (cur.start + 3200);
        if (nextLine.start - sungEnd >= 4200 && position > sungEnd + 350) {
          dotsState = computeInterludeDots(position, sungEnd + 350, nextLine.start);
          if (dotsState.visible) dotsMode = 'interlude';
        }
      }
    }

    const listChanged = listKey !== appleItemsRef;
    const manualChanged = selected === 'manual' && manualSig !== appleManualSignature;
    const indexChanged = appleLastIndex !== activeIndex;
    const dotsModeChanged = dotsMode !== appleLastDotsMode;
    const needLayout = appleLayoutDirty || appleForceInstant || listChanged || manualChanged || indexChanged || dotsModeChanged;
    const anchorIndex = activeIndex < 0 ? 0 : Math.min(items.length - 1, activeIndex);

    if (needLayout) {
      const jumped = appleLastIndex !== null && Math.abs(activeIndex - appleLastIndex) > 2;
      const instant = appleForceInstant || listChanged || jumped;
      const direction = appleLastIndex === null ? 1 : (activeIndex >= appleLastIndex ? 1 : -1);

      if (listChanged) {
        clearApplePool();
        appleItemsRef = listKey;
      }
      appleManualSignature = manualSig;

      const winStart = Math.max(0, anchorIndex - APPLE_WINDOW_BEFORE);
      const winEnd = Math.min(items.length - 1, anchorIndex + APPLE_WINDOW_AFTER);

      for (const [idx, entry] of applePool) {
        if (idx < winStart || idx > winEnd) {
          entry.el.remove();
          applePool.delete(idx);
        }
      }

      const newlyCreated = [];
      for (let idx = winStart; idx <= winEnd; idx += 1) {
        const item = items[idx];
        const tokenCount = lyricKaraoke && item.tokens?.length ? item.tokens.length : 0;
        const sig = `${item.text || ''}\u0000${item.translation || ''}\u0000${tokenCount}`;
        let entry = applePool.get(idx);
        if (!entry || entry.signature !== sig) {
          entry?.el.remove();
          entry = buildAppleLineEntry(item, lyricKaraoke);
          applePool.set(idx, entry);
          newlyCreated.push([idx, entry]);
        }
      }

      // 统一测量可见窗口各行真实高度（仅在切句 / 改宽时触发，60fps 逐字扫光帧零重排）
      const heights = new Map();
      for (let idx = winStart; idx <= winEnd; idx += 1) {
        heights.set(idx, Math.max(48, applePool.get(idx).el.offsetHeight));
      }

      const yMap = new Map();
      const anchorY = dotsMode === 'prelude' ? APPLE_ANCHOR_Y + APPLE_PRELUDE_OFFSET_Y : APPLE_ANCHOR_Y;
      yMap.set(anchorIndex, anchorY);
      for (let idx = anchorIndex + 1; idx <= winEnd; idx += 1) {
        const extraGap = dotsMode === 'interlude' && idx === anchorIndex + 1 ? APPLE_PRELUDE_OFFSET_Y : 0;
        yMap.set(idx, yMap.get(idx - 1) + heights.get(idx - 1) + APPLE_LINE_GAP + extraGap);
      }
      for (let idx = anchorIndex - 1; idx >= winStart; idx -= 1) {
        yMap.set(idx, yMap.get(idx + 1) - heights.get(idx) - APPLE_LINE_GAP);
      }
      appleCachedY = yMap;
      appleCachedH = heights;

      if (!instant && newlyCreated.length) {
        for (const [idx, entry] of newlyCreated) {
          const startY = (yMap.get(idx) ?? anchorY) + direction * 64;
          entry.el.classList.add('is-instant');
          entry.el.style.setProperty('--am-y', `${Math.round(startY)}px`);
          entry.el.style.setProperty('--am-opacity', '0');
          entry.el.style.setProperty('--am-blur', '4px');
          entry.el.style.setProperty('--am-scale', '0.9');
        }
        void appleStage.offsetWidth;
      }

      for (let idx = winStart; idx <= winEnd; idx += 1) {
        const entry = applePool.get(idx);
        const delta = activeIndex < 0 ? idx + 1 : idx - activeIndex;
        const visual = appleLineStyle(delta);
        const isActive = idx === activeIndex;
        const isPast = activeIndex >= 0 && idx < activeIndex;
        const staggerOrder = direction >= 0
          ? Math.max(0, Math.min(5, delta + 1))
          : Math.max(0, Math.min(5, 3 - delta));
        const delayMs = instant || !indexChanged ? 0 : staggerOrder * 40;

        entry.el.classList.toggle('is-instant', instant);
        entry.el.classList.toggle('is-active', isActive);
        entry.el.classList.toggle('is-past', isPast);
        entry.el.style.setProperty('--am-y', `${Math.round(yMap.get(idx))}px`);
        entry.el.style.setProperty('--am-opacity', String(visual.opacity));
        entry.el.style.setProperty('--am-scale', String(visual.scale));
        entry.el.style.setProperty('--am-blur', `${visual.blur}px`);
        entry.el.style.setProperty('--am-delay', `${delayMs}ms`);

        if (entry.tokens?.length && !isActive) {
          for (let k = 0; k < entry.tokenEls.length; k += 1) {
            const wordEl = entry.tokenEls[k];
            if (!wordEl) continue;
            wordEl.classList.toggle('is-lit', isPast);
            wordEl.classList.remove('is-sweeping');
            if (wordEl.style.getPropertyValue('--lift') !== '0px') wordEl.style.setProperty('--lift', '0px');
          }
        }
      }

      if (instant) {
        void appleStage.offsetWidth;
        for (const entry of applePool.values()) entry.el.classList.remove('is-instant');
      }

      appleLastIndex = activeIndex;
      appleLastDotsMode = dotsMode;
      appleForceInstant = false;
      appleLayoutDirty = false;
    }

    // 每帧纯 GPU 更新当前激活句逐字扫光与微浮（零布局重排）
    const activeEntry = activeIndex >= 0 ? applePool.get(activeIndex) : null;
    if (activeEntry?.tokens?.length) {
      if (selected === 'timeline' || isSample) {
        const lineEnd = isSample ? end : (items[activeIndex + 1]?.start ?? end);
        const progresses = computeTokenProgress(activeEntry.tokens, position, lineEnd);
        for (let k = 0; k < activeEntry.tokenEls.length; k += 1) {
          const wordEl = activeEntry.tokenEls[k];
          if (!wordEl) continue;
          const info = progresses[k];
          const lit = info.progress >= 1;
          const sweeping = info.progress > 0 && info.progress < 1;
          wordEl.classList.toggle('is-lit', lit);
          wordEl.classList.toggle('is-sweeping', sweeping);
          if (sweeping) wordEl.style.setProperty('--p', String(info.progress));
          wordEl.style.setProperty('--lift', `${info.lift}px`);
        }
      } else {
        for (let k = 0; k < activeEntry.tokenEls.length; k += 1) {
          const wordEl = activeEntry.tokenEls[k];
          if (!wordEl) continue;
          wordEl.classList.add('is-lit');
          wordEl.classList.remove('is-sweeping');
          wordEl.style.setProperty('--lift', '0px');
        }
      }
    }

    // 每帧更新前奏/间奏三点呼吸亮度与位置
    if (dotsState.visible) {
      const dotsY = dotsMode === 'prelude'
        ? APPLE_ANCHOR_Y
        : (appleCachedY.get(anchorIndex) ?? APPLE_ANCHOR_Y) + (appleCachedH.get(anchorIndex) ?? 64) + 18;
      appleDots.style.setProperty('--am-dots-y', `${Math.round(dotsY)}px`);
      appleDots.classList.add('is-visible');
      for (let d = 0; d < 3; d += 1) {
        const dotInfo = dotsState.dots[d];
        appleDotEls[d].style.setProperty('--dot-o', String(dotInfo.opacity));
        appleDotEls[d].style.setProperty('--dot-s', String(dotInfo.scale));
      }
    } else {
      appleDots.classList.remove('is-visible');
    }

    if (playing && module.visible && layer.element.isConnected) {
      raf = requestAnimationFrame(draw);
    }
    return indexChanged;
  }

  function drawBar() {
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

  function draw() {
    cancelAnimationFrame(raf);
    raf = 0;
    if (!module || disposed) return false;
    return lyricStyle === 'apple' ? drawApple() : drawBar();
  }

  document.fonts?.load(`700 ${APPLE_FONT_SIZE}px MiSans`).then(() => {
    if (!disposed && module && !layer.element.hidden) {
      if (lyricStyle === 'apple') {
        appleForceInstant = true;
        appleLayoutDirty = true;
      } else {
        measureOverflow();
      }
      draw();
    }
  }, () => {});

  function getPositionLimits() {
    const scale = Number(module?.scale) || 1;
    const h = boardHeight();
    return {
      minX: 0,
      maxX: Math.max(0, Math.floor(1920 - boxWidth * scale)),
      minY: 0,
      maxY: Math.max(0, Math.floor(1080 - h * scale)),
    };
  }

  return {
    ...layer,
    getPositionLimits,
    getBounds() {
      const scale = Number(module?.scale) || 1;
      return { width: boxWidth * scale, height: boardHeight() * scale };
    },
    getCaptionRects() {
      if (layer.element.dataset.hasContent !== 'true') return [];
      return [{ x: 0, y: 0, w: boxWidth, h: boardHeight() }];
    },
    update(settings, { constrain = true } = {}) {
      const nextStyle = normalizeLyricStyle(settings.lyricStyle);
      const nextAlign = normalizeLyricAlign(settings.lyricAlign);
      const nextKaraoke = settings.lyricKaraoke !== false;
      const nextWidth = clampLyricsBoxWidth(settings.boxWidth);
      const styleChanged = nextStyle !== lyricStyle;
      const widthChanged = nextWidth !== boxWidth;
      const alignChanged = nextAlign !== lyricAlign;
      const karaokeChanged = nextKaraoke !== lyricKaraoke;
      lyricStyle = nextStyle;
      lyricAlign = nextAlign;
      lyricKaraoke = nextKaraoke;
      boxWidth = nextWidth;

      const h = boardHeight();
      const scale = Number(settings.scale) || 1;
      const maxX = Math.max(0, Math.floor(1920 - boxWidth * scale));
      const maxY = Math.max(0, Math.floor(1080 - h * scale));
      const x = constrain ? Math.min(maxX, Math.max(0, settings.x)) : settings.x;
      const y = constrain ? Math.min(maxY, Math.max(0, settings.y)) : settings.y;
      module = { ...settings, lyricStyle, lyricAlign, lyricKaraoke, boxWidth, x, y };

      if (layer.body.style.width !== `${boxWidth}px`) layer.body.style.width = `${boxWidth}px`;
      if (layer.body.style.height !== `${h}px`) layer.body.style.height = `${h}px`;
      layer.element.dataset.lyricStyle = lyricStyle;
      layer.element.dataset.lyricAlign = lyricAlign;
      layer.element.dataset.lyricKaraoke = String(lyricKaraoke);
      layer.element.dataset.boxWidth = String(boxWidth);
      viewport.dataset.boxWidth = String(boxWidth);

      const isApple = lyricStyle === 'apple';
      viewport.hidden = isApple;
      appleViewport.hidden = !isApple;

      const wasHidden = layer.element.hidden;
      if (!settings.visible || settings.immediate || styleChanged) {
        clearTransition();
        if (styleChanged || !settings.visible || settings.immediate) {
          appleForceInstant = true;
          appleLayoutDirty = true;
        }
        if (!isApple) clearApplePool();
      }
      if (widthChanged || alignChanged || karaokeChanged || (wasHidden && settings.visible)) {
        appleForceInstant = true;
        appleLayoutDirty = true;
      }

      layer.update(module);
      layer.element.style.setProperty('--lyrics-accent', settings.accentColor);
      layer.element.style.setProperty('--lyrics-text', settings.textColor);
      if (!isApple && (widthChanged || styleChanged || (wasHidden && !layer.element.hidden))) {
        measureOverflow();
      }
      draw();
    },
    updateLyrics(nextClock) {
      clock = nextClock;
      appleLayoutDirty = true;
      draw();
    },
    dispose() {
      disposed = true;
      cancelAnimationFrame(raf);
      clearTransition();
      clearApplePool();
    },
  };
}
