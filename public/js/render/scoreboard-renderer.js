import { createModuleLayer } from '../core/module-layer.js';

const STYLE_ID = 'yanzhou-scoreboard-renderer-style';

const STYLES = `
.scoreboard-board .sb-card {
  position: relative;
  overflow: hidden;
  box-sizing: border-box;
  border-radius: 10px;
  background: linear-gradient(155deg, #7A2528 0%, #5D191D 56%, #410F14 100%);
  box-shadow: inset 0 0 0 1.5px rgba(236, 203, 142, 0.72), inset 0 0 0 4px rgba(245, 223, 165, 0.14), 0 14px 30px rgba(0, 0, 0, 0.48);
  color: #FAF2E4;
  font-family: 'MiSans', 'Microsoft YaHei', sans-serif;
  will-change: transform, opacity;
}
/* 卡片出场与切模式时的鎏金斜向扫光 */
.scoreboard-board .sb-card::before {
  content: '';
  position: absolute;
  inset: -20% -60%;
  background: linear-gradient(112deg,
    transparent 34%,
    rgba(255, 236, 184, 0.06) 44%,
    rgba(255, 241, 198, 0.28) 50%,
    rgba(255, 236, 184, 0.06) 56%,
    transparent 66%);
  transform: translate3d(-100%, 0, 0);
  opacity: 0;
  pointer-events: none;
  z-index: 6;
}
.scoreboard-board .sb-card.is-sheen::before {
  animation: sb-card-sheen 780ms cubic-bezier(.22, 1, .36, 1) both;
}
.scoreboard-board .sb-card.is-reveal {
  animation: sb-card-pop 380ms cubic-bezier(.22, 1, .36, 1) both;
}
.scoreboard-board .sb-card::after {
  content: '';
  position: absolute;
  right: -12px;
  bottom: -14px;
  width: 112px;
  height: 112px;
  background: url('/assets/yanzhou-watermark.png') center / contain no-repeat;
  opacity: 0.14;
  pointer-events: none;
}
.scoreboard-board [hidden] { display: none !important; }

@keyframes sb-card-sheen {
  0% { transform: translate3d(-75%, 0, 0); opacity: 0; }
  18% { opacity: 1; }
  85% { opacity: 1; }
  100% { transform: translate3d(75%, 0, 0); opacity: 0; }
}
@keyframes sb-card-pop {
  0% { opacity: 0; transform: translate3d(0, 10px, 0) scale(.972); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes sb-rule-expand {
  0% { transform: scaleX(0); opacity: 0; }
  100% { transform: scaleX(1); opacity: 1; }
}
@keyframes sb-rise-in {
  0% { opacity: 0; transform: translate3d(0, 12px, 0); }
  100% { opacity: 1; transform: translate3d(0, 0, 0); }
}
@keyframes sb-score-box-in {
  0% { opacity: 0; transform: scale(.86); }
  65% { opacity: 1; transform: scale(1.035); }
  100% { opacity: 1; transform: scale(1); }
}
@keyframes sb-score-land {
  0% { transform: scale(1); box-shadow: inset 0 0 0 1px rgba(236, 203, 142, 0.38), 0 0 0 0 rgba(248, 220, 142, 0.55); }
  38% { transform: scale(1.055); box-shadow: inset 0 0 0 1.5px rgba(255, 232, 162, 0.95), 0 0 22px 2px rgba(248, 214, 122, 0.42); }
  100% { transform: scale(1); box-shadow: inset 0 0 0 1px rgba(236, 203, 142, 0.38), 0 0 0 0 rgba(248, 220, 142, 0); }
}
@keyframes sb-score-digit-flash {
  0% { filter: brightness(1); }
  35% { filter: brightness(1.38) drop-shadow(0 0 12px rgba(255, 228, 148, 0.72)); }
  100% { filter: brightness(1); }
}
@keyframes sb-rank-cascade {
  0% { opacity: 0; transform: translate3d(20px, 6px, 0) scale(.985); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes sb-row-flash {
  0% { background: rgba(255, 230, 158, 0.34); box-shadow: inset 0 0 0 1.5px rgba(255, 232, 168, 0.85); }
  100% { background: rgba(24, 7, 10, 0.34); box-shadow: inset 0 0 0 1px rgba(245, 226, 188, 0.14); }
}
@keyframes sb-tier-in {
  0% { opacity: 0; transform: translate3d(0, 14px, 0) scale(.985); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes sb-winner-pop {
  0% { opacity: 0; transform: translate3d(0, 10px, 0) scale(.94); }
  100% { opacity: 1; transform: translate3d(0, 0, 0) scale(1); }
}
@keyframes sb-winner-flash {
  0% { opacity: 0; transform: scale(.86); box-shadow: inset 0 0 0 1.5px rgba(255, 234, 168, 0.95), 0 0 16px rgba(248, 214, 122, 0.45); }
  55% { opacity: 1; transform: scale(1.04); }
  100% { opacity: 1; transform: scale(1); box-shadow: inset 0 0 0 1px rgba(245, 226, 188, 0.16), 0 0 0 rgba(248, 214, 122, 0); }
}
@keyframes sb-emblem-pop {
  0% { opacity: 0; transform: scale(.55) rotate(-14deg); }
  62% { opacity: 1; transform: scale(1.09) rotate(2deg); }
  100% { opacity: 1; transform: scale(1) rotate(0deg); }
}
@keyframes sb-title-settle {
  0% { opacity: 0; letter-spacing: 0.32em; transform: translate3d(-8px, 0, 0); }
  100% { opacity: 1; letter-spacing: 0.16em; transform: translate3d(0, 0, 0); }
}

/* ─────────────── 单人亮分卡（纯分数） ─────────────── */
.scoreboard-board .sb-single {
  width: 440px;
  padding: 20px 24px 22px;
}
.scoreboard-board .sb-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 14px;
}
.scoreboard-board .sb-pill {
  flex: none;
  padding: 3px 10px;
  border-radius: 3px;
  background: #F5E6CC;
  color: #6B1F23;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.16em;
}
.scoreboard-board .sb-rule {
  flex: 1;
  height: 1px;
  transform-origin: left center;
  background: linear-gradient(to right, rgba(236, 203, 142, 0.65), rgba(236, 203, 142, 0.08));
}
.scoreboard-board .sb-single.is-animating .sb-rule {
  animation: sb-rule-expand 420ms cubic-bezier(.22, 1, .36, 1) both;
}
.scoreboard-board .sb-single.is-animating .sb-name {
  animation: sb-rise-in 340ms cubic-bezier(.22, 1, .36, 1) 30ms both;
}
.scoreboard-board .sb-single.is-animating .sb-sub {
  animation: sb-rise-in 340ms cubic-bezier(.22, 1, .36, 1) 80ms both;
}
.scoreboard-board .sb-single.is-animating .sb-song {
  animation: sb-rise-in 340ms cubic-bezier(.22, 1, .36, 1) 125ms both;
}
.scoreboard-board .sb-single.is-animating .sb-score-box {
  animation: sb-score-box-in 420ms cubic-bezier(.22, 1, .36, 1) 60ms both;
}
.scoreboard-board .sb-single-body {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 16px;
}
.scoreboard-board .sb-person {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.scoreboard-board .sb-name {
  font-size: 32px;
  font-weight: 700;
  line-height: 1.15;
  color: #FFF8EC;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.scoreboard-board .sb-sub {
  font-size: 14px;
  color: #E8C78E;
  font-weight: 500;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.scoreboard-board .sb-song {
  font-size: 15px;
  color: rgba(250, 242, 228, 0.85);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.scoreboard-board .sb-score-box {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  padding: 10px 14px;
  border-radius: 8px;
  background: rgba(26, 7, 10, 0.42);
  box-shadow: inset 0 0 0 1px rgba(236, 203, 142, 0.38);
  will-change: transform, box-shadow;
}
.scoreboard-board .sb-score-box.is-landed {
  animation: sb-score-land 620ms cubic-bezier(.22, 1, .36, 1) both;
}
.scoreboard-board .sb-score-box.is-landed .sb-score-value {
  animation: sb-score-digit-flash 620ms ease-out both;
}
.scoreboard-board .sb-score-value {
  font-size: 48px;
  font-weight: 750;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  color: #F7DC9F;
  text-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
}
.scoreboard-board .sb-score-unit {
  margin-top: 4px;
  font-size: 11.5px;
  letter-spacing: 0.14em;
  color: rgba(245, 226, 188, 0.72);
}
.scoreboard-board .sb-note {
  position: relative;
  z-index: 1;
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px dashed rgba(245, 226, 188, 0.25);
  font-size: 13px;
  color: rgba(250, 242, 228, 0.8);
  line-height: 1.4;
}

/* ─────────────── 实时得分榜（纯分数） ─────────────── */
.scoreboard-board .sb-ranking {
  width: 472px;
  padding: 18px 22px 20px;
}
.scoreboard-board .sb-rank-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  margin-bottom: 10px;
  border-bottom: 1px solid rgba(236, 203, 142, 0.34);
}
.scoreboard-board .sb-rank-title {
  font-size: 22px;
  font-weight: 700;
  letter-spacing: 0.08em;
  color: #F7DFAC;
}
.scoreboard-board .sb-rank-cap {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.12em;
  color: rgba(245, 226, 188, 0.72);
}
.scoreboard-board .sb-rank-list {
  position: relative;
  z-index: 1;
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 7px;
}
.scoreboard-board .sb-rank-row {
  display: grid;
  grid-template-columns: 34px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  border-radius: 7px;
  background: rgba(24, 7, 10, 0.34);
  box-shadow: inset 0 0 0 1px rgba(245, 226, 188, 0.14);
  will-change: transform, opacity;
}
.scoreboard-board .sb-rank-row.is-cascade {
  animation: sb-rank-cascade 380ms cubic-bezier(.22, 1, .36, 1) calc(var(--sb-idx, 0) * 52ms) both;
}
.scoreboard-board .sb-rank-row.is-score-bump {
  animation: sb-row-flash 760ms ease-out both;
}
.scoreboard-board .sb-rank-row.is-active {
  background: rgba(245, 226, 188, 0.14);
  box-shadow: inset 0 0 0 1px rgba(245, 226, 188, 0.52);
}
.scoreboard-board .sb-medal {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border-radius: 6px;
  background: rgba(245, 226, 188, 0.16);
  color: #F5E2BC;
  font-size: 14px;
  font-weight: 750;
  font-variant-numeric: tabular-nums;
}
.scoreboard-board .sb-rank-row[data-rank="1"] .sb-medal { background: linear-gradient(135deg, #FBE29D, #CE9738); color: #3A1D06; }
.scoreboard-board .sb-rank-row[data-rank="2"] .sb-medal { background: linear-gradient(135deg, #F0F3F8, #A8B3C4); color: #1F2633; }
.scoreboard-board .sb-rank-row[data-rank="3"] .sb-medal { background: linear-gradient(135deg, #F0C29B, #B57243); color: #361708; }
.scoreboard-board .sb-rank-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.scoreboard-board .sb-rank-name {
  font-size: 17px;
  font-weight: 650;
  color: #FFF8EC;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.scoreboard-board .sb-rank-meta {
  font-size: 12px;
  color: rgba(245, 226, 188, 0.72);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.scoreboard-board .sb-rank-score {
  font-size: 22px;
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  color: #F7DC9F;
}
.scoreboard-board .sb-empty {
  padding: 20px 8px;
  text-align: center;
  font-size: 14px;
  color: rgba(245, 226, 188, 0.72);
}

/* ─────────────── 获奖名单模式（与分数完全独立，支持多班级同屏） ─────────────── */
.scoreboard-board .sb-award-chip {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 3px 11px;
  border-radius: 4px;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0.12em;
  white-space: nowrap;
}
.scoreboard-board .sb-award-chip[data-style="gold"] {
  background: linear-gradient(135deg, #FCE39A 0%, #D79C35 100%);
  color: #3A1D06;
  box-shadow: 0 0 12px rgba(247, 214, 128, 0.36);
}
.scoreboard-board .sb-award-chip[data-style="silver"] {
  background: linear-gradient(135deg, #F1F5FA 0%, #AAB6C7 100%);
  color: #1D2430;
}
.scoreboard-board .sb-award-chip[data-style="bronze"] {
  background: linear-gradient(135deg, #F3C49B 0%, #B87443 100%);
  color: #361607;
}
.scoreboard-board .sb-award-chip[data-style="champagne"] {
  background: linear-gradient(135deg, #F6E5C5 0%, #CFAF78 100%);
  color: #4A2417;
}

.scoreboard-board .sb-awards {
  width: 580px;
  padding: 20px 24px 22px;
}
.scoreboard-board .sb-awards[data-density="wide"] {
  width: 980px;
  padding: 20px 26px 22px;
}
.scoreboard-board .sb-awards[data-density="grand"] {
  width: 1380px;
  padding: 18px 26px 20px;
}
.scoreboard-board .sb-awards[data-density="mega"] {
  width: 1560px;
  padding: 16px 24px 18px;
}
.scoreboard-board .sb-awards-groups {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  gap: 11px;
}
.scoreboard-board .sb-awards[data-density="grand"] .sb-awards-groups,
.scoreboard-board .sb-awards[data-density="mega"] .sb-awards-groups {
  gap: 8px;
}
.scoreboard-board .sb-tier-block {
  border-radius: 8px;
  padding: 10px 14px 12px;
  background: rgba(24, 7, 10, 0.36);
  box-shadow: inset 0 0 0 1px rgba(245, 226, 188, 0.18);
}
.scoreboard-board .sb-tier-block.is-cascade {
  animation: sb-tier-in 400ms cubic-bezier(.22, 1, .36, 1) calc(var(--sb-tier-idx, 0) * 75ms) both;
}
.scoreboard-board .sb-awards[data-density="mega"] .sb-tier-block {
  padding: 8px 12px 10px;
}
.scoreboard-board .sb-tier-block[data-style="gold"] {
  background: linear-gradient(135deg, rgba(247, 211, 124, 0.17), rgba(34, 10, 12, 0.44));
  box-shadow: inset 0 0 0 1px rgba(247, 216, 140, 0.48);
}
.scoreboard-board .sb-tier-block[data-style="silver"] {
  background: linear-gradient(135deg, rgba(228, 236, 246, 0.12), rgba(30, 10, 14, 0.42));
  box-shadow: inset 0 0 0 1px rgba(214, 224, 238, 0.34);
}
.scoreboard-board .sb-tier-block[data-style="bronze"] {
  background: linear-gradient(135deg, rgba(236, 184, 138, 0.12), rgba(32, 10, 12, 0.42));
  box-shadow: inset 0 0 0 1px rgba(230, 174, 124, 0.34);
}
.scoreboard-board .sb-tier-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 9px;
}
.scoreboard-board .sb-awards[data-density="mega"] .sb-tier-head {
  margin-bottom: 7px;
}
.scoreboard-board .sb-tier-rule {
  flex: 1;
  height: 1px;
  transform-origin: left center;
  background: linear-gradient(to right, rgba(245, 226, 188, 0.42), rgba(245, 226, 188, 0.04));
}
.scoreboard-board .sb-tier-block.is-cascade .sb-tier-rule {
  animation: sb-rule-expand 440ms cubic-bezier(.22, 1, .36, 1) calc(var(--sb-tier-idx, 0) * 75ms + 60ms) both;
}
.scoreboard-board .sb-tier-count {
  font-size: 11.5px;
  color: rgba(245, 226, 188, 0.72);
  letter-spacing: 0.08em;
}
.scoreboard-board .sb-winner-list {
  display: grid;
  grid-template-columns: repeat(var(--sb-cols, 1), minmax(0, 1fr));
  gap: 8px 10px;
}
.scoreboard-board .sb-awards[data-density="grand"] .sb-winner-list,
.scoreboard-board .sb-awards[data-density="mega"] .sb-winner-list {
  gap: 6px 8px;
}
.scoreboard-board .sb-winner-row {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 3px;
  min-width: 0;
  padding: 8px 12px;
  border-radius: 6px;
  background: rgba(18, 5, 8, 0.42);
  box-shadow: inset 0 0 0 1px rgba(245, 226, 188, 0.16);
  will-change: transform, opacity;
}
.scoreboard-board .sb-winner-row.is-cascade {
  animation: sb-winner-pop 340ms cubic-bezier(.22, 1, .36, 1) var(--sb-delay, 0ms) both;
}
.scoreboard-board .sb-winner-row.is-newly-added {
  animation: sb-winner-flash 520ms cubic-bezier(.22, 1, .36, 1) both;
}
.scoreboard-board .sb-winner-row.is-compact {
  align-items: center;
  text-align: center;
  padding: 8px 10px;
}
.scoreboard-board .sb-awards[data-density="mega"] .sb-winner-row {
  padding: 6px 9px;
}
.scoreboard-board .sb-winner-name {
  max-width: 100%;
  font-size: 19px;
  font-weight: 700;
  line-height: 1.2;
  color: #FFF9EE;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.scoreboard-board .sb-awards[data-density="grand"] .sb-winner-name { font-size: 17.5px; }
.scoreboard-board .sb-awards[data-density="mega"] .sb-winner-name { font-size: 16px; }
.scoreboard-board .sb-winner-meta {
  max-width: 100%;
  font-size: 12.5px;
  color: rgba(245, 226, 188, 0.78);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* 单项奖项大字仪式揭晓视图 */
.scoreboard-board .sb-awards.is-spotlight {
  width: 580px;
  padding: 22px 26px 24px;
}
.scoreboard-board .sb-awards.is-spotlight[data-density="wide"] { width: 960px; }
.scoreboard-board .sb-awards.is-spotlight[data-density="grand"] { width: 1320px; }
.scoreboard-board .sb-awards.is-spotlight[data-density="mega"] { width: 1520px; }
.scoreboard-board .sb-spotlight-hero {
  position: relative;
  z-index: 1;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 14px;
  margin-bottom: 14px;
  border-bottom: 1px solid rgba(245, 226, 188, 0.38);
}
.scoreboard-board .sb-spotlight-hero.is-animating .sb-spotlight-icon {
  animation: sb-emblem-pop 520ms cubic-bezier(.22, 1, .36, 1) both;
}
.scoreboard-board .sb-spotlight-hero.is-animating .sb-spotlight-title {
  animation: sb-title-settle 460ms cubic-bezier(.22, 1, .36, 1) 50ms both;
}
.scoreboard-board .sb-spotlight-badge {
  display: inline-flex;
  align-items: center;
  gap: 12px;
}
.scoreboard-board .sb-spotlight-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 40px;
  height: 40px;
  border-radius: 9px;
  font-size: 21px;
  font-weight: 700;
}
.scoreboard-board .sb-spotlight-hero[data-style="gold"] .sb-spotlight-icon {
  background: linear-gradient(135deg, #FFE8A3, #D1942F);
  color: #3A1D06;
  box-shadow: 0 0 18px rgba(250, 214, 122, 0.48);
}
.scoreboard-board .sb-spotlight-hero[data-style="silver"] .sb-spotlight-icon {
  background: linear-gradient(135deg, #F4F7FB, #9EADBF);
  color: #1B2330;
  box-shadow: 0 0 14px rgba(226, 236, 248, 0.36);
}
.scoreboard-board .sb-spotlight-hero[data-style="bronze"] .sb-spotlight-icon {
  background: linear-gradient(135deg, #F5CAA2, #B4703F);
  color: #361607;
  box-shadow: 0 0 14px rgba(240, 188, 138, 0.36);
}
.scoreboard-board .sb-spotlight-hero[data-style="champagne"] .sb-spotlight-icon {
  background: linear-gradient(135deg, #F8E8CB, #CCA96E);
  color: #4A2417;
}
.scoreboard-board .sb-spotlight-title {
  font-size: 34px;
  font-weight: 750;
  letter-spacing: 0.16em;
  line-height: 1.1;
  color: #FFE7AC;
  text-shadow: 0 2px 8px rgba(0, 0, 0, 0.45);
}
.scoreboard-board .sb-spotlight-hero[data-style="silver"] .sb-spotlight-title { color: #F0F5FC; }
.scoreboard-board .sb-spotlight-hero[data-style="bronze"] .sb-spotlight-title { color: #F7D1AD; }
.scoreboard-board .sb-spotlight-sub {
  font-size: 12.5px;
  letter-spacing: 0.14em;
  color: rgba(245, 226, 188, 0.78);
  white-space: nowrap;
}
.scoreboard-board .sb-awards.is-spotlight .sb-winner-row {
  padding: 11px 14px;
  border-radius: 8px;
  background: rgba(22, 6, 9, 0.48);
  box-shadow: inset 0 0 0 1px rgba(245, 226, 188, 0.26);
}
.scoreboard-board .sb-awards.is-spotlight .sb-winner-name { font-size: 25px; }
.scoreboard-board .sb-awards.is-spotlight[data-density="wide"] .sb-winner-name { font-size: 22px; }
.scoreboard-board .sb-awards.is-spotlight[data-density="grand"] .sb-winner-name { font-size: 20px; }
.scoreboard-board .sb-awards.is-spotlight[data-density="mega"] .sb-winner-name { font-size: 18px; }
.scoreboard-board .sb-awards.is-spotlight .sb-winner-meta { font-size: 13.5px; }

@media (prefers-reduced-motion: reduce) {
  .scoreboard-board .sb-card,
  .scoreboard-board .sb-card::before,
  .scoreboard-board .sb-single *,
  .scoreboard-board .sb-rank-row,
  .scoreboard-board .sb-tier-block,
  .scoreboard-board .sb-tier-rule,
  .scoreboard-board .sb-winner-row,
  .scoreboard-board .sb-spotlight-hero * {
    animation: none !important;
    transition: none !important;
  }
}
`;

function styleGlyph(style) {
  if (style === 'gold') return '★';
  if (style === 'silver') return '◆';
  if (style === 'bronze') return '●';
  return '✦';
}

function installStyles() {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLES;
  document.head.append(style);
}

function formatScore(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return Number.isInteger(value) ? `${value}.00` : value.toFixed(2);
}

function rankEntries(entries = []) {
  const scored = entries
    .map((entry, order) => ({ ...entry, _order: order }))
    .filter((entry) => typeof entry.score === 'number' && Number.isFinite(entry.score));
  scored.sort((a, b) => b.score - a.score || a._order - b._order);
  let lastScore = null;
  let lastRank = 0;
  return scored.map((entry, index) => {
    const rank = entry.score === lastScore ? lastRank : index + 1;
    lastScore = entry.score;
    lastRank = rank;
    return { ...entry, rank };
  });
}

function restartClass(element, className, cleanupMs = 900) {
  if (!element) return;
  element.classList.remove(className);
  void element.offsetWidth;
  element.classList.add(className);
  clearTimeout(element[`_timer_${className}`]);
  element[`_timer_${className}`] = setTimeout(() => element.classList.remove(className), cleanupMs);
}

export function createScoreboardRenderer(container, { sample = false } = {}) {
  installStyles();
  const layer = createModuleLayer(container, {
    className: 'scoreboard-board',
    bodyHTML: `<div class="sb-card">
      <div class="sb-single">
        <div class="sb-head"><span class="sb-pill"></span><span class="sb-rule"></span></div>
        <div class="sb-single-body">
          <div class="sb-person">
            <div class="sb-name"></div>
            <div class="sb-sub"></div>
            <div class="sb-song"></div>
          </div>
          <div class="sb-score-box">
            <div class="sb-score-value">—</div>
            <div class="sb-score-unit">总分</div>
          </div>
        </div>
        <div class="sb-note" hidden></div>
      </div>
      <div class="sb-ranking" hidden>
        <div class="sb-rank-head">
          <span class="sb-rank-title"></span>
          <span class="sb-rank-cap"></span>
        </div>
        <ol class="sb-rank-list"></ol>
      </div>
      <div class="sb-awards" hidden>
        <div class="sb-rank-head sb-awards-head">
          <span class="sb-rank-title sb-awards-title"></span>
          <span class="sb-rank-cap sb-awards-cap"></span>
        </div>
        <div class="sb-spotlight-hero" hidden>
          <div class="sb-spotlight-badge">
            <span class="sb-spotlight-icon" aria-hidden="true"></span>
            <span class="sb-spotlight-title"></span>
          </div>
          <span class="sb-spotlight-sub"></span>
        </div>
        <div class="sb-awards-groups"></div>
      </div>
    </div>`,
  });

  const card = layer.body.querySelector('.sb-card');
  const singlePane = layer.body.querySelector('.sb-single');
  const pill = layer.body.querySelector('.sb-pill');
  const nameEl = layer.body.querySelector('.sb-name');
  const subEl = layer.body.querySelector('.sb-sub');
  const songEl = layer.body.querySelector('.sb-song');
  const scoreBox = layer.body.querySelector('.sb-score-box');
  const scoreEl = layer.body.querySelector('.sb-score-value');
  const noteEl = layer.body.querySelector('.sb-note');

  const rankingPane = layer.body.querySelector('.sb-ranking');
  const rankTitle = layer.body.querySelector('.sb-rank-title');
  const rankCap = layer.body.querySelector('.sb-rank-cap');
  const rankList = layer.body.querySelector('.sb-rank-list');

  const awardsPane = layer.body.querySelector('.sb-awards');
  const awardsHead = layer.body.querySelector('.sb-awards-head');
  const awardsTitle = layer.body.querySelector('.sb-awards-title');
  const awardsCap = layer.body.querySelector('.sb-awards-cap');
  const spotlightHero = layer.body.querySelector('.sb-spotlight-hero');
  const spotlightIcon = layer.body.querySelector('.sb-spotlight-icon');
  const spotlightTitle = layer.body.querySelector('.sb-spotlight-title');
  const spotlightSub = layer.body.querySelector('.sb-spotlight-sub');
  const awardsGroups = layer.body.querySelector('.sb-awards-groups');

  let countFrame = 0;
  let lastAnimatedKey = '';
  let lastSinglePersonKey = '';
  let lastRankSignature = '';
  let lastRankScores = new Map();
  let lastAwardsSignature = '';
  let lastAwardItemIds = new Set();
  let lastVisible = false;
  let lastMode = '';
  let lastSpotlightId = '';
  let disposed = false;

  const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  function triggerCardSheen({ pop = false } = {}) {
    if (reducedMotion()) return;
    restartClass(card, 'is-sheen', 820);
    if (pop) restartClass(card, 'is-reveal', 420);
  }

  function animateScore(targetScore, key, { fromValue = null } = {}) {
    cancelAnimationFrame(countFrame);
    countFrame = 0;
    if (typeof targetScore !== 'number' || !Number.isFinite(targetScore)) {
      scoreEl.textContent = '—';
      lastAnimatedKey = key;
      return;
    }
    if (key === lastAnimatedKey || reducedMotion()) {
      scoreEl.textContent = formatScore(targetScore);
      lastAnimatedKey = key;
      return;
    }
    lastAnimatedKey = key;
    const duration = 820;
    const startValue = typeof fromValue === 'number' && Number.isFinite(fromValue)
      ? fromValue
      : Math.max(0, targetScore - Math.min(targetScore, 28));
    const started = performance.now();
    const tick = (now) => {
      if (disposed) return;
      const progress = Math.min(1, (now - started) / duration);
      const eased = 1 - (1 - progress) ** 3;
      scoreEl.textContent = formatScore(startValue + (targetScore - startValue) * eased);
      if (progress < 1) {
        countFrame = requestAnimationFrame(tick);
      } else {
        scoreEl.textContent = formatScore(targetScore);
        // 分数滚完落定时，触发暖金闪耀定格动效
        restartClass(scoreBox, 'is-landed', 680);
      }
    };
    countFrame = requestAnimationFrame(tick);
  }

  return {
    element: layer.element,
    body: layer.body,
    update(settings) {
      const mode = ['single', 'ranking', 'awards'].includes(settings.viewMode) ? settings.viewMode : 'single';
      const visible = Boolean(settings.visible);
      const entries = Array.isArray(settings.entries) ? settings.entries : [];
      const topCount = Math.max(1, Math.min(12, Math.trunc(Number(settings.topCount) || 5)));

      const justAppeared = visible && !lastVisible;
      const modeSwitched = visible && lastVisible && mode !== lastMode;
      const shouldCascade = justAppeared || modeSwitched;

      singlePane.hidden = mode !== 'single';
      rankingPane.hidden = mode !== 'ranking';
      awardsPane.hidden = mode !== 'awards';

      if (justAppeared || modeSwitched) {
        triggerCardSheen({ pop: modeSwitched });
      }

      if (mode === 'single') {
        const selected = entries.find(({ id }) => id === settings.selectedId) ?? entries[0] ?? (
          sample ? { id: 'sample', name: '示例选手', subtitle: '高二（1）班', song: '参赛曲目', score: 94.6, note: '' } : null
        );
        const personKey = `${selected?.id ?? ''}|${visible}`;
        const personChanged = visible && (justAppeared || modeSwitched || personKey !== lastSinglePersonKey);
        lastSinglePersonKey = personKey;

        pill.textContent = String(settings.label ?? '').trim() || '现场得分';
        nameEl.textContent = selected?.name || '待选选手';
        const subText = selected?.subtitle || '';
        subEl.textContent = subText;
        subEl.hidden = !subText;
        const songText = selected?.song ? `《${selected.song}》` : '';
        songEl.textContent = songText;
        songEl.hidden = !songText;
        const noteText = selected?.note || '';
        noteEl.textContent = noteText;
        noteEl.hidden = !noteText;

        if (personChanged && !reducedMotion()) {
          restartClass(singlePane, 'is-animating', 520);
          if (!justAppeared && !modeSwitched) triggerCardSheen();
        }
        const scoreKey = `${selected?.id ?? ''}|${selected?.score ?? ''}|${visible}|${mode}`;
        const prevRenderedNum = Number(scoreEl.textContent);
        const samePersonScoreEdit = !personChanged && Number.isFinite(prevRenderedNum);
        animateScore(selected?.score ?? null, scoreKey, {
          fromValue: samePersonScoreEdit ? prevRenderedNum : null,
        });
        layer.element.setAttribute('aria-label', selected ? `${selected.name} ${formatScore(selected.score)} 分` : '评分卡');
      } else if (mode === 'ranking') {
        cancelAnimationFrame(countFrame);
        rankTitle.textContent = String(settings.boardTitle ?? '').trim() || '实时得分榜';
        const ranked = rankEntries(entries).slice(0, topCount);
        rankCap.textContent = ranked.length ? `TOP ${ranked.length}` : '待录入';
        const signature = JSON.stringify([ranked, settings.selectedId, sample]);
        const needRebuild = signature !== lastRankSignature || shouldCascade;

        if (needRebuild) {
          // 1) FLIP First：记录旧行在屏幕上位置，实现排名升降丝滑换位
          const prevTops = new Map();
          if (!shouldCascade && !reducedMotion()) {
            for (const row of rankList.querySelectorAll('.sb-rank-row[data-entry-id]')) {
              prevTops.set(row.dataset.entryId, row.getBoundingClientRect().top);
            }
          }
          lastRankSignature = signature;

          if (!ranked.length) {
            const empty = document.createElement('li');
            empty.className = 'sb-empty';
            empty.textContent = '暂未录入选手总分';
            rankList.replaceChildren(empty);
          } else {
            const scale = Number(settings.scale) || 1;
            const rows = ranked.map((entry, idx) => {
              const li = document.createElement('li');
              li.className = 'sb-rank-row';
              li.dataset.rank = String(entry.rank);
              li.dataset.entryId = entry.id;
              li.style.setProperty('--sb-idx', String(idx));
              if (entry.id === settings.selectedId) li.classList.add('is-active');
              if (shouldCascade && !reducedMotion()) li.classList.add('is-cascade');
              else if (!reducedMotion() && lastRankScores.has(entry.id) && lastRankScores.get(entry.id) !== entry.score) {
                li.classList.add('is-score-bump');
              }

              const medal = document.createElement('span');
              medal.className = 'sb-medal';
              medal.textContent = String(entry.rank);
              const info = document.createElement('div');
              info.className = 'sb-rank-info';
              const name = document.createElement('span');
              name.className = 'sb-rank-name';
              name.textContent = entry.name;
              info.append(name);
              const metaText = [entry.subtitle, entry.song ? `《${entry.song}》` : ''].filter(Boolean).join(' · ');
              if (metaText) {
                const meta = document.createElement('span');
                meta.className = 'sb-rank-meta';
                meta.textContent = metaText;
                info.append(meta);
              }
              const score = document.createElement('span');
              score.className = 'sb-rank-score';
              score.textContent = formatScore(entry.score);
              li.append(medal, info, score);
              return li;
            });
            rankList.replaceChildren(...rows);

            // 2) FLIP Last + Invert + Play：名次变动行平滑飞到新位置
            if (!shouldCascade && prevTops.size && !reducedMotion()) {
              for (const row of rows) {
                const oldTop = prevTops.get(row.dataset.entryId);
                if (oldTop === undefined) {
                  row.classList.add('is-cascade');
                  continue;
                }
                const dy = (oldTop - row.getBoundingClientRect().top) / scale;
                if (Math.abs(dy) > 1.5) {
                  row.animate([
                    { transform: `translate3d(0, ${dy}px, 0)` },
                    { transform: 'translate3d(0, 0, 0)' },
                  ], { duration: 420, easing: 'cubic-bezier(.22, 1, .36, 1)' });
                }
              }
            }
          }
          lastRankScores = new Map(ranked.map((e) => [e.id, e.score]));
        }
        layer.element.setAttribute('aria-label', `${rankTitle.textContent} · ${ranked.length} 名`);
      } else {
        cancelAnimationFrame(countFrame);
        const awards = settings.awards ?? { title: '获奖名单', activeTierId: '', tiers: [], pool: [] };
        const allTiers = Array.isArray(awards.tiers) ? awards.tiers : [];
        const activeTierId = String(awards.activeTierId ?? '').trim();
        const spotlightTier = activeTierId ? allTiers.find((t) => t.id === activeTierId) ?? null : null;
        const spotlight = Boolean(spotlightTier);
        const spotlightSwitched = visible && lastVisible && mode === 'awards' && activeTierId !== lastSpotlightId;
        const cascadeAwards = shouldCascade || spotlightSwitched;
        if (spotlightSwitched) triggerCardSheen({ pop: true });

        // OBS 输出自动只显示有人的奖项
        let displayTiers = spotlight
          ? [spotlightTier]
          : allTiers.filter((t) => Array.isArray(t.items) && t.items.length > 0);

        if (!displayTiers.length && sample) {
          displayTiers = [
            { id: 'sample-1', name: '一等奖', style: 'gold', items: [{ id: 's1', name: '高二（1）班', meta: '' }, { id: 's2', name: '高二（16）班', meta: '' }] },
            { id: 'sample-2', name: '二等奖', style: 'silver', items: [{ id: 's3', name: '高一（8）班', meta: '' }, { id: 's4', name: '高一（14）班', meta: '' }, { id: 's5', name: '高二（25）班', meta: '' }] },
          ];
        }

        const total = displayTiers.reduce((sum, t) => sum + (t.items?.length ?? 0), 0);
        const maxTierCount = displayTiers.reduce((max, t) => Math.max(max, t.items?.length ?? 0), 0);
        const density = spotlight
          ? (total >= 17 ? 'mega' : total >= 9 ? 'grand' : total >= 4 ? 'wide' : 'normal')
          : (total >= 22 || maxTierCount >= 12 ? 'mega' : total >= 11 || maxTierCount >= 6 ? 'grand' : total >= 5 || maxTierCount >= 3 ? 'wide' : 'normal');

        const columnsFor = (count) => {
          if (density === 'mega') return Math.min(Math.max(1, count), spotlight ? 5 : 6);
          if (density === 'grand') return Math.min(Math.max(1, count), spotlight ? 4 : 5);
          if (density === 'wide') return Math.min(Math.max(1, count), spotlight ? 2 : 4);
          return count >= 3 ? 2 : 1;
        };

        awardsPane.classList.toggle('is-spotlight', spotlight);
        awardsPane.dataset.density = density;
        awardsHead.hidden = spotlight;
        spotlightHero.hidden = !spotlight;

        if (spotlight) {
          spotlightHero.dataset.style = spotlightTier.style || 'champagne';
          spotlightIcon.textContent = styleGlyph(spotlightTier.style);
          spotlightTitle.textContent = spotlightTier.name;
          const cnt = spotlightTier.items?.length ?? 0;
          spotlightSub.textContent = cnt ? `共 ${cnt} 个获奖` : '暂未拖入获奖者';
          if (cascadeAwards && !reducedMotion()) restartClass(spotlightHero, 'is-animating', 620);
        } else {
          awardsTitle.textContent = String(awards.title ?? '').trim() || '获奖名单';
          awardsCap.textContent = total ? `共 ${total} 个` : '待分配';
        }

        const sig = JSON.stringify([displayTiers, activeTierId, awards.title, spotlight, density, sample]);
        if (sig !== lastAwardsSignature || cascadeAwards) {
          const prevIds = new Set(lastAwardItemIds);
          const nextIds = new Set();
          for (const t of displayTiers) {
            for (const item of (t.items ?? [])) nextIds.add(item.id);
          }
          lastAwardsSignature = sig;
          lastAwardItemIds = nextIds;

          const buildCard = (item, delayMs, allowFlash) => {
            const row = document.createElement('div');
            row.className = 'sb-winner-row';
            const metaText = String(item.meta ?? '').trim();
            if (!metaText) row.classList.add('is-compact');
            if (!reducedMotion()) {
              if (cascadeAwards) {
                row.classList.add('is-cascade');
                row.style.setProperty('--sb-delay', `${Math.min(delayMs, 560)}ms`);
              } else if (allowFlash && !prevIds.has(item.id)) {
                row.classList.add('is-newly-added');
              }
            }
            const name = document.createElement('span');
            name.className = 'sb-winner-name';
            name.textContent = item.name;
            row.append(name);
            if (metaText) {
              const meta = document.createElement('span');
              meta.className = 'sb-winner-meta';
              meta.textContent = metaText;
              row.append(meta);
            }
            return row;
          };

          if (spotlight) {
            const items = spotlightTier.items ?? [];
            if (!items.length) {
              const empty = document.createElement('div');
              empty.className = 'sb-empty';
              empty.textContent = `暂未向「${spotlightTier.name}」拖入获奖班级或选手`;
              awardsGroups.replaceChildren(empty);
            } else {
              const list = document.createElement('div');
              list.className = 'sb-winner-list';
              list.style.setProperty('--sb-cols', String(columnsFor(items.length)));
              list.append(...items.map((item, idx) => buildCard(item, 90 + idx * 34, prevIds.size > 0)));
              awardsGroups.replaceChildren(list);
            }
          } else if (!displayTiers.length) {
            const empty = document.createElement('div');
            empty.className = 'sb-empty';
            empty.textContent = '请先在「获奖名单」页把班级或选手拖入对应奖项';
            awardsGroups.replaceChildren(empty);
          } else {
            let itemCursor = 0;
            awardsGroups.replaceChildren(...displayTiers.map((tier, tierIdx) => {
              const block = document.createElement('section');
              block.className = 'sb-tier-block';
              block.dataset.style = tier.style || 'champagne';
              block.style.setProperty('--sb-tier-idx', String(tierIdx));
              if (cascadeAwards && !reducedMotion()) block.classList.add('is-cascade');
              const head = document.createElement('div');
              head.className = 'sb-tier-head';
              const chip = document.createElement('span');
              chip.className = 'sb-award-chip';
              chip.dataset.style = tier.style || 'champagne';
              chip.textContent = `${styleGlyph(tier.style)} ${tier.name}`;
              const rule = document.createElement('span');
              rule.className = 'sb-tier-rule';
              const cnt = document.createElement('span');
              cnt.className = 'sb-tier-count';
              cnt.textContent = `${tier.items.length} 个`;
              head.append(chip, rule, cnt);
              const list = document.createElement('div');
              list.className = 'sb-winner-list';
              list.style.setProperty('--sb-cols', String(columnsFor(tier.items.length)));
              list.append(...tier.items.map((item) => {
                const delay = 60 + tierIdx * 70 + (itemCursor++) * 22;
                return buildCard(item, delay, prevIds.size > 0);
              }));
              block.append(head, list);
              return block;
            }));
          }
        }
        lastSpotlightId = activeTierId;
        layer.element.setAttribute('aria-label', spotlight ? `${spotlightTier.name}获奖名单` : awardsTitle.textContent);
      }

      lastVisible = visible;
      lastMode = mode;

      // 所有模式在非预览态下超出 1920×1080 边缘时自动回拉进画布；awards 保留 48px 安全边距
      let effective = settings;
      const clampCoords = (useActual) => {
        const scale = Number(settings.scale) || 1;
        if (mode === 'awards') {
          const estW = { mega: 1560, grand: 1380, wide: 980, normal: 580 }[awardsPane.dataset.density] || 580;
          const cardW = (useActual ? (layer.body.offsetWidth || awardsPane.offsetWidth) : (layer.body.offsetWidth || awardsPane.offsetWidth || estW)) * scale;
          const cardH = (useActual ? (layer.body.offsetHeight || awardsPane.offsetHeight) : (layer.body.offsetHeight || awardsPane.offsetHeight || 360)) * scale;
          if (useActual && !(cardW > 0 && cardH > 0)) return null;
          return {
            x: Math.min(Math.max(48, Number(settings.x) || 0), Math.max(48, Math.round(1920 - cardW - 48))),
            y: Math.min(Math.max(48, Number(settings.y) || 0), Math.max(48, Math.round(1080 - cardH - 48))),
          };
        }
        const pane = mode === 'single' ? singlePane : rankingPane;
        const estW = mode === 'ranking' ? 460 : 440;
        const cardW = (useActual ? (layer.body.offsetWidth || pane.offsetWidth) : (layer.body.offsetWidth || pane.offsetWidth || estW)) * scale;
        const cardH = (useActual ? (layer.body.offsetHeight || pane.offsetHeight) : (layer.body.offsetHeight || pane.offsetHeight || 160)) * scale;
        if (useActual && !(cardW > 0 && cardH > 0)) return null;
        return {
          x: Math.min(Math.max(0, Number(settings.x) || 0), Math.max(0, Math.floor(1920 - cardW))),
          y: Math.min(Math.max(0, Number(settings.y) || 0), Math.max(0, Math.floor(1080 - cardH))),
        };
      };
      if (!sample) {
        const clamped = clampCoords(false);
        if (clamped && (clamped.x !== settings.x || clamped.y !== settings.y)) {
          effective = { ...settings, x: clamped.x, y: clamped.y };
        }
      }
      layer.update(effective);
      if (!sample) {
        requestAnimationFrame(() => {
          if (disposed || layer.element.hidden) return;
          const clamped = clampCoords(true);
          if (!clamped) return;
          layer.element.style.left = `${clamped.x}px`;
          layer.element.style.top = `${clamped.y}px`;
        });
      }
    },
    getBounds: () => layer.getBounds(),
    dispose() {
      disposed = true;
      cancelAnimationFrame(countFrame);
    },
  };
}
