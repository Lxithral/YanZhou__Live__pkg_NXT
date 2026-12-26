/**
 * 服务本机麦克风权限守卫（仅在 localhost / 127.0.0.1 / [::1] 启用）
 * - 未获得授权前持续申请（启动即试探、每 3.2s、回到焦点、点击页面自动重试），直到成功拿到授权；
 * - 局域网远程控制端（非本机 IP）完全静默不申请、不弹窗；
 * - 若被浏览器永久拦截（denied），常驻轻巧 DawnUI 顶部引导条，支持一键重新触发申请并实时响应权限变化。
 */

const RETRY_INTERVAL_MS = 3200;

export function isLocalHostOrigin(hostname = location.hostname) {
  const h = String(hostname || '').toLowerCase();
  return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
}

export function createLocalMicGuard({ onChange = () => {}, showBanner = true } = {}) {
  const localHost = isLocalHostOrigin();
  const media = navigator.mediaDevices;
  const supported = Boolean(media && typeof media.getUserMedia === 'function');
  const automated = Boolean(navigator.webdriver);

  let state = !localHost ? 'remote' : !supported ? 'unsupported' : 'prompt';
  let lastError = '';
  let requesting = false;
  let stopped = false;
  let retryTimer = 0;
  let permStatus = null;
  let bannerEl = null;

  function snapshot() {
    return {
      localHost,
      isLocal: localHost,
      supported,
      state, // 'remote' | 'unsupported' | 'prompt' | 'granted' | 'denied' | 'no-device'
      lastError,
      requesting,
    };
  }

  function emit() {
    syncBanner();
    onChange(snapshot());
  }

  function ensureBanner() {
    if (bannerEl || !showBanner || !localHost) return bannerEl;
    const bar = document.createElement('div');
    bar.id = 'micGuardBanner';
    bar.className = 'dawn-mic-banner';
    bar.setAttribute('role', 'status');
    bar.hidden = true;
    bar.innerHTML =
      '<span class="dawn-mic-dot" aria-hidden="true"></span>' +
      '<span class="dawn-mic-text" id="micGuardText">本机尚未获得麦克风权限，正在等待授权…</span>' +
      '<button type="button" class="dawn-mic-btn" id="micGuardRetry">立即申请权限</button>';
    document.body.append(bar);
    bar.querySelector('#micGuardRetry').addEventListener('click', () => {
      requestNow({ manual: true });
    });
    bannerEl = bar;
    return bar;
  }

  function syncBanner() {
    if (!showBanner || !localHost || automated) return;
    const bar = ensureBanner();
    if (!bar) return;
    const textEl = bar.querySelector('#micGuardText');
    if (state === 'granted' || state === 'remote' || state === 'unsupported' || state === 'no-device') {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    bar.dataset.state = state;
    textEl.textContent = state === 'denied'
      ? '本机麦克风权限已被浏览器拦截：请点击地址栏左侧图标设为「允许」，或点右侧重试'
      : '服务本机尚未取得麦克风权限，请点击「允许」以启用语音字幕与音量监测';
  }

  function clearRetry() {
    clearTimeout(retryTimer);
    retryTimer = 0;
  }

  function scheduleRetry() {
    clearRetry();
    if (stopped || !localHost || !supported || automated) return;
    if (state === 'granted' || state === 'no-device') return;
    retryTimer = setTimeout(() => {
      retryTimer = 0;
      if (document.visibilityState === 'visible') {
        requestNow({ manual: false });
      } else {
        scheduleRetry();
      }
    }, RETRY_INTERVAL_MS);
  }

  async function queryPermissionState() {
    if (!navigator.permissions?.query) return null;
    try {
      const status = await navigator.permissions.query({ name: 'microphone' });
      if (!permStatus) {
        permStatus = status;
        status.onchange = () => {
          if (stopped) return;
          if (status.state === 'granted') {
            state = 'granted';
            lastError = '';
            clearRetry();
            emit();
            window.dispatchEvent(new CustomEvent('yzb:mic-granted'));
          } else if (status.state === 'denied') {
            state = 'denied';
            emit();
            scheduleRetry();
          } else {
            state = 'prompt';
            emit();
            requestNow({ manual: false });
          }
        };
      }
      return status.state;
    } catch {
      return null;
    }
  }

  async function requestNow(arg = {}) {
    const manual = typeof arg === 'object' && arg !== null ? Boolean(arg.manual) : Boolean(arg);
    if (stopped || !localHost || !supported || requesting) return snapshot();
    if (!manual && automated) return snapshot();
    if (state === 'granted') return snapshot();
    requesting = true;
    emit();
    try {
      const stream = await media.getUserMedia({ audio: true });
      stream.getTracks().forEach((track) => track.stop());
      state = 'granted';
      lastError = '';
      clearRetry();
      emit();
      window.dispatchEvent(new CustomEvent('yzb:mic-granted'));
      return snapshot();
    } catch (error) {
      const name = error?.name || '';
      if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        state = 'no-device';
        lastError = '未检测到麦克风输入设备';
        clearRetry();
      } else if (name === 'NotReadableError') {
        lastError = '麦克风设备当前被其他程序占用';
        scheduleRetry();
      } else {
        const perm = await queryPermissionState();
        state = perm === 'denied' ? 'denied' : 'prompt';
        lastError = state === 'denied' ? '麦克风权限被浏览器阻止' : '等待用户允许麦克风权限';
        scheduleRetry();
      }
      emit();
      return snapshot();
    } finally {
      requesting = false;
      emit();
    }
  }

  const onInteraction = () => {
    if (stopped || !localHost || automated) return;
    if (state === 'prompt') requestNow({ manual: false });
  };
  const onFocus = () => {
    if (stopped || !localHost || automated) return;
    if (state !== 'granted' && state !== 'no-device') {
      queryPermissionState().then((perm) => {
        if (perm === 'granted') {
          state = 'granted';
          lastError = '';
          clearRetry();
          emit();
          window.dispatchEvent(new CustomEvent('yzb:mic-granted'));
        } else if (perm !== 'denied') {
          requestNow({ manual: false });
        }
      });
    }
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') onFocus();
  };

  if (localHost && supported) {
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    document.addEventListener('pointerdown', onInteraction, { passive: true });
    queryPermissionState().then((perm) => {
      if (stopped) return;
      if (perm === 'granted') {
        state = 'granted';
        emit();
        window.dispatchEvent(new CustomEvent('yzb:mic-granted'));
      } else {
        if (perm === 'denied') state = 'denied';
        emit();
        if (!automated) requestNow({ manual: false });
      }
    });
  } else {
    emit();
  }

  return {
    start() { return snapshot(); },
    getSnapshot: snapshot,
    requestNow,
    stop() {
      stopped = true;
      clearRetry();
      if (permStatus) permStatus.onchange = null;
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      document.removeEventListener('pointerdown', onInteraction);
      bannerEl?.remove();
      bannerEl = null;
    },
  };
}
