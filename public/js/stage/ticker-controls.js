const $ = (id) => document.getElementById(id);

export function bindTickerControls({ edit, toast }) {
  let settings = null;
  let lastPresets = '';

  const textInput = $('tickerText');
  const pushBtn = $('tickerPushLive');
  const savePresetBtn = $('tickerSavePreset');
  const presetList = $('tickerPresetList');

  if (!presetList) return { render() {} };

  pushBtn?.addEventListener('click', () => {
    const value = textInput.value.trim();
    if (!value) {
      toast('请先输入公告内容');
      textInput.focus();
      return;
    }
    edit('ticker', { text: textInput.value, visible: true });
    toast('公告条已上屏');
  });

  savePresetBtn?.addEventListener('click', () => {
    const value = textInput.value.trim();
    if (!value) {
      toast('请先输入要保存的公告内容');
      return;
    }
    if ([...value].length > 240) {
      toast('常用公告单条最多 240 字，请精简后再保存');
      return;
    }
    const existing = settings?.modules?.ticker?.presets ?? [];
    if (existing.includes(value)) {
      toast('该公告已在常用列表中');
      return;
    }
    if (existing.length >= 30) {
      toast('常用公告最多保存 30 条');
      return;
    }
    edit('ticker', { presets: [value, ...existing] });
    toast('已加入常用公告');
  });

  function render(nextSettings) {
    settings = nextSettings;
    const ticker = settings?.modules?.ticker;
    const presets = ticker?.presets ?? [];
    const signature = JSON.stringify([presets, ticker?.text, ticker?.visible]);
    if (signature === lastPresets) return;
    lastPresets = signature;
    if (!presets.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = '暂无常用公告，可在上方输入后点击「存为常用」。';
      presetList.replaceChildren(empty);
      return;
    }
    presetList.replaceChildren(...presets.map((line, index) => {
      const row = document.createElement('div');
      row.className = 'ticker-preset-row';
      if (ticker?.visible && ticker.text?.trim() === line) row.classList.add('is-live');

      const useBtn = document.createElement('button');
      useBtn.type = 'button';
      useBtn.className = 'ticker-preset-text';
      useBtn.textContent = line;
      useBtn.onclick = () => {
        edit('ticker', { text: line, visible: true });
        toast('已切换并上屏公告');
      };

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'button ticker-preset-del';
      delBtn.textContent = '删除';
      delBtn.onclick = () => {
        const next = presets.filter((_, i) => i !== index);
        edit('ticker', { presets: next });
      };

      row.append(useBtn, delBtn);
      return row;
    }));
  }

  return { render };
}
