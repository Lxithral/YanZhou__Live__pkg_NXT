(() => {
  const key = 'yzb-theme';
  const system = matchMedia('(prefers-color-scheme: light)');
  const options = ['auto', 'light', 'dark'];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

  let switchTimer = 0;
  let lastResolvedTheme = null;

  function triggerPageCrossfade() {
    if (reducedMotion.matches) return;
    const root = document.documentElement;
    root.classList.add('is-theme-switching');
    clearTimeout(switchTimer);
    switchTimer = setTimeout(() => {
      root.classList.remove('is-theme-switching');
      switchTimer = 0;
    }, 260);
  }

  function readPreference() {
    const saved = localStorage.getItem(key);
    return options.includes(saved) ? saved : 'auto';
  }

  function resolveTheme(preference) {
    return preference === 'auto' ? (system.matches ? 'light' : 'dark') : preference;
  }

  function apply({ animate = true } = {}) {
    const preference = readPreference();
    const theme = resolveTheme(preference);
    const themeChanged = lastResolvedTheme !== null && lastResolvedTheme !== theme;

    if (themeChanged && animate) {
      triggerPageCrossfade();
    }
    lastResolvedTheme = theme;

    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    for (const button of document.querySelectorAll('[data-theme-option]')) {
      const selected = button.dataset.themeOption === preference;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    }
    for (const dn of document.querySelectorAll('.dn')) {
      dn.classList.toggle('night', theme === 'dark');
    }
    for (const ctl of document.querySelectorAll('.dawn-theme-ctl')) {
      ctl.dataset.themePreference = preference;
      ctl.dataset.themeResolved = theme;
    }
  }

  apply({ animate: false });
  system.addEventListener('change', () => apply({ animate: true }));
  addEventListener('storage', (event) => {
    if (event.key === key || event.key === null) apply({ animate: true });
  });

  // 同步由其他脚本（如 OBS 停靠面板 #dockThemeBtn）触发的 data-theme 切换
  new MutationObserver(() => {
    const current = document.documentElement.dataset.theme;
    if (current !== 'light' && current !== 'dark') return;
    const changed = lastResolvedTheme !== null && lastResolvedTheme !== current;
    if (changed) triggerPageCrossfade();
    lastResolvedTheme = current;
    for (const dn of document.querySelectorAll('.dn')) {
      dn.classList.toggle('night', current === 'dark');
    }
  }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  document.addEventListener('DOMContentLoaded', () => {
    for (const button of document.querySelectorAll('[data-theme-option]')) {
      button.addEventListener('click', (event) => {
        const requested = button.dataset.themeOption;
        const currentPref = readPreference();
        const currentResolved = resolveTheme(currentPref);
        let next = requested;
        // 真实用户点击日夜胶囊任意处时，若点击方向与当前生效主题一致，立即反向切换（CSS 过渡原生中途可打断反转）
        if (event.isTrusted && (requested === 'light' || requested === 'dark') && currentPref !== 'auto' && requested === currentResolved) {
          next = currentResolved === 'dark' ? 'light' : 'dark';
        }
        localStorage.setItem(key, next);
        apply({ animate: true });
      });
    }
    apply({ animate: false });
    // 兜底释放首帧遮罩，避免脚本异常或网络卡顿时页面长时间不可见
    setTimeout(() => document.body?.classList.remove('is-hydrating'), 450);
  });
})();
