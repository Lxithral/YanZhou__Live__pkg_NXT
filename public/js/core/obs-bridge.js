export const OBS_SCENE_RULES_KEY = 'yzb-obs-scene-rules';
export const OBS_SCENE_AUTO_KEY = 'yzb-obs-scene-auto';

export const DEFAULT_MODULE_IDS = [
  'logo', 'hosts', 'program', 'lyrics', 'speech', 'eventMark', 'countdown', 'ticker', 'scoreboard',
];

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** 规范化保存在本地的 OBS 场景显隐规则映射：{ [sceneName]: { [moduleId]: boolean } }。 */
export function normalizeSceneRules(raw, moduleIds = DEFAULT_MODULE_IDS) {
  if (!isPlainObject(raw)) return {};
  const allowed = new Set(moduleIds);
  const clean = {};
  for (const [sceneName, mapping] of Object.entries(raw)) {
    const key = String(sceneName ?? '').trim();
    if (!key || key.length > 160 || !isPlainObject(mapping)) continue;
    const entry = {};
    for (const [moduleId, visible] of Object.entries(mapping)) {
      if (allowed.has(moduleId) && typeof visible === 'boolean') {
        entry[moduleId] = visible;
      }
    }
    if (Object.keys(entry).length > 0) clean[key] = entry;
  }
  return clean;
}

/** 提取当前全部包装模块的显隐快照，用于绑定到某个 OBS 场景。 */
export function captureVisibilitySnapshot(modules, moduleIds = DEFAULT_MODULE_IDS) {
  const snapshot = {};
  if (!isPlainObject(modules)) return snapshot;
  for (const id of moduleIds) {
    if (isPlainObject(modules[id])) snapshot[id] = Boolean(modules[id].visible);
  }
  return snapshot;
}

/** 计算将目标场景规则应用到当前模块状态时，需要发送的最小 visible 差异列表。 */
export function diffVisibilityPatches(modules, rule, moduleIds = DEFAULT_MODULE_IDS) {
  if (!isPlainObject(modules) || !isPlainObject(rule)) return [];
  const diffs = [];
  for (const id of moduleIds) {
    if (typeof rule[id] !== 'boolean' || !isPlainObject(modules[id])) continue;
    const current = Boolean(modules[id].visible);
    if (current !== rule[id]) diffs.push({ moduleId: id, visible: rule[id] });
  }
  return diffs;
}

export function loadSceneRules(storage, moduleIds = DEFAULT_MODULE_IDS) {
  try {
    const raw = storage?.getItem(OBS_SCENE_RULES_KEY);
    if (!raw) return {};
    return normalizeSceneRules(JSON.parse(raw), moduleIds);
  } catch {
    return {};
  }
}

export function saveSceneRules(storage, rules, moduleIds = DEFAULT_MODULE_IDS) {
  const clean = normalizeSceneRules(rules, moduleIds);
  try {
    storage?.setItem(OBS_SCENE_RULES_KEY, JSON.stringify(clean));
  } catch {}
  return clean;
}

export function loadAutoApply(storage) {
  try {
    return storage?.getItem(OBS_SCENE_AUTO_KEY) === 'true';
  } catch {
    return false;
  }
}

export function saveAutoApply(storage, enabled) {
  const value = Boolean(enabled);
  try {
    storage?.setItem(OBS_SCENE_AUTO_KEY, String(value));
  } catch {}
  return value;
}

function readSceneName(detail) {
  if (typeof detail === 'string') return detail.trim();
  if (isPlainObject(detail) && typeof detail.name === 'string') return detail.name.trim();
  return '';
}

/**
 * 封装 OBS 自定义浏览器停靠窗口注入的 `window.obsstudio` 接口。
 * 普通浏览器中无 `window.obsstudio` 时优雅降级为 `{ available: false }`。
 */
export function createObsBridge({
  target = globalThis,
  onStateChange = () => {},
  onSceneChange = () => {},
} = {}) {
  const api = target?.obsstudio;
  const available = Boolean(api && typeof api === 'object');
  const state = {
    available,
    pluginVersion: available && typeof api.pluginVersion === 'string' ? api.pluginVersion : '',
    scene: '',
    streaming: false,
    recording: false,
    paused: false,
  };

  const listeners = [];
  const notifyState = () => onStateChange({ ...state });

  function updateScene(nextName, emitChange = false) {
    const clean = readSceneName(nextName);
    if (!clean || clean === state.scene) return;
    const previous = state.scene;
    state.scene = clean;
    notifyState();
    if (emitChange) onSceneChange(clean, previous);
  }

  function refresh() {
    if (!available) return;
    try {
      if (typeof api.getCurrentScene === 'function') {
        api.getCurrentScene((scene) => updateScene(scene, false));
      }
    } catch {}
    try {
      if (typeof api.getStatus === 'function') {
        api.getStatus((status) => {
          if (!isPlainObject(status)) return;
          state.streaming = Boolean(status.streaming);
          state.recording = Boolean(status.recording);
          state.paused = Boolean(status.recordingPaused ?? status.paused);
          notifyState();
        });
      }
    } catch {}
  }

  function listen(type, handler) {
    if (typeof target?.addEventListener !== 'function') return;
    target.addEventListener(type, handler);
    listeners.push([type, handler]);
  }

  if (available) {
    listen('obsSceneChanged', (event) => updateScene(event?.detail, true));
    listen('obsStreamingStarting', () => { state.streaming = true; notifyState(); });
    listen('obsStreamingStarted', () => { state.streaming = true; notifyState(); });
    listen('obsStreamingStopping', () => { state.streaming = false; notifyState(); });
    listen('obsStreamingStopped', () => { state.streaming = false; notifyState(); });
    listen('obsRecordingStarting', () => { state.recording = true; state.paused = false; notifyState(); });
    listen('obsRecordingStarted', () => { state.recording = true; state.paused = false; notifyState(); });
    listen('obsRecordingPaused', () => { state.recording = true; state.paused = true; notifyState(); });
    listen('obsRecordingUnpaused', () => { state.recording = true; state.paused = false; notifyState(); });
    listen('obsRecordingStopping', () => { state.recording = false; state.paused = false; notifyState(); });
    listen('obsRecordingStopped', () => { state.recording = false; state.paused = false; notifyState(); });
    refresh();
  }

  return {
    getState: () => ({ ...state }),
    refresh,
    destroy() {
      if (typeof target?.removeEventListener !== 'function') return;
      for (const [type, handler] of listeners) target.removeEventListener(type, handler);
      listeners.length = 0;
    },
  };
}
