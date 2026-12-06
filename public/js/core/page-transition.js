(() => {
  const NAV_KEY = 'yzb-nav-transition';
  const PAGE_ORDER = {
    '/': 0,
    '/control.html': 0,
    '/lyrics.html': 1,
  };
  const LEAVE_MS = 165;
  const ENTER_MAX_MS = 380;
  const FRESH_MS = 3000;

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

  const root = document.documentElement;
  const reducedMotion = matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  let navigating = false;

  function clearTransitionAttrs() {
    delete root.dataset.pageEnter;
    delete root.dataset.pageLeave;
    navigating = false;
  }

  // 进入目标页时：在首帧绘制前读取方向并触发方向性滑入动画
  if (!reducedMotion) {
    let payload = null;
    try {
      const raw = sessionStorage.getItem(NAV_KEY);
      sessionStorage.removeItem(NAV_KEY);
      if (raw) payload = JSON.parse(raw);
    } catch {}
    if (payload && (payload.dir === 'forward' || payload.dir === 'back') && Date.now() - Number(payload.ts || 0) < FRESH_MS) {
      root.dataset.pageEnter = payload.dir;
      addEventListener('DOMContentLoaded', () => {
        const ws = document.querySelector('.app-shell, .lyric-workspace');
        if (!ws) { clearTransitionAttrs(); return; }
        ws.addEventListener('animationend', (e) => {
          if (e.target === ws) clearTransitionAttrs();
        }, { once: true });
        setTimeout(clearTransitionAttrs, ENTER_MAX_MS);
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

    // 顶栏高亮胶囊物理滑动到目标按钮
    const nav = link.closest('.page-nav');
    const currentLink = nav?.querySelector('a[aria-current="page"]');
    const pill = currentLink?.querySelector('.page-nav-pill');
    if (currentLink && pill) {
      const fromRect = currentLink.getBoundingClientRect();
      const toRect = link.getBoundingClientRect();
      const dx = toRect.left - fromRect.left;
      currentLink.classList.add('is-nav-leaving');
      link.classList.add('is-nav-target');
      pill.style.width = `${toRect.width}px`;
      pill.style.transform = `translate3d(${dx}px, 0, 0)`;
    }

    root.dataset.pageLeave = dir;
    setTimeout(() => {
      location.assign(link.href);
    }, LEAVE_MS);
  });
})();
