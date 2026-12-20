/**
 * 底部导播条的显示 / 隐藏开关（含按钮微交互与底栏丝滑展开/收起动效）。
 * 开关在页面右上角，状态存本机 localStorage，主控台与歌词台共用。
 */
const STORAGE_KEY = 'yanzhou-deck-visible';
const EXPAND_MS = 250;
const COLLAPSE_MS = 200;
const EXPAND_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';
const COLLAPSE_EASE = 'cubic-bezier(0.4, 0, 0.2, 1)';
const COLLAPSED_FRAME = {
  height: '0px',
  minHeight: '0px',
  paddingTop: '0px',
  paddingBottom: '0px',
  marginBottom: '0px',
  opacity: '0',
  transform: 'translate3d(0, 10px, 0) scale(0.992)',
};

function readVisible() {
  try { return localStorage.getItem(STORAGE_KEY) !== '0'; } catch { return true; }
}

function reducedMotion() {
  return Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

function snapshotFrame(element) {
  const cs = getComputedStyle(element);
  return {
    height: `${element.getBoundingClientRect().height}px`,
    minHeight: '0px',
    paddingTop: cs.paddingTop,
    paddingBottom: cs.paddingBottom,
    marginBottom: cs.marginBottom,
    opacity: cs.opacity,
    transform: cs.transform === 'none' ? 'translate3d(0, 0, 0) scale(1)' : cs.transform,
  };
}

export function bindDeckVisibility(toggle, deck) {
  if (!toggle || !deck) return;
  let visible = readVisible();
  let activeAnimation = null;
  let pulseTimer = 0;

  const syncButton = () => {
    toggle.setAttribute('aria-pressed', String(visible));
    toggle.setAttribute('aria-label', visible ? '隐藏底部导播条' : '显示底部导播条');
  };

  const triggerTogglePulse = (showing) => {
    clearTimeout(pulseTimer);
    toggle.classList.remove('is-toggling-on', 'is-toggling-off');
    if (reducedMotion()) return;
    void toggle.offsetWidth;
    const cls = showing ? 'is-toggling-on' : 'is-toggling-off';
    toggle.classList.add(cls);
    pulseTimer = setTimeout(() => toggle.classList.remove(cls), 320);
  };

  const applyImmediate = () => {
    if (activeAnimation) {
      const prev = activeAnimation;
      activeAnimation = null;
      prev.cancel();
    }
    deck.classList.remove('is-deck-animating');
    deck.hidden = !visible;
    syncButton();
  };

  const applyAnimated = () => {
    syncButton();
    triggerTogglePulse(visible);

    if (!visible && deck.contains(document.activeElement) && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }

    if (reducedMotion() || typeof deck.animate !== 'function') {
      applyImmediate();
      return;
    }

    let inFlightFrom = null;
    if (activeAnimation) {
      inFlightFrom = snapshotFrame(deck);
      const prev = activeAnimation;
      activeAnimation = null;
      prev.cancel();
      deck.classList.remove('is-deck-animating');
    }

    if (visible) {
      if (!deck.hidden && !inFlightFrom) return;
      deck.hidden = false;
      const targetHeight = deck.getBoundingClientRect().height;
      if (!(targetHeight > 0)) return;
      const cs = getComputedStyle(deck);
      const toFrame = {
        height: `${targetHeight}px`,
        minHeight: '0px',
        paddingTop: cs.paddingTop,
        paddingBottom: cs.paddingBottom,
        marginBottom: cs.marginBottom,
        opacity: '1',
        transform: 'translate3d(0, 0, 0) scale(1)',
      };
      const fromFrame = inFlightFrom ?? COLLAPSED_FRAME;
      deck.classList.add('is-deck-animating');
      const anim = deck.animate([fromFrame, toFrame], { duration: EXPAND_MS, easing: EXPAND_EASE });
      activeAnimation = anim;
      anim.finished.then(() => {
        if (activeAnimation !== anim) return;
        activeAnimation = null;
        deck.classList.remove('is-deck-animating');
      }, () => {});
    } else {
      if (deck.hidden) return;
      const fromFrame = inFlightFrom ?? snapshotFrame(deck);
      if (parseFloat(fromFrame.height) <= 0) {
        deck.hidden = true;
        return;
      }
      deck.classList.add('is-deck-animating');
      const anim = deck.animate([fromFrame, COLLAPSED_FRAME], {
        duration: COLLAPSE_MS,
        easing: COLLAPSE_EASE,
        fill: 'forwards',
      });
      activeAnimation = anim;
      anim.finished.then(() => {
        if (activeAnimation !== anim) return;
        activeAnimation = null;
        deck.hidden = true;
        anim.cancel();
        deck.classList.remove('is-deck-animating');
      }, () => {});
    }
  };

  toggle.addEventListener('click', () => {
    visible = !visible;
    try { localStorage.setItem(STORAGE_KEY, visible ? '1' : '0'); } catch {}
    applyAnimated();
  });

  window.addEventListener('storage', ({ key }) => {
    if (key !== STORAGE_KEY) return;
    const next = readVisible();
    if (next === visible) return;
    visible = next;
    if (document.hidden) applyImmediate();
    else applyAnimated();
  });

  applyImmediate();
}
