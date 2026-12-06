import { createModuleLayer } from '../core/module-layer.js';

const STYLE_ID = 'yanzhou-event-mark-renderer-style';

// 活动角标总宽保持 420px（与原位图一致），高度按原图 1720 × 346 的比例。
const BOARD_WIDTH = 420;
const BOARD_HEIGHT = (BOARD_WIDTH * 346) / 1720;
const UNIT = BOARD_WIDTH / 1720;
const RIGHT_EDGE = BOARD_WIDTH - 6;

// 左侧标志从原活动角标位图裁出（assets/singing-competition-emblem.png），
// 像素和位置按原图坐标换算，缩放后和原来完全一致。
const EMBLEM = { x: 26 * UNIT, y: 41 * UNIT, width: 274 * UNIT, height: 262 * UNIT };
// 文字位置、字号按原图量取；上方小字和主标题改为可编辑文本，字形用 MiSans 700 还原。
const KICKER = { x: 323 * UNIT, inkTop: 55 * UNIT, size: 14.41, stroke: 0.3 };
const TITLE = { x: 328 * UNIT, inkTop: 123 * UNIT, size: 45, stroke: 0.55 };
const RULE = { gap: 32 * UNIT, y: 81 * UNIT, width: 250 * UNIT, height: 2 * UNIT };
// MiSans 700 的字面顶部相对基线的比例（由字体度量得到）。
const INK_TOP = { kicker: 174 / 200, title: 173 / 200 };
const LETTER_SPACING = -2;
const DEFAULT_KICKER = '烟洲中学';
const DEFAULT_TITLE = '第四届歌手大赛';
const MIN_FONT_SIZE = 12;
const MIN_RULE_WIDTH = 8;

const STYLES = `
.event-mark-board .event-mark-mark { position: relative; display: block; width: ${BOARD_WIDTH}px; height: ${BOARD_HEIGHT}px; }
.event-mark-board .event-mark-emblem { position: absolute; display: block; -webkit-user-drag: none; }
.event-mark-board .event-mark-copy { position: absolute; inset: 0; display: block; width: ${BOARD_WIDTH}px; height: ${BOARD_HEIGHT}px; overflow: visible; fill: none; stroke: none; stroke-width: 0; }
.event-mark-board .event-mark-kicker,
.event-mark-board .event-mark-title {
  font-family: 'MiSans', 'PingFang SC', 'Microsoft YaHei UI', sans-serif;
  font-weight: 700;
  fill: #F7E7C4;
  stroke: #4E1A0F;
  paint-order: stroke;
  stroke-linejoin: round;
}
.event-mark-board .event-mark-kicker { filter: drop-shadow(0.8px 1.2px 0.8px rgba(60, 44, 38, 0.45)); }
.event-mark-board .event-mark-title { letter-spacing: ${LETTER_SPACING}px; filter: drop-shadow(1.2px 1.8px 1.1px rgba(60, 44, 38, 0.42)); }
.event-mark-board .event-mark-rule { fill: #D0B060; stroke: none; }
`;

function installStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLES;
  document.head.append(style);
}

const escapeHTML = (value) => value.replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));

function baselineOf(inkTop, ratio, size) {
  return inkTop + ratio * size;
}

export function createEventMarkRenderer(container) {
  installStyles();
  const layer = createModuleLayer(container, {
    className: 'event-mark-board',
    bodyHTML: `
      <div class="event-mark-mark">
        <img class="event-mark-emblem" src="/assets/singing-competition-emblem.png" width="274" height="262" alt="" draggable="false"
          style="left: ${EMBLEM.x}px; top: ${EMBLEM.y}px; width: ${EMBLEM.width}px; height: ${EMBLEM.height}px;">
        <svg class="event-mark-copy" viewBox="0 0 ${BOARD_WIDTH} ${BOARD_HEIGHT}" aria-hidden="true">
          <text class="event-mark-kicker" x="${KICKER.x}" y="${baselineOf(KICKER.inkTop, INK_TOP.kicker, KICKER.size)}"
            font-size="${KICKER.size}" stroke-width="${KICKER.stroke}">${escapeHTML(DEFAULT_KICKER)}</text>
          <rect class="event-mark-rule" x="${KICKER.x}" y="${RULE.y}" width="${RULE.width}" height="${RULE.height}"></rect>
          <text class="event-mark-title" x="${TITLE.x}" y="${baselineOf(TITLE.inkTop, INK_TOP.title, TITLE.size)}"
            font-size="${TITLE.size}" stroke-width="${TITLE.stroke}">${escapeHTML(DEFAULT_TITLE)}</text>
        </svg>
      </div>`,
  });
  const kickerElement = layer.body.querySelector('.event-mark-kicker');
  const titleElement = layer.body.querySelector('.event-mark-title');
  const ruleElement = layer.body.querySelector('.event-mark-rule');
  let appliedKicker = null;
  let appliedTitle = null;
  let needFit = true;

  function fitText(element, text, baseSize, availableWidth) {
    if (element.textContent !== text) element.textContent = text;
    element.removeAttribute('textLength');
    element.removeAttribute('lengthAdjust');
    let size = baseSize;
    element.setAttribute('font-size', size);
    let width = element.getComputedTextLength();
    if (!width) return null;
    if (width > availableWidth) {
      size = (baseSize * availableWidth) / width;
      if (size < MIN_FONT_SIZE) size = MIN_FONT_SIZE;
      element.setAttribute('font-size', size);
      width = element.getComputedTextLength();
      if (width > availableWidth) {
        element.setAttribute('textLength', availableWidth);
        element.setAttribute('lengthAdjust', 'spacingAndGlyphs');
        width = availableWidth;
      }
    }
    return { size, width };
  }

  function applyText(kicker, title) {
    if (!layer.element.isConnected) return;
    const kickerFit = fitText(kickerElement, kicker, KICKER.size, RIGHT_EDGE - KICKER.x - RULE.gap - RULE.width);
    const titleFit = fitText(titleElement, title, TITLE.size, RIGHT_EDGE - TITLE.x);
    if (!kickerFit || !titleFit) {
      // 元素在隐藏容器里量不到文字宽度，等下一次可见时再排版。
      needFit = true;
      return;
    }
    needFit = false;
    appliedKicker = kicker;
    appliedTitle = title;
    kickerElement.setAttribute('y', baselineOf(KICKER.inkTop, INK_TOP.kicker, kickerFit.size));
    titleElement.setAttribute('y', baselineOf(TITLE.inkTop, INK_TOP.title, titleFit.size));
    const ruleX = kicker ? KICKER.x + kickerFit.width + RULE.gap : KICKER.x;
    const ruleWidth = Math.min(RULE.width, RIGHT_EDGE - ruleX);
    ruleElement.style.display = ruleWidth < MIN_RULE_WIDTH ? 'none' : '';
    ruleElement.setAttribute('x', ruleX);
    ruleElement.setAttribute('width', Math.max(0, ruleWidth));
  }

  document.fonts?.ready.then(() => {
    needFit = true;
    if (layer.element.isConnected) applyText(appliedKicker ?? DEFAULT_KICKER, appliedTitle ?? DEFAULT_TITLE);
  });

  return {
    element: layer.element,
    body: layer.body,
    update(settings) {
      layer.update(settings);
      const kicker = String(settings.kicker ?? DEFAULT_KICKER);
      const title = String(settings.title ?? DEFAULT_TITLE);
      if (!needFit && kicker === appliedKicker && title === appliedTitle) return;
      applyText(kicker, title);
    },
    getBounds: () => layer.getBounds(),
  };
}
