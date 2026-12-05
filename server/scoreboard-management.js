const ID = /^[a-zA-Z0-9_-]{1,64}$/u;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u;

function fields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new Error('评分数据包含无效字段。');
  }
}

function text(value, max, required = false) {
  if (typeof value !== 'string' || [...value].length > max || CONTROL_CHARS.test(value) || (required && !value.trim())) {
    throw new Error(`文字不能为空或超过 ${max} 个字符。`);
  }
  return value;
}

function itemId(id) {
  if (typeof id !== 'string' || !ID.test(id)) throw new Error('选手编号无效。');
  return id;
}

function parseScore(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1000) {
    throw new Error('总分需为 0–1000 之间的数字。');
  }
  return Math.round(value * 100) / 100;
}

function record(value) {
  fields(value, ['id', 'name', 'subtitle', 'song', 'score', 'note']);
  return {
    id: itemId(value.id),
    name: text(value.name ?? '', 80, true),
    subtitle: text(value.subtitle ?? '', 120),
    song: text(value.song ?? '', 80),
    score: parseScore(value.score),
    note: text(value.note ?? '', 120),
  };
}

export function defaultScoreboardManagement() {
  return { entries: [], selectedId: null };
}

export function validateScoreboardManagement(module) {
  const entries = module.entries ?? [];
  if (!Array.isArray(entries) || entries.length > 200) throw new Error('评分名单最多 200 项。');
  const clean = entries.map(record);
  if (new Set(clean.map(({ id }) => id)).size !== clean.length) throw new Error('评分选手编号重复。');
  const selectedId = module.selectedId ?? null;
  if (selectedId !== null && !clean.some(({ id }) => id === selectedId)) throw new Error('当前评分选手不存在。');
  if (Buffer.byteLength(JSON.stringify(clean)) > 80 * 1024) throw new Error('评分名单超过 80 KiB。');
  return { entries: clean, selectedId };
}

/** 按分数降序生成带并列名次的榜单（仅包含已录入总分的选手）。 */
export function rankScoreboardEntries(entries = []) {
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
    const { _order, ...rest } = entry;
    return { ...rest, rank };
  });
}

function splitPerformer(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return { name: '', subtitle: '' };
  const match = /^((?:高|初)[一二三]\s*[（(]?\d+[）)]?\s*班)\s+(.+)$/u.exec(value);
  if (match) return { subtitle: match[1].trim(), name: match[2].trim() };
  return { name: value, subtitle: '' };
}

export function applyScoreboardManagement(module, payload, { programItems = [] } = {}) {
  fields(payload, ['action', 'item', 'id', 'score', 'mode', 'viewMode', 'visible', 'replace']);
  const next = structuredClone(module);
  delete next.mode;
  next.entries ??= [];
  if (payload.action === 'save') {
    fields(payload, ['action', 'item']);
    const item = record(payload.item);
    const index = next.entries.findIndex(({ id }) => id === item.id);
    if (index < 0) next.entries.push(item);
    else next.entries[index] = { ...next.entries[index], ...item };
    if (next.selectedId === null) next.selectedId = item.id;
  } else if (payload.action === 'set-score') {
    fields(payload, ['action', 'id', 'score']);
    const target = next.entries.find(({ id }) => id === itemId(payload.id));
    if (!target) throw new Error('选手不存在，请刷新列表。');
    target.score = parseScore(payload.score);
  } else if (payload.action === 'delete') {
    fields(payload, ['action', 'id']);
    const index = next.entries.findIndex(({ id }) => id === itemId(payload.id));
    if (index < 0) throw new Error('选手已不存在，请刷新列表。');
    next.entries.splice(index, 1);
    if (next.selectedId === payload.id) {
      next.selectedId = next.entries[index]?.id ?? next.entries.at(-1)?.id ?? null;
    }
  } else if (payload.action === 'select') {
    fields(payload, ['action', 'id', 'mode', 'viewMode', 'visible']);
    next.selectedId = payload.id === null ? null : itemId(payload.id);
    const targetMode = payload.viewMode ?? payload.mode;
    if (targetMode !== undefined) {
      if (!['single', 'ranking'].includes(targetMode)) throw new Error('评分卡模式无效。');
      next.viewMode = targetMode;
    }
    if (payload.visible !== undefined) {
      if (typeof payload.visible !== 'boolean') throw new Error('显示状态必须是布尔值。');
      next.visible = payload.visible;
    }
  } else if (payload.action === 'import-programs') {
    fields(payload, ['action', 'replace']);
    const replace = Boolean(payload.replace);
    const base = replace ? [] : [...next.entries];
    const existingKeys = new Set(base.map((entry) => `${entry.name}\u0000${entry.song}`));
    let seq = base.length;
    for (const item of programItems) {
      const performer = String(item.performer ?? '').trim();
      const title = String(item.title ?? '').trim();
      if (!performer && !title) continue;
      // 跳过明显非比赛项（如互动游戏）当没有表演者时
      if (!performer && /互动|游戏|开场|闭幕/u.test(item.type || title)) continue;
      const { name, subtitle } = splitPerformer(performer);
      const displayName = (name || title).slice(0, 80);
      const song = name ? title.slice(0, 80) : '';
      const key = `${displayName}\u0000${song}`;
      if (existingKeys.has(key)) continue;
      existingKeys.add(key);
      seq += 1;
      let candidateId = `score-${item.id}`.slice(0, 64);
      if (base.some(({ id }) => id === candidateId)) candidateId = `score-${seq}-${Date.now().toString(36)}`.slice(0, 64);
      base.push({ id: candidateId, name: displayName, subtitle: subtitle.slice(0, 120), song, score: null, note: '' });
      if (base.length >= 200) break;
    }
    next.entries = base;
    if (next.selectedId && !base.some(({ id }) => id === next.selectedId)) next.selectedId = base[0]?.id ?? null;
    else if (!next.selectedId && base.length) next.selectedId = base[0].id;
  } else {
    throw new Error('评分管理操作无效。');
  }
  Object.assign(next, validateScoreboardManagement(next));
  return next;
}
