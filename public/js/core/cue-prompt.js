/**
 * DawnUI 节目切换歌词确认提示窗（主控台 control.html & 歌词台 lyrics.html 共用）
 * 切换至已绑定歌词的节目时悬浮弹出，点击「切换歌词」才真正载入，双端自动联动收起。
 */

const NOTE_SVG =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.5 12.2V4.1l6.5-1.4v8.1"/><circle cx="4.5" cy="12.2" r="2"/><circle cx="11" cy="10.8" r="2"/></svg>';

const CLOSE_SVG =
  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/></svg>';

export function createLyricCuePrompt({ onSwitch, onDismiss } = {}) {
  const root = document.createElement('aside');
  root.className = 'dawn-cue-prompt';
  root.id = 'lyricCuePrompt';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-live', 'polite');
  root.setAttribute('aria-label', '切换节目关联歌词提示');
  root.hidden = true;

  root.innerHTML =
    '<div class="dawn-cue-thumb" id="lyricCueThumb">' + NOTE_SVG + '</div>' +
    '<div class="dawn-cue-body">' +
      '<div class="dawn-cue-kicker"><span class="dawn-cue-dot" aria-hidden="true"></span><span class="dawn-cue-prog" id="lyricCueProg"></span></div>' +
      '<div class="dawn-cue-song" id="lyricCueSong"></div>' +
      '<div class="dawn-cue-note" id="lyricCueNote" hidden></div>' +
    '</div>' +
    '<div class="dawn-cue-actions">' +
      '<button type="button" class="dawn-cue-btn is-primary" id="lyricCueSwitch">切换歌词</button>' +
      '<button type="button" class="dawn-cue-btn is-ghost" id="lyricCueDismiss" aria-label="暂不切换">' + CLOSE_SVG + '</button>' +
    '</div>';

  document.body.append(root);

  const thumbEl = root.querySelector('#lyricCueThumb');
  const progEl = root.querySelector('#lyricCueProg');
  const songEl = root.querySelector('#lyricCueSong');
  const noteEl = root.querySelector('#lyricCueNote');
  const switchBtn = root.querySelector('#lyricCueSwitch');
  const dismissBtn = root.querySelector('#lyricCueDismiss');

  let currentCue = null;
  let leaveTimer = 0;
  let updateTimer = 0;
  let busy = false;

  function renderThumb(coverUrl, title) {
    thumbEl.innerHTML = NOTE_SVG;
    const src = String(coverUrl || '').trim();
    if (!src) return;
    const img = document.createElement('img');
    img.alt = title || '';
    img.decoding = 'async';
    img.addEventListener('load', () => img.classList.add('is-loaded'));
    img.addEventListener('error', () => img.remove());
    thumbEl.append(img);
    img.src = src;
    if (img.complete && img.naturalWidth > 0) img.classList.add('is-loaded');
  }

  function applyContent(cue) {
    const numPrefix = cue.programNumber ? `节目 ${cue.programNumber} ` : '当前节目 ';
    progEl.textContent = `${numPrefix}《${cue.programTitle || '未命名'}》已绑定歌词`;
    const artistPart = cue.songArtist ? ` · ${cue.songArtist}` : '';
    songEl.textContent = `《${cue.songTitle || '未命名歌曲'}》${artistPart}`;
    if (cue.playing) {
      noteEl.textContent = '当前歌词播放中，点击切换将载入新曲并回到 00:00';
      noteEl.hidden = false;
    } else {
      noteEl.textContent = '';
      noteEl.hidden = true;
    }
    renderThumb(cue.coverUrl, cue.songTitle);
  }

  function setBusy(next) {
    busy = Boolean(next);
    switchBtn.disabled = busy;
    switchBtn.textContent = busy ? '切换中…' : '切换歌词';
  }

  function show(cue) {
    if (!cue?.songId) return;
    clearTimeout(leaveTimer);
    leaveTimer = 0;
    const wasVisible = !root.hidden && !root.classList.contains('is-leaving');
    currentCue = { ...cue };
    setBusy(false);
    applyContent(currentCue);
    root.classList.remove('is-leaving');
    root.hidden = false;
    if (wasVisible) {
      root.classList.remove('is-updating');
      void root.offsetWidth;
      root.classList.add('is-updating');
      clearTimeout(updateTimer);
      updateTimer = setTimeout(() => {
        updateTimer = 0;
        root.classList.remove('is-updating');
      }, 260);
    }
  }

  function dismiss({ immediate = false } = {}) {
    if (root.hidden && !currentCue) return;
    currentCue = null;
    setBusy(false);
    clearTimeout(leaveTimer);
    leaveTimer = 0;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (immediate || reduced || root.hidden) {
      root.classList.remove('is-leaving', 'is-updating');
      root.hidden = true;
      return;
    }
    root.classList.add('is-leaving');
    leaveTimer = setTimeout(() => {
      leaveTimer = 0;
      root.classList.remove('is-leaving', 'is-updating');
      root.hidden = true;
    }, 180);
  }

  switchBtn.addEventListener('click', () => {
    if (!currentCue || busy) return;
    setBusy(true);
    onSwitch?.(currentCue);
  });

  dismissBtn.addEventListener('click', () => {
    const prev = currentCue;
    dismiss();
    onDismiss?.(prev);
  });

  return {
    element: root,
    show,
    dismiss,
    setBusy,
    getCurrent: () => currentCue,
  };
}
