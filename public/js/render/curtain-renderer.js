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
  title: '元旦联欢晚会',
  subtitle: '中山市烟洲中学',
  wingLeft: '烟雨长洲',
  wingRight: '岁启新章',
  year: '2027',
  seal: '烟洲',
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
}
.curtain-stage.is-black-on .curtain-black-signal i {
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

/* ═══════════════ 2027 烟洲宫墙深朱红礼制丝绢幕（无褶皱二色礼制 + 左中右对称 + 无框发丝倒计时） ═══════════════ */
.curtain-crimson {
  position: absolute;
  inset: 0;
  z-index: 3;
  overflow: hidden;
  --gala-red-center: #7A0D10;
  --gala-red-mid: #6E0A0D;
  --gala-red-edge: #5A0609;
  --gala-gold-hi: #FEF4D8;
  --gala-gold-main: #F6E2B2;
  --gala-gold-mid: #E5C484;
  --gala-gold-soft: rgba(246, 224, 174, .88);
  --gala-gold-line: rgba(242, 214, 156, .46);
  --gala-serif: 'Noto Serif SC', 'Source Han Serif SC', 'STZhongsong', 'Songti SC', 'SimSun', serif;
}
.curtain-stage.is-crimson-top .curtain-crimson { z-index: 5; }

/* 哑光丝绢双幅对开（彻底摒弃旧版竖褶皱与顶栏亮杠，合拢后呈现无缝宫墙深朱红） */
.curtain-wing {
  position: absolute;
  top: 0;
  bottom: 0;
  width: 50.12%;
  will-change: transform;
  background-color: var(--gala-red-mid);
  transition: transform 740ms cubic-bezier(.42, .02, .22, 1) 140ms;
}
.curtain-wing.is-left {
  left: 0;
  background-image: radial-gradient(ellipse 140% 106% at 100% 48%, var(--gala-red-center) 0%, var(--gala-red-mid) 56%, var(--gala-red-edge) 100%);
  transform: translate3d(-102%, 0, 0);
}
.curtain-wing.is-right {
  right: 0;
  background-image: radial-gradient(ellipse 140% 106% at 0% 48%, var(--gala-red-center) 0%, var(--gala-red-mid) 56%, var(--gala-red-edge) 100%);
  transform: translate3d(102%, 0, 0);
}

/* 开合瞬间极细发丝香槟金合缝，到位后完全消融为一体平幕 */
.curtain-wing::after {
  content: '';
  position: absolute;
  top: 6%;
  bottom: 6%;
  width: 1px;
  background: linear-gradient(180deg, transparent 0%, rgba(248, 229, 182, .68) 50%, transparent 100%);
  opacity: .85;
  transition: opacity 200ms ease 0ms;
}
.curtain-wing.is-left::after { right: 0; }
.curtain-wing.is-right::after { left: 0; }
.curtain-stage.is-crimson-on .curtain-wing {
  transform: translate3d(0, 0, 0);
  transition: transform 740ms cubic-bezier(.22, 1, .36, 1) 0ms;
}
.curtain-stage.is-crimson-on .curtain-wing::after {
  opacity: 0;
  transition: opacity 380ms ease 420ms;
}

/* 极微宣纸丝绢微粒层（消除大屏纯色渐变色阶断层） */
.curtain-silk-grain {
  position: absolute;
  inset: 0;
  z-index: 2;
  opacity: 0;
  background-image: radial-gradient(rgba(255, 240, 200, .024) 1px, transparent 0);
  background-size: 28px 28px;
  transition: opacity 320ms ease 0ms;
}
.curtain-stage.is-crimson-on .curtain-silk-grain {
  opacity: 1;
  transition: opacity 520ms ease 220ms;
}

/* 左上角极简细线圆角方框角印（对标总台「春晚」角印） */
.curtain-corner-badge {
  position: absolute;
  left: 80px;
  top: 60px;
  z-index: 4;
  min-width: 98px;
  height: 98px;
  padding: 0 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 16px;
  border: 1.5px solid var(--gala-gold-line);
  font-family: var(--gala-serif);
  font-size: 38px;
  font-weight: 500;
  letter-spacing: .06em;
  padding-left: calc(18px + .06em);
  line-height: 1;
  color: var(--gala-gold-main);
  opacity: 0;
  transform: translate3d(0, -10px, 0);
  transition: opacity 240ms ease 0ms, transform 260ms ease 0ms;
}
.curtain-corner-badge[hidden] { display: none; }
.curtain-stage.is-crimson-on .curtain-corner-badge {
  opacity: 1;
  transform: translate3d(0, 0, 0);
  transition: opacity 460ms cubic-bezier(.22, 1, .36, 1) 400ms, transform 520ms cubic-bezier(.22, 1, .36, 1) 400ms;
}

/* 1920×1080 三段式礼制构图舞台（严格居中，无倒计时居 50% 黄金重心，有倒计时自然上移腾出下方空间） */
.curtain-center {
  position: absolute;
  inset: 0;
  z-index: 3;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 56px 104px;
  text-align: center;
}

.curtain-tri-row {
  width: 100%;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  column-gap: 72px;
}

/* 左右四字对称礼制题词 */
.curtain-wing-phrase {
  margin: 0;
  font-family: var(--gala-serif);
  font-size: 46px;
  font-weight: 500;
  line-height: 1.2;
  letter-spacing: .22em;
  padding-left: .22em;
  color: var(--gala-gold-main);
  white-space: nowrap;
  opacity: 0;
  will-change: opacity, transform;
  transition: opacity 220ms ease-out 0ms, transform 240ms ease-out 0ms;
}
.curtain-wing-phrase.is-left {
  justify-self: end;
  padding-right: 20px;
  transform: translate3d(26px, 0, 0);
}
.curtain-wing-phrase.is-right {
  justify-self: start;
  padding-left: 20px;
  transform: translate3d(-26px, 0, 0);
}
.curtain-wing-phrase:empty { visibility: hidden; }
.curtain-stage.is-crimson-on .curtain-wing-phrase {
  opacity: 1;
  transform: translate3d(0, 0, 0);
  transition: opacity 520ms cubic-bezier(.22, 1, .36, 1) 360ms, transform 620ms cubic-bezier(.22, 1, .36, 1) 360ms;
}

/* 中轴四层礼制锁图：烟洲云浪「洲」字主标 → 主办署名 → 晚会主标题 → 年份+竖排朱文印 */
.curtain-lockup {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  opacity: 0;
  transform: translate3d(0, 18px, 0) scale(.98);
  will-change: opacity, transform;
  transition: opacity 220ms ease-out 0ms, transform 240ms ease-out 0ms;
}
.curtain-stage.is-crimson-on .curtain-lockup {
  opacity: 1;
  transform: translate3d(0, 0, 0) scale(1);
  transition: opacity 500ms cubic-bezier(.22, 1, .36, 1) 260ms, transform 600ms cubic-bezier(.22, 1, .36, 1) 260ms;
}

.curtain-mark-wrap {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 24px;
}
.curtain-mark-wrap[hidden] { display: none; }
.curtain-mark {
  display: block;
  width: 452px;
  height: auto;
}

.curtain-subtitle {
  margin: 0 0 10px;
  font-family: var(--gala-serif);
  font-size: 22px;
  font-weight: 500;
  line-height: 1.3;
  letter-spacing: .30em;
  padding-left: .30em;
  color: var(--gala-gold-soft);
  max-width: 780px;
  overflow-wrap: anywhere;
}
.curtain-subtitle:empty { display: none; }

.curtain-title {
  margin: 0;
  font-family: var(--gala-serif);
  font-size: 72px;
  font-weight: 600;
  line-height: 1.16;
  letter-spacing: .10em;
  padding-left: .10em;
  background: linear-gradient(180deg, var(--gala-gold-hi) 0%, var(--gala-gold-main) 58%, var(--gala-gold-mid) 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
  max-width: 920px;
  overflow-wrap: anywhere;
}
.curtain-title:empty { display: none; }

.curtain-year-row {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 14px;
  margin-top: 12px;
}
.curtain-year-row[hidden] { display: none; }
.curtain-year {
  font-family: var(--gala-serif);
  font-size: 44px;
  font-weight: 500;
  line-height: 1;
  letter-spacing: .08em;
  color: var(--gala-gold-main);
  font-variant-numeric: tabular-nums;
}
.curtain-year:empty { display: none; }
.curtain-seal {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 4px 4px;
  border: 1.25px solid rgba(242, 214, 156, .66);
  border-radius: 3px;
  font-family: var(--gala-serif);
  font-size: 14px;
  font-weight: 500;
  line-height: 1.08;
  letter-spacing: .06em;
  writing-mode: vertical-rl;
  text-orientation: upright;
  color: var(--gala-gold-main);
}
.curtain-seal:empty { display: none; }

/* ═══════════════ 礼制无框发丝线倒计时带（绝对水平居中 · 与红金礼幕完全一体） ═══════════════ */
.curtain-cd-slot {
  display: grid;
  grid-template-rows: 0fr;
  margin-top: 0;
  opacity: 0;
  transform: translate3d(0, 14px, 0);
  transition:
    grid-template-rows 520ms cubic-bezier(.22, 1, .36, 1),
    margin-top 520ms cubic-bezier(.22, 1, .36, 1),
    opacity 360ms ease,
    transform 480ms cubic-bezier(.22, 1, .36, 1);
}
.curtain-stage.is-crimson-on.is-curtain-cd-on .curtain-cd-slot {
  grid-template-rows: 1fr;
  margin-top: 46px;
  opacity: 1;
  transform: translate3d(0, 0, 0);
}
.curtain-cd-inner {
  min-height: 0;
  overflow: hidden;
  padding: 0 32px;
  margin: 0 -32px;
}
.curtain-cd-card {
  position: relative;
  display: grid;
  justify-items: center;
  row-gap: 12px;
  min-width: 380px;
  padding: 6px 36px 14px;
}
.curtain-cd-card::after {
  content: '';
  display: block;
  width: 220px;
  height: 1px;
  margin-top: 4px;
  background: linear-gradient(90deg, transparent, rgba(246, 224, 174, .44), transparent);
}
.curtain-cd-label {
  display: inline-flex;
  align-items: center;
  gap: 14px;
  font-family: var(--gala-serif);
  font-size: 22px;
  font-weight: 500;
  letter-spacing: .28em;
  padding-left: .28em;
  color: var(--gala-gold-soft);
  white-space: nowrap;
}
.curtain-cd-label[hidden] { display: none; }
.curtain-cd-label::before,
.curtain-cd-label::after {
  content: '';
  width: 56px;
  height: 1px;
}
.curtain-cd-label::before { background: linear-gradient(90deg, transparent, rgba(246, 224, 174, .76)); }
.curtain-cd-label::after { background: linear-gradient(90deg, rgba(246, 224, 174, .76), transparent); }
.curtain-cd-value {
  display: flex;
  align-items: baseline;
  font-family: var(--gala-serif);
  font-size: 80px;
  font-weight: 600;
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
.curtain-cd-num {
  min-width: 1.24em;
  text-align: center;
  background: linear-gradient(180deg, var(--gala-gold-hi) 0%, var(--gala-gold-main) 58%, var(--gala-gold-mid) 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}
.curtain-cd-unit {
  font-size: 25px;
  font-weight: 400;
  letter-spacing: .08em;
  color: var(--gala-gold-soft);
  margin: 0 .34em 0 .10em;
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
      <div class="curtain-silk-grain"></div>
      <div class="curtain-center">
        <div class="curtain-tri-row">
          <p class="curtain-wing-phrase is-left"></p>
          <div class="curtain-lockup">
            <div class="curtain-mark-wrap">
              <img class="curtain-mark" src="/assets/curtain-emblem-yanzhou.png" alt="" width="1110" height="524">
            </div>
            <p class="curtain-subtitle"></p>
            <h2 class="curtain-title"></h2>
            <div class="curtain-year-row">
              <span class="curtain-year"></span>
              <span class="curtain-seal"></span>
            </div>
          </div>
          <p class="curtain-wing-phrase is-right"></p>
        </div>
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
  const wingLeftEl = stage.querySelector('.curtain-wing-phrase.is-left');
  const wingRightEl = stage.querySelector('.curtain-wing-phrase.is-right');
  const markWrap = stage.querySelector('.curtain-mark-wrap');
  const titleEl = stage.querySelector('.curtain-title');
  const subtitleEl = stage.querySelector('.curtain-subtitle');
  const yearRowEl = stage.querySelector('.curtain-year-row');
  const yearEl = stage.querySelector('.curtain-year');
  const sealEl = stage.querySelector('.curtain-seal');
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
    const wingLeft = String(cfg.wingLeft ?? '').trim();
    const wingRight = String(cfg.wingRight ?? '').trim();
    const year = String(cfg.year ?? '').trim();
    const seal = String(cfg.seal ?? '').trim();
    const showMark = cfg.showMark !== false;
    const blackTitle = String(cfg.blackTitle ?? '').trim();
    const blackSubtitle = String(cfg.blackSubtitle ?? '').trim();
    const blackShowText = cfg.blackShowText !== false && Boolean(blackTitle || blackSubtitle);
    const cdLabel = String(cfg.countdown.label ?? '').trim();

    currentCd = cfg.countdown;
    showCd = nextMode === 'crimson' && Boolean(cfg.showCountdown);

    if (titleEl.textContent !== title) titleEl.textContent = title;
    if (subtitleEl.textContent !== subtitle) subtitleEl.textContent = subtitle;
    if (wingLeftEl.textContent !== wingLeft) wingLeftEl.textContent = wingLeft;
    if (wingRightEl.textContent !== wingRight) wingRightEl.textContent = wingRight;
    if (yearEl.textContent !== year) yearEl.textContent = year;
    if (sealEl.textContent !== seal) sealEl.textContent = seal;
    yearRowEl.hidden = !year && !seal;
    markWrap.hidden = !showMark;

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
      }, 820);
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
