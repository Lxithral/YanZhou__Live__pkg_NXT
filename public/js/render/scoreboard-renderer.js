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

/* 单人亮分卡 */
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
  background: linear-gradient(to right, rgba(236, 203, 142, 0.65), rgba(236, 203, 142, 0.08));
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

/* 实时榜单卡 */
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
  color: rgba(245, 226, 188, 0.7);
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
`;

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
    </div>`,
  });

  const singlePane = layer.body.querySelector('.sb-single');
  const pill = layer.body.querySelector('.sb-pill');
  const nameEl = layer.body.querySelector('.sb-name');
  const subEl = layer.body.querySelector('.sb-sub');
  const songEl = layer.body.querySelector('.sb-song');
  const scoreEl = layer.body.querySelector('.sb-score-value');
  const noteEl = layer.body.querySelector('.sb-note');

  const rankingPane = layer.body.querySelector('.sb-ranking');
  const rankTitle = layer.body.querySelector('.sb-rank-title');
  const rankCap = layer.body.querySelector('.sb-rank-cap');
  const rankList = layer.body.querySelector('.sb-rank-list');

  let countFrame = 0;
  let lastAnimatedKey = '';
  let lastRankSignature = '';
  let disposed = false;

  function animateScore(targetScore, key) {
    cancelAnimationFrame(countFrame);
    countFrame = 0;
    if (typeof targetScore !== 'number' || !Number.isFinite(targetScore)) {
      scoreEl.textContent = '—';
      lastAnimatedKey = key;
      return;
    }
    if (key === lastAnimatedKey || matchMedia('(prefers-reduced-motion: reduce)').matches) {
      scoreEl.textContent = formatScore(targetScore);
      lastAnimatedKey = key;
      return;
    }
    lastAnimatedKey = key;
    const duration = 620;
    const startValue = Math.max(0, targetScore - Math.min(targetScore, 15));
    const started = performance.now();
    const tick = (now) => {
      if (disposed) return;
      const progress = Math.min(1, (now - started) / duration);
      const eased = 1 - (1 - progress) ** 3;
      scoreEl.textContent = formatScore(startValue + (targetScore - startValue) * eased);
      if (progress < 1) countFrame = requestAnimationFrame(tick);
      else scoreEl.textContent = formatScore(targetScore);
    };
    countFrame = requestAnimationFrame(tick);
  }

  return {
    element: layer.element,
    body: layer.body,
    update(settings) {
      const mode = settings.viewMode === 'ranking' ? 'ranking' : 'single';
      const entries = Array.isArray(settings.entries) ? settings.entries : [];
      const topCount = Math.max(1, Math.min(12, Math.trunc(Number(settings.topCount) || 5)));

      singlePane.hidden = mode !== 'single';
      rankingPane.hidden = mode !== 'ranking';

      if (mode === 'single') {
        const selected = entries.find(({ id }) => id === settings.selectedId) ?? entries[0] ?? (
          sample ? { id: 'sample', name: '示例选手', subtitle: '高二（1）班', song: '参赛曲目', score: 94.6, note: '' } : null
        );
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
        const scoreKey = `${selected?.id ?? ''}|${selected?.score ?? ''}|${Boolean(settings.visible)}`;
        animateScore(selected?.score ?? null, scoreKey);
        layer.element.setAttribute('aria-label', selected ? `${selected.name} ${formatScore(selected.score)} 分` : '评分卡');
      } else {
        cancelAnimationFrame(countFrame);
        rankTitle.textContent = String(settings.boardTitle ?? '').trim() || '实时得分榜';
        const ranked = rankEntries(entries).slice(0, topCount);
        rankCap.textContent = ranked.length ? `TOP ${ranked.length}` : '待录入';
        const signature = JSON.stringify([ranked, settings.selectedId, sample]);
        if (signature !== lastRankSignature) {
          lastRankSignature = signature;
          if (!ranked.length) {
            const empty = document.createElement('li');
            empty.className = 'sb-empty';
            empty.textContent = '暂未录入选手总分';
            rankList.replaceChildren(empty);
          } else {
            rankList.replaceChildren(...ranked.map((entry) => {
              const li = document.createElement('li');
              li.className = 'sb-rank-row';
              li.dataset.rank = String(entry.rank);
              if (entry.id === settings.selectedId) li.classList.add('is-active');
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
            }));
          }
        }
        layer.element.setAttribute('aria-label', `${rankTitle.textContent} · ${ranked.length} 名`);
      }

      layer.update(settings);
    },
    getBounds: () => layer.getBounds(),
    dispose() {
      disposed = true;
      cancelAnimationFrame(countFrame);
    },
  };
}
