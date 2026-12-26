import { createModuleLayer } from '../core/module-layer.js';

const STYLE_ID = 'yanzhou-event-mark-renderer-style';

const TITLE_SIZE = 46;
const MIN_TITLE_SIZE = 16;
const LABEL_SIZE = 14;
const MIN_LABEL_SIZE = 9;
const MIN_FACTOR = 0.34;
const RIGHT_MARGIN = 24;
const DEFAULT_LABEL = '烟洲中学';
const DEFAULT_TITLE = '第四届歌手大赛';

const STYLES = `
.event-mark-board .event-mark-lockup {
  display: inline-flex;
  align-items: center;
  width: max-content;
  padding: 4px 6px 4px 4px;
  color: var(--event-mark-color, #F5E2BC);
}
.event-mark-board .event-mark-emblem {
  display: block;
  flex: none;
  height: 74px;
  width: auto;
  filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.36));
}
.event-mark-board .event-mark-divider {
  flex: none;
  width: 1px;
  height: 68px;
  margin: 0 14px 0 12px;
  background: linear-gradient(to bottom, transparent, rgba(226, 194, 134, 0.72) 16%, rgba(226, 194, 134, 0.72) 84%, transparent);
}
.event-mark-board .event-mark-copy {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 5px;
  min-width: 0;
}
.event-mark-board .event-mark-top {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
}
.event-mark-board .event-mark-label {
  flex: none;
  font-family: 'MiSans', 'Microsoft YaHei', sans-serif;
  font-size: 14px;
  font-weight: 600;
  line-height: 1.1;
  letter-spacing: 0.28em;
  color: var(--event-mark-color, #F5E2BC);
  text-shadow: 0 1px 4px rgba(32, 12, 8, 0.7), 0 0 8px rgba(32, 12, 8, 0.35);
  white-space: pre;
}
.event-mark-board .event-mark-rule {
  flex: 0 1 72px;
  min-width: 44px;
  height: 1px;
  background: linear-gradient(to right, rgba(226, 194, 134, 0.78), rgba(226, 194, 134, 0.2));
}
.event-mark-board .event-mark-title {
  font-family: 'MiSans', 'Microsoft YaHei', sans-serif;
  font-size: 46px;
  font-weight: 700;
  line-height: 1.06;
  letter-spacing: 0.05em;
  color: var(--event-mark-color, #F5E2BC);
  -webkit-text-stroke: 1.6px rgba(102, 48, 28, 0.88);
  paint-order: stroke fill;
  text-shadow: 0 2px 6px rgba(24, 10, 6, 0.58);
  white-space: pre;
}
.event-mark-board :is(.event-mark-emblem, .event-mark-divider, .event-mark-copy, .event-mark-top, .event-mark-title)[hidden] {
  display: none;
}
`;

function installStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLES;
  document.head.append(style);
}

export function createEventMarkRenderer(container) {
  installStyles();
  const layer = createModuleLayer(container, {
    className: 'event-mark-board',
    bodyHTML: `<div class="event-mark-lockup">
      <img class="event-mark-emblem" src="/assets/mark-emblem.png" alt="" width="238" height="254">
      <span class="event-mark-divider" aria-hidden="true"></span>
      <div class="event-mark-copy">
        <div class="event-mark-top"><span class="event-mark-label"></span><span class="event-mark-rule" aria-hidden="true"></span></div>
        <div class="event-mark-title"></div>
      </div>
    </div>`,
  });
  const emblem = layer.body.querySelector('.event-mark-emblem');
  const divider = layer.body.querySelector('.event-mark-divider');
  const copy = layer.body.querySelector('.event-mark-copy');
  const top = layer.body.querySelector('.event-mark-top');
  const labelEl = layer.body.querySelector('.event-mark-label');
  const titleEl = layer.body.querySelector('.event-mark-title');
  const lockup = layer.body.querySelector('.event-mark-lockup');
  let fitted = { label: null, title: null, showMark: null, limit: -1 };
  let lastSettings = null;
  let lastConstrain = true;

  // 文字从角标左边缘排到画面右边缘；字号按可用宽度收缩，保证长标题不会飞出画面。
  // 在控制端局部放大预览（constrain: false）中不做容器宽度截断，由外层 zoom 双向等比缩放并在删字后还原。
  function availableWidth(settings, constrain = true) {
    if (!constrain) return 0;
    const stageWidth = container.clientWidth || 0;
    if (!stageWidth) return 0;
    const scale = Number(settings.scale) || 1;
    const left = Number(settings.x) || 0;
    return Math.max(0, (stageWidth - left - RIGHT_MARGIN) / scale);
  }

  function fitText(settings, constrain = true) {
    lastSettings = settings;
    lastConstrain = constrain;
    titleEl.style.fontSize = `${TITLE_SIZE}px`;
    labelEl.style.fontSize = `${LABEL_SIZE}px`;
    fitted = { label: null, title: null, showMark: null, limit: -1 };
    if (layer.element.hidden) return;
    const limit = availableWidth(settings, constrain);
    if (!limit) {
      fitted = { label: labelEl.textContent, title: titleEl.textContent, showMark: !emblem.hidden, limit: 0 };
      return;
    }
    let factor = 1;
    while (factor > MIN_FACTOR && lockup.offsetWidth > limit) {
      factor = Math.max(MIN_FACTOR, factor - 0.04);
      titleEl.style.fontSize = `${Math.max(MIN_TITLE_SIZE, TITLE_SIZE * factor)}px`;
      labelEl.style.fontSize = `${Math.max(MIN_LABEL_SIZE, LABEL_SIZE * factor)}px`;
    }
    fitted = { label: labelEl.textContent, title: titleEl.textContent, showMark: !emblem.hidden, limit: Math.round(limit) };
  }

  // MiSans 是异步加载的，字体到位后重新量一次宽度。
  document.fonts?.ready.then(() => { if (lastSettings) fitText(lastSettings, lastConstrain); }).catch(() => {});

  return {
    element: layer.element,
    body: layer.body,
    update(settings, { constrain = true } = {}) {
      const showMark = settings.showMark !== false;
      const label = String(settings.label ?? DEFAULT_LABEL);
      const title = String(settings.title ?? DEFAULT_TITLE);
      const hasLabel = Boolean(label.trim());
      const hasTitle = Boolean(title.trim());
      const hasText = hasLabel || hasTitle;
      const hasContent = showMark || hasText;

      emblem.hidden = !showMark;
      divider.hidden = !(showMark && hasText);
      copy.hidden = !hasText;
      top.hidden = !hasLabel;
      titleEl.hidden = !hasTitle;
      if (labelEl.textContent !== label) labelEl.textContent = label;
      if (titleEl.textContent !== title) titleEl.textContent = title;
      layer.element.style.setProperty('--event-mark-color', settings.textColor || '#F5E2BC');
      layer.element.setAttribute('aria-label', [label.trim(), title.trim()].filter(Boolean).join(' · ') || '活动角标');
      layer.update({ ...settings, visible: Boolean(settings.visible) && hasContent });
      const limit = availableWidth(settings, constrain);
      if (fitted.label !== label || fitted.title !== title || fitted.showMark !== showMark || fitted.limit !== Math.round(limit)) {
        fitText(settings, constrain);
      }
    },
    getBounds: () => layer.getBounds(),
  };
}
