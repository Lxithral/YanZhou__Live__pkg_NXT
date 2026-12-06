const $ = (id) => document.getElementById(id);

function formatScore(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '';
  return Number.isInteger(value) ? String(value) : String(value);
}

export function bindScoreboardControls({ send, edit, toast }) {
  const host = $('scoreboardManager');
  if (!host) return { render() {} };

  let settings = null;
  let connected = false;
  let lastSig = '';

  const toolbar = document.createElement('div');
  toolbar.className = 'sb-mgr-toolbar';
  const importBtn = document.createElement('button');
  importBtn.type = 'button';
  importBtn.className = 'button';
  importBtn.textContent = '从节目单导入选手';
  importBtn.onclick = () => {
    if (!connected) return;
    send({ type: 'scoreboard:manage', id: `sb-${crypto.randomUUID()}`, payload: { action: 'import-programs', replace: false } });
    toast('已从节目单导入选手名单');
  };

  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.className = 'button';
  addBtn.textContent = '+ 添加选手';
  addBtn.onclick = () => toggleAddForm(true);

  const showRankBtn = document.createElement('button');
  showRankBtn.type = 'button';
  showRankBtn.className = 'button primary';
  showRankBtn.textContent = '榜单上屏';
  showRankBtn.onclick = () => {
    if (!connected) return;
    edit('scoreboard', { viewMode: 'ranking', visible: true });
    toast('实时得分榜已上屏');
  };
  toolbar.append(importBtn, addBtn, showRankBtn);

  // 紧凑新增表单
  const addForm = document.createElement('form');
  addForm.className = 'sb-add-form';
  addForm.hidden = true;
  addForm.innerHTML = `
    <input class="text-input" name="name" placeholder="选手姓名（必填）" maxlength="80" required>
    <input class="text-input" name="subtitle" placeholder="班级 / 身份（选填）" maxlength="120">
    <input class="text-input" name="song" placeholder="演唱曲目（选填）" maxlength="80">
    <input class="text-input" name="score" type="number" step="0.01" min="0" max="1000" placeholder="总分（选填）">
    <div class="sb-add-actions">
      <button type="submit" class="button primary">保存</button>
      <button type="button" class="button" data-cancel>取消</button>
    </div>
  `;
  addForm.querySelector('[data-cancel]').onclick = () => toggleAddForm(false);
  addForm.onsubmit = (event) => {
    event.preventDefault();
    if (!connected) return;
    const fd = new FormData(addForm);
    const name = String(fd.get('name') ?? '').trim();
    if (!name) return;
    const rawScore = String(fd.get('score') ?? '').trim();
    const score = rawScore === '' ? null : Number(rawScore);
    if (score !== null && (!Number.isFinite(score) || score < 0 || score > 1000)) {
      toast('总分需在 0–1000 之间');
      return;
    }
    send({
      type: 'scoreboard:manage',
      id: `sb-${crypto.randomUUID()}`,
      payload: {
        action: 'save',
        item: {
          id: `score-${crypto.randomUUID().slice(0, 12)}`,
          name,
          subtitle: String(fd.get('subtitle') ?? '').trim(),
          song: String(fd.get('song') ?? '').trim(),
          score,
          note: '',
        },
      },
    });
    addForm.reset();
    toggleAddForm(false);
  };

  function toggleAddForm(open) {
    addForm.hidden = !open;
    if (open) addForm.querySelector('[name="name"]').focus();
  }

  const list = document.createElement('div');
  list.className = 'sb-entry-list';

  host.replaceChildren(toolbar, addForm, list);

  function render(nextSettings, ready) {
    settings = nextSettings;
    connected = ready;
    const sb = settings?.modules?.scoreboard;
    importBtn.disabled = !ready;
    addBtn.disabled = !ready;
    showRankBtn.disabled = !ready;

    const entries = sb?.entries ?? [];
    const sig = JSON.stringify([entries, sb?.selectedId, sb?.viewMode, sb?.visible, ready]);
    if (sig === lastSig) return;
    lastSig = sig;

    if (!entries.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = '暂无评分选手，点「从节目单导入选手」或「+ 添加选手」开始录入总分。';
      list.replaceChildren(empty);
      return;
    }

    list.replaceChildren(...entries.map((entry) => {
      const row = document.createElement('div');
      row.className = 'sb-entry-row';
      const isLiveSingle = Boolean(sb?.visible && sb?.viewMode === 'single' && sb?.selectedId === entry.id);
      if (isLiveSingle) row.classList.add('is-live');

      const info = document.createElement('div');
      info.className = 'sb-entry-info';
      const strong = document.createElement('strong');
      strong.textContent = entry.name;
      const meta = document.createElement('small');
      meta.textContent = [entry.subtitle, entry.song ? `《${entry.song}》` : ''].filter(Boolean).join(' · ') || '—';
      info.append(strong, meta);

      const scoreInput = document.createElement('input');
      scoreInput.type = 'number';
      scoreInput.step = '0.01';
      scoreInput.min = '0';
      scoreInput.max = '1000';
      scoreInput.className = 'text-input sb-score-input';
      scoreInput.placeholder = '总分';
      scoreInput.value = formatScore(entry.score);
      scoreInput.disabled = !ready;
      scoreInput.setAttribute('aria-label', `${entry.name} 总分`);

      const commitScore = () => {
        if (!connected) return;
        const raw = scoreInput.value.trim();
        const parsed = raw === '' ? null : Number(raw);
        if (parsed !== null && (!Number.isFinite(parsed) || parsed < 0 || parsed > 1000)) {
          toast('总分需为 0–1000 的数字');
          scoreInput.value = formatScore(entry.score);
          return;
        }
        const rounded = parsed === null ? null : Math.round(parsed * 100) / 100;
        if (rounded === entry.score) return;
        send({
          type: 'scoreboard:manage',
          id: `sb-${crypto.randomUUID()}`,
          payload: { action: 'set-score', id: entry.id, score: rounded },
        });
      };
      scoreInput.addEventListener('change', commitScore);
      scoreInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commitScore();
          scoreInput.blur();
        }
      });

      const showBtn = document.createElement('button');
      showBtn.type = 'button';
      showBtn.className = `button sb-show-btn${isLiveSingle ? ' primary' : ''}`;
      showBtn.textContent = isLiveSingle ? '亮分中' : '亮分';
      showBtn.disabled = !ready;
      showBtn.onclick = () => {
        commitScore();
        send({
          type: 'scoreboard:manage',
          id: `sb-${crypto.randomUUID()}`,
          payload: { action: 'select', id: entry.id, mode: 'single', visible: true },
        });
      };

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'button sb-del-btn';
      delBtn.textContent = '×';
      delBtn.title = `删除 ${entry.name}`;
      delBtn.disabled = !ready;
      delBtn.onclick = () => {
        send({ type: 'scoreboard:manage', id: `sb-${crypto.randomUUID()}`, payload: { action: 'delete', id: entry.id } });
      };

      row.append(info, scoreInput, showBtn, delBtn);
      return row;
    }));
  }

  return { render };
}
