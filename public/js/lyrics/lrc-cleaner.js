/**
 * LRC 智能清洗与增强组装引擎（前后端零依赖共用）。
 * - 统一处理标准 LRC、逐字增强 LRC（<mm:ss.xxx>）、独立译文轨（tlyric）与音译/注音轨（rlyric）；
 * - 支持可勾选的智能清洗：删粤语注音/罗马音、删英文翻译（含纯英文原唱智能保护）、删词曲制作信息；
 * - 输出严格符合 public/js/lyrics/lyrics-model.js 校验约束（时间戳单调、字时间不越界、双语精确同时间戳配对）。
 */

const HAN = /\p{Script=Han}/u;
const KANA_OR_HANGUL = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const LATIN_WORD = /[a-zA-Z]{2,}/;
const CTRL_CHARS = /[\u0000-\u001F\u007F]/gu;
const LINE_STAMP = /^\[(\d{1,4}):([0-5]\d)(?:[.:](\d{1,3}))?\]/;
const WORD_STAMP = /<(\d{1,4}):([0-5]\d)(?:[.:](\d{1,3}))?>/g;
const METADATA_LINE = /^\[(ar|al|ti|by|re|ve|offset|length):([^\]]*)\]$/i;

const CREDIT_PREFIX = /^(?:(?:作[词曲]|词|曲|词曲|填词|谱曲|编曲|原唱|演唱|翻唱|歌手|主唱|合唱|制作人?|制作行政|总制作|联合制作|监制|总策划|策划|出品人?|出品|发行|统筹|企划|宣传|混音师?|混音|录音师?|录音|录音棚|录音室|混音室|混音棚|母带处理|母带工程师|母带|和声编写|和声|伴唱|合音|吉他|木吉他|电吉他|贝斯|鼓|键盘|钢琴|弦乐|提琴|萨克斯|二胡|笛子|古筝|配唱|音频编辑|人声编辑|鸣谢|版权|词曲版权|录音版权|出版|Rap词?|OP|SP|Original\s+Publisher|Sub-?Publisher|Copyright|Artist|Singer|Song|Album|Title|Lyrics?(?:\s+by)?|Music(?:\s+by)?|Composed?(?:\s+by)?|Arrang(?:ed|er|ement)(?:\s+by)?|Produc(?:ed|er)(?:\s+by)?|Mix(?:ed|ing)(?:\s+by)?|Master(?:ed|ing)(?:\s+by)?|Vocals?|Guitar|Bass|Drums?)\s*[:：/\-—]|(?:歌曲名|歌手名|专辑名|词曲|作词|作曲|编曲)\s+\S|ISRC\b)/iu;
const VOCAL_ADLIB = /^(?:oh|ooh|ah|aah|eh|uh|yeah|yea|ya|hey|yo|la|na|da|ba|ha|hm|hmm|mm|woah|whoa|wo|wow|ayy|ay)(?:[\s,!?~….\-]+(?:oh|ooh|ah|aah|eh|uh|yeah|yea|ya|hey|yo|la|na|da|ba|ha|hm|hmm|mm|woah|whoa|wo|wow|ayy|ay))*[\s!?~….\-]*$/i;
const INSTRUMENTAL_NOTICE = /^(?:纯音乐[，,、\s]*(?:请欣赏|敬请欣赏)?|此歌曲为没有填词的纯音乐[，,、\s]*(?:请您?欣赏)?|该歌曲为没有填词的纯音乐|暂无歌词|Instrumental|Pure\s+Music)$/iu;

const JYUTPING_TONE_WORD = /^[a-z]{1,6}[1-6]$/i;
const ENGLISH_COMMON = new Set([
  'the', 'and', 'you', 'your', 'that', 'this', 'with', 'for', 'are', 'was', 'were',
  'have', 'has', 'had', 'from', 'love', 'heart', 'when', 'what', 'where', 'why', 'who',
  'never', 'always', 'because', 'would', 'could', 'should', 'into', 'about', 'every',
  'night', 'light', 'dream', 'world', 'time', 'life', 'feel', 'know', 'want', 'need',
  'come', 'away', 'back', 'here', 'there', 'just', 'like', 'will', 'been', 'they',
  'them', 'their', 'she', 'her', 'his', 'him', 'our', 'out', 'all', 'one', 'two',
  'see', 'say', 'let', 'can', 'not', 'but', 'don\'t', 'won\'t', 'can\'t', 'i\'m',
  'you\'re', 'it\'s', 'we\'re', 'that\'s', 'let\'s', 'baby', 'yeah', 'oh', 'my', 'me',
  'we', 'us', 'be', 'do', 'so', 'if', 'in', 'on', 'at', 'to', 'of', 'is', 'it', 'as',
  'by', 'up', 'down', 'over', 'under', 'only', 'still', 'again', 'forever', 'together',
  'tonight', 'tomorrow', 'yesterday', 'remember', 'forget', 'hold', 'stay', 'leave',
  'cry', 'smile', 'eyes', 'hand', 'hands', 'mind', 'soul', 'sky', 'star', 'stars',
  'rain', 'wind', 'fire', 'sun', 'moon', 'day', 'days', 'way', 'home', 'alone', 'free',
]);
const CANTONESE_SYLLABLE = /^(?:ng|gw|kw|b|p|m|f|d|t|n|l|g|k|h|w|z|c|s|j)?(?:aa|aai|aau|aam|aan|aang|aap|aat|aak|ai|au|am|an|ang|ap|at|ak|e|ei|eu|em|eng|ep|ek|i|iu|im|in|ing|ip|it|ik|o|oi|ou|on|ong|ot|ok|oe|oeng|oek|eoi|eon|eot|u|ui|un|ung|ut|uk|yu|yun|yut|m|ng)$/i;

export const DEFAULT_CLEAN_OPTIONS = Object.freeze({
  includeWord: true,
  includeTranslation: false,
  stripCantonesePhonetic: false,
  stripEnglishTranslation: false,
  stripCredits: false,
});

export function formatStamp(ms, bracket = '[]') {
  const safe = Math.max(0, Math.round(Number(ms) || 0));
  const minutes = Math.floor(safe / 60_000);
  const seconds = Math.floor((safe % 60_000) / 1000);
  const millis = safe % 1000;
  const core = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
  return bracket === '<>' ? `<${core}>` : `[${core}]`;
}

function toMs(min, sec, frac = '') {
  return Number(min) * 60_000 + Number(sec) * 1000 + Number(String(frac).padEnd(3, '0'));
}

function stripWordTags(body) {
  return body.replace(WORD_STAMP, '');
}

function normalizeControl(str) {
  return String(str ?? '').replace(CTRL_CHARS, '').trim();
}

/**
 * 解析一段原始 LRC 文本（支持每行多个时间标签与 <mm:ss.xxx> 逐字标签）。
 */
export function parseRawLrcRows(source) {
  if (!source || typeof source !== 'string') return { rows: [], offset: 0, lengthMs: null };
  const rows = [];
  let offset = 0;
  let lengthMs = null;

  for (const rawLine of source.replace(/^\uFEFF/, '').split(/\r\n?|\n/u)) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const meta = METADATA_LINE.exec(trimmed);
    if (meta) {
      const kind = meta[1].toLowerCase();
      const val = meta[2].trim();
      if (kind === 'offset' && /^[+-]?\d+$/.test(val)) offset = Number(val);
      if (kind === 'length') {
        const m = /^(\d{1,4}):([0-5]\d)(?:[.:](\d{1,3}))?$/.exec(val);
        if (m) lengthMs = toMs(m[1], m[2], m[3] || '');
      }
      continue;
    }

    let rest = trimmed;
    const starts = [];
    let m;
    while ((m = LINE_STAMP.exec(rest))) {
      starts.push(toMs(m[1], m[2], m[3] || ''));
      rest = rest.slice(m[0].length);
    }
    if (!starts.length) continue;
    const body = normalizeControl(rest);
    const plain = normalizeControl(stripWordTags(body));
    if (!plain) continue;

    const firstStart = starts[0];
    for (const startMs of starts) {
      const delta = startMs - firstStart;
      let shiftedBody = body;
      if (delta !== 0 && WORD_STAMP.test(body)) {
        shiftedBody = body.replace(WORD_STAMP, (_all, min, sec, frac = '') =>
          formatStamp(Math.max(startMs, toMs(min, sec, frac) + delta), '<>'));
      }
      WORD_STAMP.lastIndex = 0;
      rows.push({
        startMs,
        body: shiftedBody,
        plain,
        hasWordTags: WORD_STAMP.test(shiftedBody),
      });
      WORD_STAMP.lastIndex = 0;
    }
  }
  return { rows, offset, lengthMs };
}

export function isCreditText(text, { title = '', artist = '' } = {}) {
  const clean = normalizeControl(text);
  if (!clean) return false;
  if (CREDIT_PREFIX.test(clean) || INSTRUMENTAL_NOTICE.test(clean)) return true;
  if (title && artist) {
    const norm = (s) => s.normalize('NFKC').trim().toLowerCase();
    const pair = norm(clean);
    const t = norm(title);
    const a = norm(artist);
    if (t && a && (pair === `${t} - ${a}` || pair === `${t}-${a}` || pair === `${a} - ${t}`)) return true;
  }
  return false;
}

export function isCantoneseOrRomanLine(text, { adjacentToHan = false } = {}) {
  const clean = normalizeControl(text);
  if (!clean || HAN.test(clean) || KANA_OR_HANGUL.test(clean)) return false;
  if (!/[a-z]/i.test(clean)) return false;

  const tokens = clean
    .replace(/[.,!?;:'"()[\]{}，。！？、·/\\~—–-]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!tokens.length) return false;

  // 1. 带 1-6 声调数字的粤拼 / 拼音串（如 "hoi2 fut3 tin1 hung1"、"ngo5 oi3 nei5"）
  const toneHits = tokens.filter((tok) => JYUTPING_TONE_WORD.test(tok)).length;
  if (toneHits >= 2 || (toneHits >= 1 && toneHits / tokens.length >= 0.5)) return true;

  // 2. 连字符切分的音译行（如 "hoi-sam-dik"、"sa-rang-hae-yo"）
  if (/\b[a-z]{1,4}(?:-[a-z]{1,4}){2,}\b/i.test(clean) && tokens.every((tok) => !ENGLISH_COMMON.has(tok.toLowerCase()))) {
    return true;
  }

  // 3. 紧邻汉字行的无数字粤拼/罗马音注音行
  if (adjacentToHan) {
    const lowerTokens = tokens.map((t) => t.toLowerCase());
    const engHits = lowerTokens.filter((t) => ENGLISH_COMMON.has(t)).length;
    if (engHits >= 2 || (tokens.length >= 3 && engHits / tokens.length >= 0.3)) return false;
    const cantoneseHits = lowerTokens.filter((t) => CANTONESE_SYLLABLE.test(t)).length;
    if (tokens.length >= 2 && cantoneseHits / tokens.length >= 0.72) return true;
  }
  return false;
}

/**
 * 清理行内括号粤拼注音（如 "海阔天空 (hoi2 fut3 tin1 hung1)" / "喜欢你（粤拼：hei2 fun1 nei5）"），
 * 若启用 stripEnglishTranslation 且该行含汉字，也清理末尾长英文括号译注（保留 (Live)/(Chorus)/(Rap) 等短标签）。
 */
export function cleanInlineAnnotations(
  body,
  { stripCantonesePhonetic = true, stripEnglishTranslation = false, onRemoved = null, shouldRemove = null } = {},
) {
  const plain = stripWordTags(body);
  if (!HAN.test(plain)) return body;

  const removeFrag = (reason, rawFrag) => {
    const frag = rawFrag.trim();
    if (typeof shouldRemove === 'function') return Boolean(shouldRemove(reason, frag));
    onRemoved?.(reason, frag);
    return true;
  };

  let next = body;
  const bracketRe = /\s*([(\[（【])([^)\]）】]{2,80})([)\]）】])/gu;
  next = next.replace(bracketRe, (full, _open, inner) => {
    const innerPlain = normalizeControl(stripWordTags(inner));
    if (!innerPlain || HAN.test(innerPlain)) {
      if (stripCantonesePhonetic && /^(?:粤拼|注音|拼音|罗马音|读音)\s*[:：]/u.test(innerPlain)) {
        return removeFrag('phonetic', full) ? '' : full;
      }
      return full;
    }
    if (stripCantonesePhonetic && isCantoneseOrRomanLine(innerPlain, { adjacentToHan: true })) {
      return removeFrag('phonetic', full) ? '' : full;
    }
    if (stripEnglishTranslation && LATIN_WORD.test(innerPlain)) {
      const words = innerPlain.split(/\s+/).filter((w) => /[a-z]/i.test(w));
      // 至少 2 个英文单词且非演出标记才视为括注英译，避免误删 (Live) / (Solo) / (Chorus)
      if (words.length >= 2 && !/^(?:live|ver|version|remix|acoustic|chorus|solo|rap|feat\.?|ft\.?)\b/i.test(innerPlain)) {
        return removeFrag('english', full) ? '' : full;
      }
    }
    return full;
  });
  return next.trim();
}

export function isEnglishLine(text, { strictStandalone = false } = {}) {
  const clean = normalizeControl(text);
  if (!clean || HAN.test(clean) || KANA_OR_HANGUL.test(clean)) return false;
  if (VOCAL_ADLIB.test(clean)) return false;
  if (!LATIN_WORD.test(clean)) return false;
  if (strictStandalone) {
    const words = clean.split(/\s+/).filter((w) => /[a-z]/i.test(w));
    const letters = (clean.match(/[a-z]/gi) || []).length;
    if (words.length < 3 && letters < 12) return false;
  }
  return true;
}

function countHanChars(text) {
  return (String(text ?? '').match(/\p{Script=Han}/gu) || []).length;
}

/**
 * 探测整首歌是否具备明确的双语英译上下文（独立英文 tlyric 轨，或主 LRC 内含同时间戳中英配对行）。
 */
function detectBilingualEnglishContext(sortedBase, transRows, { isHanPrimarySong, title, artist }) {
  if (!isHanPrimarySong) return false;
  if (transRows.some((trow) => !isCreditText(trow.plain, { title, artist }) && isEnglishLine(trow.plain))) {
    return true;
  }
  for (let i = 1; i < sortedBase.length; i += 1) {
    const row = sortedBase[i];
    const prev = sortedBase[i - 1];
    if (row.startMs === prev.startMs && HAN.test(prev.plain) && !isCreditText(row.plain, { title, artist }) && isEnglishLine(row.plain)) {
      return true;
    }
  }
  return false;
}

/**
 * 判断主 LRC 中一条独立时间戳的纯英文行究竟是「错位英文翻译行」还是「中文歌原唱英文副歌/Rap」：
 * - 必须是中文主唱歌曲且非版权/制作信息行；
 * - 前一句必须为非制作信息的中文句（至少 4 个汉字），排除连续多句英文 Rap（如《绿光》）；
 * - 若后一句也是非制作信息的独立纯英文行，说明属于英文段落，予以保护；
 * - 时间间隔须紧贴前一句中文（通常 <= 1200ms；若整首歌已含明确英文译文上下文，放宽至 <= 2200ms）。
 */
function isStandaloneEnglishTranslation(sortedBase, index, { isHanPrimarySong, hasBilingualEnglishContext, title, artist }) {
  if (!isHanPrimarySong) return false;
  const row = sortedBase[index];
  if (!row || isCreditText(row.plain, { title, artist })) return false;
  if (!isEnglishLine(row.plain, { strictStandalone: true })) return false;

  const prev = sortedBase[index - 1];
  if (!prev || isCreditText(prev.plain, { title, artist }) || countHanChars(prev.plain) < 4) return false;

  const next = sortedBase[index + 1];
  if (next && next.startMs !== row.startMs && !isCreditText(next.plain, { title, artist }) && isEnglishLine(next.plain)) {
    return false;
  }

  const delta = row.startMs - prev.startMs;
  if (delta < 0) return false;
  if (delta <= 1200) return true;
  if (hasBilingualEnglishContext && delta <= 2200) return true;
  return false;
}

/**
 * 对逐字行做严格时间边界钳制，确保满足 lyrics-model.js:
 * - 字时间 >= 行起点
 * - 字时间单调递增
 * - 字时间 < 下一行起点（避免报错「字时间延伸到下一行」）
 */
function clampWordTags(body, startMs, nextStartMs) {
  if (!WORD_STAMP.test(body)) return body;
  WORD_STAMP.lastIndex = 0;
  const upper = Number.isFinite(nextStartMs) ? Math.max(startMs, nextStartMs - 1) : Number.POSITIVE_INFINITY;
  let last = startMs;
  const clamped = body.replace(WORD_STAMP, (_full, min, sec, frac = '') => {
    const raw = toMs(min, sec, frac);
    const val = Math.min(upper, Math.max(last, raw));
    last = val;
    return formatStamp(val, '<>');
  });
  WORD_STAMP.lastIndex = 0;
  // 若下一行起点与本行太近导致所有字都挤到同一点，直接退化为纯行文本避免校验失败
  if (Number.isFinite(nextStartMs) && nextStartMs <= startMs + 1) {
    return normalizeControl(stripWordTags(clamped));
  }
  return clamped;
}

/**
 * 综合组装与清洗 LRC：
 * - rawLrc: 标准行歌词文本
 * - wordLrc: 可选逐字增强 LRC 文本（[mm:ss.xxx]<mm:ss.xxx>字）
 * - tlyric: 可选独立译文轨 LRC 文本
 * - rlyric: 可选独立音译/粤语注音轨 LRC 文本
 */
export function composeCleanedLrc({
  rawLrc = '',
  wordLrc = '',
  tlyric = '',
  rlyric = '',
  title = '',
  artist = '',
  durationMs = 0,
  options = {},
  restoredKeys = [],
} = {}) {
  const opts = { ...DEFAULT_CLEAN_OPTIONS, ...options };
  const restoredSet = restoredKeys instanceof Set
    ? restoredKeys
    : new Set(Array.isArray(restoredKeys) ? restoredKeys : []);
  const useWord = Boolean(opts.includeWord && wordLrc && wordLrc.trim());
  const baseParsed = parseRawLrcRows(useWord ? wordLrc : rawLrc);
  const transParsed = parseRawLrcRows(tlyric);
  const romanParsed = parseRawLrcRows(rlyric);

  const removed = {
    total: 0,
    phonetic: 0,
    english: 0,
    translation: 0,
    credits: 0,
    restored: 0,
  };
  const removedItems = [];
  const keyCounts = new Map();
  const considerRemoval = (reason, startMs, text, scope = 'line', { restorable = true } = {}) => {
    const kind = reason || 'other';
    const cleanText = normalizeControl(text);
    const baseKey = `${kind}|${scope}|${startMs}|${cleanText}`;
    const occ = keyCounts.get(baseKey) || 0;
    keyCounts.set(baseKey, occ + 1);
    const key = occ ? `${baseKey}#${occ}` : baseKey;

    if (restorable && cleanText && restoredSet.has(key)) {
      removed.restored += 1;
      removedItems.push({
        key,
        startMs,
        timeText: formatStamp(startMs).slice(1, -1),
        text: cleanText,
        reason: kind,
        scope,
        restored: true,
        restorable: true,
      });
      return false;
    }

    if (kind && Object.hasOwn(removed, kind)) removed[kind] += 1;
    removed.total += 1;
    if (cleanText) {
      removedItems.push({
        key,
        startMs,
        timeText: formatStamp(startMs).slice(1, -1),
        text: cleanText,
        reason: kind,
        scope,
        restored: false,
        restorable,
      });
    }
    return true;
  };

  // 如果独立 rlyric 存在且开启删粤语注音/罗马音，支持按单句还原
  const keptRomanRows = [];
  if (opts.stripCantonesePhonetic && romanParsed.rows.length) {
    for (const rrow of romanParsed.rows) {
      if (!considerRemoval('phonetic', rrow.startMs, rrow.plain, 'rlyric')) {
        keptRomanRows.push(rrow);
      }
    }
  } else if (!opts.stripCantonesePhonetic && romanParsed.rows.length) {
    keptRomanRows.push(...romanParsed.rows);
  }

  // 统计主歌词中的汉字占比，判断是否为中文/粤语主唱歌曲（纯英文原唱歌曲受保护，不会误删英文主句）
  const nonCreditRows = baseParsed.rows.filter((row) => !isCreditText(row.plain, { title, artist }));
  const hanCount = nonCreditRows.filter((row) => HAN.test(row.plain)).length;
  const hanRatio = nonCreditRows.length ? hanCount / nonCreditRows.length : 0;
  const isHanPrimarySong = hanRatio >= 0.35;

  // 第一步：先按时间戳分组，识别主 LRC 中自带的同时间戳双语/注音行
  const sortedBase = [...baseParsed.rows].sort((a, b) => a.startMs - b.startMs);
  const hasBilingualEnglishContext = detectBilingualEnglishContext(sortedBase, transParsed.rows, {
    isHanPrimarySong,
    title,
    artist,
  });
  const keptPrimary = [];
  const inlineTranslations = new Map(); // startMs -> plain text
  const inlinePhonetics = new Map(); // startMs -> plain text

  for (let i = 0; i < sortedBase.length; i += 1) {
    const row = sortedBase[i];
    const prev = sortedBase[i - 1];
    const next = sortedBase[i + 1];
    const sameStampAsPrev = Boolean(prev && prev.startMs === row.startMs);
    const adjacentToHan = Boolean(
      (prev && HAN.test(prev.plain) && Math.abs(row.startMs - prev.startMs) <= 800) ||
      (next && HAN.test(next.plain) && Math.abs(next.startMs - row.startMs) <= 800),
    );
    const creditRow = isCreditText(row.plain, { title, artist });

    if (creditRow) {
      if (opts.stripCredits && considerRemoval('credits', row.startMs, row.plain, 'line')) continue;
      // 未勾选「删词曲制作信息」或已手动还原的版权/制作行（含 OP / SP / ISRC 等），绝不交由注音或英译规则误删
      if (sameStampAsPrev && keptPrimary.length && keptPrimary.at(-1).startMs === row.startMs) {
        considerRemoval('duplicate', row.startMs, row.plain, 'line', { restorable: false });
        continue;
      }
      keptPrimary.push({
        startMs: row.startMs,
        body: useWord ? row.body : row.plain,
        plain: row.plain,
        hasWordTags: useWord && WORD_STAMP.test(row.body),
      });
      WORD_STAMP.lastIndex = 0;
      continue;
    }

    let restoredPrimaryPhonetic = false;
    if (opts.stripCantonesePhonetic && isCantoneseOrRomanLine(row.plain, { adjacentToHan })) {
      if (considerRemoval('phonetic', row.startMs, row.plain, 'line')) continue;
      restoredPrimaryPhonetic = true;
    }

    // 处理主 LRC 内部自带的同时间戳第二行（常见于酷我/手动合并双语 LRC）
    if (sameStampAsPrev && keptPrimary.length && keptPrimary.at(-1).startMs === row.startMs) {
      if (restoredPrimaryPhonetic) {
        if (!inlinePhonetics.has(row.startMs)) {
          inlinePhonetics.set(row.startMs, row.plain);
        }
        continue;
      }
      const prevKept = keptPrimary.at(-1);
      const isOppositeHan = HAN.test(prevKept.plain) !== HAN.test(row.plain);
      if (isOppositeHan) {
        if (!opts.includeTranslation) {
          if (considerRemoval('translation', row.startMs, row.plain, 'line')) continue;
          if (!inlineTranslations.has(row.startMs)) {
            inlineTranslations.set(row.startMs, row.plain);
          }
          continue;
        }
        if (opts.stripEnglishTranslation && isHanPrimarySong && isEnglishLine(row.plain)) {
          if (considerRemoval('english', row.startMs, row.plain, 'line')) continue;
        }
        if (!inlineTranslations.has(row.startMs)) {
          inlineTranslations.set(row.startMs, row.plain);
        }
        continue;
      }
      // 同语种重复时间戳，去重避免 lyrics-model 报时间重复
      considerRemoval('duplicate', row.startMs, row.plain, 'line', { restorable: false });
      continue;
    }

    // 中文/粤语主唱歌曲中紧邻中文行的错位英文翻译行（保护《绿光》等原唱英文副歌/Rap 与短拟声词）
    if (opts.stripEnglishTranslation && isStandaloneEnglishTranslation(sortedBase, i, {
      isHanPrimarySong,
      hasBilingualEnglishContext,
      title,
      artist,
    })) {
      if (considerRemoval('english', row.startMs, row.plain, 'line')) continue;
    }

    const cleanedBody = cleanInlineAnnotations(row.body, {
      stripCantonesePhonetic: opts.stripCantonesePhonetic,
      stripEnglishTranslation: opts.stripEnglishTranslation && isHanPrimarySong,
      shouldRemove: (reason, fragText) => considerRemoval(reason, row.startMs, fragText, 'inline'),
    });
    const cleanedPlain = normalizeControl(stripWordTags(cleanedBody));
    if (!cleanedPlain) {
      considerRemoval('other', row.startMs, row.plain, 'line', { restorable: false });
      continue;
    }

    keptPrimary.push({
      startMs: row.startMs,
      body: useWord ? cleanedBody : cleanedPlain,
      plain: cleanedPlain,
      hasWordTags: useWord && WORD_STAMP.test(cleanedBody),
    });
    WORD_STAMP.lastIndex = 0;
  }

  // 第二步：处理独立译文轨 tlyric 与独立注音/罗马音轨 rlyric（±180ms / ±250ms 容差对齐主歌词）
  const pairedTranslations = new Map(inlineTranslations);
  const pairedPhonetics = new Map(inlinePhonetics);
  if (keptRomanRows.length) {
    for (const rrow of keptRomanRows) {
      let best = null;
      let bestDiff = 251;
      for (const prow of keptPrimary) {
        const diff = Math.abs(prow.startMs - rrow.startMs);
        if (diff < bestDiff) {
          bestDiff = diff;
          best = prow;
        }
      }
      if (best && !pairedPhonetics.has(best.startMs)) {
        pairedPhonetics.set(best.startMs, rrow.plain);
      }
    }
  }
  const pairTranslationRow = (trow) => {
    // 查找最近的主行时间戳（±180ms 容差，与洛雪对齐逻辑一致）
    let best = null;
    let bestDiff = 181;
    for (const prow of keptPrimary) {
      const diff = Math.abs(prow.startMs - trow.startMs);
      if (diff < bestDiff) {
        bestDiff = diff;
        best = prow;
      }
    }
    if (best && !pairedTranslations.has(best.startMs) && HAN.test(best.plain) !== HAN.test(trow.plain)) {
      pairedTranslations.set(best.startMs, trow.plain);
    }
  };
  if (transParsed.rows.length) {
    if (!opts.includeTranslation) {
      for (const trow of transParsed.rows) {
        if (!considerRemoval('translation', trow.startMs, trow.plain, 'tlyric')) {
          pairTranslationRow(trow);
        }
      }
    } else {
      for (const trow of transParsed.rows) {
        if (opts.stripCredits && isCreditText(trow.plain, { title, artist })) {
          if (considerRemoval('credits', trow.startMs, trow.plain, 'tlyric')) continue;
        }
        if (opts.stripCantonesePhonetic && isCantoneseOrRomanLine(trow.plain, { adjacentToHan: true })) {
          if (considerRemoval('phonetic', trow.startMs, trow.plain, 'tlyric')) continue;
        }
        if (opts.stripEnglishTranslation && isHanPrimarySong && isEnglishLine(trow.plain)) {
          if (considerRemoval('english', trow.startMs, trow.plain, 'tlyric')) continue;
        }
        pairTranslationRow(trow);
      }
    }
  }

  // 第三步：输出严格合法的 LRC 文本与预览行数组
  const headerLines = [];
  if (title) headerLines.push(`[ti:${normalizeControl(title)}]`);
  if (artist) headerLines.push(`[ar:${normalizeControl(artist)}]`);
  if (baseParsed.offset) headerLines.push(`[offset:${baseParsed.offset}]`);
  const effectiveEndMs = baseParsed.lengthMs || (durationMs > 0 ? Math.round(durationMs) : null);
  const lastRow = keptPrimary.at(-1);
  let lastStampMs = lastRow?.startMs ?? 0;
  if (useWord && lastRow?.body) {
    WORD_STAMP.lastIndex = 0;
    let m;
    while ((m = WORD_STAMP.exec(lastRow.body)) !== null) {
      lastStampMs = Math.max(lastStampMs, toMs(m[1], m[2], m[3] || ''));
    }
    WORD_STAMP.lastIndex = 0;
  }
  if (effectiveEndMs && effectiveEndMs > lastStampMs - baseParsed.offset && effectiveEndMs <= 24 * 60 * 60 * 1000) {
    headerLines.push(`[length:${formatStamp(effectiveEndMs).slice(1, -1)}]`);
  }

  const outputLines = [...headerLines];
  const previewLines = [];
  for (let i = 0; i < keptPrimary.length; i += 1) {
    const row = keptPrimary[i];
    const nextStart = keptPrimary[i + 1]?.startMs;
    const tag = formatStamp(row.startMs);
    const body = useWord ? clampWordTags(row.body, row.startMs, nextStart) : row.plain;
    outputLines.push(`${tag}${body}`);
    const translation = pairedTranslations.get(row.startMs) || '';
    const phonetic = pairedPhonetics.get(row.startMs) || '';
    if (translation) outputLines.push(`${tag}${translation}`);
    else if (phonetic) outputLines.push(`${tag}${phonetic}`);
    previewLines.push({
      startMs: row.startMs,
      timeText: tag.slice(1, -1),
      text: row.plain,
      translation,
      phonetic,
      hasWordTags: useWord && /<\d{1,4}:[0-5]\d/.test(body),
    });
  }

  return {
    text: outputLines.join('\n'),
    lines: previewLines,
    lineCount: previewLines.length,
    removed,
    removedItems,
    isHanPrimarySong,
    hasWordTiming: Boolean(wordLrc && /<\d{1,4}:[0-5]\d/.test(wordLrc)),
    hasTranslation: Boolean(transParsed.rows.length || inlineTranslations.size),
    hasPhonetic: Boolean(romanParsed.rows.length || removed.phonetic > 0),
  };
}

/**
 * 探测一首歌原始歌词数据中实际包含哪些可切换/可清洗特征，
 * 供前端按真实检测结果动态启用或禁用各个复选框（不改动用户保存的偏好）。
 */
export function detectLyricFeatures({
  rawLrc = '',
  wordLrc = '',
  tlyric = '',
  rlyric = '',
  title = '',
  artist = '',
} = {}) {
  const probeBase = parseRawLrcRows(rawLrc || wordLrc);
  const probeTrans = parseRawLrcRows(tlyric);
  const probeRoma = parseRawLrcRows(rlyric);

  const hasWordTiming = Boolean(wordLrc && /<\d{1,4}:[0-5]\d/.test(wordLrc));

  const nonCreditRows = probeBase.rows.filter((row) => !isCreditText(row.plain, { title, artist }));
  const hanCount = nonCreditRows.filter((row) => HAN.test(row.plain)).length;
  const isHanPrimarySong = nonCreditRows.length > 0 && hanCount / nonCreditRows.length >= 0.35;

  let hasCredits = probeBase.rows.some((row) => isCreditText(row.plain, { title, artist }))
    || probeTrans.rows.some((row) => isCreditText(row.plain, { title, artist }));

  let hasPhonetic = probeRoma.rows.length > 0;
  let hasTranslation = probeTrans.rows.length > 0;
  let hasEnglishTranslation = false;

  const sorted = [...probeBase.rows].sort((a, b) => a.startMs - b.startMs);
  const hasBilingualEnglishContext = detectBilingualEnglishContext(sorted, probeTrans.rows, {
    isHanPrimarySong,
    title,
    artist,
  });
  for (let i = 0; i < sorted.length; i += 1) {
    const row = sorted[i];
    const prev = sorted[i - 1];
    const next = sorted[i + 1];
    const sameStampAsPrev = Boolean(prev && prev.startMs === row.startMs);
    const adjacentToHan = Boolean(
      (prev && HAN.test(prev.plain) && Math.abs(row.startMs - prev.startMs) <= 800) ||
      (next && HAN.test(next.plain) && Math.abs(next.startMs - row.startMs) <= 800),
    );

    if (isCreditText(row.plain, { title, artist })) {
      hasCredits = true;
      continue;
    }

    if (isCantoneseOrRomanLine(row.plain, { adjacentToHan })) {
      hasPhonetic = true;
      continue;
    }

    if (sameStampAsPrev && HAN.test(prev.plain) !== HAN.test(row.plain)) {
      hasTranslation = true;
      if (isHanPrimarySong && isEnglishLine(row.plain)) {
        hasEnglishTranslation = true;
      }
      continue;
    }

    if (isStandaloneEnglishTranslation(sorted, i, {
      isHanPrimarySong,
      hasBilingualEnglishContext,
      title,
      artist,
    })) {
      hasEnglishTranslation = true;
    }

    if (!hasPhonetic && cleanInlineAnnotations(row.plain, { stripCantonesePhonetic: true, stripEnglishTranslation: false }) !== row.plain) {
      hasPhonetic = true;
    }
    if (isHanPrimarySong && !hasEnglishTranslation && cleanInlineAnnotations(row.plain, { stripCantonesePhonetic: false, stripEnglishTranslation: true }) !== row.plain) {
      hasEnglishTranslation = true;
    }
  }

  if (probeTrans.rows.length) {
    for (const trow of probeTrans.rows) {
      if (isCreditText(trow.plain, { title, artist })) continue;
      if (isCantoneseOrRomanLine(trow.plain, { adjacentToHan: true })) hasPhonetic = true;
      if (isHanPrimarySong && isEnglishLine(trow.plain)) hasEnglishTranslation = true;
    }
  }

  return {
    hasWordTiming,
    hasTranslation,
    hasPhonetic,
    hasEnglishTranslation,
    hasCredits,
    isHanPrimarySong,
  };
}
