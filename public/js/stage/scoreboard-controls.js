const $ = (id) => document.getElementById(id);

const STYLE_OPTIONS = [
  { value: 'gold', label: '鎏金' },
  { value: 'silver', label: '铂银' },
  { value: 'bronze', label: '古铜' },
  { value: 'champagne', label: '香槟' },
];

const GRADE_OPTIONS = ['高一', '高二', '高三', '初一', '初二', '初三'];

function formatScore(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '';
  return Number.isInteger(value) ? String(value) : String(value);
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

export function bindScoreboardControls({ send, edit, toast }) {
  const host = $('scoreboardManager');
  if (!host) return { render() {} };

  const tabBar = $('scoreboardTabs');
  const scoreFields = [...document.querySelectorAll('[data-sb-score-field]')];

  let settings = null;
  let connected = false;
  let activeTab = 'scores';
  let userPickedTab = false;
  let lastScoreSig = '';
  let lastAwardsSig = '';
  let poolFilter = '';
  let draggedItemId = null;
  let lastMovedItemId = null;
  let lastMovedAt = 0;
  let justDraggedAt = 0;
  let workbenchOpen = false;
  let quickMenuItemId = null;

  function sendSb(payload) {
    if (!connected) return;
    send({ type: 'scoreboard:manage', id: `sb-${crypto.randomUUID()}`, payload });
  }

  // ─────────────── 顶部分离标签：实时打分榜 vs 获奖名单（拖拽） ───────────────
  const scoresPane = el('div', 'sb-pane');
  const awardsPane = el('div', 'sb-pane');
  awardsPane.hidden = true;

  function setTab(nextTab, { manual = true } = {}) {
    activeTab = nextTab === 'awards' ? 'awards' : 'scores';
    if (manual) userPickedTab = true;
    scoresPane.hidden = activeTab !== 'scores';
    awardsPane.hidden = activeTab !== 'awards';
    for (const field of scoreFields) field.hidden = activeTab !== 'scores';
    if (tabBar) {
      for (const btn of tabBar.querySelectorAll('[data-sb-tab]')) {
        const selected = btn.dataset.sbTab === activeTab;
        btn.classList.toggle('active', selected);
        btn.setAttribute('aria-selected', String(selected));
      }
    }
  }

  tabBar?.addEventListener('click', (event) => {
    const btn = event.target instanceof Element ? event.target.closest('[data-sb-tab]') : null;
    if (!btn) return;
    setTab(btn.dataset.sbTab, { manual: true });
  });

  // ═══════════════════════════════════════════════════════════════
  //  一、实时打分榜面板（纯分数，与奖项彻底无关）
  // ═══════════════════════════════════════════════════════════════
  const scoreToolbar = el('div', 'sb-mgr-toolbar');
  const importScoreBtn = el('button', 'button', '从节目单导入');
  importScoreBtn.type = 'button';
  importScoreBtn.onclick = () => {
    sendSb({ action: 'import-programs', replace: false });
    toast('已从节目单导入评分选手');
  };

  const addScoreBtn = el('button', 'button', '+ 添加选手');
  addScoreBtn.type = 'button';
  addScoreBtn.onclick = () => {
    scoreAddForm.hidden = !scoreAddForm.hidden;
    if (!scoreAddForm.hidden) scoreAddForm.querySelector('[name="name"]').focus();
  };

  const showRankBtn = el('button', 'button primary', '榜单上屏');
  showRankBtn.type = 'button';
  showRankBtn.onclick = () => {
    if (!connected) return;
    edit('scoreboard', { viewMode: 'ranking', visible: true });
    toast('实时得分榜已上屏');
  };
  scoreToolbar.append(importScoreBtn, addScoreBtn, showRankBtn);

  const scoreAddForm = el('form', 'sb-add-form');
  scoreAddForm.hidden = true;
  scoreAddForm.innerHTML = `
    <input class="text-input" name="name" placeholder="选手姓名（必填）" maxlength="80" required>
    <input class="text-input" name="subtitle" placeholder="班级 / 身份（选填）" maxlength="120">
    <input class="text-input" name="song" placeholder="演唱曲目（选填）" maxlength="80">
    <input class="text-input" name="score" type="number" step="0.01" min="0" max="1000" placeholder="总分（选填）">
    <div class="sb-add-actions">
      <button type="submit" class="button primary">保存</button>
      <button type="button" class="button" data-cancel>取消</button>
    </div>
  `;
  scoreAddForm.querySelector('[data-cancel]').onclick = () => { scoreAddForm.hidden = true; };
  scoreAddForm.onsubmit = (event) => {
    event.preventDefault();
    if (!connected) return;
    const fd = new FormData(scoreAddForm);
    const name = String(fd.get('name') ?? '').trim();
    if (!name) return;
    const rawScore = String(fd.get('score') ?? '').trim();
    const score = rawScore === '' ? null : Number(rawScore);
    if (score !== null && (!Number.isFinite(score) || score < 0 || score > 1000)) {
      toast('总分需在 0–1000 之间');
      return;
    }
    sendSb({
      action: 'save',
      item: {
        id: `score-${crypto.randomUUID().slice(0, 12)}`,
        name,
        subtitle: String(fd.get('subtitle') ?? '').trim(),
        song: String(fd.get('song') ?? '').trim(),
        score,
        note: '',
      },
    });
    scoreAddForm.reset();
    scoreAddForm.hidden = true;
  };

  const scoreList = el('div', 'sb-entry-list');
  scoresPane.append(scoreToolbar, scoreAddForm, scoreList);

  // ═══════════════════════════════════════════════════════════════
  //  二、获奖名单拖拽看板（纯奖项，与分数彻底无关）
  // ═══════════════════════════════════════════════════════════════

  // 2.1 获奖标题 + 揭晓上屏条
  const awardsHeaderCard = el('div', 'aw-panel-box');
  const titleRow = el('div', 'aw-title-row');
  const titleLabel = el('label', 'aw-inline-label', '荣誉榜标题');
  titleLabel.htmlFor = 'awardsBoardTitleInput';
  const titleInput = el('input', 'text-input aw-title-input');
  titleInput.id = 'awardsBoardTitleInput';
  titleInput.maxLength = 40;
  titleInput.placeholder = '获奖名单';
  const commitTitle = () => {
    if (!connected) return;
    const nextTitle = titleInput.value.trim() || '获奖名单';
    const curTitle = settings?.modules?.scoreboard?.awards?.title || '获奖名单';
    if (nextTitle !== curTitle) sendSb({ action: 'awards-set-meta', title: nextTitle });
  };
  titleInput.addEventListener('change', commitTitle);
  titleInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commitTitle(); titleInput.blur(); }
  });
  const expandBtn = el('button', 'button aw-mini-btn aw-expand-btn');
  expandBtn.type = 'button';
  expandBtn.id = 'awardsExpandBtn';
  expandBtn.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 2.5h4v4M13.5 2.5L9 7M6.5 13.5h-4v-4M2.5 13.5L7 9"/></svg><span>展开大看板</span>';
  titleRow.append(titleLabel, titleInput, expandBtn);

  const revealBar = el('div', 'aw-reveal-bar');
  awardsHeaderCard.append(titleRow, revealBar);

  // 2.2 待分配候选池（4 种录入方式 + 搜索过滤 + 拖拽退回区）
  const poolBox = el('div', 'aw-panel-box aw-pool-box');
  const poolHead = el('div', 'aw-box-head');
  const poolTitle = el('strong', '', '待分配候选池');
  const poolCount = el('span', 'aw-count', '0');
  const clearPoolBtn = el('button', 'button aw-mini-btn', '清空');
  clearPoolBtn.type = 'button';
  clearPoolBtn.onclick = () => {
    sendSb({ action: 'awards-clear-pool' });
    toast('已清空待分配池');
  };
  poolHead.append(poolTitle, poolCount, clearPoolBtn);

  const poolTools = el('div', 'aw-tool-bar');
  const genBtn = el('button', 'button aw-mini-btn', '按年级生成');
  genBtn.type = 'button';
  const batchBtn = el('button', 'button aw-mini-btn', '批量粘贴');
  batchBtn.type = 'button';
  const importAwBtn = el('button', 'button aw-mini-btn', '导入节目单');
  importAwBtn.type = 'button';
  importAwBtn.onclick = () => {
    sendSb({ action: 'awards-import-programs' });
    toast('已从节目单导入到待分配池');
  };
  const singleAwBtn = el('button', 'button aw-mini-btn', '+ 添加');
  singleAwBtn.type = 'button';
  poolTools.append(genBtn, batchBtn, importAwBtn, singleAwBtn);

  // 子表单 1：按年级一键生成班级
  const genForm = el('form', 'aw-subform');
  genForm.hidden = true;
  genForm.innerHTML = `
    <select class="select-input" name="grade" aria-label="年级">
      ${GRADE_OPTIONS.map((g) => `<option value="${g}">${g}</option>`).join('')}
    </select>
    <input class="text-input" name="from" type="number" min="1" max="99" value="1" aria-label="起始班号">
    <span class="aw-dash">至</span>
    <input class="text-input" name="to" type="number" min="1" max="99" value="30" aria-label="结束班号">
    <span class="aw-dash">班</span>
    <button type="submit" class="button primary aw-mini-btn">生成</button>
  `;
  genForm.onsubmit = (e) => {
    e.preventDefault();
    if (!connected) return;
    const fd = new FormData(genForm);
    const grade = String(fd.get('grade') || '高一');
    const from = Math.max(1, Math.min(99, Math.trunc(Number(fd.get('from')) || 1)));
    const to = Math.max(from, Math.min(99, Math.trunc(Number(fd.get('to')) || from)));
    const items = [];
    for (let n = from; n <= to && items.length < 100; n += 1) {
      items.push({ name: `${grade}（${n}）班`, meta: '' });
    }
    sendSb({ action: 'awards-add-items', items, tierId: null });
    toast(`已生成 ${grade}（${from}–${to}）班到待分配池`);
    genForm.hidden = true;
  };

  // 子表单 2：批量粘贴
  const batchForm = el('form', 'aw-subform aw-subform-col');
  batchForm.hidden = true;
  batchForm.innerHTML = `
    <textarea class="textarea-input" name="lines" rows="3" placeholder="用换行、顿号或逗号分隔，例如：\n高一（1）班、高一（5）班、高二（16）班\n也可写：高二（1）班 | 合唱《绿光》"></textarea>
    <div class="aw-subform-actions">
      <button type="submit" class="button primary aw-mini-btn">加入待分配</button>
      <button type="button" class="button aw-mini-btn" data-cancel>取消</button>
    </div>
  `;
  batchForm.querySelector('[data-cancel]').onclick = () => { batchForm.hidden = true; };
  batchForm.onsubmit = (e) => {
    e.preventDefault();
    if (!connected) return;
    const raw = String(new FormData(batchForm).get('lines') ?? '');
    const tokens = raw.split(/[\r\n、，,;；]+/u).map((s) => s.trim()).filter(Boolean);
    const items = tokens.slice(0, 100).map((token) => {
      const parts = token.split(/[|｜]/u);
      return { name: (parts[0] || '').trim(), meta: parts.slice(1).join(' · ').trim() };
    }).filter((item) => item.name);
    if (!items.length) { toast('请先输入至少一个班级或名称'); return; }
    sendSb({ action: 'awards-add-items', items, tierId: null });
    toast(`已添加 ${items.length} 项到待分配池`);
    batchForm.reset();
    batchForm.hidden = true;
  };

  // 子表单 3：单个添加
  const singleAwForm = el('form', 'aw-subform aw-subform-col');
  singleAwForm.hidden = true;
  singleAwForm.innerHTML = `
    <div class="aw-subform-grid">
      <input class="text-input" name="name" placeholder="主标题（如：高二（1）班）" maxlength="80" required>
      <input class="text-input" name="meta" placeholder="副信息（选填，如曲目/姓名）" maxlength="120">
    </div>
    <div class="aw-subform-actions">
      <button type="submit" class="button primary aw-mini-btn">加入待分配</button>
      <button type="button" class="button aw-mini-btn" data-cancel>取消</button>
    </div>
  `;
  singleAwForm.querySelector('[data-cancel]').onclick = () => { singleAwForm.hidden = true; };
  singleAwForm.onsubmit = (e) => {
    e.preventDefault();
    if (!connected) return;
    const fd = new FormData(singleAwForm);
    const name = String(fd.get('name') ?? '').trim();
    if (!name) return;
    const meta = String(fd.get('meta') ?? '').trim();
    sendSb({ action: 'awards-add-items', items: [{ name, meta }], tierId: null });
    singleAwForm.reset();
    singleAwForm.hidden = true;
  };

  const openSubform = (target) => {
    const willOpen = target.hidden;
    genForm.hidden = true;
    batchForm.hidden = true;
    singleAwForm.hidden = true;
    target.hidden = !willOpen;
    if (!target.hidden) target.querySelector('input, textarea, select')?.focus();
  };
  genBtn.onclick = () => openSubform(genForm);
  batchBtn.onclick = () => openSubform(batchForm);
  singleAwBtn.onclick = () => openSubform(singleAwForm);

  // 搜索过滤框
  const searchInput = el('input', 'text-input aw-search-input');
  searchInput.type = 'search';
  searchInput.placeholder = '筛选候选池（如输 16 或 高二）…';
  searchInput.setAttribute('aria-label', '筛选待分配候选池');
  searchInput.addEventListener('input', () => {
    poolFilter = searchInput.value.trim().toLowerCase();
    lastAwardsSig = '';
    if (settings) renderAwards(settings.modules.scoreboard, connected);
  });

  const poolDropZone = el('div', 'aw-dropzone aw-pool-zone');
  poolDropZone.dataset.tierId = '';
  bindDropZone(poolDropZone, null);

  poolBox.append(poolHead, poolTools, genForm, batchForm, singleAwForm, searchInput, poolDropZone);

  // 2.3 奖项分组拖拽看板
  const tiersWrap = el('div', 'aw-tiers-wrap');

  // 2.4 新增自定义奖项 + 全部退回
  const addTierBox = el('form', 'aw-add-tier-bar');
  addTierBox.innerHTML = `
    <input class="text-input" name="name" placeholder="新增奖项名（如：特等奖 / 优秀奖）" maxlength="24" required>
    <select class="select-input" name="style" aria-label="奖项徽色">
      ${STYLE_OPTIONS.map((o) => `<option value="${o.value}">${o.label}</option>`).join('')}
    </select>
    <button type="submit" class="button aw-mini-btn">+ 加奖项</button>
    <button type="button" class="button aw-mini-btn" data-reset>全部退回</button>
  `;
  addTierBox.onsubmit = (e) => {
    e.preventDefault();
    if (!connected) return;
    const fd = new FormData(addTierBox);
    const name = String(fd.get('name') ?? '').trim();
    if (!name) return;
    const style = String(fd.get('style') ?? 'champagne');
    sendSb({ action: 'awards-add-tier', name, style });
    addTierBox.reset();
    toast(`已新增奖项「${name}」`);
  };
  addTierBox.querySelector('[data-reset]').onclick = () => {
    sendSb({ action: 'awards-reset-assignments' });
    toast('已将全部已分配卡片退回待分配池');
  };

  awardsPane.append(awardsHeaderCard, poolBox, tiersWrap, addTierBox);

  // 2.5 宽屏双栏大看板工作台（<dialog> 复用同一组实时 DOM，左固定候选池 + 右多列并排奖项）
  const workbenchPlaceholder = el('div', 'aw-wb-placeholder');
  workbenchPlaceholder.hidden = true;
  workbenchPlaceholder.innerHTML = '<span>获奖名单大看板已在居中工作台展开</span>';
  const focusWbBtn = el('button', 'button aw-mini-btn', '收回到侧栏');
  focusWbBtn.type = 'button';
  focusWbBtn.onclick = () => closeWorkbench();
  workbenchPlaceholder.append(focusWbBtn);

  const workbenchDialog = el('dialog', 'aw-workbench-dialog');
  workbenchDialog.id = 'awardsWorkbench';
  workbenchDialog.setAttribute('aria-label', '获奖名单宽屏拖拽工作台');

  const wbTop = el('div', 'aw-wb-head');
  const wbTitleWrap = el('div', 'aw-wb-title');
  wbTitleWrap.innerHTML = '<h2>获奖名单 · 宽屏工作台</h2><small>左侧筛选与录入候选，右侧横向直拖至任意奖项；也可点击任意卡片一键归类</small>';
  const wbCloseBtn = el('button', 'button primary', '完成');
  wbCloseBtn.type = 'button';
  wbCloseBtn.id = 'awardsWorkbenchClose';
  wbCloseBtn.onclick = () => closeWorkbench();
  wbTop.append(wbTitleWrap, wbCloseBtn);

  const wbHeaderSlot = el('div', 'aw-wb-header-slot');
  const wbGrid = el('div', 'aw-wb-grid');
  const wbPoolCol = el('div', 'aw-wb-pool-col');
  const wbTiersCol = el('div', 'aw-wb-tiers-col');
  wbGrid.append(wbPoolCol, wbTiersCol);
  workbenchDialog.append(wbTop, wbHeaderSlot, wbGrid);
  document.body.append(workbenchDialog);

  function openWorkbench() {
    if (workbenchOpen) return;
    closeQuickMenu();
    workbenchOpen = true;
    expandBtn.hidden = true;
    wbHeaderSlot.append(awardsHeaderCard);
    wbPoolCol.append(poolBox);
    wbTiersCol.append(tiersWrap, addTierBox);
    awardsPane.replaceChildren(workbenchPlaceholder);
    workbenchPlaceholder.hidden = false;
    workbenchDialog.showModal();
  }

  function closeWorkbench() {
    if (!workbenchOpen) return;
    closeQuickMenu();
    workbenchOpen = false;
    expandBtn.hidden = false;
    workbenchPlaceholder.hidden = true;
    awardsPane.replaceChildren(awardsHeaderCard, poolBox, tiersWrap, addTierBox);
    if (workbenchDialog.open) workbenchDialog.close();
  }

  expandBtn.onclick = () => openWorkbench();
  workbenchDialog.addEventListener('close', () => {
    if (workbenchOpen) closeWorkbench();
  });
  workbenchDialog.addEventListener('cancel', (event) => {
    if (!quickMenu.hidden) {
      event.preventDefault();
      closeQuickMenu();
    }
  });
  workbenchDialog.addEventListener('click', (event) => {
    if (event.target === workbenchDialog) closeWorkbench();
  });

  // 2.6 点击卡片「一键归类」快捷浮层（同时支持右栏与宽屏工作台顶层渲染）
  const quickMenu = el('div', 'aw-quick-menu');
  quickMenu.id = 'awardsQuickMenu';
  quickMenu.setAttribute('role', 'menu');
  quickMenu.hidden = true;

  function closeQuickMenu() {
    quickMenu.hidden = true;
    quickMenuItemId = null;
  }

  function moveItemWithFeedback(itemId, toTierId, toIndex) {
    lastMovedItemId = itemId;
    lastMovedAt = performance.now();
    sendSb({
      action: 'awards-move-item',
      itemId,
      toTierId,
      ...(toIndex !== undefined ? { toIndex } : {}),
    });
  }

  function openQuickMenu(chip, item, currentTierId) {
    if (!connected) return;
    const tiers = settings?.modules?.scoreboard?.awards?.tiers ?? [];
    if (!tiers.length) return;
    if (!quickMenu.hidden && quickMenuItemId === item.id) {
      closeQuickMenu();
      return;
    }
    quickMenuItemId = item.id;
    const hostRoot = workbenchOpen && workbenchDialog.open ? workbenchDialog : document.body;
    if (quickMenu.parentElement !== hostRoot) hostRoot.append(quickMenu);

    const head = el('div', 'aw-qm-head', `分配「${item.name}」到`);
    const list = el('div', 'aw-qm-list');
    for (const tier of tiers) {
      const btn = el('button', `aw-qm-item${currentTierId === tier.id ? ' is-current' : ''}`);
      btn.type = 'button';
      btn.setAttribute('role', 'menuitem');
      btn.dataset.style = tier.style || 'champagne';
      btn.innerHTML = `<span class="aw-tier-dot" aria-hidden="true"></span><span class="aw-qm-name"></span><span class="aw-qm-mark" aria-hidden="true">${currentTierId === tier.id ? '✓' : ''}</span>`;
      btn.querySelector('.aw-qm-name').textContent = tier.name;
      btn.onclick = () => {
        closeQuickMenu();
        if (currentTierId !== tier.id) {
          moveItemWithFeedback(item.id, tier.id);
          toast(`已将「${item.name}」归入「${tier.name}」`);
        }
      };
      list.append(btn);
    }
    if (currentTierId) {
      const sep = el('div', 'aw-qm-sep');
      const backBtn = el('button', 'aw-qm-item is-return');
      backBtn.type = 'button';
      backBtn.setAttribute('role', 'menuitem');
      backBtn.textContent = '退回待分配候选池';
      backBtn.onclick = () => {
        closeQuickMenu();
        moveItemWithFeedback(item.id, null);
        toast(`已将「${item.name}」退回待分配池`);
      };
      list.append(sep, backBtn);
    }

    quickMenu.replaceChildren(head, list);
    quickMenu.hidden = false;
    quickMenu.classList.remove('is-open');
    void quickMenu.offsetWidth;
    quickMenu.classList.add('is-open');

    const anchor = chip.getBoundingClientRect();
    const menuW = quickMenu.offsetWidth || 184;
    const menuH = quickMenu.offsetHeight || 160;
    const left = Math.max(8, Math.min(window.innerWidth - menuW - 8, anchor.left));
    const below = anchor.bottom + 6 + menuH <= window.innerHeight - 8;
    const top = below ? anchor.bottom + 6 : Math.max(8, anchor.top - menuH - 6);
    quickMenu.style.left = `${left}px`;
    quickMenu.style.top = `${top}px`;
  }

  document.addEventListener('pointerdown', (event) => {
    if (quickMenu.hidden) return;
    if (quickMenu.contains(event.target) || event.target.closest?.('.aw-chip')) return;
    closeQuickMenu();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !quickMenu.hidden) {
      event.stopPropagation();
      closeQuickMenu();
    }
  });

  // 2.7 拖拽靠近容器上下边缘时自动平稳滚屏（解决矮窗口下原位拖不到低层奖项的痛点）
  let autoScrollFrame = 0;
  let autoScrollTarget = null;
  let autoScrollVelocity = 0;

  function stopAutoScroll() {
    cancelAnimationFrame(autoScrollFrame);
    autoScrollFrame = 0;
    autoScrollTarget = null;
    autoScrollVelocity = 0;
  }

  function tickAutoScroll() {
    if (!draggedItemId || !autoScrollTarget || !autoScrollVelocity) {
      stopAutoScroll();
      return;
    }
    autoScrollTarget.scrollTop += autoScrollVelocity;
    autoScrollFrame = requestAnimationFrame(tickAutoScroll);
  }

  function updateAutoScroll(clientY, eventTarget) {
    if (!draggedItemId) { stopAutoScroll(); return; }
    const candidates = workbenchOpen
      ? [eventTarget?.closest?.('.aw-wb-tiers-col'), eventTarget?.closest?.('.aw-pool-zone'), wbTiersCol]
      : [eventTarget?.closest?.('.aw-pool-zone'), host.closest('.module-panel')];
    const EDGE = 58;
    for (const scroller of candidates) {
      if (!scroller || scroller.scrollHeight <= scroller.clientHeight + 4) continue;
      const rect = scroller.getBoundingClientRect();
      if (clientY < rect.top - 16 || clientY > rect.bottom + 16) continue;
      let velocity = 0;
      if (clientY < rect.top + EDGE && scroller.scrollTop > 0) {
        velocity = -Math.max(2, Math.round(((rect.top + EDGE - clientY) / EDGE) * 12));
      } else if (clientY > rect.bottom - EDGE && scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight) {
        velocity = Math.max(2, Math.round(((clientY - (rect.bottom - EDGE)) / EDGE) * 12));
      }
      if (velocity !== 0) {
        autoScrollTarget = scroller;
        autoScrollVelocity = velocity;
        if (!autoScrollFrame) autoScrollFrame = requestAnimationFrame(tickAutoScroll);
        return;
      }
    }
    stopAutoScroll();
  }

  document.addEventListener('dragover', (event) => {
    if (!draggedItemId) return;
    updateAutoScroll(event.clientY, event.target instanceof Element ? event.target : null);
  });
  document.addEventListener('drop', stopAutoScroll);
  document.addEventListener('dragend', stopAutoScroll);

  host.replaceChildren(scoresPane, awardsPane);

  // ─────────────── 统一 HTML5 拖拽引擎（支持跨框换奖 + 同框精准插序） ───────────────
  function clearDropHints() {
    for (const root of [awardsPane, workbenchDialog]) {
      for (const node of root.querySelectorAll('.is-over, .is-drop-before, .is-drop-after')) {
        node.classList.remove('is-over', 'is-drop-before', 'is-drop-after');
      }
    }
  }

  function computeDropTarget(zone, clientX, clientY) {
    const chips = [...zone.querySelectorAll('.aw-chip:not(.is-dragging)')];
    if (!chips.length) return { index: 0, chip: null, side: null };
    let bestChip = null;
    let bestDist = Infinity;
    let bestSide = 'after';
    for (const chip of chips) {
      const rect = chip.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      // 同一行优先按水平距离判断，跨行按垂直权重判断
      const dy = Math.abs(clientY - cy);
      const dx = Math.abs(clientX - cx);
      const dist = dy * 2.4 + dx;
      if (dist < bestDist) {
        bestDist = dist;
        bestChip = chip;
        bestSide = clientX < cx ? 'before' : 'after';
      }
    }
    const allChips = [...zone.querySelectorAll('.aw-chip:not(.is-dragging)')];
    const baseIndex = allChips.indexOf(bestChip);
    const index = bestSide === 'before' ? baseIndex : baseIndex + 1;
    return { index, chip: bestChip, side: bestSide };
  }

  function bindDropZone(zone, tierId) {
    zone.addEventListener('dragover', (event) => {
      if (!connected || !draggedItemId) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      clearDropHints();
      zone.classList.add('is-over');
      const { chip, side } = computeDropTarget(zone, event.clientX, event.clientY);
      if (chip) chip.classList.add(side === 'before' ? 'is-drop-before' : 'is-drop-after');
    });
    zone.addEventListener('dragleave', (event) => {
      if (!zone.contains(event.relatedTarget)) {
        zone.classList.remove('is-over');
        for (const c of zone.querySelectorAll('.is-drop-before, .is-drop-after')) {
          c.classList.remove('is-drop-before', 'is-drop-after');
        }
      }
    });
    zone.addEventListener('drop', (event) => {
      event.preventDefault();
      stopAutoScroll();
      const itemId = draggedItemId || event.dataTransfer.getData('text/plain');
      const { index } = computeDropTarget(zone, event.clientX, event.clientY);
      clearDropHints();
      draggedItemId = null;
      if (!connected || !itemId) return;
      moveItemWithFeedback(itemId, tierId, tierId === null && poolFilter ? undefined : index);
    });
  }

  function buildAwardChip(item, { inPool, tierId = null }) {
    const chip = el('div', 'aw-chip');
    if (item.id === lastMovedItemId && performance.now() - lastMovedAt < 1800) {
      chip.classList.add('is-landed');
      lastMovedItemId = null;
    }
    chip.draggable = connected;
    chip.dataset.itemId = item.id;
    const textWrap = el('span', 'aw-chip-text');
    textWrap.append(el('b', '', item.name));
    if (item.meta) textWrap.append(el('small', '', item.meta));

    const rmBtn = el('button', 'aw-chip-x', '×');
    rmBtn.type = 'button';
    rmBtn.disabled = !connected;
    rmBtn.setAttribute('aria-label', inPool ? `从候选池删除「${item.name}」` : `将「${item.name}」退回待分配池`);
    rmBtn.addEventListener('mousedown', (e) => e.stopPropagation());
    rmBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      closeQuickMenu();
      if (inPool) sendSb({ action: 'awards-remove-item', itemId: item.id });
      else moveItemWithFeedback(item.id, null);
    });

    chip.addEventListener('click', (event) => {
      if (event.target.closest('.aw-chip-x')) return;
      if (performance.now() - justDraggedAt < 250) return;
      openQuickMenu(chip, item, inPool ? null : tierId);
    });

    chip.addEventListener('dragstart', (event) => {
      if (!connected) { event.preventDefault(); return; }
      closeQuickMenu();
      draggedItemId = item.id;
      chip.classList.add('is-dragging');
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', item.id);
    });
    chip.addEventListener('dragend', () => {
      justDraggedAt = performance.now();
      chip.classList.remove('is-dragging');
      clearDropHints();
      stopAutoScroll();
      draggedItemId = null;
    });

    chip.append(textWrap, rmBtn);
    return chip;
  }

  // ─────────────── 渲染实时打分榜 ───────────────
  function renderScores(sb, ready) {
    importScoreBtn.disabled = !ready;
    addScoreBtn.disabled = !ready;
    showRankBtn.disabled = !ready;

    const entries = sb?.entries ?? [];
    const sig = JSON.stringify([entries, sb?.selectedId, sb?.viewMode, sb?.visible, ready]);
    if (sig === lastScoreSig) return;
    lastScoreSig = sig;

    if (!entries.length) {
      const empty = el('p', 'muted', '暂无评分选手，点「从节目单导入」或「+ 添加选手」开始录入总分。');
      scoreList.replaceChildren(empty);
      return;
    }

    scoreList.replaceChildren(...entries.map((entry) => {
      const row = el('div', 'sb-entry-row');
      const isLiveSingle = Boolean(sb?.visible && sb?.viewMode === 'single' && sb?.selectedId === entry.id);
      if (isLiveSingle) row.classList.add('is-live');

      const info = el('div', 'sb-entry-info');
      info.append(el('strong', '', entry.name));
      info.append(el('small', '', [entry.subtitle, entry.song ? `《${entry.song}》` : ''].filter(Boolean).join(' · ') || '—'));

      const scoreInput = el('input', 'text-input sb-score-input');
      scoreInput.type = 'number';
      scoreInput.step = '0.01';
      scoreInput.min = '0';
      scoreInput.max = '1000';
      scoreInput.placeholder = '总分';
      scoreInput.value = formatScore(entry.score);
      scoreInput.disabled = !ready;
      scoreInput.setAttribute('aria-label', `${entry.name} 总分`);

      const commitScore = () => {
        if (!connected) return false;
        const raw = scoreInput.value.trim();
        const parsed = raw === '' ? null : Number(raw);
        if (parsed !== null && (!Number.isFinite(parsed) || parsed < 0 || parsed > 1000)) {
          toast('总分需为 0–1000 的数字');
          scoreInput.value = formatScore(entry.score);
          return false;
        }
        const rounded = parsed === null ? null : Math.round(parsed * 100) / 100;
        if (rounded !== entry.score) sendSb({ action: 'set-score', id: entry.id, score: rounded });
        return true;
      };
      scoreInput.addEventListener('change', commitScore);
      scoreInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') { event.preventDefault(); commitScore(); scoreInput.blur(); }
      });

      const showBtn = el('button', `button sb-show-btn${isLiveSingle ? ' primary' : ''}`, isLiveSingle ? '亮分中' : '亮分');
      showBtn.type = 'button';
      showBtn.disabled = !ready;
      showBtn.onclick = () => {
        if (!commitScore()) return;
        sendSb({ action: 'select', id: entry.id, viewMode: 'single', visible: true });
      };

      const delBtn = el('button', 'button sb-del-btn', '×');
      delBtn.type = 'button';
      delBtn.setAttribute('aria-label', `删除 ${entry.name}`);
      delBtn.disabled = !ready;
      delBtn.onclick = () => sendSb({ action: 'delete', id: entry.id });

      row.append(info, scoreInput, showBtn, delBtn);
      return row;
    }));
  }

  // ─────────────── 渲染获奖名单拖拽看板 ───────────────
  function renderAwards(sb, ready) {
    const awards = sb?.awards ?? { title: '获奖名单', activeTierId: '', tiers: [], pool: [] };
    const tiers = awards.tiers ?? [];
    const pool = awards.pool ?? [];

    titleInput.disabled = !ready;
    if (document.activeElement !== titleInput) titleInput.value = awards.title || '获奖名单';
    genBtn.disabled = !ready;
    batchBtn.disabled = !ready;
    importAwBtn.disabled = !ready;
    singleAwBtn.disabled = !ready;
    clearPoolBtn.disabled = !ready || !pool.length;
    for (const ctl of addTierBox.querySelectorAll('input, select, button')) ctl.disabled = !ready;

    const sig = JSON.stringify([awards, sb?.viewMode, sb?.visible, poolFilter, ready]);
    if (sig === lastAwardsSig) return;
    lastAwardsSig = sig;

    // 1) 一键揭晓上屏条（全部同屏 + 各奖项）
    const isAwardsLive = Boolean(sb?.visible && sb?.viewMode === 'awards');
    const activeTierId = awards.activeTierId || '';
    const revealNodes = [el('span', 'aw-inline-label', '上屏揭晓')];
    const allBtn = el('button', `button aw-mini-btn${isAwardsLive && !activeTierId ? ' primary' : ''}`, '全部同屏');
    allBtn.type = 'button';
    allBtn.disabled = !ready;
    allBtn.onclick = () => {
      sendSb({ action: 'awards-set-meta', activeTierId: '', viewMode: 'awards', visible: true });
      toast('全部获奖名单已同屏上屏');
    };
    revealNodes.push(allBtn);

    for (const tier of tiers) {
      const btn = el('button', `button aw-mini-btn${isAwardsLive && activeTierId === tier.id ? ' primary' : ''}`, `${tier.name} (${tier.items.length})`);
      btn.type = 'button';
      btn.disabled = !ready;
      btn.onclick = () => {
        sendSb({ action: 'awards-set-meta', activeTierId: tier.id, viewMode: 'awards', visible: true });
        toast(`「${tier.name}」单项揭晓已上屏`);
      };
      revealNodes.push(btn);
    }
    revealBar.replaceChildren(...revealNodes);

    // 2) 待分配候选池
    const filteredPool = poolFilter
      ? pool.filter((item) => `${item.name} ${item.meta}`.toLowerCase().includes(poolFilter))
      : pool;
    poolCount.textContent = poolFilter ? `${filteredPool.length}/${pool.length}` : String(pool.length);
    if (!filteredPool.length) {
      poolDropZone.replaceChildren(el('span', 'aw-drop-hint', pool.length ? '无匹配班级，清空筛选查看全部' : '点上方「按年级生成 / 批量粘贴 / 导入节目单」添加候选，再拖进奖项框或点卡片快选'));
    } else {
      poolDropZone.replaceChildren(...filteredPool.map((item) => buildAwardChip(item, { inPool: true, tierId: null })));
    }

    // 3) 奖项分组拖拽框
    tiersWrap.replaceChildren(...tiers.map((tier, index) => {
      const box = el('section', 'aw-tier-box');
      box.dataset.style = tier.style || 'champagne';
      box.dataset.tierId = tier.id;

      const head = el('div', 'aw-tier-head');
      const dot = el('span', 'aw-tier-dot');
      const nameSpan = el('strong', 'aw-tier-name', tier.name);
      const countSpan = el('span', 'aw-count', `${tier.items.length}`);

      const actions = el('div', 'aw-tier-actions');
      const upBtn = el('button', 'button aw-icon-btn', '↑');
      upBtn.type = 'button';
      upBtn.setAttribute('aria-label', '上移奖项顺序');
      upBtn.disabled = !ready || index === 0;
      upBtn.onclick = () => sendSb({ action: 'awards-move-tier', tierId: tier.id, direction: -1 });

      const downBtn = el('button', 'button aw-icon-btn', '↓');
      downBtn.type = 'button';
      downBtn.setAttribute('aria-label', '下移奖项顺序');
      downBtn.disabled = !ready || index === tiers.length - 1;
      downBtn.onclick = () => sendSb({ action: 'awards-move-tier', tierId: tier.id, direction: 1 });

      const editBtn = el('button', 'button aw-icon-btn', '改');
      editBtn.type = 'button';
      editBtn.setAttribute('aria-label', '修改奖项名称与徽色');
      editBtn.disabled = !ready;

      const delBtn = el('button', 'button aw-icon-btn', '×');
      delBtn.type = 'button';
      delBtn.setAttribute('aria-label', '删除此奖项');
      delBtn.disabled = !ready || tiers.length <= 1;
      delBtn.onclick = () => sendSb({ action: 'awards-delete-tier', tierId: tier.id });

      actions.append(upBtn, downBtn, editBtn, delBtn);
      head.append(dot, nameSpan, countSpan, actions);

      // 内联改名/改色行
      const editRow = el('form', 'aw-subform');
      editRow.hidden = true;
      editRow.innerHTML = `
        <input class="text-input" name="name" value="" maxlength="24" required aria-label="奖项名称">
        <select class="select-input" name="style" aria-label="徽色">
          ${STYLE_OPTIONS.map((o) => `<option value="${o.value}">${o.label}</option>`).join('')}
        </select>
        <button type="submit" class="button primary aw-mini-btn">保存</button>
      `;
      editRow.querySelector('[name="name"]').value = tier.name;
      editRow.querySelector('[name="style"]').value = tier.style || 'champagne';
      editBtn.onclick = () => {
        editRow.hidden = !editRow.hidden;
        if (!editRow.hidden) editRow.querySelector('[name="name"]').focus();
      };
      editRow.onsubmit = (e) => {
        e.preventDefault();
        const fd = new FormData(editRow);
        const nextName = String(fd.get('name') ?? '').trim();
        if (!nextName) return;
        sendSb({ action: 'awards-update-tier', tierId: tier.id, name: nextName, style: String(fd.get('style') ?? tier.style) });
        editRow.hidden = true;
      };

      const dropZone = el('div', 'aw-dropzone aw-tier-zone');
      dropZone.dataset.tierId = tier.id;
      bindDropZone(dropZone, tier.id);
      if (!tier.items.length) {
        dropZone.append(el('span', 'aw-drop-hint', `拖入卡片或点卡片快选归入「${tier.name}」`));
      } else {
        dropZone.append(...tier.items.map((item) => buildAwardChip(item, { inPool: false, tierId: tier.id })));
      }

      box.append(head, editRow, dropZone);
      return box;
    }));
  }

  function render(nextSettings, ready) {
    settings = nextSettings;
    connected = ready;
    if (!ready && !quickMenu.hidden) closeQuickMenu();
    const sb = settings?.modules?.scoreboard;
    if (!userPickedTab && sb?.viewMode === 'awards' && activeTab !== 'awards') {
      setTab('awards', { manual: false });
    }
    renderScores(sb, ready);
    renderAwards(sb, ready);
  }

  return { render };
}
