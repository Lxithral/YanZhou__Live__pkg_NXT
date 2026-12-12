(() => {
  const NAV_KEY = 'yzb-nav-transition';
  const PAGE_ORDER = {
    '/': 0,
    '/control.html': 0,
    '/lyrics.html': 1,
  };
  // 兜底：CSS 变量读不到时的时长，正常情况下以 --page-leave / --page-enter 为准。
  const FALLBACK_LEAVE_MS = 120;
  const FALLBACK_ENTER_MS = 220;
  const FRESH_MS = 3000;
  // 动画结束后再等一小段，仍无跳转就当作导航失败，恢复页面。
  const RECOVER_MS = 2000;
  // 等首帧数据的最长时间；超过就先让内容进场，避免连接慢时一直空白。
  const READY_MAX_MS = 500;
  // 任何情况下页面都不能永远停在隐藏态。
  const ENTER_FAILSAFE_MS = 1800;

  function pageRank(input) {
    try {
      const url = new URL(input, location.href);
      if (url.origin !== location.origin) return -1;
      return Object.hasOwn(PAGE_ORDER, url.pathname) ? PAGE_ORDER[url.pathname] : -1;
    } catch {
      return -1;
    }
  }

  function directionBetween(fromUrl, toUrl) {
    const from = pageRank(fromUrl);
    const to = pageRank(toUrl);
    if (from < 0 || to < 0 || from === to) return '';
    return to > from ? 'forward' : 'back';
  }

  // 本脚本在 <head> 里、样式表之前执行，所以时长只能在需要时读，不能在顶层读。
  function msVar(name, fallback) {
    let raw = '';
    try {
      raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    } catch {
      return fallback;
    }
    if (!raw) return fallback;
    const value = Number.parseFloat(raw);
    if (!Number.isFinite(value)) return fallback;
    if (/ms$/u.test(raw)) return value;
    if (/s$/u.test(raw)) return value * 1000;
    return value;
  }

  const leaveMs = () => msVar('--page-leave', FALLBACK_LEAVE_MS);
  const enterMs = () => msVar('--page-enter', FALLBACK_ENTER_MS);

  // ── 首帧数据就绪信号 ───────────────────────────────────────────────
  // 两个页面都靠 /ws 取首帧数据，渲染前看到的是空骨架（预览空白、模块状态「—」、
  // 导播条空框）。监听首个连接建立即可，不必和业务脚本耦合。
  let contentReady = false;
  const readyListeners = new Set();

  function markContentReady() {
    if (contentReady) return;
    contentReady = true;
    for (const listener of readyListeners) listener();
    readyListeners.clear();
  }

  (function watchFirstSocket() {
    const Native = window.WebSocket;
    if (typeof Native !== 'function') return;
    function Wrapped(url, protocols) {
      const socket = protocols === undefined ? new Native(url) : new Native(url, protocols);
      socket.addEventListener('open', () => {
        // 连接建立后还要等服务器推送的首帧落进 DOM。
        requestAnimationFrame(() => requestAnimationFrame(markContentReady));
      }, { once: true });
      return socket;
    }
    Wrapped.prototype = Native.prototype;
    try {
      Object.setPrototypeOf(Wrapped, Native);
    } catch {}
    window.WebSocket = Wrapped;
  }());

  const root = document.documentElement;
  const reducedMotion = matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  let navigating = false;

  function clearTransitionAttrs() {
    delete root.dataset.pageEnter;
    delete root.dataset.pageEnterActive;
    delete root.dataset.pageLeave;
    navigating = false;
  }

  /** 等某个元素自身的动画结束；不依赖 animationend 的冒泡细节，超时也能继续。 */
  function whenSettled(element, timeoutMs, callback) {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      element.removeEventListener('animationend', onAnimationEnd);
      callback();
    };
    const onAnimationEnd = (event) => {
      if (event.target === element) finish();
    };
    element.addEventListener('animationend', onAnimationEnd);
    setTimeout(finish, timeoutMs);
  }

  // 进场：只在真正切页时做「先藏起来、等首帧数据再滑入」。
  // 直接打开/刷新页面不做这一步：首次打开本来就是从空白开始，内容逐步出现是正常的，
  // 硬等数据反而会多出一段「只有顶栏」的空档（实测数据到齐约 330ms），得不偿失。
  if (!reducedMotion) {
    let payload = null;
    try {
      const raw = sessionStorage.getItem(NAV_KEY);
      sessionStorage.removeItem(NAV_KEY);
      if (raw) payload = JSON.parse(raw);
    } catch {}
    const navigated = Boolean(payload)
      && (payload.dir === 'forward' || payload.dir === 'back')
      && Date.now() - Number(payload.ts || 0) < FRESH_MS;
    if (navigated) {
      const dir = payload.dir;
      root.dataset.pageEnter = dir;
      let playing = false;
      const play = () => {
        if (playing) return;
        playing = true;
        const shell = document.querySelector('.app-shell, .lyric-workspace');
        if (!shell) { clearTransitionAttrs(); return; }
        root.dataset.pageEnterActive = dir;
        whenSettled(shell, enterMs() + 80, clearTransitionAttrs);
      };
      addEventListener('DOMContentLoaded', () => {
        // 数据已到就直接播；否则等到就绪，最多等 READY_MAX_MS。
        if (contentReady) play();
        else {
          readyListeners.add(play);
          setTimeout(play, READY_MAX_MS);
        }
        setTimeout(play, ENTER_FAILSAFE_MS);
      }, { once: true });
    }
  }

  // 浏览器前进/后退命中 bfcache 时重置状态，避免页面停留在离场态
  addEventListener('pageshow', (event) => {
    if (event.persisted) {
      clearTransitionAttrs();
      const pill = document.querySelector('.page-nav-pill');
      if (pill) {
        pill.style.transform = '';
        pill.style.width = '';
      }
      for (const a of document.querySelectorAll('.page-nav a')) {
        a.classList.remove('is-nav-target', 'is-nav-leaving');
      }
    }
  });

  // 点击顶栏「主控台 / 歌词台」：胶囊即时滑向目标标签，工作区轻滑淡出后无闪屏跳转
  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target instanceof Element ? event.target.closest('.page-nav a[href]') : null;
    if (!link) return;
    if (link.getAttribute('aria-current') === 'page') {
      event.preventDefault();
      return;
    }
    const dir = directionBetween(location.href, link.href);
    if (!dir || navigating) return;

    if (reducedMotion) return;

    event.preventDefault();
    navigating = true;
    try { sessionStorage.setItem(NAV_KEY, JSON.stringify({ dir, ts: Date.now() })); } catch {}

    // 顶栏高亮胶囊物理滑动到目标按钮。先切换两边的字重，再量位置：
    // 字重 500↔600 会改变导航条宽度，先量会得到过期的终点。
    const nav = link.closest('.page-nav');
    const currentLink = nav?.querySelector('a[aria-current="page"]');
    const pill = currentLink?.querySelector('.page-nav-pill');
    if (currentLink) currentLink.classList.add('is-nav-leaving');
    link.classList.add('is-nav-target');
    if (currentLink && pill) {
      // 强制一次布局，确保上面两个字重 class 已经生效后再测量。
      void nav.offsetWidth;
      const fromRect = currentLink.getBoundingClientRect();
      const toRect = link.getBoundingClientRect();
      pill.style.width = `${toRect.width}px`;
      pill.style.transform = `translate3d(${toRect.left - fromRect.left}px, 0, 0)`;
    }

    root.dataset.pageLeave = dir;

    // 离场动画真正结束后再跳转，避免 opacity 0 之后还空等一个固定的魔法值。
    const shell = document.querySelector('.app-shell, .lyric-workspace');
    let started = false;
    const navigate = () => {
      if (started) return;
      started = true;
      location.assign(link.href);
    };
    if (shell) whenSettled(shell, leaveMs() + 80, navigate);
    else navigate();

    // 跳转被拦截时（404、离线、插件中断）页面不能永远停在 opacity 0。
    setTimeout(() => {
      if (location.href === link.href) return;
      clearTransitionAttrs();
      const target = document.querySelector(`.page-nav a[href="${new URL(link.href).pathname}"]`);
      target?.classList.remove('is-nav-target');
      document.querySelector('.page-nav a.is-nav-leaving')?.classList.remove('is-nav-leaving');
      if (pill) {
        pill.style.width = '';
        pill.style.transform = '';
      }
    }, leaveMs() + RECOVER_MS);
  });
})();
