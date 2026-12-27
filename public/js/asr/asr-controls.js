import { attachSlidingSegmented } from '../core/dawn-ui.js';
import { ASR_MODEL, ASR_MODELS, CONTEST_HOTWORDS_2026, MAX_HOTWORD_TEXT, MAX_HOTWORDS, REALTIME_MODEL,
  SCHOOL_HOTWORDS, STREAMING_MODEL, splitHotwords, usesStreamingProtocol, validateAsrOptions } from './asr-settings.js';
import { createDeviceMeter } from './device-meter.js';

const CABLE = /cable output|vb-audio|vb-cable/i;
const AUDIO_CONSTRAINTS = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
const ASR_OPTIONS_KEY = 'yanzhou-asr-options';
const stopTracks = (stream) => stream?.getTracks().forEach((track) => track.stop());

function explain(error) {
  if (error.name === 'NotAllowedError') return '权限被拒绝或共享已取消。';
  if (error.name === 'NotFoundError' || error.name === 'OverconstrainedError') return '音频设备不可用，请检查连接。';
  if (error.name === 'NotReadableError') return '设备可能被占用，无法打开。';
  return error.message || '音频采集启动失败。';
}

export function bindAsrControls({ correct, timecode, prefix = '', owner = 'lyrics', command = () => {} }) {
  const $ = (id) => document.getElementById(prefix + id);
  const optionsKey = `${ASR_OPTIONS_KEY}-${owner}`;
  const media = navigator.mediaDevices;
  const secureOrigin = window.isSecureContext !== false;
  const canCapture = Boolean(media && typeof AudioWorkletNode === 'function');
  const source = $('audio-source');
  const device = $('audio-device');
  const deviceMeter = createDeviceMeter({ select: device, list: $('device-list'), constraints: AUDIO_CONSTRAINTS,
    onDevicesChanged: () => { refreshDevices().catch(() => {}); } });
  const start = $('asr-start');
  const stop = $('asr-stop');
  const test = $('asr-test');
  const modeSwitch = $('asr-mode-switch');
  const modeButtons = modeSwitch ? [...modeSwitch.querySelectorAll('[data-asr-model]')] : [];
  const modeSeg = modeSwitch ? attachSlidingSegmented(modeSwitch) : null;
  const modelName = $('model-name');
  const modelDesc = $('model-desc');
  const hotwordField = $('asr-hotword-field');
  const hotwords = $('asr-hotwords');
  const preset = $('asr-hotword-preset');
  const hotwordHint = $('asr-hotword-hint');
  const defaultHotwordHint = hotwordHint?.textContent;
  const apiKey = $('asr-api-key');
  const configSave = $('asr-config-save');
  const configStatus = $('asr-config-status');
  const keyToggle = $('asr-key-toggle');
  let selectedModel = ASR_MODEL;
  let shared;
  let online = false;
  let local;
  let hotSwitching = false;
  let switchNotice = '';
  let switchNoticeTimer = 0;
  let failure = '';
  let lastFinals;
  let lastHistory;
  let configPending = false;
  let configMessage = '';

  function normalizeModel(value) {
    return ASR_MODELS.includes(value) ? value : ASR_MODEL;
  }

  function options() {
    const isStreaming = usesStreamingProtocol(selectedModel);
    const selected = { model: selectedModel, hotwords: isStreaming ? (hotwords?.value ?? '') : '' };
    validateAsrOptions(selected);
    return selected;
  }

  function readSavedOptions(key = optionsKey) {
    try {
      return JSON.parse(localStorage.getItem(key) ?? 'null');
    } catch { return null; }
  }
  function syncModelUI() {
    const isStreaming = usesStreamingProtocol(selectedModel);
    for (const btn of modeButtons) {
      const active = btn.dataset.asrModel === selectedModel;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-selected', String(active));
    }
    if (modelName) modelName.textContent = selectedModel;
    if (modelDesc) {
      modelDesc.textContent = isStreaming
        ? '流式任务接口，支持热词。'
        : '普通 Qwen3 实时接口，不带热词。';
    }
    if (hotwordField) {
      hotwordField.hidden = !isStreaming;
      hotwordField.classList.toggle('is-mode-hidden', !isStreaming);
      if (!isStreaming) hotwordField.open = false;
    }
    requestAnimationFrame(() => modeSeg?.sync(true));
  }
  function restoreOptions() {
    const saved = readSavedOptions();
    selectedModel = normalizeModel(saved?.model);
    const savedHotwords = typeof saved?.hotwords === 'string' ? saved.hotwords : readSavedOptions(ASR_OPTIONS_KEY)?.hotwords;
    if (hotwords) hotwords.value = typeof savedHotwords === 'string'
      ? savedHotwords.slice(0, MAX_HOTWORD_TEXT)
      : SCHOOL_HOTWORDS.join('\n');
    syncModelUI();
  }
  function saveOptions() {
    // 模型和热词按页面分开保存，互不影响。
    try { localStorage.setItem(optionsKey, JSON.stringify({ model: selectedModel, hotwords: hotwords?.value ?? '' })); }
    catch {}
  }

  async function refreshDevices() {
    const previous = device.value;
    const inputs = (await media.enumerateDevices()).filter(({ kind, label }) =>
      kind === 'audioinput' && (source.value === 'cable' ? CABLE.test(label) : !CABLE.test(label)));
    device.replaceChildren(...device.querySelectorAll(':scope > button'),
      new Option(source.value === 'cable' ? '自动选择 CABLE Output' : '默认麦克风', ''));
    for (const [index, input] of inputs.entries()) {
      if (input.deviceId && input.deviceId !== 'default') {
        device.add(new Option(input.label || `音频输入 ${index + 1}`, input.deviceId));
      }
    }
    if ([...device.options].some((option) => option.value === previous)) device.value = previous;
    deviceMeter.refresh();
    return inputs;
  }

  function render() {
    const phase = shared?.phase;
    const busy = ['listening', 'loading', 'stopping'].includes(phase) || shared?.testing || configPending;
    const ownCapture = shared?.owner === owner;
    if (configSave) {
      const editable = shared?.credentialsEditable === true;
      configSave.disabled = !online || !editable || busy || Boolean(local) || configPending;
      apiKey.disabled = busy || Boolean(local) || configPending;
      keyToggle.disabled = apiKey.disabled;
      configSave.textContent = configPending ? '保存中…' : '保存 API Key';
      apiKey.placeholder = shared?.configured ? '已配置，填写新 Key 可替换' : '北京区百炼 API Key';
      configStatus.textContent = !online ? '等待连接…' :
        !editable ? '重启服务后可保存 API Key。' :
        configPending ? '保存中…' : configMessage ||
        (shared?.configured ? '已配置，可测试连接。' : '未配置 API Key。');
    }
    start.disabled = !online || !canCapture || !shared?.configured || Boolean(local) || busy;
    stop.disabled = !online || (!local && !['listening', 'loading'].includes(phase));
    source.disabled = !canCapture || Boolean(local) || busy;
    device.disabled = !canCapture || Boolean(local) || busy || source.value === 'tab';
    deviceMeter.setTab(source.value === 'tab');
    deviceMeter.setPaused(device.disabled);
    test.disabled = !online || !shared?.configured || busy || Boolean(local);
    const canHotSwitch = Boolean(local?.started && shared?.owner === owner && online && shared?.configured && !configPending && !shared?.testing);
    for (const btn of modeButtons) {
      btn.disabled = hotSwitching || configPending || shared?.testing || (Boolean(local || busy) && !canHotSwitch);
    }
    if (hotwordField) {
      const streaming = usesStreamingProtocol(selectedModel);
      hotwords.disabled = !streaming || Boolean(local) || busy;
      preset.disabled = hotwords.disabled;
    }
    if ($('asr-correct')) {
      $('asr-correct').disabled = !online;
      $('asr-correct').checked = Boolean(shared?.correction?.enabled);
    }
    $('asr-status').textContent = !online ? '等待连接…' : failure || (
      hotSwitching ? '正在无缝动态切换 Qwen 接口（不断麦）…' :
      switchNotice ? switchNotice :
      phase === 'error' && !local ? shared.message :
      phase === 'listening' ? (shared.owner === 'speech' ? `语音字幕采集中 · ${usesStreamingProtocol(selectedModel) ? '流式（带热词）' : 'Qwen3（无热词）'}` : '歌词纠偏采集中') :
      phase === 'stopping' ? '结束最后一句…' :
      local || phase === 'loading' ? '连接音源与百炼…' :
      !secureOrigin ? `当前为局域网 HTTP，无法在本页采集音频；请在本机打开 http://localhost${location.port ? `:${location.port}` : ''} 采集。` :
      !canCapture ? '当前浏览器不支持音频采集，请使用 Chrome 或 Edge。' :
      shared && !shared.configured ? '先保存 API Key，再启动识别。' :
      shared?.serviceMessage || '读取百炼配置…');
    $('asr-partial').textContent = (ownCapture && (shared.partial || (owner === 'speech' ? shared.finals?.at(-1)?.text : ''))) || '等待语音';
    const finals = shared?.resultOwner === owner ? shared.finals : undefined;
    if ($('asr-finals') && finals !== lastFinals) {
      lastFinals = finals;
      $('asr-finals').replaceChildren(...(finals ?? []).slice(-8).map(({ text, at }) => {
        const row = document.createElement('li');
        row.textContent = `${new Date(at).toLocaleTimeString()}  ${text}`;
        return row;
      }).reverse());
    }
    if (!$('asr-alignment')) return;
    const correction = shared?.correction;
    const offset = correction?.offset == null ? '—' : `${correction.offset > 0 ? '+' : ''}${(correction.offset / 1000).toFixed(2)} 秒`;
    const score = correction?.confidence == null ? '—' : `${Math.round(correction.confidence * 100)}%`;
    $('asr-alignment').textContent = `偏移 ${offset} · 匹配度 ${score}${correction?.estimated && correction.offset != null ? ' · 时间估算' : ''}`;
    const history = correction?.history;
    $('clear-correction-log').disabled = !online || !history?.length;
    $('asr-history-empty').hidden = Boolean(history?.length);
    if (history !== lastHistory) {
      lastHistory = history;
      $('asr-history').replaceChildren(...(history ?? []).map(({ at, from, to, smooth, estimated }) => {
        const row = document.createElement('li');
        row.textContent = `${new Date(at).toLocaleTimeString()}  ${timecode(from)} → ${timecode(to)} · ${smooth ? '平滑' : '跳转'}${estimated ? ' · 时间估算' : ''}`;
        return row;
      }));
    }
  }

  function stopCapture(message = '') {
    const session = local;
    if (!session) return;
    local = undefined;
    hotSwitching = false;
    clearTimeout(session.startTimer);
    clearTimeout(session.switchTimer);
    if (message) failure = message;
    session.worklet?.disconnect();
    session.pendingSocket?.close();
    session.socket?.close();
    stopTracks(session.stream);
    session.context?.close().catch(() => {});
    render();
  }

  function showSwitchNotice(text) {
    switchNotice = text;
    clearTimeout(switchNoticeTimer);
    switchNoticeTimer = setTimeout(() => {
      switchNotice = '';
      switchNoticeTimer = 0;
      render();
    }, 3200);
    render();
  }

  function bindActiveSocketHandlers(session, socket) {
    socket.onerror = () => {
      if (local === session && session.socket === socket) stopCapture('识别服务连接失败。');
    };
    socket.onclose = ({ wasClean }) => {
      if (local === session && session.socket === socket) stopCapture(wasClean ? '' : '识别服务已断开。');
    };
  }

  function hotSwitchModel(nextModel) {
    const session = local;
    if (!session || !session.started || hotSwitching) return;
    let nextOptions;
    try {
      const isStreaming = usesStreamingProtocol(nextModel);
      nextOptions = { model: nextModel, hotwords: isStreaming ? (hotwords?.value ?? '') : '' };
      validateAsrOptions(nextOptions);
    } catch (error) {
      failure = error.message;
      render();
      return;
    }
    const previousModel = selectedModel;
    selectedModel = nextModel;
    saveOptions();
    syncModelUI();
    hotSwitching = true;
    failure = '';
    render();

    const url = new URL('/asr', location.href.replace(/^http/, 'ws'));
    url.searchParams.set('owner', owner);
    url.searchParams.set('options', '1');
    url.searchParams.set('replace', '1');
    const nextSocket = new WebSocket(url);
    session.pendingSocket = nextSocket;
    session.switchTimer = setTimeout(() => {
      if (local !== session || session.pendingSocket !== nextSocket) return;
      session.pendingSocket = null;
      hotSwitching = false;
      nextSocket.close();
      selectedModel = previousModel;
      saveOptions();
      syncModelUI();
      failure = '动态切换超时，已保持原接口继续识别。';
      render();
    }, 12_000);

    nextSocket.onopen = () => {
      if (local !== session || session.pendingSocket !== nextSocket) return;
      nextSocket.send(JSON.stringify(nextOptions));
    };
    nextSocket.onmessage = ({ data }) => {
      if (local !== session || session.pendingSocket !== nextSocket) return;
      let packet;
      try { packet = JSON.parse(data); } catch { return; }
      if (packet.type === 'error') {
        clearTimeout(session.switchTimer);
        session.pendingSocket = null;
        hotSwitching = false;
        nextSocket.close();
        failure = packet.message || '动态切换失败。';
        render();
        return;
      }
      if (packet.type !== 'ready') return;
      clearTimeout(session.switchTimer);
      const oldSocket = session.socket;
      session.socket = nextSocket;
      session.pendingSocket = null;
      session.options = nextOptions;
      hotSwitching = false;
      bindActiveSocketHandlers(session, nextSocket);
      if (oldSocket && oldSocket !== nextSocket) {
        oldSocket.onclose = null;
        oldSocket.onerror = null;
        oldSocket.close(1000);
      }
      showSwitchNotice(`已动态切换至 ${usesStreamingProtocol(nextModel) ? '流式（带热词）' : 'Qwen3（无热词）'} · 不断麦`);
    };
    nextSocket.onerror = () => {
      if (local !== session || session.pendingSocket !== nextSocket) return;
      clearTimeout(session.switchTimer);
      session.pendingSocket = null;
      hotSwitching = false;
      failure = '动态切换连接失败，请重试。';
      render();
    };
    nextSocket.onclose = () => {
      if (local !== session || session.pendingSocket !== nextSocket) return;
      clearTimeout(session.switchTimer);
      session.pendingSocket = null;
      hotSwitching = false;
      render();
    };
  }

  async function inputStream(session) {
    if (source.value === 'tab') {
      const stream = await media.getDisplayMedia({
        video: { displaySurface: 'browser' }, audio: true,
        systemAudio: 'exclude', surfaceSwitching: 'exclude',
      });
      if (!stream.getAudioTracks().length) {
        stopTracks(stream);
        throw new Error('未共享音频，请选择标签页并勾选「共享标签页音频」。');
      }
      if (stream.getVideoTracks()[0]?.getSettings().displaySurface !== 'browser') {
        stopTracks(stream);
        throw new Error('请选择浏览器标签页作为音源。');
      }
      return stream;
    }
    let id = device.value;
    if (source.value === 'cable' && !id) {
      let inputs = await refreshDevices();
      if (!inputs.length && (await media.enumerateDevices()).some((entry) => entry.kind === 'audioinput' && !entry.label)) {
        const probe = await media.getUserMedia({ audio: AUDIO_CONSTRAINTS });
        stopTracks(probe);
        if (local !== session) return undefined;
        inputs = await refreshDevices();
      }
      id = inputs[0]?.deviceId;
      if (!id) throw new Error('未找到 VB-CABLE 的 CABLE Output，请检查虚拟声卡。');
    }
    return media.getUserMedia({ audio: { ...AUDIO_CONSTRAINTS, ...(id && { deviceId: { exact: id } }) } });
  }

  async function startCapture() {
    if (start.disabled) return;
    failure = '';
    let selected;
    try { selected = options(); }
    catch (error) { failure = error.message; render(); return; }
    const session = { options: selected };
    local = session;
    render();
    try {
      session.context = new AudioContext({ sinkId: { type: 'none' } });
      const resumed = session.context.resume();
      resumed.catch(() => {});
      const stream = await inputStream(session);
      if (local !== session) {
        stopTracks(stream);
        return;
      }
      session.stream = stream;
      session.startTimer = setTimeout(() => {
        if (local === session) stopCapture('采集超时，请检查音源后重试。');
      }, 40_000);
      for (const track of stream.getTracks()) track.addEventListener('ended', () => {
        if (local === session) stopCapture('音源已断开或停止共享。');
      });
      await resumed;
      await session.context.audioWorklet.addModule('/js/asr/asr-audio-worklet.js');
      if (local !== session) return;
      const url = new URL('/asr', location.href.replace(/^http/, 'ws'));
      url.searchParams.set('owner', owner);
      url.searchParams.set('options', '1');
      const socket = new WebSocket(url);
      session.socket = socket;
      socket.onopen = () => { if (local === session) socket.send(JSON.stringify(session.options)); };
      socket.onmessage = ({ data }) => {
        if (local !== session) return;
        let packet;
        try { packet = JSON.parse(data); } catch { stopCapture('本机识别服务返回了无效消息。'); return; }
        if (packet.type === 'error') { stopCapture(packet.message); return; }
        if (packet.type !== 'ready') return;
        clearTimeout(session.startTimer);
        session.started = true;
        try {
          const input = session.context.createMediaStreamSource(new MediaStream(stream.getAudioTracks()));
          const worklet = new AudioWorkletNode(session.context, 'yanzhou-pcm-capture');
          const mute = session.context.createGain();
          mute.gain.value = 0;
          worklet.port.onmessage = ({ data: pcm }) => {
            const activeSocket = session.socket;
            if (!activeSocket || activeSocket.readyState !== WebSocket.OPEN) return;
            if (activeSocket.bufferedAmount > 32000) stopCapture('音频发送积压，请重启识别。');
            else activeSocket.send(pcm);
          };
          input.connect(worklet).connect(mute).connect(session.context.destination);
          session.worklet = worklet;
          refreshDevices().catch(() => {});
        } catch (error) {
          stopCapture(explain(error));
        }
      };
      bindActiveSocketHandlers(session, socket);
    } catch (error) {
      if (local === session) stopCapture(explain(error));
    }
  }

  start.onclick = startCapture;
  stop.onclick = () => { if (local) stopCapture(); else command('asr:stop'); };
  test.onclick = () => {
    failure = '';
    try { command('asr:test', options()); }
    catch (error) { failure = error.message; }
    render();
  };
  if (configSave) {
    const changed = () => { configMessage = '配置已修改，请保存。'; render(); };
    apiKey.oninput = changed;
    keyToggle.onclick = () => {
      const visible = apiKey.type === 'password';
      apiKey.type = visible ? 'text' : 'password';
      keyToggle.textContent = visible ? '隐藏' : '显示';
      keyToggle.setAttribute('aria-label', visible ? '隐藏 API Key' : '显示 API Key');
      keyToggle.setAttribute('aria-pressed', String(visible));
    };
    configSave.onclick = () => {
      if (configSave.disabled) return;
      const key = apiKey.value.trim();
      if (!/^[\x21-\x7E]{1,1024}$/u.test(key)) {
        configMessage = '请填写有效的 API Key。'; apiKey.focus(); render(); return;
      }
      configPending = true;
      configMessage = '';
      // 业务空间 ID 不再在界面维护；原样回传服务端已有的值，避免覆盖 .env 里手工配置的域名空间。
      const workspace = shared?.workspaceId ?? '';
      try { command('asr:configure', { apiKey: key, ...(workspace && { workspaceId: workspace }) }); }
      catch { configPending = false; configMessage = '保存失败，请检查服务连接。'; }
      render();
    };
  }
  for (const btn of modeButtons) {
    btn.onclick = () => {
      if (btn.disabled) return;
      const next = normalizeModel(btn.dataset.asrModel);
      if (next === selectedModel) return;
      if (local?.started && shared?.owner === owner) {
        hotSwitchModel(next);
        return;
      }
      selectedModel = next;
      failure = '';
      saveOptions();
      syncModelUI();
      render();
    };
  }
  window.addEventListener('yzb:mic-granted', () => {
    refreshDevices().catch(() => {});
  });
  restoreOptions();
  if (hotwordField) {
    hotwords.oninput = () => {
      saveOptions();
      hotwordHint.textContent = defaultHotwordHint;
      if (failure) { failure = ''; render(); }
    };
    preset.onclick = () => {
      const existing = splitHotwords(hotwords.value);
      const combined = [...new Set([...existing, ...CONTEST_HOTWORDS_2026])];
      if (combined.length > MAX_HOTWORDS) {
        hotwordHint.textContent = `共 ${combined.length} 项，超过 ${MAX_HOTWORDS} 项上限，请删减。`;
        return;
      }
      const draft = combined.join('\n');
      try { validateAsrOptions({ model: STREAMING_MODEL, hotwords: draft }); }
      catch (error) { hotwordHint.textContent = error.message; return; }
      hotwords.value = draft;
      hotwords.oninput();
      const added = combined.length - existing.length;
      hotwordHint.textContent = added ? `新增 ${added} 项，共 ${combined.length} 项；重启识别生效。` : '活动词表已在列表中。';
    };
  }
  window.addEventListener('storage', ({ key }) => {
    if (key !== optionsKey) return;
    restoreOptions();
    if (hotwordHint) hotwordHint.textContent = defaultHotwordHint;
    render();
  });
  window.addEventListener('yzb:config-cleared', () => {
    if (local) stopCapture();
    selectedModel = ASR_MODEL;
    if (hotwords) hotwords.value = '';
    saveOptions();
    syncModelUI();
    if ($('asr-correct')) $('asr-correct').checked = false;
    if (hotwordHint) hotwordHint.textContent = defaultHotwordHint;
    render();
  });
  source.onchange = () => { refreshDevices().catch(() => {}); render(); };
  if ($('asr-correct')) $('asr-correct').onchange = ({ target }) => correct?.(target.checked);
  window.addEventListener('pagehide', () => { stopCapture(); deviceMeter.stop(); });
  media?.addEventListener('devicechange', () => refreshDevices().catch(() => {}));
  if (media) refreshDevices().catch(() => {});
  return {
    configResult(result) {
      if (!configSave) return;
      configPending = false;
      configMessage = result.message || (result.ok ? '已保存，可测试连接。' : '保存失败，请重试。');
      if (result.ok) {
        apiKey.value = '';
        apiKey.type = 'password';
        keyToggle.textContent = '显示';
        keyToggle.setAttribute('aria-label', '显示 API Key');
        keyToggle.setAttribute('aria-pressed', 'false');
      }
      render();
    },
    update(state, connected) {
      shared = state;
      online = connected;
      if (!online && configPending) { configPending = false; configMessage = '已断线，重连后检查配置。'; }
      if (!online && local) stopCapture('服务已断线，采集已停止。');
      else if (local?.started && !hotSwitching && !['listening', 'loading'].includes(shared?.phase)) stopCapture(shared?.phase === 'error' ? shared.message : '');
      render();
    },
  };
}
