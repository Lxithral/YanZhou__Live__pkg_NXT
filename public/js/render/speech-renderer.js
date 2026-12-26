import { createModuleLayer } from '../core/module-layer.js';

const STYLE_ID = 'yanzhou-speech-style';
export const DEFAULT_SPEECH_BOX_WIDTH = 1440;
export const MIN_SPEECH_BOX_WIDTH = 480;
export const MAX_SPEECH_BOX_WIDTH = 1760;
const HEIGHT = 184;
// 单行显示：保留最近这些字用于向左滚动，超出部分靠左裁掉。
const MAX_TEXT = 240;
const SCROLL_MS = 180;
const JUMP = 260;

export function clampSpeechBoxWidth(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return DEFAULT_SPEECH_BOX_WIDTH;
  return Math.round(Math.min(MAX_SPEECH_BOX_WIDTH, Math.max(MIN_SPEECH_BOX_WIDTH, numeric)));
}

export function createSpeechRenderer(container, { sample = false } = {}) {
  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      .speech-board .module-body { position: relative; width: ${DEFAULT_SPEECH_BOX_WIDTH}px; height: ${HEIGHT}px; display: grid; align-items: stretch; box-sizing: border-box; }
      .speech-board .speech-viewport { position: relative; width: 100%; height: 100%; display: grid; align-items: center; padding: 12px 24px; box-sizing: border-box; overflow: hidden; }
      .speech-board .speech-text { position: relative; width: 100%; overflow: hidden; color: var(--speech-text); font-size: 48px; font-weight: 650; line-height: 1.45; white-space: nowrap; text-shadow: 0 2px 12px rgba(0,0,0,.65); -webkit-mask-image: linear-gradient(to right, transparent 0, #000 56px); mask-image: linear-gradient(to right, transparent 0, #000 56px); }
      .speech-board .speech-copy { display: inline-block; transition: transform ${SCROLL_MS}ms ease-out; will-change: transform; }
    `;
    document.head.append(style);
  }
  const layer = createModuleLayer(container, {
    className: 'speech-board',
    bodyHTML: '<div class="speech-viewport"><div class="speech-text"><span class="speech-copy"></span></div></div>',
  });
  layer.element.setAttribute('aria-label', '语音字幕');
  const viewport = layer.body.querySelector('.speech-viewport');
  const text = layer.body.querySelector('.speech-text');
  const copy = text.firstElementChild;
  let boxWidth = DEFAULT_SPEECH_BOX_WIDTH;
  let module = null;
  let state = null;
  let disposed = false;
  let lastShift = 0;
  let lastCount = 0;

  function layout() {
    if (layer.body.style.width !== `${boxWidth}px`) layer.body.style.width = `${boxWidth}px`;
    if (layer.body.style.height !== `${HEIGHT}px`) layer.body.style.height = `${HEIGHT}px`;
    const inner = text.clientWidth || Math.max(200, boxWidth - 48);
    const natural = copy.scrollWidth;
    // 放得下就居中；放不下就右端贴住字幕框，多出来的字从左边裁掉（新字不断往左推）。
    const shift = natural > inner ? inner - natural : (inner - natural) / 2;
    const animate = copy.textContent.length >= lastCount && Math.abs(shift - lastShift) <= JUMP;
    if (!animate) copy.style.transition = 'none';
    copy.style.transform = `translateX(${shift}px)`;
    if (!animate) {
      void copy.offsetWidth;
      copy.style.transition = '';
    }
    lastShift = shift;
    lastCount = copy.textContent.length;
  }

  function draw() {
    if (disposed || !module) return;
    const next = Array.from(state?.text || (sample ? '等待语音字幕' : '')).slice(-MAX_TEXT).join('');
    if (copy.textContent !== next) copy.textContent = next;
    const hasContent = Boolean(next.trim());
    if (layer.element.dataset.hasContent !== String(hasContent)) layer.element.dataset.hasContent = String(hasContent);
    text.style.visibility = hasContent ? '' : 'hidden';
    if (!layer.element.hidden) layout();
  }

  document.fonts?.load('650 48px MiSans').then(draw, () => {});

  function getPositionLimits() {
    const scale = Number(module?.scale) || 1;
    return {
      minX: 0,
      maxX: Math.max(0, Math.floor(1920 - boxWidth * scale)),
      minY: 0,
      maxY: Math.max(0, Math.floor(1080 - HEIGHT * scale)),
    };
  }

  return {
    ...layer,
    getPositionLimits,
    getBounds() {
      const scale = Number(module?.scale) || 1;
      return { width: boxWidth * scale, height: HEIGHT * scale };
    },
    getCaptionRects() {
      if (layer.element.dataset.hasContent !== 'true') return [];
      return [{ x: 0, y: 0, w: boxWidth, h: HEIGHT }];
    },
    update(settings, { constrain = true } = {}) {
      boxWidth = clampSpeechBoxWidth(settings.boxWidth);
      const scale = Number(settings.scale) || 1;
      const maxX = Math.max(0, Math.floor(1920 - boxWidth * scale));
      const maxY = Math.max(0, Math.floor(1080 - HEIGHT * scale));
      const x = constrain ? Math.min(maxX, Math.max(0, settings.x)) : settings.x;
      const y = constrain ? Math.min(maxY, Math.max(0, settings.y)) : settings.y;
      module = { ...settings, boxWidth, x, y };
      if (layer.body.style.width !== `${boxWidth}px`) layer.body.style.width = `${boxWidth}px`;
      if (layer.body.style.height !== `${HEIGHT}px`) layer.body.style.height = `${HEIGHT}px`;
      layer.element.dataset.boxWidth = String(boxWidth);
      viewport.dataset.boxWidth = String(boxWidth);
      layer.update(module);
      layer.element.style.setProperty('--speech-text', settings.textColor);
      draw();
    },
    updateSpeech(message) {
      state = message;
      draw();
    },
    dispose() { disposed = true; },
  };
}
