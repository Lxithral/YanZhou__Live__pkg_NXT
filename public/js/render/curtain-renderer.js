import { computeCountdownState, MIN_STEALTH_PACE } from './countdown-renderer.js';
import { onClockSync } from '../core/server-clock.js';

const STYLE_ID = 'yanzhou-curtain-renderer-style';

export const DEFAULT_CURTAIN_COUNTDOWN_STATE = Object.freeze({
  label: '距离开场',
  target: '',
  stretch: null,
});

export const DEFAULT_CURTAIN_STATE = Object.freeze({
  mode: 'off',
  title: '序幕将启 · 静候华章',
  subtitle: '中山市烟洲中学 · 校园直播',
  showMark: true,
  showCountdown: false,
  blackTitle: '直播信号调试中',
  blackSubtitle: '现场正在快速处理，稍候恢复播出 · 中山市烟洲中学',
  blackShowText: true,
  countdown: DEFAULT_CURTAIN_COUNTDOWN_STATE,
});

const CSS = `
.curtain-stage {
  position: absolute;
  inset: 0;
  width: 1920px;
  height: 1080px;
  z-index: 9999;
  pointer-events: none;
  overflow: hidden;
  contain: layout style;
}

/* ═══════════════ 纯黑应急遮幕（电影感平滑淡入淡出 + 克制广电级应急排印） ═══════════════ */
.curtain-black {
  position: absolute;
  inset: 0;
  z-index: 2;
  background: #000000;
  opacity: 0;
  will-change: opacity;
  transition: opacity 480ms cubic-bezier(.25, .1, .25, 1);
}
.curtain-stage.is-black-top .curtain-black { z-index: 5; }
.curtain-stage.is-black-on .curtain-black { opacity: 1; }

.curtain-black-center {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 20px;
  padding: 80px 140px;
  text-align: center;
  background: radial-gradient(ellipse 52% 46% at 50% 50%, rgba(255, 255, 255, .038) 0%, transparent 74%);
  opacity: 0;
  transform: translate3d(0, 12px, 0);
  transition: opacity 320ms ease 0ms, transform 360ms cubic-bezier(.22, 1, .36, 1) 0ms;
}
.curtain-black-center[hidden] { display: none; }
.curtain-stage.is-black-on .curtain-black-center {
  opacity: 1;
  transform: translate3d(0, 0, 0);
  transition: opacity 420ms ease 180ms, transform 460ms cubic-bezier(.22, 1, .36, 1) 180ms;
}
.curtain-black-signal {
  display: inline-flex;
  align-items: center;
  gap: 16px;
  width: 220px;
  margin-bottom: 4px;
}
.curtain-black-signal::before,
.curtain-black-signal::after {
  content: '';
  flex: 1;
  height: 1px;
}
.curtain-black-signal::before { background: linear-gradient(90deg, transparent, rgba(255, 255, 255, .28)); }
.curtain-black-signal::after { background: linear-gradient(90deg, rgba(255, 255, 255, .28), transparent); }
.curtain-black-signal i {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: #e5b869;
  box-shadow: 0 0 0 4px rgba(229, 184, 105, .18), 0 0 14px rgba(229, 184, 105, .55);
  animation: curtain-standby-pulse 2.6s ease-in-out infinite;
}
@keyframes curtain-standby-pulse {
  0%, 100% { opacity: 1; transform: scale(1); }
  50% { opacity: .48; transform: scale(.86); }
}
.curtain-black-title {
  margin: 0;
  font-family: 'MiSans', system-ui, sans-serif;
  font-size: 54px;
  font-weight: 560;
  line-height: 1.2;
  letter-spacing: .16em;
  padding-left: .16em;
  color: #f3f1ec;
  text-shadow: 0 4px 24px rgba(0, 0, 0, .6);
  max-width: 1440px;
  overflow-wrap: anywhere;
}
.curtain-black-title:empty { display: none; }
.curtain-black-subtitle {
  margin: -2px 0 0;
  font-family: 'MiSans', system-ui, sans-serif;
  font-size: 24px;
  font-weight: 450;
  line-height: 1.45;
  letter-spacing: .12em;
  padding-left: .12em;
  color: rgba(232, 232, 238, .62);
  max-width: 1360px;
  overflow-wrap: anywhere;
}
.curtain-black-subtitle:empty { display: none; }

/* ═══════════════ 朱红剧场绒幕（左右对开合幕 / 拉开 + 内置正中下方鎏金倒计时） ═══════════════ */
.curtain-crimson {
  position: absolute;
  inset: 0;
  z-index: 3;
  overflow: hidden;
}
.curtain-stage.is-crimson-top .curtain-crimson { z-index: 5; }

.curtain-wing {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 50.08%;
  will-change: transform;
  background-color: #651118;
  background-image:
    linear-gradient(180deg, rgba(16, 2, 5, .62) 0%, rgba(28, 4, 8, .16) 15%, transparent 34%, rgba(24, 3, 7, .14) 76%, rgba(12, 1, 4, .56) 100%),
    radial-gradient(120% 70% at 100% 0%, rgba(255, 214, 148, .22) 0%, transparent 66%),
    repeating-linear-gradient(90deg,
      rgba(22, 2, 6, .46) 0px,
      rgba(166, 40, 42, .34) 36px,
      rgba(74, 10, 16, .24) 72px,
      rgba(186, 48, 46, .26) 104px,
      rgba(22, 2, 6, .46) 144px),
    repeating-linear-gradient(90deg,
      rgba(255, 206, 146, .06) 0px,
      transparent 28px,
      rgba(10, 1, 3, .22) 58px,
      transparent 92px);
  box-shadow: inset 0 0 80px rgba(18, 2, 5, .45);
  transition: transform 820ms cubic-bezier(.42, .02, .22, 1) 140ms;
}
.curtain-wing.is-left {
  left: 0;
  transform: translate3d(-102%, 0, 0);
}
.curtain-wing.is-right {
  right: 0;
  transform: translate3d(102%, 0, 0);
  background-image:
    linear-gradient(180deg, rgba(16, 2, 5, .62) 0%, rgba(28, 4, 8, .16) 15%, transparent 34%, rgba(24, 3, 7, .14) 76%, rgba(12, 1, 4, .56) 100%),
    radial-gradient(120% 70% at 0% 0%, rgba(255, 214, 148, .22) 0%, transparent 66%),
    repeating-linear-gradient(90deg,
      rgba(22, 2, 6, .46) 0px,
      rgba(166, 40, 42, .34) 36px,
      rgba(74, 10, 16, .24) 72px,
      rgba(186, 48, 46, .26) 104px,
      rgba(22, 2, 6, .46) 144px),
    repeating-linear-gradient(90deg,
      rgba(255, 206, 146, .06) 0px,
      transparent 28px,
      rgba(10, 1, 3, .22) 58px,
      transparent 92px);
}

/* 对开合拢边缘极细香槟金镶边（开合运动中闪耀，合拢到位后柔和融入绒幕，不割裂中央校徽） */
.curtain-wing::after {
  content: '';
  position: absolute;
  top: 0;
  bottom: 0;
  width: 2px;
  background: linear-gradient(180deg, rgba(232, 198, 127, .3) 0%, rgba(247, 224, 168, .78) 50%, rgba(232, 198, 127, .3) 100%);
  box-shadow: 0 0 16px rgba(20, 2, 5, .6);
  opacity: .85;
  transition: opacity 220ms ease 0ms;
}
.curtain-wing.is-left::after { right: 0; }
.curtain-wing.is-right::after { left: 0; }
.curtain-stage.is-crimson-on .curtain-wing::after {
  opacity: 0;
  transition: opacity 380ms ease 460ms;
}

/* 顶幕鎏金微光压条（合拢时柔和亮起） */
.curtain-valance {
  position: absolute;
  inset: 0 0 auto;
  height: 6px;
  z-index: 2;
  background: linear-gradient(90deg, transparent 4%, #d6a95d 26%, #fae5ae 50%, #d6a95d 74%, transparent 96%);
  box-shadow: 0 2px 18px rgba(246, 214, 142, .42);
  opacity: 0;
  transition: opacity 400ms ease 0ms;
}

.curtain-stage.is-crimson-on .curtain-wing {
  transform: translate3d(0, 0, 0);
  transition: transform 820ms cubic-bezier(.22, .96, .32, 1) 0ms;
}
.curtain-stage.is-crimson-on .curtain-valance {
  opacity: .92;
  transition: opacity 520ms ease 260ms;
}

/* 中央烟洲校徽、鎏金标题与绝对居中倒计时（严格水平居中排布，绝不偏移） */
.curtain-center {
  position: absolute;
  inset: 0;
  z-index: 3;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 20px;
  padding: 56px 120px;
  text-align: center;
  background: radial-gradient(ellipse 56% 54% at 50% 50%, rgba(44, 4, 9, .56) 0%, rgba(44, 4, 9, .18) 54%, transparent 78%);
  opacity: 0;
  transform: translate3d(0, 18px, 0) scale(.97);
  will-change: opacity, transform;
  transition: opacity 220ms ease-out 0ms, transform 240ms ease-out 0ms;
}
.curtain-stage.is-crimson-on .curtain-center {
  opacity: 1;
  transform: translate3d(0, 0, 0) scale(1);
  transition: opacity 480ms cubic-bezier(.22, 1, .36, 1) 360ms, transform 540ms cubic-bezier(.22, 1, .36, 1) 360ms;
}

.curtain-mark-wrap {
  position: relative;
  display: grid;
  place-items: center;
}
.curtain-mark-wrap[hidden] { display: none; }
.curtain-mark-wrap::before {
  content: '';
  position: absolute;
  width: 240px;
  height: 240px;
  border-radius: 50%;
  background: radial-gradient(circle, rgba(248, 220, 152, .22) 0%, rgba(232, 198, 127, .06) 48%, transparent 72%);
}
.curtain-mark {
  position: relative;
  display: block;
  width: auto;
  height: 142px;
  filter: drop-shadow(0 6px 20px rgba(24, 2, 6, .62));
}

.curtain-ornament {
  display: inline-flex;
  align-items: center;
  gap: 14px;
  width: 320px;
}
.curtain-ornament[hidden] { display: none; }
.curtain-ornament::before,
.curtain-ornament::after {
  content: '';
  flex: 1;
  height: 1.5px;
}
.curtain-ornament::before { background: linear-gradient(90deg, transparent 0%, rgba(243, 219, 160, .75) 100%); }
.curtain-ornament::after { background: linear-gradient(90deg, rgba(243, 219, 160, .75) 0%, transparent 100%); }
.curtain-ornament i {
  width: 8px;
  height: 8px;
  transform: rotate(45deg);
  background: linear-gradient(135deg, #fff3cc 0%, #d4a454 100%);
  box-shadow: 0 0 10px rgba(246, 218, 152, .65);
}

.curtain-title {
  margin: 0;
  font-family: 'KaiTi', 'STKaiti', 'Kaiti SC', 'MiSans', serif;
  font-size: 76px;
  font-weight: 500;
  line-height: 1.15;
  letter-spacing: .16em;
  padding-left: .16em;
  color: #f7e2ae;
  text-shadow: 0 2px 0 #b8843c, 0 8px 28px rgba(20, 2, 6, .72);
  max-width: 1520px;
  overflow-wrap: anywhere;
}
.curtain-title:empty { display: none; }

.curtain-subtitle {
  margin: -4px 0 0;
  font-family: 'MiSans', system-ui, sans-serif;
  font-size: 26px;
  font-weight: 500;
  line-height: 1.35;
  letter-spacing: .24em;
  padding-left: .24em;
  color: rgba(245, 224, 178, .84);
  text-shadow: 0 2px 10px rgba(20, 2, 6, .62);
  max-width: 1460px;
  overflow-wrap: anywhere;
}
.curtain-subtitle:empty { display: none; }

/* ═══════════════ 内置独立幕布倒计时（固定正中下方 · 朱红剧场鎏金计时铭牌） ═══════════════ */
.curtain-cd-slot {
  display: grid;
  grid-template-rows: 0fr;
  margin-top: 0;
  opacity: 0;
  transform: translate3d(0, 14px, 0) scale(.96);
  transition:
    grid-template-rows 460ms cubic-bezier(.22, 1, .36, 1),
    margin-top 460ms cubic-bezier(.22, 1, .36, 1),
    opacity 320ms ease,
    transform 440ms cubic-bezier(.22, 1, .36, 1);
}
.curtain-stage.is-crimson-on.is-curtain-cd-on .curtain-cd-slot {
  grid-template-rows: 1fr;
  margin-top: 18px;
  opacity: 1;
  transform: translate3d(0, 0, 0) scale(1);
}
.curtain-cd-inner {
  min-height: 0;
  overflow: hidden;
  padding: 0 64px;
  margin: 0 -64px;
  transition:
    padding 460ms cubic-bezier(.22, 1, .36, 1),
    margin 460ms cubic-bezier(.22, 1, .36, 1);
}
.curtain-stage.is-crimson-on.is-curtain-cd-on .curtain-cd-inner {
  padding: 20px 64px 68px;
  margin: -20px -64px -56px;
}
.curtain-cd-card {
  position: relative;
  display: grid;
  justify-items: center;
  row-gap: 12px;
  min-width: 396px;
  padding: 20px 54px 24px;
  border-radius: 22px;
  border: 1px solid rgba(245, 218, 158, .38);
  background: linear-gradient(180deg, rgba(84, 14, 22, .54) 0%, rgba(44, 5, 10, .7) 100%);
  box-shadow:
    inset 0 1px 0 rgba(255, 240, 198, .34),
    inset 0 -1px 0 rgba(20, 2, 5, .52),
    0 12px 28px rgba(22, 2, 6, .38);
  backdrop-filter: blur(16px) saturate(1.18);
  -webkit-backdrop-filter: blur(16px) saturate(1.18);
}
.curtain-cd-card::before {
  content: '';
  position: absolute;
  top: -1px;
  left: 50%;
  width: 128px;
  height: 2px;
  transform: translateX(-50%);
  border-radius: 999px;
  background: linear-gradient(90deg, transparent, #fae4aa, transparent);
  opacity: .92;
}
.curtain-cd-label {
  display: inline-flex;
  align-items: center;
  gap: 14px;
  font-family: 'MiSans', system-ui, sans-serif;
  font-size: 24px;
  font-weight: 500;
  letter-spacing: .28em;
  padding-left: .28em;
  color: rgba(248, 229, 184, .92);
  white-space: nowrap;
  text-shadow: 0 2px 10px rgba(20, 2, 5, .62);
}
.curtain-cd-label[hidden] { display: none; }
.curtain-cd-label::before,
.curtain-cd-label::after {
  content: '';
  width: 34px;
  height: 1px;
}
.curtain-cd-label::before { background: linear-gradient(90deg, transparent, rgba(247, 224, 168, .72)); }
.curtain-cd-label::after { background: linear-gradient(90deg, rgba(247, 224, 168, .72), transparent); }
.curtain-cd-value {
  display: flex;
  align-items: baseline;
  font-family: 'MiSans', system-ui, sans-serif;
  font-size: 82px;
  font-weight: 600;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.curtain-cd-num {
  min-width: 1.32em;
  text-align: center;
  background: linear-gradient(180deg, #fff8e2 0%, #f7dfa0 56%, #d9a959 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  filter: drop-shadow(0 3px 10px rgba(20, 2, 5, .64));
}
.curtain-cd-unit {
  font-size: 26px;
  font-weight: 500;
  letter-spacing: .08em;
  color: rgba(244, 214, 152, .86);
  margin: 0 .32em 0 .08em;
  text-shadow: 0 2px 8px rgba(20, 2, 5, .56);
}
.curtain-cd-unit:last-child { margin-right: 0; }

/* 首帧即时恢复与减动效保护 */
.curtain-stage.is-instant,
.curtain-stage.is-instant *,
.curtain-stage.is-instant *::before,
.curtain-stage.is-instant *::after {
  transition-duration: 0ms !important;
  transition-delay: 0ms !important;
}
@media (prefers-reduced-motion: reduce) {
  .curtain-stage *,
  .curtain-stage *::before,
  .curtain-stage *::after {
    transition-duration: 0ms !important;
    transition-delay: 0ms !important;
    animation: none !important;
  }
}
`;

function installStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CSS;
  document.head.append(style);
}

const pad2 = (value) => String(value).padStart(2, '0');

export function createCurtainRenderer(container) {
  installStyles();
  const stage = document.createElement('div');
  stage.className = 'curtain-stage';
  stage.dataset.curtainMode = 'off';
  stage.dataset.curtainCountdown = 'false';
  stage.setAttribute('aria-hidden', 'true');
  stage.innerHTML = `
    <div class="curtain-black">
      <div class="curtain-black-center">
        <div class="curtain-black-signal"><i></i></div>
        <h2 class="curtain-black-title"></h2>
        <p class="curtain-black-subtitle"></p>
      </div>
    </div>
    <div class="curtain-crimson">
      <div class="curtain-wing is-left"></div>
      <div class="curtain-wing is-right"></div>
      <div class="curtain-valance"></div>
      <div class="curtain-center">
        <div class="curtain-mark-wrap">
          <img class="curtain-mark" src="/assets/mark-emblem.png" alt="" width="238" height="254">
        </div>
        <div class="curtain-ornament"><i></i></div>
        <h2 class="curtain-title"></h2>
        <p class="curtain-subtitle"></p>
        <div class="curtain-cd-slot" aria-hidden="true">
          <div class="curtain-cd-inner">
            <div class="curtain-cd-card">
              <div class="curtain-cd-label" hidden></div>
              <div class="curtain-cd-value" role="timer">
                <span class="curtain-cd-num" data-curtain-part="minutes">--</span><span class="curtain-cd-unit">分</span><span class="curtain-cd-num" data-curtain-part="seconds">--</span><span class="curtain-cd-unit">秒</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;
  container.append(stage);

  const blackCenter = stage.querySelector('.curtain-black-center');
  const blackTitleEl = stage.querySelector('.curtain-black-title');
  const blackSubtitleEl = stage.querySelector('.curtain-black-subtitle');
  const markWrap = stage.querySelector('.curtain-mark-wrap');
  const ornament = stage.querySelector('.curtain-ornament');
  const titleEl = stage.querySelector('.curtain-title');
  const subtitleEl = stage.querySelector('.curtain-subtitle');
  const cdSlot = stage.querySelector('.curtain-cd-slot');
  const cdLabelEl = stage.querySelector('.curtain-cd-label');
  const cdMinEl = stage.querySelector('[data-curtain-part="minutes"]');
  const cdSecEl = stage.querySelector('[data-curtain-part="seconds"]');

  let currentMode = 'off';
  let currentCd = { ...DEFAULT_CURTAIN_COUNTDOWN_STATE };
  let showCd = false;
  let initialized = false;
  let disposed = false;
  let crossTimer = 0;
  let cdTimer = 0;

  function scheduleCdNext(displayMs, pace) {
    clearTimeout(cdTimer);
    cdTimer = 0;
    if (disposed || displayMs <= 0) return;
    const nextDisplayFlip = (displayMs % 1000) || 1000;
    const realWait = Math.ceil(nextDisplayFlip / Math.max(MIN_STEALTH_PACE, pace || 1));
    cdTimer = setTimeout(tickCountdown, Math.min(2400, realWait + 15));
  }

  function tickCountdown() {
    if (disposed) return;
    let minutes = '--';
    let seconds = '--';
    const state = computeCountdownState(currentCd);
    if (state.hasTarget) {
      const totalSeconds = Math.max(0, Math.ceil(state.displayMs / 1000));
      minutes = pad2(Math.floor(totalSeconds / 60));
      seconds = pad2(totalSeconds % 60);
    }
    if (cdMinEl.textContent !== minutes) cdMinEl.textContent = minutes;
    if (cdSecEl.textContent !== seconds) cdSecEl.textContent = seconds;
    if (state.hasTarget && currentMode === 'crimson' && showCd) {
      scheduleCdNext(state.displayMs, state.pace);
    } else {
      clearTimeout(cdTimer);
      cdTimer = 0;
    }
  }

  const offSync = onClockSync(() => {
    if (currentMode === 'crimson' && showCd) tickCountdown();
  });
  const onVisible = () => {
    if (!document.hidden && currentMode === 'crimson' && showCd) tickCountdown();
  };
  document.addEventListener('visibilitychange', onVisible);

  function applyInstant(fn) {
    stage.classList.add('is-instant');
    fn();
    void stage.offsetWidth;
    stage.classList.remove('is-instant');
  }

  function update(rawCurtain, { immediate = false } = {}) {
    const cfg = {
      ...DEFAULT_CURTAIN_STATE,
      ...(rawCurtain ?? {}),
      countdown: { ...DEFAULT_CURTAIN_COUNTDOWN_STATE, ...(rawCurtain?.countdown ?? {}) },
    };
    const nextMode = ['off', 'black', 'crimson'].includes(cfg.mode) ? cfg.mode : 'off';
    const title = String(cfg.title ?? '').trim();
    const subtitle = String(cfg.subtitle ?? '').trim();
    const showMark = cfg.showMark !== false;
    const blackTitle = String(cfg.blackTitle ?? '').trim();
    const blackSubtitle = String(cfg.blackSubtitle ?? '').trim();
    const blackShowText = cfg.blackShowText !== false && Boolean(blackTitle || blackSubtitle);
    const cdLabel = String(cfg.countdown.label ?? '').trim();

    currentCd = cfg.countdown;
    showCd = nextMode === 'crimson' && Boolean(cfg.showCountdown);

    if (titleEl.textContent !== title) titleEl.textContent = title;
    if (subtitleEl.textContent !== subtitle) subtitleEl.textContent = subtitle;
    markWrap.hidden = !showMark;
    ornament.hidden = !showMark && !title && !subtitle;

    if (blackTitleEl.textContent !== blackTitle) blackTitleEl.textContent = blackTitle;
    if (blackSubtitleEl.textContent !== blackSubtitle) blackSubtitleEl.textContent = blackSubtitle;
    blackCenter.hidden = !blackShowText;

    if (cdLabelEl.textContent !== cdLabel) cdLabelEl.textContent = cdLabel;
    cdLabelEl.hidden = !cdLabel;
    cdSlot.setAttribute('aria-hidden', String(!showCd));
    stage.dataset.curtainCountdown = String(showCd);

    const first = !initialized;
    initialized = true;
    const prevMode = currentMode;
    currentMode = nextMode;
    stage.dataset.curtainMode = nextMode;
    stage.setAttribute('aria-hidden', String(nextMode === 'off'));

    if (first || immediate) {
      clearTimeout(crossTimer);
      crossTimer = 0;
      applyInstant(() => {
        stage.classList.toggle('is-black-on', nextMode === 'black');
        stage.classList.toggle('is-crimson-on', nextMode === 'crimson');
        stage.classList.toggle('is-curtain-cd-on', showCd);
        stage.classList.toggle('is-black-top', nextMode === 'black');
        stage.classList.toggle('is-crimson-top', nextMode === 'crimson');
      });
      tickCountdown();
      return;
    }

    stage.classList.toggle('is-curtain-cd-on', showCd);
    tickCountdown();

    if (prevMode === nextMode) return;
    clearTimeout(crossTimer);
    crossTimer = 0;

    if (nextMode === 'crimson' && prevMode === 'black') {
      stage.classList.remove('is-black-top');
      stage.classList.add('is-crimson-top', 'is-crimson-on');
      crossTimer = setTimeout(() => {
        crossTimer = 0;
        if (currentMode === 'crimson') {
          applyInstant(() => stage.classList.remove('is-black-on'));
        }
      }, 860);
    } else if (nextMode === 'black' && prevMode === 'crimson') {
      stage.classList.remove('is-crimson-top');
      stage.classList.add('is-black-top', 'is-black-on');
      crossTimer = setTimeout(() => {
        crossTimer = 0;
        if (currentMode === 'black') {
          applyInstant(() => stage.classList.remove('is-crimson-on', 'is-curtain-cd-on'));
        }
      }, 520);
    } else {
      stage.classList.toggle('is-black-top', nextMode === 'black');
      stage.classList.toggle('is-crimson-top', nextMode === 'crimson');
      stage.classList.toggle('is-black-on', nextMode === 'black');
      stage.classList.toggle('is-crimson-on', nextMode === 'crimson');
    }
  }

  return {
    element: stage,
    update,
    dispose() {
      disposed = true;
      clearTimeout(crossTimer);
      clearTimeout(cdTimer);
      offSync();
      document.removeEventListener('visibilitychange', onVisible);
      stage.remove();
    },
  };
}
