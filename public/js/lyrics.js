import { buildLyricDocument, documentEnd, LYRIC_BYTES, jsonBytes, parseLrc, RATES, timelineIndex } from './lyrics/lyrics-model.js';
import { createLyricsClock, timecode } from './lyrics/lyrics-clock.js';
import { createLyricsRenderer } from './render/lyrics-renderer.js';

import { initThemedSelects } from './core/themed-select.js';
import { createLiveDeck } from './core/live-deck.js';
import { bindDeckVisibility } from './core/deck-visibility.js';

const $ = (id) => document.getElementById(id);
initThemedSelects();
const clock = createLyricsClock();
const preview = createLyricsRenderer($('mini-canvas'));
const liveControls = [...document.querySelectorAll('[data-live]')];
const pending = new Map();
const instance = crypto.randomUUID();
const dialog = $('import-dialog');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
let socket;
let ready = false;
let reconnectDelay = 500;
let requestNumber = 0;
let saveError = '';
let lyricsVisible = true;
let fullSettings = null;
let stageState = null;
let speechState = null;
let entries = [];
let importDoc = [];
let importFits = true;
let importEndError = '';
let importRequest;
let importKey;
let suggestedTitle = '';
let suggestedArtist = '';
let songCatalog = [];
let selectedSong = null;
let clearRequest;
let renderFrame;
let timelineRow = -2;
let timelineFollowTimer;
let seekPreview = null;
let seekRequest;

for (const rate of RATES) $('rate').add(new Option(`${rate.toFixed(2)}×`, rate));

function message(text = '') {
  $('message').textContent = text;
}

function updateControls() {
  for (const control of liveControls) control.disabled = !ready;
  for (const id of ['play', 'back', 'forward', 'rate', 'playback-progress']) $(id).disabled = !ready || !clock.doc.length;
  $('load').disabled = !ready || !importDoc.length || !importFits || Boolean(importEndError) || !$('song-title').value.trim() || Boolean(importRequest);
  $('song-select').disabled = !ready || !songCatalog.length;
  $('song-load').disabled = !ready || !$('song-select').value;
  for (const button of document.querySelectorAll('.lyric-list button')) button.disabled = !ready;
}

function send(type, payload, onAccepted) {
  if (!ready || socket.readyState !== WebSocket.OPEN) return;
  const id = `${instance}-${++requestNumber}`;
  if (onAccepted) pending.set(id, onAccepted);
  socket.send(JSON.stringify({ type, id, payload }));
  return id;
}

const transport = (action, value = null) => send('lyrics:transport', { action, value });
const manual = (action, value = null) => send('lyrics:manual', { action, value });
const push = (source) => send('lyrics:onair', { source });
const sendRaw = (packet) => {
  if (!ready || socket?.readyState !== WebSocket.OPEN) return;
  socket.send(JSON.stringify(packet));
};
const liveDeck = createLiveDeck({
  mount: $('live-deck'),
  onToggleModule: (moduleId, visible) => sendRaw({
    type: 'patch', id: `${instance}-${++requestNumber}`, patch: { modules: { [moduleId]: { visible } } },
  }),
  onNavigateProgram: (direction) => send('program:manage', { action: 'navigate', direction }),
  onTearTicket: (cycle, torn) => sendRaw({
    type: 'program:ticket-set', id: `${instance}-${++requestNumber}`, cycle, torn,
  }),
  onCycleHost(index, person) {
    sendRaw({ type: 'patch', id: `${instance}-${++requestNumber}`, patch: { modules: { hosts: { activeSlot: index } } } });
    message(`当前主持人：${person.name}`);
  },
  onLyricTransport: (action, value) => transport(action, value),
  onLyricManual: (action, value) => manual(action, value),
  onLyricSource: (source) => push(source),
  onClearSpeech: () => sendRaw({ type: 'speech:clear' }),
  onEmergencyClear: () => requestEmergencyClear(),
  onNotify: message,
});
bindDeckVisibility($('deckToggle'), $('live-deck'));

function renderList(id, lines, display, select) {
  const list = $(id);
  list.replaceChildren(...lines.map((line, index) => {
    const item = document.createElement('li');
    const row = document.createElement(select ? 'button' : 'div');
    row.className = 'lyric-row';
    const count = document.createElement('time');
    count.textContent = typeof line === 'string' ? String(index + 1) : timecode(line.start);
    const text = document.createElement('span');
    text.className = 'lyric-line-text';
    text.append(display(line));
    if (typeof line === 'object' && line.translation) {
      const sub = document.createElement('small');
      sub.className = 'lyric-line-translation';
      sub.textContent = line.translation;
      text.append(sub);
    }
    row.append(count, text);
    if (select) row.onclick = () => select(line, index);
    item.append(row);
    return item;
  }));
  if (!lines.length) {
    const empty = document.createElement('li');
    empty.className = 'lyrics-empty';
    empty.textContent = '等待导入歌词';
    list.append(empty);
  }
}

function markRow(id, oldIndex, newIndex, follow = false) {
  const list = $(id);
  const children = list.children;
  if (Number.isInteger(oldIndex) && oldIndex >= 0) {
    for (let index = oldIndex - 2; index <= oldIndex + 2; index += 1) {
      const row = children[index]?.firstElementChild;
      row?.removeAttribute('aria-current');
      row?.removeAttribute('data-distance');
    }
  }
  const active = children[newIndex]?.querySelector('.lyric-row');
  list.classList.toggle('has-active', Boolean(active));
  if (!active) return;
  active.setAttribute('aria-current', 'true');
  for (let index = newIndex - 2; index <= newIndex + 2; index += 1) {
    const row = children[index]?.firstElementChild;
    if (row) row.dataset.distance = Math.abs(index - newIndex);
  }
  if (follow && !list.contains(document.activeElement)) {
    centerRow(list, newIndex);
  }
}

function centerRow(list, index) {
  const target = list.children[index];
  if (!target) return;
  const top = target.offsetTop - (list.clientHeight - target.offsetHeight) / 2;
  list.scrollTo({ top, behavior: reducedMotion.matches ? 'instant' : 'smooth' });
}

function pauseTimelineFollow() {
  clearTimeout(timelineFollowTimer);
  timelineFollowTimer = setTimeout(() => {
    timelineFollowTimer = undefined;
    centerRow($('timeline-list'), timelineRow);
  }, 3000);
}

const timelineList = $('timeline-list');
timelineList.addEventListener('wheel', pauseTimelineFollow, { passive: true });
timelineList.addEventListener('touchmove', pauseTimelineFollow, { passive: true });
timelineList.addEventListener('pointerdown', (event) => {
  if (event.target === timelineList && event.clientX >= timelineList.getBoundingClientRect().left + timelineList.clientWidth) {
    pauseTimelineFollow();
  }
});
timelineList.addEventListener('keydown', (event) => {
  if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End'].includes(event.key)) pauseTimelineFollow();
});

function drawTimeline(position, state) {
  const index = Math.min(clock.doc.length - 1, timelineIndex(clock.doc, position, state.transport.end));
  if (index !== timelineRow) {
    markRow('timeline-list', timelineRow, index);
    timelineRow = index;
    if (!timelineFollowTimer) centerRow(timelineList, index);
  }
}

function drawClock() {
  const state = clock.state;
  if (!state) return;
  const position = clock.position();
  const code = timecode(position);
  if ($('position').value !== code) $('position').value = code;
  const playing = state.transport.playing && position < state.transport.end;
  const progress = $('playback-progress');
  const displayPosition = seekPreview ?? Math.min(state.transport.end, Math.max(0, position));
  const percent = state.transport.end ? Math.min(100, Math.max(0, displayPosition / state.transport.end * 100)) : 0;
  if (seekPreview === null && Number(progress.value) !== percent) progress.value = percent;
  progress.style.setProperty('--playback-fill', `${percent}%`);
  const playbackTime = `${timecode(displayPosition).slice(0, -4)} / ${timecode(state.transport.end).slice(0, -4)}`;
  if ($('playback-time').value !== playbackTime) $('playback-time').value = playbackTime;
  if (progress.getAttribute('aria-valuetext') !== playbackTime) progress.setAttribute('aria-valuetext', playbackTime);
  const playbackState = !clock.doc.length ? '未载入歌词' : seekPreview !== null ? '调节中' : playing ? '播放中' :
    position >= state.transport.end ? '已结束' : '已暂停';
  if ($('playback-state').textContent !== playbackState) $('playback-state').textContent = playbackState;
  drawTimeline(position, state);
  const playLabel = playing ? '暂停' : '播放';
  if ($('play').textContent !== playLabel) $('play').textContent = playLabel;
  if (playing) renderFrame = requestAnimationFrame(drawClock);
}

function cancelSeekPreview() {
  seekPreview = null;
  seekRequest = undefined;
  cancelAnimationFrame(renderFrame);
  drawClock();
}

function updateOutput() {
  const selected = clock.state?.armed ? clock.state.source : '';
  const outputSource = $('output-source');
  outputSource.value = selected;
  outputSource.options[0].textContent = selected ? '停止推送' : '待推送';
  // 时间轴列有 ON AIR 标记；手动源没有列表，只剩顶栏的红色来源提示。
  const timelineAir = $('timeline-air');
  if (timelineAir) timelineAir.hidden = selected !== 'timeline' || !lyricsVisible || !ready;
  $('output-source-group').classList.toggle('is-live', Boolean(selected) && lyricsVisible && ready);
}

function renderState(state) {
  if (state.doc) {
    seekPreview = null;
    seekRequest = undefined;
    clearTimeout(timelineFollowTimer);
    timelineFollowTimer = undefined;
    renderList('timeline-list', clock.doc, (line) => line.text + (line.credit ? ' · 署名' : ''), (line) => transport('seek', line.start));
    timelineRow = -2;
  }
  $('rate').value = state.transport.rate;
  updateOutput();
  updateControls();
  cancelAnimationFrame(renderFrame);
  drawClock();
}

const SKIP_NOTICE_KEY = 'yanzhou.skipNoticeDismissed';
function renderSkipNotice(skipped) {
  const box = document.getElementById('skip-notice');
  if (!box) return;
  let dismissed = '';
  try { dismissed = sessionStorage.getItem(SKIP_NOTICE_KEY) || ''; } catch {}
  box.hidden = !skipped || dismissed === skipped.id;
  if (!skipped) return;
  document.getElementById('skip-notice-text').textContent = skipped.message;
  document.getElementById('skip-notice-close').onclick = () => {
    try { sessionStorage.setItem(SKIP_NOTICE_KEY, skipped.id); } catch {}
    box.hidden = true;
  };
}

const CONNECT_GRACE_MS = 600;
let connectGrace = true;
let connectGraceTimer = 0;

function endConnectGrace() {
  clearTimeout(connectGraceTimer);
  connectGraceTimer = 0;
  connectGrace = false;
  document.body.classList.remove('is-connect-grace', 'is-hydrating');
  if (!ready && $('connection').classList.contains('is-pending')) {
    $('connection').textContent = '连接中…';
    $('connection').className = 'connection-status';
  }
}

function connect() {
  socket = new WebSocket(new URL('/ws', location.href.replace(/^http/, 'ws')));
  socket.addEventListener('message', ({ data }) => {
    const state = JSON.parse(data);
    if (state.type === 'state') {
      fullSettings = state.settings;
      if (state.stage) stageState = state.stage;
      const module = state.settings.modules.lyrics;
      if (!module) return;
      lyricsVisible = module.visible;
      preview.update(state.cleared?.includes('lyrics') ? { ...module, immediate: true } : module);
      if (clearRequest && state.id === clearRequest) {
        clearRequest = undefined;
        message('已撤下节目卡、人名条和字幕');
      }
      updateOutput();
      updateControls();
      liveDeck.update({ connected: ready, settings: fullSettings, stage: stageState, lyricClock: clock, speechState });
    } else if (state.type === 'program:ticket') {
      stageState = { ...(stageState ?? {}), ticket: state.ticket };
      liveDeck.update({ stage: stageState });
    } else if (state.type === 'program:lyric-cue') {
      if (state.status === 'loaded') message(`已随节目《${state.programTitle}》自动预载《${state.songTitle}》（00:00 待命）`);
      else if (state.status === 'playing') message(`播放中未打断：节目《${state.programTitle}》关联《${state.songTitle}》`);
      else if (state.status === 'missing') message(`节目《${state.programTitle}》关联的歌词不在曲库中`);
    } else if (state.type === 'speech:state') {
      speechState = state;
      liveDeck.update({ speechState });
    } else if (state.type === 'lyrics:state') {
      if (!ready && !state.doc) return;
      if (!ready) {
        ready = true;
        reconnectDelay = 500;
        saveError = '';
        endConnectGrace();
        $('connection').textContent = '已连接';
        $('connection').className = 'connection-status connected';
      }
      clock.apply(state);
      preview.updateLyrics(clock);
      if (pending.has(state.id)) {
        pending.get(state.id)();
        pending.delete(state.id);
      }
      renderState(state);
      liveDeck.update({ connected: ready, settings: fullSettings, stage: stageState, lyricClock: clock, speechState });
    } else if (state.type === 'lyrics:songs') {
      songCatalog = state.songs;
      selectedSong = state.activeId;
      renderSongs();
      renderSkipNotice(state.skipped);
    } else if (state.type === 'saved') {
      if (saveError && $('message').textContent === saveError) message();
      saveError = '';
      updateControls();
    } else if (state.type === 'error') {
      pending.delete(state.id);
      if (state.id === clearRequest) clearRequest = undefined;
      if (seekRequest && state.id === seekRequest) cancelSeekPreview();
      if (state.id && state.id === importRequest) {
        importRequest = undefined;
        $('import-result').textContent = state.message;
      }
      if (state.scope === 'save') {
        saveError = state.message;
        message(state.message);
      }
      else if (state.id?.startsWith(instance)) message(state.message);
      updateControls();
    }
  });
  socket.addEventListener('close', () => {
    ready = false;
    endConnectGrace();
    clearRequest = undefined;
    cancelSeekPreview();
    speechState = { text: '' };
    liveDeck.update({ connected: false, speechState });
    if (pending.size) message('部分操作未收到确认。重连后请核对当前状态。');
    pending.clear();
    if (importRequest) {
      importRequest = undefined;
      $('import-result').textContent = '已断线，重连后重试。';
    }
    $('connection').textContent = '已断线 · 重连中';
    $('connection').className = 'connection-status disconnected';
    updateControls();
    updateOutput();
    setTimeout(connect, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, 5000);
  });
  socket.addEventListener('error', () => socket.close());
}

const songNameKey = (name) => name.normalize('NFKC').trim().toLowerCase();
const songVersionLabel = (song) => `${new Date(song.updatedAt).toLocaleString()} · ${song.id.slice(0, 6)}`;

function renderReplaceChoices() {
  const select = $('replace-song');
  const previous = select.value;
  const name = songNameKey($('song-title').value);
  const matches = songCatalog.filter((song) => songNameKey(song.title) === name);
  $('replace-song-field').hidden = !matches.length;
  select.replaceChildren(...select.querySelectorAll(':scope > button'), new Option('保留已有版本，新建', ''), ...matches.map((song) =>
    new Option(`替换 ${songVersionLabel(song)}`, song.id)));
  if (matches.some((song) => song.id === previous)) select.value = previous;
}

function renderSongs() {
  const counts = new Map();
  for (const song of songCatalog) {
    const name = songNameKey(song.title);
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  const select = $('song-select');
  select.replaceChildren(...select.querySelectorAll(':scope > button'),
    new Option(songCatalog.length ? '选择歌曲' : '曲库为空', ''),
    ...songCatalog.map((song) => new Option(counts.get(songNameKey(song.title)) > 1
      ? `${song.title} · ${songVersionLabel(song)}` : song.title, song.id)));
  select.value = selectedSong ?? '';
  const current = songCatalog.find((song) => song.id === selectedSong);
  $('current-song').textContent = current?.title ?? '未载入歌曲';
  $('current-artist').textContent = current ? current.artist || '未填歌手' : '';
  renderReplaceChoices();
  updateControls();
}

function syncImport() {
  importKey = undefined;
  const endInput = $('song-end');
  const result = buildLyricDocument(entries, { endTime: endInput.value });
  importDoc = result.doc;
  importFits = jsonBytes(importDoc) <= LYRIC_BYTES;
  importEndError = result.endError;
  endInput.setAttribute('aria-invalid', String(Boolean(importEndError) && Boolean(endInput.value.trim())));
  const errors = new Map(result.errors.map(({ line, message: detail }) => [line, detail]));
  let invalid = 0;
  for (const entry of entries) {
    const error = entry.skip ? '' : entry.error || entry.lines.map((line) => errors.get(line)).find(Boolean);
    if (error) invalid += 1;
    let status = error || '有效';
    if (entry.timing?.kind === 'offset') {
      const { value } = entry.timing;
      status = value ? `全曲${value > 0 ? '提前' : '延后'} ${Math.abs(value)} 毫秒` : '全曲无偏移';
    } else if (entry.timing?.kind === 'length') {
      status = `LRC 结束时间 · ${timecode(entry.timing.value)}`;
    } else if (!error && entry.lines.some((line) => result.beforeStart.has(line))) {
      status = '已在播放起点前结束';
    } else if (!error && result.translations.has(entry)) {
      status = '译文 · 并入上一行';
    } else if (!error && entry.lines.includes(result.credit)) {
      status = '署名 · 仅显示';
    }
    entry.status.textContent = entry.skip ? '已跳过' : status;
    entry.status.classList.toggle('invalid', Boolean(error));
  }
  const endLabel = importDoc.length ? ` · 结束 ${timecode(documentEnd(importDoc))}${importDoc.at(-1).end === undefined ? '（自动）' : ''}` : '';
  $('import-result').textContent = importEndError || (!importFits ? '歌词超过 200 KiB，请删减后重试。' :
    `${importDoc.length} 句${invalid ? ` · ${invalid} 行待修正` : ''}${endLabel}`);
  updateControls();
}

function prepareImport(filename = '') {
  const source = $('lrc-input').value;
  if (new TextEncoder().encode(source).length > LYRIC_BYTES) {
    invalidateImport();
    $('import-result').textContent = '文件超过 200 KiB。';
    return;
  }
  const fromMetadata = /^\s*\[ti:([^\]\r\n]+)\]/imu.exec(source)?.[1].trim();
  const title = $('song-title');
  if (!title.value.trim() || title.value === suggestedTitle) {
    suggestedTitle = (fromMetadata || filename.replace(/\.[^.]+$/u, '')).slice(0, 100);
    title.value = suggestedTitle;
    renderReplaceChoices();
  }
  const artist = $('song-artist');
  if (!artist.value.trim() || artist.value === suggestedArtist) {
    suggestedArtist = (/^\s*\[ar:([^\]\r\n]+)\]/imu.exec(source)?.[1].trim() ?? '').slice(0, 100);
    artist.value = suggestedArtist;
  }
  entries = parseLrc(source);
  $('import-list').replaceChildren(...entries.map((entry) => {
    const item = document.createElement('li');
    item.value = entry.number;
    const row = document.createElement('div');
    row.className = 'import-entry';
    const input = document.createElement('input');
    input.value = entry.raw;
    input.setAttribute('aria-label', `编辑第 ${entry.number} 行`);
    input.addEventListener('input', () => {
      const edited = parseLrc(input.value)[0];
      entry.lines = edited?.lines ?? [];
      entry.timing = edited?.timing;
      entry.error = edited?.error || (entry.lines.length || entry.timing ? '' : '空白或元数据行');
      syncImport();
    });
    const skip = document.createElement('button');
    skip.textContent = '跳过';
    skip.onclick = () => {
      entry.skip = !entry.skip;
      skip.textContent = entry.skip ? '恢复' : '跳过';
      syncImport();
    };
    const remove = document.createElement('button');
    remove.textContent = '删除';
    remove.onclick = () => {
      entries = entries.filter((other) => other !== entry);
      item.remove();
      syncImport();
    };
    entry.status = document.createElement('small');
    row.append(input, skip, remove, entry.status);
    item.append(row);
    return item;
  }));
  syncImport();
}

function invalidateImport() {
  entries = [];
  $('import-list').replaceChildren();
  syncImport();
  $('import-result').textContent = '文本已修改，请重新解析。';
}

document.querySelectorAll('[data-push]').forEach((button) => {
  button.onclick = () => push(button.dataset.push);
});
function requestEmergencyClear() {
  if (clearRequest) return;
  clearRequest = send('stage:clear');
  updateControls();
}
$('output-source').onchange = (event) => {
  const source = event.target.value || null;
  updateOutput();
  push(source);
};
$('play').onclick = () => transport(clock.state.transport.playing && clock.position() < clock.state.transport.end ? 'pause' : 'play');
$('back').onclick = () => transport('nudge', -500);
$('forward').onclick = () => transport('nudge', 500);
$('rate').onchange = ({ target }) => transport('rate', Number(target.value));
$('playback-progress').oninput = ({ target }) => {
  if (!ready || !clock.doc.length) return;
  const end = clock.state.transport.end;
  seekPreview = Math.min(end, Math.max(0, Math.round(Number(target.value) / 100 * end)));
  seekRequest = undefined;
  cancelAnimationFrame(renderFrame);
  drawClock();
};
$('playback-progress').onchange = () => {
  if (seekPreview === null) return;
  const request = send('lyrics:transport', { action: 'seek', value: seekPreview }, () => {
    if (seekRequest === request) {
      seekPreview = null;
      seekRequest = undefined;
    }
  });
  seekRequest = request;
  if (!request) cancelSeekPreview();
};
$('playback-progress').addEventListener('pointercancel', cancelSeekPreview);
$('playback-progress').addEventListener('blur', () => {
  if (seekPreview !== null && !seekRequest) cancelSeekPreview();
});
$('open-import').onclick = () => dialog.showModal();
$('close-import').onclick = () => dialog.close();
$('lrc-input').oninput = invalidateImport;
$('song-title').oninput = () => {
  importKey = undefined;
  renderReplaceChoices();
  updateControls();
};
$('song-artist').oninput = () => { importKey = undefined; };
$('song-end').oninput = syncImport;
$('replace-song').onchange = () => { importKey = undefined; };
$('song-select').onchange = updateControls;
function loadSong(id) {
  send('lyrics:select-song', { id }, () => {
    message(`已载入《${songCatalog.find((song) => song.id === id)?.title ?? '歌曲'}》`);
  });
}
$('song-load').onclick = () => loadSong($('song-select').value);
$('parse').onclick = () => prepareImport();
$('lrc-file').onchange = async ({ target }) => {
  const file = target.files[0];
  if (!file) return;
  if (file.size > LYRIC_BYTES) {
    invalidateImport();
    $('import-result').textContent = '文件超过 200 KiB。';
    return;
  }
  try {
    $('lrc-input').value = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    prepareImport(file.name);
  } catch {
    invalidateImport();
    $('import-result').textContent = '读取失败，请使用 UTF-8 LRC。';
  }
};
$('load').onclick = () => {
  const title = $('song-title').value.trim();
  const artist = $('song-artist').value.trim();
  const replaceId = $('replace-song').value;
  const count = importDoc.length;
  importKey ??= crypto.randomUUID().replaceAll('-', '');
  importRequest = send('lyrics:load', { doc: importDoc, title, artist, saveKey: importKey, ...(replaceId && { replaceId }) }, () => {
    importRequest = undefined;
    dialog.close();
    message(`已保存并载入《${title}》 · ${count} 句`);
    $('song-title').value = '';
    $('song-artist').value = '';
    $('song-end').value = '';
    $('lrc-input').value = '';
    $('lrc-file').value = '';
    suggestedTitle = '';
    suggestedArtist = '';
    invalidateImport();
    renderReplaceChoices();
  });
  updateControls();
};
connectGraceTimer = setTimeout(endConnectGrace, CONNECT_GRACE_MS);
connect();
