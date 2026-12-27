const ID = /^[a-zA-Z0-9_-]{1,64}$/u;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u;
const VIEW_MODES = ['single', 'ranking', 'awards'];
const TIER_STYLES = ['gold', 'silver', 'bronze', 'champagne'];

function fields(value, allowed) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new Error('评分或奖项数据包含无效字段。');
  }
}

function text(value, max, required = false) {
  if (typeof value !== 'string' || [...value].length > max || CONTROL_CHARS.test(value) || (required && !value.trim())) {
    throw new Error(`文字不能为空或超过 ${max} 个字符。`);
  }
  return value;
}

function itemId(id, label = '编号') {
  if (typeof id !== 'string' || !ID.test(id)) throw new Error(`${label}无效。`);
  return id;
}

function parseScore(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1000) {
    throw new Error('总分需为 0–1000 之间的数字。');
  }
  return Math.round(value * 100) / 100;
}

/** 实时打分榜选手记录（与奖项完全独立，不存储奖项字段）。 */
function scoreRecord(value) {
  // 兼容旧版设置中残留的 award 字段，读入时直接忽略
  fields(value, ['id', 'name', 'subtitle', 'song', 'score', 'note', 'award']);
  return {
    id: itemId(value.id, '选手编号'),
    name: text(value.name ?? '', 80, true),
    subtitle: text(value.subtitle ?? '', 120),
    song: text(value.song ?? '', 80),
    score: parseScore(value.score),
    note: text(value.note ?? '', 120),
  };
}

/** 获奖名单卡片记录（与打分完全独立，绝不包含分数）。 */
function awardItemRecord(value) {
  fields(value, ['id', 'name', 'meta']);
  return {
    id: itemId(value.id, '奖项卡片编号'),
    name: text(value.name ?? '', 80, true).trim(),
    meta: text(value.meta ?? '', 120).trim(),
  };
}

function awardTierRecord(value) {
  fields(value, ['id', 'name', 'style', 'items']);
  const style = TIER_STYLES.includes(value.style) ? value.style : 'champagne';
  const items = value.items ?? [];
  if (!Array.isArray(items) || items.length > 200) throw new Error('单个奖项最多 200 项。');
  return {
    id: itemId(value.id, '奖项编号'),
    name: text(value.name ?? '', 24, true).trim(),
    style,
    items: items.map(awardItemRecord),
  };
}

export function defaultAwards() {
  return {
    title: '获奖名单',
    activeTierId: '',
    tiers: [
      { id: 'tier-first', name: '一等奖', style: 'gold', items: [] },
      { id: 'tier-second', name: '二等奖', style: 'silver', items: [] },
      { id: 'tier-third', name: '三等奖', style: 'bronze', items: [] },
    ],
    pool: [],
  };
}

export function defaultScoreboardManagement() {
  return {
    entries: [],
    selectedId: null,
    awards: defaultAwards(),
  };
}

export function validateAwards(raw) {
  if (raw === undefined || raw === null) return defaultAwards();
  fields(raw, ['title', 'activeTierId', 'tiers', 'pool']);
  const title = raw.title === undefined || raw.title === null ? '获奖名单' : text(raw.title, 40).trim();
  const tiersRaw = raw.tiers ?? defaultAwards().tiers;
  if (!Array.isArray(tiersRaw) || tiersRaw.length > 20) throw new Error('奖项分组最多 20 个。');
  const tiers = tiersRaw.map(awardTierRecord);
  if (new Set(tiers.map(({ id }) => id)).size !== tiers.length) throw new Error('奖项分组编号重复。');

  const poolRaw = raw.pool ?? [];
  if (!Array.isArray(poolRaw) || poolRaw.length > 300) throw new Error('待分配候选池最多 300 项。');
  const pool = poolRaw.map(awardItemRecord);

  const allIds = new Set();
  for (const item of pool) {
    if (allIds.has(item.id)) throw new Error('奖项卡片编号重复。');
    allIds.add(item.id);
  }
  for (const tier of tiers) {
    for (const item of tier.items) {
      if (allIds.has(item.id)) throw new Error('奖项卡片编号重复。');
      allIds.add(item.id);
    }
  }
  if (allIds.size > 300) throw new Error('奖项名单总计最多 300 项。');

  const activeTierId = typeof raw.activeTierId === 'string' ? raw.activeTierId.trim() : '';
  const cleanActive = activeTierId && tiers.some(({ id }) => id === activeTierId) ? activeTierId : '';
  const result = { title, activeTierId: cleanActive, tiers, pool };
  if (Buffer.byteLength(JSON.stringify(result)) > 120 * 1024) throw new Error('获奖名单超过 120 KiB。');
  return result;
}

export function validateScoreboardManagement(module) {
  const entries = module.entries ?? [];
  if (!Array.isArray(entries) || entries.length > 200) throw new Error('评分名单最多 200 项。');
  const clean = entries.map(scoreRecord);
  if (new Set(clean.map(({ id }) => id)).size !== clean.length) throw new Error('评分选手编号重复。');
  const selectedId = module.selectedId ?? null;
  if (selectedId !== null && !clean.some(({ id }) => id === selectedId)) throw new Error('当前评分选手不存在。');
  if (Buffer.byteLength(JSON.stringify(clean)) > 80 * 1024) throw new Error('评分名单超过 80 KiB。');
  const awards = validateAwards(module.awards);
  return { entries: clean, selectedId, awards };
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

const clipText = (value, max) => [...String(value ?? '')].slice(0, max).join('');

function splitPerformer(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return { name: '', subtitle: '' };
  const match = /^((?:高|初)[一二三]\s*[（(]?\d+[）)]?\s*班)\s+(.+)$/u.exec(value);
  if (match) return { subtitle: match[1].trim(), name: match[2].trim() };
  return { name: value, subtitle: '' };
}

function makeUniqueId(prefix, existingSet) {
  for (let i = 0; i < 20; i += 1) {
    const id = `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`.slice(0, 64);
    if (!existingSet.has(id)) {
      existingSet.add(id);
      return id;
    }
  }
  throw new Error('生成唯一编号失败。');
}

function collectAwardIds(awards) {
  const set = new Set();
  for (const item of awards.pool) set.add(item.id);
  for (const tier of awards.tiers) {
    for (const item of tier.items) set.add(item.id);
  }
  return set;
}

function takeAwardItem(awards, targetId) {
  const poolIndex = awards.pool.findIndex(({ id }) => id === targetId);
  if (poolIndex >= 0) return awards.pool.splice(poolIndex, 1)[0];
  for (const tier of awards.tiers) {
    const idx = tier.items.findIndex(({ id }) => id === targetId);
    if (idx >= 0) return tier.items.splice(idx, 1)[0];
  }
  return null;
}

function inferStyleFromName(name) {
  if (/一等|特等|冠军/u.test(name)) return 'gold';
  if (/二等|亚军/u.test(name)) return 'silver';
  if (/三等|季军/u.test(name)) return 'bronze';
  return 'champagne';
}

export function applyScoreboardManagement(module, payload, { programItems = [] } = {}) {
  fields(payload, [
    'action', 'item', 'id', 'score', 'mode', 'viewMode', 'visible', 'replace',
    'items', 'tierId', 'itemId', 'toTierId', 'toIndex', 'name', 'style', 'direction',
    'title', 'activeTierId',
  ]);
  const next = structuredClone(module);
  delete next.mode;
  delete next.awardFilter;
  next.entries ??= [];
  next.awards = validateAwards(next.awards);

  // ─────────────── 一、实时打分榜指令（纯分数，不碰奖项） ───────────────
  if (payload.action === 'save') {
    fields(payload, ['action', 'item']);
    const item = scoreRecord(payload.item);
    const index = next.entries.findIndex(({ id }) => id === item.id);
    if (index < 0) next.entries.push(item);
    else next.entries[index] = { ...next.entries[index], ...item };
    if (next.selectedId === null) next.selectedId = item.id;
  } else if (payload.action === 'set-score') {
    fields(payload, ['action', 'id', 'score']);
    const target = next.entries.find(({ id }) => id === itemId(payload.id, '选手编号'));
    if (!target) throw new Error('选手不存在，请刷新列表。');
    target.score = parseScore(payload.score);
  } else if (payload.action === 'delete') {
    fields(payload, ['action', 'id']);
    const index = next.entries.findIndex(({ id }) => id === itemId(payload.id, '选手编号'));
    if (index < 0) throw new Error('选手已不存在，请刷新列表。');
    next.entries.splice(index, 1);
    if (next.selectedId === payload.id) {
      next.selectedId = next.entries[index]?.id ?? next.entries.at(-1)?.id ?? null;
    }
  } else if (payload.action === 'select') {
    fields(payload, ['action', 'id', 'mode', 'viewMode', 'visible']);
    if (payload.id !== undefined) {
      next.selectedId = payload.id === null ? null : itemId(payload.id, '选手编号');
    }
    const targetMode = payload.viewMode ?? payload.mode;
    if (targetMode !== undefined) {
      if (!VIEW_MODES.includes(targetMode)) throw new Error('评分卡模式无效。');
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
      if (!performer && /互动|游戏|开场|闭幕/u.test(item.type || title)) continue;
      const { name, subtitle } = splitPerformer(performer);
      const displayName = clipText(name || title, 80);
      const song = name ? clipText(title, 80) : '';
      const key = `${displayName}\u0000${song}`;
      if (existingKeys.has(key)) continue;
      existingKeys.add(key);
      seq += 1;
      let candidateId = `score-${item.id}`.slice(0, 64);
      if (base.some(({ id }) => id === candidateId)) candidateId = `score-${seq}-${Date.now().toString(36)}`.slice(0, 64);
      base.push({ id: candidateId, name: displayName, subtitle: clipText(subtitle, 120), song, score: null, note: '' });
      if (base.length >= 200) break;
    }
    next.entries = base;
    if (next.selectedId && !base.some(({ id }) => id === next.selectedId)) next.selectedId = base[0]?.id ?? null;
    else if (!next.selectedId && base.length) next.selectedId = base[0].id;

  // ─────────────── 二、获奖名单独立拖拽看板指令（纯奖项，不碰分数） ───────────────
  } else if (payload.action === 'awards-add-items') {
    fields(payload, ['action', 'items', 'tierId']);
    if (!Array.isArray(payload.items) || !payload.items.length || payload.items.length > 100) {
      throw new Error('一次可添加 1–100 个获奖候选卡片。');
    }
    let targetList = next.awards.pool;
    if (payload.tierId) {
      const tier = next.awards.tiers.find(({ id }) => id === itemId(payload.tierId, '奖项编号'));
      if (!tier) throw new Error('目标奖项不存在。');
      targetList = tier.items;
    }
    const existingIds = collectAwardIds(next.awards);
    const existingKeys = new Set();
    for (const entry of next.awards.pool) existingKeys.add(`${entry.name}\u0000${entry.meta}`);
    for (const tier of next.awards.tiers) {
      for (const entry of tier.items) existingKeys.add(`${entry.name}\u0000${entry.meta}`);
    }
    for (const raw of payload.items) {
      if (!raw || typeof raw !== 'object') continue;
      const name = text(String(raw.name ?? '').trim(), 80, false).trim();
      if (!name) continue;
      const meta = text(String(raw.meta ?? '').trim(), 120, false).trim();
      const key = `${name}\u0000${meta}`;
      if (existingKeys.has(key)) continue;
      if (existingIds.size >= 300) break;
      existingKeys.add(key);
      const id = makeUniqueId('aw', existingIds);
      targetList.push({ id, name, meta });
    }
  } else if (payload.action === 'awards-import-programs') {
    fields(payload, ['action']);
    const existingIds = collectAwardIds(next.awards);
    const existingKeys = new Set();
    for (const entry of next.awards.pool) existingKeys.add(`${entry.name}\u0000${entry.meta}`);
    for (const tier of next.awards.tiers) {
      for (const entry of tier.items) existingKeys.add(`${entry.name}\u0000${entry.meta}`);
    }
    for (const item of programItems) {
      const performer = String(item.performer ?? '').trim();
      const title = String(item.title ?? '').trim();
      if (!performer && !title) continue;
      if (!performer && /互动|游戏|开场|闭幕/u.test(item.type || title)) continue;
      const { name, subtitle } = splitPerformer(performer);
      const displayName = clipText(subtitle ? `${subtitle} ${name}` : (name || title), 80);
      const meta = clipText(name && title ? `《${title}》` : '', 120);
      const key = `${displayName}\u0000${meta}`;
      if (existingKeys.has(key)) continue;
      if (existingIds.size >= 300) break;
      existingKeys.add(key);
      next.awards.pool.push({ id: makeUniqueId('aw', existingIds), name: displayName, meta });
    }
  } else if (payload.action === 'awards-move-item') {
    fields(payload, ['action', 'itemId', 'toTierId', 'toIndex']);
    const movingId = itemId(payload.itemId, '卡片编号');
    const moving = takeAwardItem(next.awards, movingId);
    if (!moving) throw new Error('卡片不存在，请刷新。');
    let destList = next.awards.pool;
    if (payload.toTierId !== null && payload.toTierId !== undefined && payload.toTierId !== '') {
      const tier = next.awards.tiers.find(({ id }) => id === itemId(payload.toTierId, '目标奖项编号'));
      if (!tier) throw new Error('目标奖项不存在。');
      destList = tier.items;
    }
    if (typeof payload.toIndex === 'number' && Number.isInteger(payload.toIndex)) {
      const clamped = Math.max(0, Math.min(destList.length, payload.toIndex));
      destList.splice(clamped, 0, moving);
    } else {
      destList.push(moving);
    }
  } else if (payload.action === 'awards-remove-item') {
    fields(payload, ['action', 'itemId']);
    const removed = takeAwardItem(next.awards, itemId(payload.itemId, '卡片编号'));
    if (!removed) throw new Error('卡片已不存在。');
  } else if (payload.action === 'awards-clear-pool') {
    fields(payload, ['action']);
    next.awards.pool = [];
  } else if (payload.action === 'awards-reset-assignments') {
    fields(payload, ['action']);
    for (const tier of next.awards.tiers) {
      next.awards.pool.push(...tier.items);
      tier.items = [];
    }
  } else if (payload.action === 'awards-add-tier') {
    fields(payload, ['action', 'name', 'style']);
    if (next.awards.tiers.length >= 20) throw new Error('奖项分组最多 20 个。');
    const name = text(String(payload.name ?? '').trim(), 24, true).trim();
    const style = TIER_STYLES.includes(payload.style) ? payload.style : inferStyleFromName(name);
    const tierIds = new Set(next.awards.tiers.map(({ id }) => id));
    const id = makeUniqueId('tier', tierIds);
    next.awards.tiers.push({ id, name, style, items: [] });
  } else if (payload.action === 'awards-update-tier') {
    fields(payload, ['action', 'tierId', 'name', 'style']);
    const tier = next.awards.tiers.find(({ id }) => id === itemId(payload.tierId, '奖项编号'));
    if (!tier) throw new Error('奖项分组不存在。');
    if (payload.name !== undefined) tier.name = text(String(payload.name).trim(), 24, true).trim();
    if (payload.style !== undefined) {
      if (!TIER_STYLES.includes(payload.style)) throw new Error('奖项配色无效。');
      tier.style = payload.style;
    }
  } else if (payload.action === 'awards-move-tier') {
    fields(payload, ['action', 'tierId', 'direction']);
    const idx = next.awards.tiers.findIndex(({ id }) => id === itemId(payload.tierId, '奖项编号'));
    if (idx < 0) throw new Error('奖项分组不存在。');
    const dir = payload.direction === -1 ? -1 : payload.direction === 1 ? 1 : 0;
    const targetIdx = idx + dir;
    if (dir !== 0 && targetIdx >= 0 && targetIdx < next.awards.tiers.length) {
      const [moved] = next.awards.tiers.splice(idx, 1);
      next.awards.tiers.splice(targetIdx, 0, moved);
    }
  } else if (payload.action === 'awards-delete-tier') {
    fields(payload, ['action', 'tierId']);
    const idx = next.awards.tiers.findIndex(({ id }) => id === itemId(payload.tierId, '奖项编号'));
    if (idx < 0) throw new Error('奖项分组已不存在。');
    const [removed] = next.awards.tiers.splice(idx, 1);
    // 删除奖项分组时，已拖入的班级/选手自动退回待分配池不丢数据
    if (removed.items.length) next.awards.pool.push(...removed.items);
    if (next.awards.activeTierId === removed.id) next.awards.activeTierId = '';
  } else if (payload.action === 'awards-set-meta') {
    fields(payload, ['action', 'title', 'activeTierId', 'viewMode', 'visible']);
    if (payload.title !== undefined) {
      next.awards.title = text(String(payload.title).trim(), 40).trim() || '获奖名单';
    }
    if (payload.activeTierId !== undefined) {
      const tid = String(payload.activeTierId ?? '').trim();
      if (tid && !next.awards.tiers.some(({ id }) => id === tid)) throw new Error('目标奖项不存在。');
      next.awards.activeTierId = tid;
    }
    if (payload.viewMode !== undefined) {
      if (!VIEW_MODES.includes(payload.viewMode)) throw new Error('评分卡模式无效。');
      next.viewMode = payload.viewMode;
    }
    if (payload.visible !== undefined) {
      if (typeof payload.visible !== 'boolean') throw new Error('显示状态必须是布尔值。');
      next.visible = payload.visible;
    }
  } else {
    throw new Error('评分管理操作无效。');
  }

  Object.assign(next, validateScoreboardManagement(next));
  return next;
}
