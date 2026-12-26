import { attachSlidingSegmented } from '../core/dawn-ui.js';
import { composeCleanedLrc, DEFAULT_CLEAN_OPTIONS, detectLyricFeatures, formatStamp } from './lrc-cleaner.js';
import { buildLyricDocument, hasLrcSyntaxHazard, isLine, jsonBytes, LYRIC_BYTES, parseLrc } from './lyrics-model.js';

const DEMO_QUERIES = ['海阔天空 Beyond', '绿光 孙燕姿', '富士山下 陈奕迅'];
const DEFAULT_SOURCE = 'wy';
const SOURCE_NAMES = Object.freeze({
  wy: '网易云',
  tx: 'QQ',
  kw: '酷我',
  kg: '酷狗',
  mg: '咪咕',
});

const NOTE_SVG =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 12.2V4.1l6.5-1.4v8.1"/><circle cx="4.5" cy="12.2" r="2"/><circle cx="11" cy="10.8" r="2"/></svg>';
const CHECK_SVG =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8.4l3.1 3.2L12.8 4.8"/></svg>';
const DOWNLOAD_SVG =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2.5v7.5m0 0l-3-3m3 3l3-3M2.5 12.5h11"/></svg>';

const REASON_LABELS = Object.freeze({
  credits: '制作',
  phonetic: '注音',
  english: '英译',
  translation: '译文',
  duplicate: '重复',
  other: '清理',
});

function createDefaultCleanOptions() {
  return { ...DEFAULT_CLEAN_OPTIONS };
}

function sanitizeFilename(title, artist) {
  const base = [title, artist].filter(Boolean).join(' - ') || 'lyrics';
  return base.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'lyrics';
}

function resolveCoverSrc(coverUrl) {
  const url = String(coverUrl || '').trim();
  if (!url) return '';
  if (url.startsWith('data:') || url.startsWith('/')) return url;
  if (/^https?:\/\//i.test(url)) {
    return `/api/lxmusic/cover?url=${encodeURIComponent(url)}`;
  }
  return '';
}

function fillCoverContainer(container, coverUrl, altText) {
  container.innerHTML = NOTE_SVG;
  const src = resolveCoverSrc(coverUrl);
  if (!src) return;
  const img = document.createElement('img');
  img.alt = altText || '';
  img.decoding = 'async';
  img.addEventListener('load', () => img.classList.add('is-loaded'));
  img.addEventListener('error', () => img.remove());
  container.append(img);
  img.src = src;
  if (img.complete && img.naturalWidth > 0) {
    img.classList.add('is-loaded');
  }
}

function lineKeyOf(line) {
  return `${line.startMs}|${line.text}|${line.translation || ''}|${line.phonetic || ''}`;
}

export function createLxMusicStudio({
  dialog,
  getMissingPrograms = () => [],
  getExistingSongs = () => [],
  isConnected = () => false,
  onSaveOnly,
  onSaveAndLoad,
  onToast = () => {},
} = {}) {
  const q = (id) => dialog.querySelector(`#${id}`);

  // ── 页面容器（同窗双页：搜词页 ↔ 精修页）──
  const pageSearch = q('lx-page-search');
  const pageRefine = q('lx-page-refine');

  // ── 第一页：搜词与清洗 ──
  const searchForm = q('lx-search-form');
  const searchInput = q('lx-search-input');
  const searchClear = q('lx-search-clear');
  const searchBtn = q('lx-search-btn');
  const closeBtn = q('close-lxmusic');

  const sourceTabsEl = q('lx-source-tabs');
  const sourceBtns = [...dialog.querySelectorAll('[data-lx-source]')];
  const programBanner = q('lx-program-banner');
  const programBannerText = q('lx-program-banner-text');
  const programClearBtn = q('lx-program-clear');

  const resultsSummary = q('lx-results-summary');
  const sourceHealth = q('lx-source-health');
  const trackListEl = q('lx-track-list');

  const stageCover = q('lx-stage-cover');
  const stageTitle = q('lx-stage-title');
  const stageSub = q('lx-stage-sub');
  const stageTags = q('lx-stage-tags');

  const optWord = q('lx-opt-word');
  const optTrans = q('lx-opt-trans');
  const optCantonese = q('lx-opt-cantonese');
  const optEnglish = q('lx-opt-english');
  const optCredits = q('lx-opt-credits');
  const labelWord = q('lx-label-word');
  const labelTrans = q('lx-label-trans');
  const labelCantonese = q('lx-label-cantonese');
  const labelEnglish = q('lx-label-english');
  const labelCredits = q('lx-label-credits');
  const cleanStat = q('lx-clean-stat');
  const cleanedPane = q('lx-cleaned-pane');
  const cleanedPaneCount = q('lx-cleaned-pane-count');
  const cleanedListEl = q('lx-cleaned-list');

  const viewSwitchEl = q('lx-view-switch');
  const viewBtns = [...dialog.querySelectorAll('[data-lx-view]')];
  const lyricStageEl = q('lx-lyric-stage');
  const lyricPreviewEl = q('lx-lyric-preview');
  const lyricRawEl = q('lx-lyric-raw');
  const placeholderEl = q('lx-preview-placeholder');
  const dustCanvas = q('lx-dust-canvas');

  const actionStatus = q('lx-action-status');
  const btnDownload = q('lx-btn-download');
  const btnRefine = q('lx-btn-refine');
  const btnSave = q('lx-btn-save');
  const btnLoad = q('lx-btn-load');

  // ── 第二页：同窗精修编辑器 ──
  const refineBackBtn = q('lx-refine-back');
  const refineBackFootBtn = q('lx-refine-back-foot');
  const refineCloseBtn = q('lx-refine-close');
  const refineSourceTag = q('lx-refine-source-tag');
  const refineProgramBanner = q('lx-refine-program-banner');
  const refineProgramText = q('lx-refine-program-text');
  const refineTitleInput = q('lx-refine-title');
  const refineArtistInput = q('lx-refine-artist');
  const refineEndInput = q('lx-refine-end');
  const refineReplaceField = q('lx-refine-replace-field');
  const refineReplaceSelect = q('lx-refine-replace');
  const refineInput = q('lx-refine-input');
  const refineParseBtn = q('lx-refine-parse');
  const refineResult = q('lx-refine-result');
  const refineList = q('lx-refine-list');
  const refineStatus = q('lx-refine-status');
  const refineSaveBtn = q('lx-refine-save');
  const refineLoadBtn = q('lx-refine-load');

  const sourceSeg = attachSlidingSegmented(sourceTabsEl);
  const viewSeg = attachSlidingSegmented(viewSwitchEl);

  let activePage = 'search'; // 'search' | 'refine'
  let activeSource = DEFAULT_SOURCE;
  let activeView = 'preview';
  let cleanOptions = createDefaultCleanOptions();
  let restoredCleanKeys = new Set();
  let boundProgram = null; // { id, number, title, performer }

  let tracks = [];
  let selectedTrackKey = '';
  let selectedTrack = null;
  let currentLyricPayload = null;
  let currentFeatures = null;
  let currentEffectiveOptions = createDefaultCleanOptions();
  let currentCleaned = null;
  let currentDoc = [];
  let currentFits = false;
  let busyAction = false;
  let lastSearchedQuery = '';

  // 同窗精修页状态
  let refineEntries = [];
  let refineBuiltDoc = [];
  let refineRowErrors = new Map();
  let refineValid = false;

  let searchSeq = 0;
  let lyricSeq = 0;
  let searchAbort = null;
  let lyricAbort = null;
  let dustRaf = 0;
  let dustCommitTimer = 0;
  let dustPendingCommit = null;
  let closingTimer = 0;
  const searchResultCache = new Map();
  const lyricCache = new Map();

  function cancelDustAnim({ flush = false } = {}) {
    if (dustRaf) {
      cancelAnimationFrame(dustRaf);
      dustRaf = 0;
    }
    if (dustCommitTimer) {
      clearTimeout(dustCommitTimer);
      dustCommitTimer = 0;
    }
    if (dustCanvas) {
      const ctx = dustCanvas.getContext('2d');
      ctx?.clearRect(0, 0, dustCanvas.width, dustCanvas.height);
    }
    const pending = dustPendingCommit;
    dustPendingCommit = null;
    if (flush && pending) pending();
  }

  /* ─────────────── 弹窗带退场动画关闭 ─────────────── */
  function closeWithAnimation() {
    if (!dialog.open || dialog.classList.contains('is-closing')) return;
    if (searchAbort) { searchAbort.abort(); searchAbort = null; }
    if (lyricAbort) { lyricAbort.abort(); lyricAbort = null; }
    searchSeq += 1;
    lyricSeq += 1;
    searchBtn.disabled = false;
    cancelDustAnim();
    setCleanedPaneOpen(false);
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (reduced) {
      dialog.close();
      switchPage('search', { animate: false });
      return;
    }
    dialog.classList.add('is-closing');
    clearTimeout(closingTimer);
    closingTimer = setTimeout(() => {
      closingTimer = 0;
      dialog.classList.remove('is-closing');
      if (dialog.open) dialog.close();
      switchPage('search', { animate: false });
    }, 185);
  }

  /* ─────────────── 同窗双页切换（搜词页 ↔ 精修页） ─────────────── */
  function switchPage(nextPage, { animate = true } = {}) {
    const target = nextPage === 'refine' ? 'refine' : 'search';
    if (target === activePage && !animate) {
      pageSearch.hidden = target !== 'search';
      pageRefine.hidden = target !== 'refine';
      dialog.dataset.lxPage = target;
      if (target !== 'search') setCleanedPaneOpen(false);
      return;
    }
    cancelDustAnim();
    activePage = target;
    dialog.dataset.lxPage = target;
    pageSearch.hidden = target !== 'search';
    pageRefine.hidden = target !== 'refine';
    pageSearch.classList.remove('is-enter-left', 'is-enter-right');
    pageRefine.classList.remove('is-enter-left', 'is-enter-right');
    if (target !== 'search') {
      setCleanedPaneOpen(false);
    } else {
      syncCleanedPane(currentCleaned?.removedItems || [], currentEffectiveOptions);
    }
    if (animate) {
      const entering = target === 'refine' ? pageRefine : pageSearch;
      const cls = target === 'refine' ? 'is-enter-right' : 'is-enter-left';
      void entering.offsetWidth;
      entering.classList.add(cls);
    }
    if (target === 'search') {
      requestAnimationFrame(() => {
        sourceSeg.sync(true);
        viewSeg.sync(true);
      });
    }
  }

  /* ─────────────── 右侧第 3 列：已清理内容 DawnUI 动画侧边窗 ─────────────── */
  function hasAnyCleanChecked(effective = currentEffectiveOptions) {
    return Boolean(
      effective?.stripCantonesePhonetic ||
      effective?.stripEnglishTranslation ||
      effective?.stripCredits
    );
  }

  function setCleanedPaneOpen(open) {
    const show = Boolean(open && activePage === 'search');
    dialog.classList.toggle('has-cleaned-pane', show);
    if (cleanedPane) cleanedPane.setAttribute('aria-hidden', String(!show));
  }

  let lastCleanedKeysSig = '';

  function syncCleanedPane(items, effective = currentEffectiveOptions) {
    if (!cleanedPane || !cleanedListEl) return;
    const list = Array.isArray(items) ? items : [];
    const shouldShow = activePage === 'search' && hasAnyCleanChecked(effective) && list.length > 0;
    const activeRemovedCount = list.filter((it) => !it.restored).length;
    const restoredCount = list.length - activeRemovedCount;
    if (cleanedPaneCount) {
      cleanedPaneCount.textContent = restoredCount > 0
        ? `${activeRemovedCount} 删 · ${restoredCount} 还原`
        : `${activeRemovedCount} 项`;
    }
    if (!shouldShow) {
      setCleanedPaneOpen(false);
      if (!list.length) {
        cleanedListEl.replaceChildren();
        lastCleanedKeysSig = '';
      }
      return;
    }

    const wasOpen = dialog.classList.contains('has-cleaned-pane');
    const keysSig = list.map((it) => it.key || `${it.startMs}:${it.text}`).join('\n');

    // 同批条目仅切换单句还原态时，严格原地更新状态与徽标，不重建 DOM、不重播入场动画、不跳动滚动条
    if (wasOpen && keysSig === lastCleanedKeysSig && cleanedListEl.children.length === list.length) {
      list.forEach((item, idx) => {
        const btn = cleanedListEl.children[idx]?.querySelector('.lx-cleaned-item');
        if (!btn) return;
        const nextRestored = Boolean(item.restored);
        btn.classList.toggle('is-restored', nextRestored);
        btn.setAttribute('aria-pressed', String(nextRestored));
        btn.disabled = item.restorable === false;
        const tag = btn.querySelector('.lx-cleaned-tag');
        if (tag) {
          tag.className = `lx-cleaned-tag is-${nextRestored ? 'restored' : (item.reason || 'other')}`;
          tag.textContent = nextRestored
            ? '已还原'
            : `${REASON_LABELS[item.reason] || '清理'}${item.scope === 'inline' ? '·行内' : ''}`;
        }
      });
      return;
    }

    const existingKeys = new Set(
      [...cleanedListEl.querySelectorAll('.lx-cleaned-item')].map((el) => el.dataset.cleanKey).filter(Boolean),
    );
    const prevScroll = cleanedListEl.scrollTop;
    const frag = document.createDocumentFragment();
    list.forEach((item, idx) => {
      const li = document.createElement('li');
      const isNewEntry = !wasOpen || !item.key || !existingKeys.has(item.key);
      li.className = isNewEntry ? 'lx-cleaned-entry is-entering' : 'lx-cleaned-entry';
      if (isNewEntry) li.style.setProperty('--stagger-i', String(Math.min(idx, 12)));

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `lx-cleaned-item${item.restored ? ' is-restored' : ''}`;
      btn.dataset.cleanKey = item.key || '';
      btn.setAttribute('aria-pressed', String(Boolean(item.restored)));
      btn.disabled = item.restorable === false;

      const tag = document.createElement('span');
      tag.className = `lx-cleaned-tag is-${item.restored ? 'restored' : (item.reason || 'other')}`;
      tag.textContent = item.restored
        ? '已还原'
        : `${REASON_LABELS[item.reason] || '清理'}${item.scope === 'inline' ? '·行内' : ''}`;
      const time = document.createElement('span');
      time.className = 'lx-cleaned-time';
      time.textContent = item.timeText || '--:--';
      const txt = document.createElement('span');
      txt.className = 'lx-cleaned-text';
      txt.textContent = item.text;
      btn.append(tag, time, txt);

      if (item.restorable !== false && item.key) {
        btn.addEventListener('click', () => {
          if (restoredCleanKeys.has(item.key)) {
            restoredCleanKeys.delete(item.key);
          } else {
            restoredCleanKeys.add(item.key);
          }
          recomputeCleanedLyric({ animateDiff: true });
        });
      }

      li.append(btn);
      frag.append(li);
    });
    cleanedListEl.replaceChildren(frag);
    if (wasOpen) cleanedListEl.scrollTop = prevScroll;
    lastCleanedKeysSig = keysSig;
    setCleanedPaneOpen(true);
  }

  /* ─────────────── Telegram / DawnUI 粒子消散引擎 ─────────────── */
  function playTelegramDustDissolve(vanishingNodes, onComplete) {
    if (!dustCanvas || !lyricStageEl || !vanishingNodes.length) {
      onComplete?.();
      return;
    }
    const stageRect = lyricStageEl.getBoundingClientRect();
    if (!stageRect.width || !stageRect.height) {
      onComplete?.();
      return;
    }

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const width = Math.round(stageRect.width);
    const height = Math.round(stageRect.height);
    dustCanvas.width = Math.round(width * dpr);
    dustCanvas.height = Math.round(height * dpr);

    // 离屏光栅化待消失的歌词文本行，像素级采样生成粒子（参考 Telegram 撤回 & DawnUI dust-delete）
    const off = document.createElement('canvas');
    off.width = width;
    off.height = height;
    const octx = off.getContext('2d', { willReadFrequently: true });
    if (!octx) {
      onComplete?.();
      return;
    }

    const isLight = document.documentElement.dataset.theme === 'light';
    const inkColor = isLight ? '#18181b' : '#f4f4f6';
    const timeColor = isLight ? '#71717a' : '#8b8b94';
    const transColor = isLight ? '#52525b' : '#a1a1aa';

    const visibleItems = [];
    for (const el of vanishingNodes) {
      const r = el.getBoundingClientRect();
      if (r.bottom < stageRect.top || r.top > stageRect.bottom) continue;
      visibleItems.push({ el, r });
      if (visibleItems.length >= 16) break;
    }

    if (!visibleItems.length) {
      onComplete?.();
      return;
    }

    let minX = width;
    let maxX = 0;
    for (const { el, r } of visibleItems) {
      if (!el.classList.contains('lx-lyric-row')) {
        octx.font = '450 11.5px "MiSans", system-ui, sans-serif';
        octx.fillStyle = transColor;
        octx.textBaseline = 'top';
        const sx = Math.max(8, r.left - stageRect.left);
        const sy = Math.max(2, r.top - stageRect.top + 1);
        const txt = el.textContent.trim().slice(0, 72);
        octx.fillText(txt, sx, sy);
        minX = Math.min(minX, sx);
        maxX = Math.max(maxX, Math.min(width - 8, sx + Math.min(360, txt.length * 7.5)));
        continue;
      }
      const yBase = r.top - stageRect.top;
      const timeEl = el.querySelector('.lx-lyric-time');
      const textEl = el.querySelector('.lx-lyric-text');
      const transEl = el.querySelector('.lx-lyric-trans');
      const phoneticEl = el.querySelector('.lx-lyric-phonetic');
      if (timeEl) {
        const tr = timeEl.getBoundingClientRect();
        octx.font = '500 11px ui-monospace, SFMono-Regular, Menlo, monospace';
        octx.fillStyle = timeColor;
        octx.textBaseline = 'top';
        const tx = Math.max(4, tr.left - stageRect.left);
        octx.fillText(timeEl.textContent.trim(), tx, tr.top - stageRect.top + 2);
        minX = Math.min(minX, tx);
        maxX = Math.max(maxX, tx + 58);
      }
      if (textEl) {
        const xr = textEl.getBoundingClientRect();
        const mainText = [...textEl.childNodes]
          .filter((n) => n.nodeType === Node.TEXT_NODE)
          .map((n) => n.textContent)
          .join('')
          .trim();
        octx.font = '550 13.5px "MiSans", system-ui, -apple-system, sans-serif';
        octx.fillStyle = inkColor;
        octx.textBaseline = 'top';
        const lx = Math.max(8, xr.left - stageRect.left);
        const ly = Math.max(2, yBase + 5);
        octx.fillText(mainText.slice(0, 64), lx, ly);
        minX = Math.min(minX, lx);
        maxX = Math.max(maxX, Math.min(width - 8, lx + Math.min(360, mainText.length * 13)));
      }
      if (transEl) {
        const sr = transEl.getBoundingClientRect();
        octx.font = '450 11.5px "MiSans", system-ui, sans-serif';
        octx.fillStyle = transColor;
        octx.textBaseline = 'top';
        octx.fillText(transEl.textContent.trim().slice(0, 72), sr.left - stageRect.left, sr.top - stageRect.top + 1);
      }
      if (phoneticEl) {
        const pr = phoneticEl.getBoundingClientRect();
        octx.font = '450 11px ui-monospace, SFMono-Regular, Menlo, monospace';
        octx.fillStyle = transColor;
        octx.textBaseline = 'top';
        octx.fillText(phoneticEl.textContent.trim().slice(0, 72), pr.left - stageRect.left, pr.top - stageRect.top + 1);
      }
    }

    const imgData = octx.getImageData(0, 0, width, height).data;
    const step = visibleItems.length > 7 ? 3 : 2;
    const spanX = Math.max(120, maxX - minX);
    const particles = [];
    for (let y = 0; y < height; y += step) {
      for (let x = 0; x < width; x += step) {
        const idx = (y * width + x) * 4;
        const alpha = imgData[idx + 3];
        if (alpha < 48) continue;
        const spark = Math.random() < 0.14;
        particles.push({
          x,
          y,
          r: spark ? 254 : imgData[idx],
          g: spark ? 92 : imgData[idx + 1],
          b: spark ? 36 : imgData[idx + 2],
          a: Math.min(1, (alpha / 255) * 1.15),
          vx: 22 + Math.random() * 74,
          vy: -10 - Math.random() * 54,
          turb: (Math.random() - 0.5) * 26,
          delay: ((x - minX) / spanX) * 0.24 + Math.random() * 0.14,
          size: step === 3 ? 1.7 + Math.random() * 1.1 : 1.2 + Math.random() * 0.9,
        });
      }
    }

    // 控制粒子上限保证 60fps 流畅度
    if (particles.length > 2600) {
      const keepEvery = Math.ceil(particles.length / 2400);
      for (let i = particles.length - 1; i >= 0; i -= 1) {
        if (i % keepEvery !== 0) particles.splice(i, 1);
      }
    }

    // 锁定即将消失行的初始高度，随后触发平滑折合
    for (const el of vanishingNodes) {
      el.style.maxHeight = `${Math.ceil(el.getBoundingClientRect().height)}px`;
    }
    void lyricPreviewEl.offsetHeight;
    for (const el of vanishingNodes) {
      el.classList.add('is-vanishing');
    }

    const finish = () => {
      dustPendingCommit = null;
      onComplete?.();
    };
    dustPendingCommit = onComplete || null;

    const ctx = dustCanvas.getContext('2d');
    if (!ctx || !particles.length) {
      dustCommitTimer = setTimeout(() => {
        dustCommitTimer = 0;
        finish();
      }, 260);
      return;
    }

    const totalMs = 470;
    const startAt = performance.now();
    const drawFrame = (now) => {
      const t = Math.min(1, (now - startAt) / totalMs);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      for (let i = 0; i < particles.length; i += 1) {
        const p = particles[i];
        const local = (t - p.delay) / (1 - p.delay);
        if (local <= 0) {
          ctx.fillStyle = `rgba(${p.r},${p.g},${p.b},${p.a.toFixed(2)})`;
          ctx.fillRect(p.x, p.y, p.size, p.size);
          continue;
        }
        if (local >= 1) continue;
        const ease = 1 - Math.pow(1 - local, 2.2);
        const px = p.x + p.vx * ease + Math.sin(local * 5.2 + p.y * 0.08) * (p.turb * 0.25);
        const py = p.y + p.vy * ease + p.turb * ease * 0.35;
        const alpha = p.a * Math.pow(1 - local, 1.55);
        const sz = p.size * (1 - local * 0.48);
        ctx.fillStyle = `rgba(${p.r},${p.g},${p.b},${alpha.toFixed(3)})`;
        ctx.fillRect(px, py, sz, sz);
      }

      if (t < 1) {
        dustRaf = requestAnimationFrame(drawFrame);
      } else {
        dustRaf = 0;
        ctx.clearRect(0, 0, width, height);
        finish();
      }
    };
    dustRaf = requestAnimationFrame(drawFrame);
  }

  function applyCheckboxAvailability(features) {
    const items = [
      { input: optWord, label: labelWord, key: 'includeWord', available: Boolean(features?.hasWordTiming) },
      { input: optTrans, label: labelTrans, key: 'includeTranslation', available: Boolean(features?.hasTranslation) },
      { input: optCantonese, label: labelCantonese, key: 'stripCantonesePhonetic', available: Boolean(features?.hasPhonetic) },
      { input: optEnglish, label: labelEnglish, key: 'stripEnglishTranslation', available: Boolean(features?.hasEnglishTranslation) },
      { input: optCredits, label: labelCredits, key: 'stripCredits', available: Boolean(features?.hasCredits) },
    ];

    const effective = {};
    for (const item of items) {
      item.input.disabled = !item.available;
      item.input.checked = item.available ? Boolean(cleanOptions[item.key]) : false;
      item.label?.classList.toggle('is-unavailable', !item.available);
      item.label?.removeAttribute('title');
      effective[item.key] = item.available ? Boolean(cleanOptions[item.key]) : false;
    }
    return effective;
  }
  applyCheckboxAvailability(null);

  function setStatus(text, tone = '') {
    actionStatus.textContent = text;
    actionStatus.className = `lx-action-status${tone ? ` is-${tone}` : ''}`;
  }

  function setRefineStatus(text, tone = '') {
    if (!refineStatus) return;
    refineStatus.textContent = text;
    refineStatus.className = `lx-action-status${tone ? ` is-${tone}` : ''}`;
  }

  function updateProgramBanner() {
    if (!boundProgram) {
      programBanner.hidden = true;
      if (refineProgramBanner) refineProgramBanner.hidden = true;
      return;
    }
    const prefix = boundProgram.number ? `节目 ${boundProgram.number} ` : '关联节目 ';
    const label = `${prefix}《${boundProgram.title || '未命名'}》 · 入库自动绑定`;
    programBannerText.textContent = label;
    programBanner.hidden = false;
    if (refineProgramBanner && refineProgramText) {
      refineProgramText.textContent = label;
      refineProgramBanner.hidden = false;
    }
  }

  function updateActionButtons() {
    const hasText = Boolean(currentCleaned?.text && currentCleaned.lineCount > 0);
    const canSubmit = hasText && currentDoc.length > 0 && currentFits && isConnected() && !busyAction;
    btnDownload.disabled = !hasText || busyAction;
    btnRefine.disabled = !hasText || busyAction;
    btnSave.disabled = !canSubmit;
    btnLoad.disabled = !canSubmit;
    updateRefineButtons();
  }

  function updateRefineButtons() {
    if (!refineSaveBtn || !refineLoadBtn) return;
    const titleOk = Boolean(refineTitleInput?.value.trim());
    const canSubmit = refineValid && refineBuiltDoc.length > 0 && titleOk && isConnected() && !busyAction;
    refineSaveBtn.disabled = !canSubmit;
    refineLoadBtn.disabled = !canSubmit;
  }

  function flashButtonDone(button, doneLabel, restoreHtml) {
    if (!button) return;
    clearTimeout(button._lxFlashTimer);
    button.classList.add('is-done');
    button.innerHTML = `${CHECK_SVG}<span>${doneLabel}</span>`;
    button._lxFlashTimer = setTimeout(() => {
      button.classList.remove('is-done');
      button.innerHTML = restoreHtml;
    }, 1500);
  }

  function setView(nextView) {
    cancelDustAnim();
    activeView = nextView === 'raw' ? 'raw' : 'preview';
    for (const btn of viewBtns) {
      const active = btn.dataset.lxView === activeView;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    }
    renderLyricBody();
  }

  function renderStageHero() {
    if (!selectedTrack) {
      stageCover.innerHTML = NOTE_SVG;
      stageTitle.textContent = '选择左侧歌曲预览歌词';
      stageSub.textContent = '自动识别逐字时间轴、粤语注音与双语译文';
      stageTags.innerHTML =
        '<span class="lx-meta-pill">按平台单源请求</span><span class="lx-meta-pill">按需智能清洗</span>';
      return;
    }
    fillCoverContainer(stageCover, selectedTrack.cover, selectedTrack.title);
    stageTitle.textContent = selectedTrack.title || '未命名歌曲';
    stageSub.textContent = [selectedTrack.artist, selectedTrack.album, selectedTrack.durationText].filter(Boolean).join(' · ') || selectedTrack.sourceLabel;

    const makePill = (text, extraClass = '') => {
      const span = document.createElement('span');
      span.className = `lx-meta-pill${extraClass ? ` ${extraClass}` : ''}`;
      span.textContent = text;
      return span;
    };
    const pills = [makePill(selectedTrack.sourceLabel || selectedTrack.source)];
    if (currentLyricPayload) {
      if (currentFeatures?.hasWordTiming || currentLyricPayload.hasWordTiming) {
        pills.push(makePill('逐字时间轴', 'is-accent'));
      }
      if (currentFeatures?.hasTranslation || currentLyricPayload.hasTranslation) {
        pills.push(makePill('含双语译文', 'is-ok'));
      }
      if (currentFeatures?.hasPhonetic || currentLyricPayload.hasPhonetic) {
        pills.push(makePill('含注音/罗马音'));
      }
    }
    stageTags.replaceChildren(...pills);
  }

  function buildPreviewFragment(lines, { restoringKeys = null, inlineCleanedStamps = null } = {}) {
    const frag = document.createDocumentFragment();
    for (const line of lines) {
      const key = lineKeyOf(line);
      const li = document.createElement('li');
      li.className = 'lx-lyric-row';
      li.dataset.lineKey = key;
      li.dataset.startMs = String(line.startMs);
      if (restoringKeys?.has(key)) li.classList.add('is-restoring');
      else if (inlineCleanedStamps?.has(line.startMs)) li.classList.add('is-inline-cleaned');

      const time = document.createElement('span');
      time.className = 'lx-lyric-time';
      if (line.hasWordTags) {
        const dot = document.createElement('i');
        dot.className = 'lx-word-dot';
        dot.setAttribute('aria-hidden', 'true');
        time.append(dot);
      }
      time.append(document.createTextNode(line.timeText));

      const textWrap = document.createElement('div');
      textWrap.className = 'lx-lyric-text';
      textWrap.textContent = line.text;
      if (line.phonetic) {
        const pho = document.createElement('span');
        pho.className = 'lx-lyric-phonetic';
        pho.textContent = line.phonetic;
        textWrap.append(pho);
      }
      if (line.translation) {
        const trans = document.createElement('span');
        trans.className = 'lx-lyric-trans';
        trans.textContent = line.translation;
        textWrap.append(trans);
      }

      li.append(time, textWrap);
      frag.append(li);
    }
    return frag;
  }

  function renderLyricBody({ animateDiff = false, prevLines = null } = {}) {
    cancelDustAnim({ flush: true });
    if (!currentCleaned || !currentCleaned.lineCount) {
      lyricPreviewEl.hidden = true;
      lyricRawEl.hidden = true;
      placeholderEl.hidden = false;
      return;
    }
    placeholderEl.hidden = true;
    lyricPreviewEl.hidden = activeView !== 'preview';
    lyricRawEl.hidden = activeView !== 'raw';

    if (activeView === 'raw') {
      lyricRawEl.textContent = currentCleaned.text;
      return;
    }

    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    const nextLines = currentCleaned.lines;

    if (animateDiff && !reduced && prevLines?.length && lyricPreviewEl.children.length) {
      const nextKeySet = new Set(nextLines.map(lineKeyOf));
      const prevKeySet = new Set(prevLines.map(lineKeyOf));
      const nextStampMap = new Map(nextLines.map((l) => [l.startMs, l]));

      const vanishingNodes = [];
      const inlineCleanedStamps = new Set();
      for (const li of lyricPreviewEl.querySelectorAll('.lx-lyric-row')) {
        const k = li.dataset.lineKey || '';
        const ms = Number(li.dataset.startMs);
        if (!nextKeySet.has(k)) {
          const sameStampNext = nextStampMap.get(ms);
          const textWrap = li.querySelector('.lx-lyric-text');
          const mainText = textWrap
            ? [...textWrap.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('').trim()
            : '';
          if (sameStampNext && sameStampNext.text === mainText) {
            // 主歌词不变，仅注音或译文子行消失：只让消失的子行化为粒子飘散，主句稳固不动
            const phoEl = li.querySelector('.lx-lyric-phonetic');
            const transEl = li.querySelector('.lx-lyric-trans');
            if (phoEl && !sameStampNext.phonetic) vanishingNodes.push(phoEl);
            if (transEl && !sameStampNext.translation) vanishingNodes.push(transEl);
            continue;
          }
          if (sameStampNext && sameStampNext.text !== mainText) {
            inlineCleanedStamps.add(ms);
          }
          vanishingNodes.push(li);
        }
      }

      const restoringKeys = new Set();
      for (const line of nextLines) {
        const k = lineKeyOf(line);
        if (!prevKeySet.has(k)) restoringKeys.add(k);
      }

      if (vanishingNodes.length > 0) {
        const scrollTop = lyricPreviewEl.scrollTop;
        playTelegramDustDissolve(vanishingNodes, () => {
          lyricPreviewEl.replaceChildren(buildPreviewFragment(nextLines, { inlineCleanedStamps }));
          lyricPreviewEl.scrollTop = scrollTop;
        });
        return;
      }

      if (restoringKeys.size > 0) {
        const scrollTop = lyricPreviewEl.scrollTop;
        lyricPreviewEl.replaceChildren(buildPreviewFragment(nextLines, { restoringKeys }));
        lyricPreviewEl.scrollTop = scrollTop;
        return;
      }
    }

    lyricPreviewEl.replaceChildren(buildPreviewFragment(nextLines));
  }

  function renderCleanStatSummary() {
    const rem = currentCleaned.removed;
    const items = currentCleaned.removedItems || [];
    syncCleanedPane(items, currentEffectiveOptions);

    const detailParts = [];
    if (rem.phonetic) detailParts.push(`注音 ${rem.phonetic}`);
    if (rem.english) detailParts.push(`英译 ${rem.english}`);
    if (rem.translation) detailParts.push(`译文 ${rem.translation}`);
    if (rem.credits) detailParts.push(`制作 ${rem.credits}`);

    cleanStat.replaceChildren();
    if ((rem.total > 0 || rem.restored > 0) && hasAnyCleanChecked(currentEffectiveOptions)) {
      cleanStat.append(document.createTextNode(`共 ${currentCleaned.lineCount} 句 · `));
      const badge = document.createElement('span');
      badge.className = 'lx-clean-badge';
      badge.textContent = rem.restored > 0
        ? `已清理 ${rem.total} 项 · 还原 ${rem.restored}`
        : `已清理 ${rem.total} 项`;
      cleanStat.append(badge);
      if (detailParts.length) {
        cleanStat.append(document.createTextNode(`（${detailParts.join(' · ')}）`));
      }
    } else if (!currentCleaned.isHanPrimarySong && currentEffectiveOptions.stripEnglishTranslation) {
      cleanStat.textContent = `共 ${currentCleaned.lineCount} 句 · 纯外文原唱自动保护中`;
    } else {
      cleanStat.textContent = `共 ${currentCleaned.lineCount} 句 · 勾选清洗项可在右侧展开清理明细`;
    }
  }

  function recomputeCleanedLyric({ animateDiff = false } = {}) {
    const prevLines = currentCleaned?.lines || null;

    if (!selectedTrack || !currentLyricPayload || !currentLyricPayload.rawLrc) {
      currentFeatures = null;
      currentEffectiveOptions = createDefaultCleanOptions();
      currentCleaned = null;
      currentDoc = [];
      currentFits = false;
      syncCleanedPane([], currentEffectiveOptions);
      applyCheckboxAvailability(null);
      cleanStat.textContent = selectedTrack ? '该曲目暂无可用时间轴歌词，可切换上方其他平台音源' : '勾选清洗选项后将在右侧展开清理明细';
      placeholderEl.textContent = selectedTrack
        ? '当前音源未返回歌词，请切换上方其他平台标签（网易云 / QQ / 酷我 / 酷狗 / 咪咕）'
        : '从左侧搜索并点选任意歌曲，即可实时预览并清洗 LRC 歌词';
      renderStageHero();
      renderLyricBody();
      updateActionButtons();
      return;
    }

    currentFeatures = detectLyricFeatures({
      rawLrc: currentLyricPayload.rawLrc,
      wordLrc: currentLyricPayload.wordLrc,
      tlyric: currentLyricPayload.tlyric,
      rlyric: currentLyricPayload.rlyric,
      title: selectedTrack.title,
      artist: selectedTrack.artist,
    });
    const effectiveOptions = applyCheckboxAvailability(currentFeatures);
    currentEffectiveOptions = effectiveOptions;

    currentCleaned = composeCleanedLrc({
      rawLrc: currentLyricPayload.rawLrc,
      wordLrc: currentLyricPayload.wordLrc,
      tlyric: currentLyricPayload.tlyric,
      rlyric: currentLyricPayload.rlyric,
      title: selectedTrack.title,
      artist: selectedTrack.artist,
      durationMs: selectedTrack.durationMs,
      options: effectiveOptions,
      restoredKeys: restoredCleanKeys,
    });

    const parsedEntries = parseLrc(currentCleaned.text);
    const built = buildLyricDocument(parsedEntries, { pairSameScript: true });
    currentDoc = built.doc || [];
    currentFits = jsonBytes(currentDoc) <= LYRIC_BYTES;

    renderCleanStatSummary();

    if (!currentCleaned.lineCount) {
      placeholderEl.textContent = '清洗后无剩余歌词行，请尝试取消勾选部分过滤选项';
      setStatus('清洗后无可用歌词行', 'error');
    } else if (!currentFits) {
      setStatus('歌词体积超过 200 KiB 限制，请精简后再入库', 'error');
    } else if (!isConnected()) {
      setStatus(`已就绪 ${currentDoc.length} 句（离线状态仍可下载 .lrc）`);
    } else {
      setStatus(`校验通过 · ${currentDoc.length} 句${currentCleaned.hasWordTiming && cleanOptions.includeWord ? ' · 逐字' : ''}可直接上屏`, 'ok');
    }

    renderStageHero();
    renderLyricBody({ animateDiff, prevLines });
    updateActionButtons();
  }

  /* ─────────────── 第二页：同窗精修逻辑 ─────────────── */
  function syncRefineReplaceChoices() {
    if (!refineReplaceField || !refineReplaceSelect) return;
    const title = refineTitleInput.value.trim().normalize('NFKC').toLowerCase();
    const matches = title
      ? (getExistingSongs() || []).filter((s) => String(s.title || '').trim().normalize('NFKC').toLowerCase() === title)
      : [];
    if (!matches.length) {
      refineReplaceField.hidden = true;
      refineReplaceSelect.replaceChildren();
      return;
    }
    const prevVal = refineReplaceSelect.value;
    refineReplaceSelect.replaceChildren(
      Object.assign(document.createElement('option'), { value: '', textContent: '另存为新曲目' }),
      ...matches.map((s) => Object.assign(document.createElement('option'), {
        value: s.id,
        textContent: `替换《${s.title}》${s.artist ? ` · ${s.artist}` : ''}`,
      })),
    );
    if (matches.some((s) => s.id === prevVal)) refineReplaceSelect.value = prevVal;
    refineReplaceField.hidden = false;
  }

  function rebuildRefinePreview() {
    const built = buildLyricDocument(refineEntries, { endTime: refineEndInput.value.trim(), pairSameScript: true });
    refineBuiltDoc = built.doc || [];
    const bytes = jsonBytes(refineBuiltDoc);
    const rowErrs = new Map((built.errors || []).map(({ line, message: detail }) => [line, detail]));
    refineRowErrors = rowErrs;
    let invalidCount = 0;
    for (const entry of refineEntries) {
      if (entry.skip) continue;
      const err = entry.error || (entry.lines || []).map((l) => rowErrs.get(l)).find(Boolean);
      if (err) invalidCount += 1;
    }
    if (refineList) {
      for (const li of refineList.querySelectorAll('.lx-refine-row')) {
        const entry = refineEntries[Number(li.dataset.refineIdx)];
        if (!entry) continue;
        const rowHasError = Boolean(!entry.skip && (entry.error || (entry.lines || []).some((l) => rowErrs.has(l))));
        li.classList.toggle('is-error', rowHasError);
      }
    }

    if (built.endError) {
      refineValid = false;
      refineResult.textContent = built.endError;
      setRefineStatus(built.endError, 'error');
    } else if (invalidCount > 0) {
      refineValid = false;
      refineResult.textContent = `已解析 ${refineBuiltDoc.length} 句 · 另有 ${invalidCount} 行格式需修正或跳过`;
      setRefineStatus(`${invalidCount} 行存在格式问题`, 'error');
    } else if (!refineBuiltDoc.length) {
      refineValid = false;
      refineResult.textContent = '暂无有效歌词行，请检查 LRC 时间戳格式';
      setRefineStatus('无有效歌词行', 'error');
    } else if (bytes > LYRIC_BYTES) {
      refineValid = false;
      refineResult.textContent = `歌词体积 ${Math.ceil(bytes / 1024)} KiB 超出 200 KiB 限制`;
      setRefineStatus('体积超限', 'error');
    } else {
      refineValid = true;
      refineResult.textContent = `共解析 ${refineBuiltDoc.length} 句 · 占用 ${(bytes / 1024).toFixed(1)} KiB（可逐行改字、跳过或删除）`;
      setRefineStatus(isConnected() ? `校验通过 · ${refineBuiltDoc.length} 句可直接入库` : '未连接服务器（暂不可入库）', isConnected() ? 'ok' : '');
    }
    updateRefineButtons();
  }

  function renderRefineList() {
    if (!refineList) return;
    const frag = document.createDocumentFragment();
    refineEntries.forEach((entry, idx) => {
      // [length:...] / [offset:...] 等纯时间标记不占歌词编辑框，保留在条目中以生效
      if (entry.timing) return;
      const li = document.createElement('li');
      li.dataset.refineIdx = String(idx);
      const primary = entry.lines?.[0] || null;
      const hasError = Boolean(!entry.skip && (entry.error || (entry.lines || []).some((l) => refineRowErrors.has(l))));
      li.className = `lx-refine-row${entry.skip ? ' is-skipped' : ''}${hasError ? ' is-error' : ''}`;

      const tm = document.createElement('time');
      tm.textContent = primary ? formatStamp(primary.start).slice(1, -1) : '格式异常';

      const input = document.createElement('input');
      input.type = 'text';
      input.value = primary ? primary.text : (entry.raw || '');
      input.disabled = Boolean(entry.skip);
      input.setAttribute('aria-label', `第 ${idx + 1} 句歌词`);
      input.addEventListener('input', () => {
        const val = input.value;
        if (primary && entry.lines.length) {
          for (const line of entry.lines) {
            line.text = val;
            line.tokens = [];
          }
          entry.error = !val.trim()
            ? '歌词内容不能为空'
            : !isLine(val)
              ? '歌词过长或含无效控制字符'
              : hasLrcSyntaxHazard(val)
                ? '歌词不能包含行首时间戳或 <分:秒> 标记'
                : '';
        } else {
          const reparsed = parseLrc(val)[0];
          entry.raw = val;
          entry.lines = reparsed?.lines ?? [];
          entry.timing = reparsed?.timing;
          entry.error = reparsed?.error || (entry.lines.length || entry.timing ? '' : '格式无效');
          tm.textContent = entry.lines[0]
            ? formatStamp(entry.lines[0].start).slice(1, -1)
            : entry.timing
              ? '时间标记'
              : '格式异常';
        }
        li.classList.toggle('is-error', Boolean(entry.error && !entry.skip));
        rebuildRefinePreview();
      });

      const skipBtn = document.createElement('button');
      skipBtn.type = 'button';
      skipBtn.textContent = entry.skip ? '恢复' : '跳过';
      skipBtn.addEventListener('click', () => {
        entry.skip = !entry.skip;
        renderRefineList();
        rebuildRefinePreview();
      });

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'is-del';
      delBtn.textContent = '删除';
      delBtn.addEventListener('click', () => {
        refineEntries.splice(idx, 1);
        renderRefineList();
        rebuildRefinePreview();
      });

      li.append(tm, input, skipBtn, delBtn);
      frag.append(li);
    });
    refineList.replaceChildren(frag);
  }

  function parseRefineSource({ announce = false } = {}) {
    const source = refineInput.value || '';
    refineEntries = parseLrc(source).map((e) => ({ ...e, skip: Boolean(e.skip) }));
    renderRefineList();
    rebuildRefinePreview();
    if (announce) {
      flashButtonDone(refineParseBtn, '已解析', '重新解析');
    }
  }

  function enterRefinePage() {
    if (!currentCleaned?.text || !selectedTrack) return;
    const lastLine = currentDoc.at(-1);
    const lastStampMs = lastLine ? Math.max(lastLine.end ?? 0, lastLine.tokens?.at(-1)?.start ?? 0, lastLine.start ?? 0) : 0;
    const endTime = selectedTrack.durationMs > lastStampMs && selectedTrack.durationMs <= 24 * 60 * 60 * 1000
      ? formatStamp(selectedTrack.durationMs).slice(1, -1)
      : '';
    refineTitleInput.value = selectedTrack.title || '';
    refineArtistInput.value = selectedTrack.artist || '';
    refineEndInput.value = endTime;
    refineInput.value = currentCleaned.text;
    if (refineSourceTag) refineSourceTag.textContent = selectedTrack.sourceLabel || '同窗精修';
    updateProgramBanner();
    syncRefineReplaceChoices();
    parseRefineSource();
    switchPage('refine', { animate: true });
    refineTitleInput.focus();
  }

  function renderInitialSuggestions() {
    const missing = getMissingPrograms().slice(0, 6);
    const box = document.createElement('li');
    box.className = 'lx-empty-box';

    const title = document.createElement('strong');
    title.textContent = missing.length ? '以下待演节目尚未配词，点一下即可开搜' : '按平台单源搜索 LRC 歌词';
    const desc = document.createElement('span');
    desc.textContent = '点选上方平台标签按需请求，避免并发超限；歌词清洗默认不勾选';

    const chips = document.createElement('div');
    chips.className = 'lx-chip-group';

    if (missing.length) {
      for (const prog of missing) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'lx-chip';
        chip.textContent = `${prog.number ? `${prog.number} ` : ''}${prog.title}`;
        chip.onclick = () => {
          boundProgram = prog;
          updateProgramBanner();
          searchInput.value = prog.title || '';
          searchClear.hidden = !searchInput.value;
          runSearch(searchInput.value);
        };
        chips.append(chip);
      }
    } else {
      for (const sample of DEMO_QUERIES) {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'lx-chip';
        chip.textContent = sample;
        chip.onclick = () => {
          searchInput.value = sample;
          searchClear.hidden = false;
          runSearch(sample);
        };
        chips.append(chip);
      }
    }

    box.append(title, desc, chips);
    trackListEl.replaceChildren(box);
  }

  function renderSearchSkeleton() {
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 6; i += 1) {
      const li = document.createElement('li');
      li.className = 'lx-skeleton-card';
      li.innerHTML =
        '<div class="lx-skel-box lx-skel-cover"></div>' +
        '<div class="lx-skel-lines"><div class="lx-skel-box lx-skel-l1"></div><div class="lx-skel-box lx-skel-l2"></div></div>';
      frag.append(li);
    }
    trackListEl.replaceChildren(frag);
  }

  function renderTrackList() {
    if (!tracks.length) {
      const box = document.createElement('li');
      box.className = 'lx-empty-box';
      box.innerHTML = '<strong>未找到匹配歌曲</strong><span>试试精简关键词（只保留歌名或加上歌手名），或切换其他平台音源</span>';
      trackListEl.replaceChildren(box);
      return;
    }

    const frag = document.createDocumentFragment();
    tracks.forEach((track, idx) => {
      const key = `${track.source}:${track.id}`;
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `lx-track-card${key === selectedTrackKey ? ' is-selected' : ''}`;
      btn.dataset.trackIndex = String(idx);
      btn.dataset.trackKey = key;

      const cover = document.createElement('div');
      cover.className = 'lx-cover';
      fillCoverContainer(cover, track.cover, track.title);

      const meta = document.createElement('div');
      meta.className = 'lx-track-meta';
      const row1 = document.createElement('div');
      row1.className = 'lx-track-row1';
      const titleEl = document.createElement('span');
      titleEl.className = 'lx-track-title';
      titleEl.textContent = track.title || '未命名歌曲';
      row1.append(titleEl);

      const subEl = document.createElement('span');
      subEl.className = 'lx-track-sub';
      subEl.textContent = [track.artist, track.album].filter(Boolean).join(' · ') || '未知歌手';
      meta.append(row1, subEl);

      const right = document.createElement('div');
      right.className = 'lx-track-right';
      const badge = document.createElement('span');
      badge.className = 'lx-source-badge';
      badge.dataset.src = track.source;
      badge.textContent = track.sourceLabel || track.source;
      const dur = document.createElement('span');
      dur.className = 'lx-track-dur';
      dur.textContent = track.durationText || '--:--';
      right.append(badge, dur);

      btn.append(cover, meta, right);
      btn.onclick = () => selectTrack(track);
      li.append(btn);
      frag.append(li);
    });
    trackListEl.replaceChildren(frag);
  }

  function clearSourceCounts() {
    for (const el of sourceTabsEl.querySelectorAll('.lx-source-count')) {
      el.textContent = '';
    }
    sourceSeg.sync(true);
  }

  function updateSourceCounts(sourcesMeta = {}) {
    let totalCount = 0;
    let failedCount = 0;
    for (const [src, info] of Object.entries(sourcesMeta)) {
      if (info?.ok) totalCount += info.count || 0;
      else failedCount += 1;
      const btn = sourceTabsEl.querySelector(`[data-lx-source="${src}"] .lx-source-count`);
      if (btn) btn.textContent = info?.ok ? String(info.count || 0) : '!';
    }
    sourceHealth.textContent = failedCount > 0 ? `${SOURCE_NAMES[activeSource] || activeSource} 请求超时，可切换其他平台` : '';
    sourceSeg.sync(true);
    return totalCount;
  }

  async function selectTrack(track) {
    if (!track) return;
    cancelDustAnim();
    const key = `${track.source}:${track.id}`;
    // 切换歌曲时重置 3 项清洗开关为默认未勾选，避免上一首歌的勾选自动带入下一首
    if (selectedTrackKey !== key) {
      cleanOptions = createDefaultCleanOptions();
      currentEffectiveOptions = createDefaultCleanOptions();
      restoredCleanKeys.clear();
      applyCheckboxAvailability(null);
      setCleanedPaneOpen(false);
    }
    selectedTrackKey = key;
    selectedTrack = track;
    currentLyricPayload = null;
    currentCleaned = null;
    currentDoc = [];
    currentFits = false;

    for (const el of trackListEl.querySelectorAll('.lx-track-card')) {
      el.classList.toggle('is-selected', el.dataset.trackKey === key);
    }

    renderStageHero();
    updateActionButtons();

    if (lyricAbort) { lyricAbort.abort(); lyricAbort = null; }
    const mySeq = ++lyricSeq;

    if (lyricCache.has(key)) {
      currentLyricPayload = lyricCache.get(key);
      recomputeCleanedLyric({ animateDiff: false });
      return;
    }

    lyricAbort = new AbortController();

    lyricPreviewEl.hidden = true;
    lyricRawEl.hidden = true;
    placeholderEl.hidden = false;
    placeholderEl.textContent = `正在从「${track.sourceLabel || track.source}」拉取并解析歌词…`;
    setStatus('正在拉取歌词…');

    const params = new URLSearchParams({
      source: track.source,
      id: track.id,
      title: track.title || '',
      artist: track.artist || '',
      durationMs: String(track.durationMs || 0),
    });
    if (track.hash) params.set('hash', track.hash);
    if (track.lrcUrl) params.set('lrcUrl', track.lrcUrl);
    if (track.mrcUrl) params.set('mrcUrl', track.mrcUrl);
    if (track.trcUrl) params.set('trcUrl', track.trcUrl);

    try {
      const res = await fetch(`/api/lxmusic/lyric?${params.toString()}`, { signal: lyricAbort.signal });
      const data = await res.json();
      if (mySeq !== lyricSeq) return;
      if (!res.ok || !data.ok) {
        throw new Error(data.message || `HTTP ${res.status}`);
      }
      lyricCache.set(key, data);
      if (data.cover && !track.cover) {
        track.cover = data.cover;
        const cardCover = trackListEl.querySelector(`[data-track-key="${CSS.escape(key)}"] .lx-cover`);
        if (cardCover) fillCoverContainer(cardCover, track.cover, track.title);
      }
      currentLyricPayload = data;
      recomputeCleanedLyric({ animateDiff: false });
    } catch (err) {
      if (err?.name === 'AbortError' || mySeq !== lyricSeq) return;
      currentLyricPayload = null;
      placeholderEl.textContent = `歌词拉取失败：${err?.message || '请稍后重试或切换音源'}`;
      setStatus('歌词拉取失败，可改选其他平台版本', 'error');
      updateActionButtons();
    }
  }

  function applySearchResult(data) {
    tracks = Array.isArray(data.list) ? data.list : [];
    const srcLabel = SOURCE_NAMES[activeSource] || activeSource;
    resultsSummary.innerHTML = tracks.length
      ? `${srcLabel} 找到 <strong>${tracks.length}</strong> 首候选曲目`
      : `${srcLabel} 未找到相关歌曲`;
    updateSourceCounts(data.sources || {});
    renderTrackList();

    if (tracks.length) {
      selectTrack(tracks[0]);
    } else {
      selectedTrackKey = '';
      selectedTrack = null;
      currentLyricPayload = null;
      cleanOptions = createDefaultCleanOptions();
      recomputeCleanedLyric({ animateDiff: false });
      setStatus(`${srcLabel} 未搜到结果，可切换其他平台标签`);
    }
  }

  async function runSearch(rawQuery) {
    const query = String(rawQuery ?? searchInput.value).trim();
    searchClear.hidden = !query;
    const queryKey = query.toLowerCase();
    if (queryKey !== lastSearchedQuery) {
      lastSearchedQuery = queryKey;
      clearSourceCounts();
    }
    if (!query) {
      if (searchAbort) { searchAbort.abort(); searchAbort = null; }
      if (lyricAbort) { lyricAbort.abort(); lyricAbort = null; }
      searchSeq += 1;
      lyricSeq += 1;
      searchBtn.disabled = false;
      tracks = [];
      selectedTrackKey = '';
      selectedTrack = null;
      currentLyricPayload = null;
      cleanOptions = createDefaultCleanOptions();
      resultsSummary.textContent = '输入歌名即可按平台单源搜词';
      sourceHealth.textContent = '';
      renderInitialSuggestions();
      recomputeCleanedLyric({ animateDiff: false });
      return;
    }

    const cacheKey = `${activeSource}|${queryKey}`;
    if (searchResultCache.has(cacheKey)) {
      if (searchAbort) { searchAbort.abort(); searchAbort = null; }
      searchSeq += 1;
      searchBtn.disabled = false;
      applySearchResult(searchResultCache.get(cacheKey));
      return;
    }

    if (searchAbort) searchAbort.abort();
    searchAbort = new AbortController();
    const mySeq = ++searchSeq;

    const srcLabel = SOURCE_NAMES[activeSource] || activeSource;
    searchBtn.disabled = true;
    resultsSummary.textContent = `正在从「${srcLabel}」搜索「${query}」…`;
    sourceHealth.textContent = '';
    renderSearchSkeleton();
    setStatus(`正在请求 ${srcLabel}…`);

    const params = new URLSearchParams({
      q: query,
      source: activeSource,
      limit: '20',
    });

    try {
      const res = await fetch(`/api/lxmusic/search?${params.toString()}`, { signal: searchAbort.signal });
      const data = await res.json();
      if (mySeq !== searchSeq) return;
      if (!res.ok || !data.ok) {
        throw new Error(data.message || `HTTP ${res.status}`);
      }
      if (Array.isArray(data.list) && data.list.length > 0) {
        searchResultCache.set(cacheKey, data);
      }
      applySearchResult(data);
    } catch (err) {
      if (err?.name === 'AbortError' || mySeq !== searchSeq) return;
      tracks = [];
      resultsSummary.textContent = '搜索请求失败';
      const box = document.createElement('li');
      box.className = 'lx-empty-box';
      const titleEl = document.createElement('strong');
      titleEl.textContent = '搜索失败';
      const msgEl = document.createElement('span');
      msgEl.textContent = err?.message || '请检查网络连接后重试';
      box.append(titleEl, msgEl);
      trackListEl.replaceChildren(box);
      setStatus(`搜索失败：${err?.message || '网络异常'}`, 'error');
    } finally {
      if (mySeq === searchSeq) searchBtn.disabled = false;
    }
  }

  /* ─────────────── 事件绑定 ─────────────── */
  searchForm.addEventListener('submit', (event) => {
    event.preventDefault();
    runSearch(searchInput.value);
  });

  searchInput.addEventListener('input', () => {
    searchClear.hidden = !searchInput.value;
  });

  searchClear.addEventListener('click', () => {
    searchInput.value = '';
    searchClear.hidden = true;
    searchInput.focus();
    runSearch('');
  });

  for (const btn of sourceBtns) {
    btn.addEventListener('click', () => {
      const next = btn.dataset.lxSource;
      if (next === activeSource) return;
      activeSource = next;
      for (const other of sourceBtns) {
        const isAct = other.dataset.lxSource === activeSource;
        other.classList.toggle('active', isAct);
        other.setAttribute('aria-selected', String(isAct));
      }
      if (searchInput.value.trim()) {
        runSearch(searchInput.value);
      }
    });
  }

  for (const btn of viewBtns) {
    btn.addEventListener('click', () => setView(btn.dataset.lxView));
  }

  programClearBtn.addEventListener('click', () => {
    boundProgram = null;
    updateProgramBanner();
  });

  const bindCleanCheckbox = (el, key) => {
    el.addEventListener('change', () => {
      if (el.disabled) return;
      cleanOptions = { ...cleanOptions, [key]: el.checked };
      recomputeCleanedLyric({ animateDiff: true });
    });
  };
  bindCleanCheckbox(optWord, 'includeWord');
  bindCleanCheckbox(optTrans, 'includeTranslation');
  bindCleanCheckbox(optCantonese, 'stripCantonesePhonetic');
  bindCleanCheckbox(optEnglish, 'stripEnglishTranslation');
  bindCleanCheckbox(optCredits, 'stripCredits');

  trackListEl.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (!tracks.length) return;
    event.preventDefault();
    const curIdx = tracks.findIndex((t) => `${t.source}:${t.id}` === selectedTrackKey);
    const delta = event.key === 'ArrowDown' ? 1 : -1;
    const nextIdx = curIdx < 0 ? 0 : Math.max(0, Math.min(tracks.length - 1, curIdx + delta));
    selectTrack(tracks[nextIdx]);
    const nextBtn = trackListEl.querySelector(`[data-track-index="${nextIdx}"]`);
    nextBtn?.focus();
    nextBtn?.scrollIntoView({ block: 'nearest' });
  });

  btnDownload.addEventListener('click', () => {
    if (!currentCleaned?.text || !selectedTrack) return;
    const filename = `${sanitizeFilename(selectedTrack.title, selectedTrack.artist)}.lrc`;
    const blob = new Blob([currentCleaned.text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    flashButtonDone(btnDownload, '已下载 .lrc', `${DOWNLOAD_SVG}<span>下载 .lrc</span>`);
    setStatus(`已导出 ${filename}`, 'ok');
    onToast(`已下载 ${filename}`);
  });

  // 同窗切入第二页「精修歌词」
  btnRefine.addEventListener('click', () => enterRefinePage());

  // 从精修页返回第一页搜词
  refineBackBtn?.addEventListener('click', () => switchPage('search', { animate: true }));
  refineBackFootBtn?.addEventListener('click', () => switchPage('search', { animate: true }));
  refineCloseBtn?.addEventListener('click', () => closeWithAnimation());
  refineParseBtn?.addEventListener('click', () => parseRefineSource({ announce: true }));
  refineTitleInput?.addEventListener('input', () => {
    syncRefineReplaceChoices();
    updateRefineButtons();
  });
  refineEndInput?.addEventListener('input', () => rebuildRefinePreview());

  async function submitLyrics({ doc, title, artist, replaceId = '', mode = 'load', triggerBtn = null, restoreLabel = '' }) {
    if (!doc.length || busyAction) return;
    const handler = mode === 'save' ? onSaveOnly : onSaveAndLoad;
    if (!handler) return;
    busyAction = true;
    updateActionButtons();
    const statusFn = activePage === 'refine' ? setRefineStatus : setStatus;
    statusFn(mode === 'save' ? '正在保存到曲库并同步封面…' : '正在保存并载入歌词台…');
    try {
      const result = await handler({
        doc,
        title: title || '未命名歌曲',
        artist: artist || '',
        programId: boundProgram?.id || null,
        replaceId: replaceId || null,
        coverUrl: selectedTrack?.cover || '',
      });
      const bindNote = result?.boundProgram === true || (result?.boundProgram === undefined && boundProgram)
        ? `并已绑定《${boundProgram?.title || '当前节目'}》`
        : (mode === 'save' ? '（不影响当前播放）' : '');
      if (mode === 'save') {
        if (triggerBtn && restoreLabel) flashButtonDone(triggerBtn, '已存曲库', restoreLabel);
        statusFn(`已存入曲库《${title}》${bindNote}`, 'ok');
        onToast(`已存入曲库《${title}》${bindNote}`);
      } else {
        closeWithAnimation();
        onToast(`已载入《${title}》 · ${doc.length} 句${bindNote}`);
      }
    } catch (err) {
      statusFn(`${mode === 'save' ? '保存' : '载入'}失败：${err?.message || '请稍后重试'}`, 'error');
    } finally {
      busyAction = false;
      updateActionButtons();
    }
  }

  btnSave.addEventListener('click', () => {
    if (!selectedTrack) return;
    submitLyrics({
      doc: currentDoc,
      title: selectedTrack.title || '未命名歌曲',
      artist: selectedTrack.artist || '',
      mode: 'save',
      triggerBtn: btnSave,
      restoreLabel: '仅存曲库',
    });
  });

  btnLoad.addEventListener('click', () => {
    if (!selectedTrack) return;
    submitLyrics({
      doc: currentDoc,
      title: selectedTrack.title || '未命名歌曲',
      artist: selectedTrack.artist || '',
      mode: 'load',
    });
  });

  refineSaveBtn?.addEventListener('click', () => {
    submitLyrics({
      doc: refineBuiltDoc,
      title: refineTitleInput.value.trim() || '未命名歌曲',
      artist: refineArtistInput.value.trim(),
      replaceId: refineReplaceSelect?.value || '',
      mode: 'save',
      triggerBtn: refineSaveBtn,
      restoreLabel: '仅存曲库',
    });
  });

  refineLoadBtn?.addEventListener('click', () => {
    submitLyrics({
      doc: refineBuiltDoc,
      title: refineTitleInput.value.trim() || '未命名歌曲',
      artist: refineArtistInput.value.trim(),
      replaceId: refineReplaceSelect?.value || '',
      mode: 'load',
    });
  });

  closeBtn.addEventListener('click', () => closeWithAnimation());
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    closeWithAnimation();
  });

  function open({ query = '', program = null } = {}) {
    clearTimeout(closingTimer);
    closingTimer = 0;
    dialog.classList.remove('is-closing');
    boundProgram = program || null;
    cleanOptions = createDefaultCleanOptions();
    currentEffectiveOptions = createDefaultCleanOptions();
    restoredCleanKeys.clear();
    switchPage('search', { animate: false });
    updateProgramBanner();
    setCleanedPaneOpen(false);
    if (!dialog.open) dialog.showModal();
    requestAnimationFrame(() => {
      sourceSeg.sync(true);
      viewSeg.sync(true);
    });
    if (query) {
      searchInput.value = query;
      searchClear.hidden = false;
      runSearch(query);
    } else if (!tracks.length) {
      applyCheckboxAvailability(null);
      renderInitialSuggestions();
      recomputeCleanedLyric({ animateDiff: false });
    } else {
      recomputeCleanedLyric({ animateDiff: false });
    }
    searchInput.focus();
    searchInput.select();
  }

  return {
    open,
    close: () => closeWithAnimation(),
    syncConnection: () => updateActionButtons(),
  };
}
