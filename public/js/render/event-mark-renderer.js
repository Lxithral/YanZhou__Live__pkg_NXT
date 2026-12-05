import { createModuleLayer } from '../core/module-layer.js';

const STYLE_ID = 'yanzhou-event-mark-renderer-style';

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

  return {
    element: layer.element,
    body: layer.body,
    update(settings) {
      const showMark = settings.showMark !== false;
      const label = String(settings.label ?? '烟洲中学');
      const title = String(settings.title ?? '第四届歌手大赛');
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
    },
    getBounds: () => layer.getBounds(),
  };
}
