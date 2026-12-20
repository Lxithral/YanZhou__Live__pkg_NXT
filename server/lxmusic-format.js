import { inflateSync } from 'node:zlib';

const HTML_ENTITY_MAP = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
};

export function decodeHtmlEntities(input) {
  if (!input) return '';
  return String(input)
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/gi, (m) => HTML_ENTITY_MAP[m.toLowerCase()] ?? m)
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : _;
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number.parseInt(dec, 10);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : _;
    });
}

export function formatTimeCore(ms) {
  const safe = Math.max(0, Math.round(Number(ms) || 0));
  const minutes = Math.floor(safe / 60000);
  const seconds = Math.floor((safe % 60000) / 1000);
  const millis = safe % 1000;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

export function formatLrcTime(ms) {
  return `[${formatTimeCore(ms)}]`;
}

export function formatWordTime(ms) {
  return `<${formatTimeCore(ms)}>`;
}

export function parseTimeTagToMs(tag) {
  const m = String(tag || '').trim().match(/^(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?$/);
  if (!m) return null;
  const min = Number.parseInt(m[1], 10);
  const sec = Number.parseInt(m[2], 10);
  let ms = 0;
  if (m[3]) {
    ms = Number.parseInt(m[3].padEnd(3, '0').slice(0, 3), 10);
  }
  return min * 60000 + sec * 1000 + ms;
}

const LINE_STAMP_ALL_RE = /\[(\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?)\]/g;

/**
 * 将标准 LRC 文本规范化为统一 `[mm:ss.xxx]text` 逐行排序格式（自动展开多时间戳复用行）
 */
export function normalizeStandardLrc(input) {
  const text = decodeHtmlEntities(String(input || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'));
  const entries = [];
  const metaLines = [];
  let seq = 0;

  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^\[offset\s*:\s*-?\d+\s*\]$/i.test(line)) {
      metaLines.push(line);
      continue;
    }
    const stamps = [];
    let match;
    LINE_STAMP_ALL_RE.lastIndex = 0;
    while ((match = LINE_STAMP_ALL_RE.exec(line)) !== null) {
      const ms = parseTimeTagToMs(match[1]);
      if (ms !== null) stamps.push(ms);
    }
    if (!stamps.length) continue;
    const body = line.replace(LINE_STAMP_ALL_RE, '').trim();
    if (!body || body === '//') continue;
    for (const ms of stamps) {
      entries.push({ ms, text: body, seq: seq++ });
    }
  }

  entries.sort((a, b) => a.ms - b.ms || a.seq - b.seq);
  const out = [...metaLines, ...entries.map((e) => `${formatLrcTime(e.ms)}${e.text}`)];
  return out.join('\n');
}

/**
 * 将辅助轨（翻译或音译）按时间容差对齐到主歌词时间轴，确保与主歌词毫秒一致以便双语配对
 */
export function alignAuxiliaryLrc(auxLrc, baseLrc, toleranceMs = 180) {
  const normAux = normalizeStandardLrc(auxLrc);
  const normBase = normalizeStandardLrc(baseLrc);
  if (!normAux || !normBase) return normAux;

  const parseEntries = (str) => {
    const list = [];
    for (const line of str.split('\n')) {
      const m = line.match(/^\[(\d{2}:\d{2}\.\d{3})\](.*)$/);
      if (!m) continue;
      const ms = parseTimeTagToMs(m[1]);
      const text = m[2].trim();
      if (ms !== null && text && text !== '//') {
        list.push({ ms, text });
      }
    }
    return list;
  };

  const baseEntries = parseEntries(normBase);
  const auxEntries = parseEntries(normAux);
  if (!baseEntries.length || !auxEntries.length) return normAux;

  const out = [];
  let cursor = 0;
  for (const aux of auxEntries) {
    let bestIdx = -1;
    let bestDiff = toleranceMs + 1;
    for (let i = Math.max(0, cursor - 2); i < baseEntries.length; i++) {
      const diff = Math.abs(baseEntries[i].ms - aux.ms);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i;
      } else if (baseEntries[i].ms > aux.ms + toleranceMs) {
        break;
      }
    }
    if (bestIdx !== -1) {
      out.push(`${formatLrcTime(baseEntries[bestIdx].ms)}${aux.text}`);
      cursor = Math.max(cursor, bestIdx);
    } else {
      out.push(`${formatLrcTime(aux.ms)}${aux.text}`);
    }
  }
  return out.join('\n');
}

export function buildLyricPayload({ rawLrc = '', wordLrc = '', tlyric = '', rlyric = '' } = {}) {
  const cleanRaw = String(rawLrc || '').trim();
  const cleanWord = String(wordLrc || '').trim();
  const cleanTrans = String(tlyric || '').trim();
  const cleanRoma = String(rlyric || '').trim();
  return {
    rawLrc: cleanRaw,
    wordLrc: cleanWord,
    tlyric: cleanTrans,
    rlyric: cleanRoma,
    hasWordTiming: Boolean(cleanWord && /<\d{2}:\d{2}\.\d{3}>/.test(cleanWord)),
    hasTranslation: Boolean(cleanTrans),
    hasPhonetic: Boolean(cleanRoma),
  };
}

/* ============================================================================
 * 1. 网易云音乐（wy）YRC + LRC 解析
 * ============================================================================ */

function parseNeteaseJsonHeaderLine(line) {
  if (!line.startsWith('{"')) return line;
  try {
    const info = JSON.parse(line);
    if (typeof info?.t !== 'number' || !Array.isArray(info?.c)) return '';
    const text = info.c.map((item) => item?.tx || '').join('').trim();
    if (!text) return '';
    return `${formatLrcTime(info.t)}${text}`;
  } catch {
    return '';
  }
}

export function parseNeteaseYrc(yrcStr) {
  const text = decodeHtmlEntities(String(yrcStr || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'));
  const rawLines = [];
  const wordLines = [];

  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;

    if (line.startsWith('{"')) {
      const converted = parseNeteaseJsonHeaderLine(line);
      if (converted) {
        rawLines.push(converted);
        wordLines.push(converted);
      }
      continue;
    }

    if (/^\[offset\s*:\s*-?\d+\s*\]$/i.test(line)) {
      rawLines.push(line);
      wordLines.push(line);
      continue;
    }

    const lineMatch = /^\[(\d+),(\d+)\](.*)$/.exec(line);
    if (!lineMatch) continue;
    const startMs = Number.parseInt(lineMatch[1], 10);
    const body = lineMatch[3];
    const lineStamp = formatLrcTime(startMs);

    const tokenRe = /\((\d+),(\d+),\d+\)((?:(?!\(\d+,\d+,\d+\)).)*)/g;
    let m;
    let plainText = '';
    const wordParts = [];
    let prevTokenMs = startMs;

    while ((m = tokenRe.exec(body)) !== null) {
      const tokMs = Math.max(prevTokenMs, Number.parseInt(m[1], 10));
      const chunk = m[3];
      if (!chunk) continue;
      plainText += chunk;
      wordParts.push(`${formatWordTime(tokMs)}${chunk}`);
      prevTokenMs = tokMs;
    }

    const cleanPlain = plainText.trim();
    if (!cleanPlain) continue;
    rawLines.push(`${lineStamp}${cleanPlain}`);
    if (wordParts.length) {
      wordLines.push(`${lineStamp}${wordParts.join('')}`);
    } else {
      wordLines.push(`${lineStamp}${cleanPlain}`);
    }
  }

  return {
    rawLrc: rawLines.join('\n'),
    wordLrc: wordLines.some((l) => /<\d{2}:\d{2}\.\d{3}>/.test(l)) ? wordLines.join('\n') : '',
  };
}

function preprocessNeteaseLrcText(str) {
  if (!str) return '';
  return String(str)
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      return trimmed.startsWith('{"') ? parseNeteaseJsonHeaderLine(trimmed) : trimmed;
    })
    .filter(Boolean)
    .join('\n');
}

export function parseNeteaseLyric(body) {
  if (!body || typeof body !== 'object') return buildLyricPayload();

  const yrcText = body.yrc?.lyric || '';
  const lrcText = preprocessNeteaseLrcText(body.lrc?.lyric || '');
  const tlyricText = preprocessNeteaseLrcText(body.ytlrc?.lyric || body.tlyric?.lyric || '');
  const rlyricText = preprocessNeteaseLrcText(body.yromalrc?.lyric || body.romalrc?.lyric || '');

  let rawLrc = '';
  let wordLrc = '';

  if (yrcText) {
    const parsed = parseNeteaseYrc(yrcText);
    rawLrc = parsed.rawLrc;
    wordLrc = parsed.wordLrc;
  }
  if (!rawLrc && lrcText) {
    rawLrc = normalizeStandardLrc(lrcText);
  }

  const alignedTrans = tlyricText ? alignAuxiliaryLrc(tlyricText, rawLrc) : '';
  const alignedRoma = rlyricText ? alignAuxiliaryLrc(rlyricText, rawLrc) : '';

  return buildLyricPayload({
    rawLrc,
    wordLrc,
    tlyric: alignedTrans,
    rlyric: alignedRoma,
  });
}

/* ============================================================================
 * 2. 酷狗音乐（kg）KRC 解密与解析（XOR + zlib.inflateSync）
 * ============================================================================ */

const KRC_XOR_KEY = Buffer.from([
  0x40, 0x47, 0x61, 0x77,
  0x5e, 0x32, 0x74, 0x47,
  0x51, 0x36, 0x31, 0x2d,
  0xce, 0xd2, 0x6e, 0x69,
]);

export function decodeKugouKrc(base64Content) {
  if (!base64Content) return '';
  const rawBuf = Buffer.isBuffer(base64Content)
    ? base64Content
    : Buffer.from(String(base64Content), 'base64');
  if (rawBuf.length <= 4) return '';
  const payload = Buffer.from(rawBuf.subarray(4));
  for (let i = 0; i < payload.length; i++) {
    payload[i] ^= KRC_XOR_KEY[i % 16];
  }
  return inflateSync(payload, { maxOutputLength: 2 * 1024 * 1024 }).toString('utf8');
}

export function parseKugouKrc(krcText) {
  const text = decodeHtmlEntities(String(krcText || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'));
  const rawLines = [];
  const wordLines = [];
  const lineStartTimes = [];

  let languageTrans = null;
  let languageRoma = null;

  const langMatch = text.match(/\[language:([^\]]+)\]/);
  if (langMatch) {
    try {
      const langJson = JSON.parse(Buffer.from(langMatch[1].trim(), 'base64').toString('utf8'));
      const content = Array.isArray(langJson?.content) ? langJson.content : [];
      for (const item of content) {
        if (item?.type === 1 && Array.isArray(item.lyricContent)) {
          languageTrans = item.lyricContent;
        } else if (item?.type === 0 && Array.isArray(item.lyricContent)) {
          languageRoma = item.lyricContent;
        }
      }
    } catch {
      // 忽略损坏的 language 元信息块
    }
  }

  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^\[(\d+),(\d+)\](.*)$/.exec(line);
    if (!m) continue;

    const startMs = Number.parseInt(m[1], 10);
    const body = m[3];
    const lineStamp = formatLrcTime(startMs);
    lineStartTimes.push(startMs);

    const tokenRe = /<(\d+),(\d+),\d+>([^<]*)/g;
    let tok;
    let plainText = '';
    const wordParts = [];
    let prevMs = startMs;

    while ((tok = tokenRe.exec(body)) !== null) {
      const offsetMs = Number.parseInt(tok[1], 10);
      const wordMs = Math.max(prevMs, startMs + offsetMs);
      const chunk = tok[3];
      if (!chunk) continue;
      plainText += chunk;
      wordParts.push(`${formatWordTime(wordMs)}${chunk}`);
      prevMs = wordMs;
    }

    const cleanPlain = (plainText || body.replace(/<\d+,\d+,\d+>/g, '')).trim();
    rawLines.push(cleanPlain ? `${lineStamp}${cleanPlain}` : '');
    if (wordParts.length && cleanPlain) {
      wordLines.push(`${lineStamp}${wordParts.join('')}`);
    } else if (cleanPlain) {
      wordLines.push(`${lineStamp}${cleanPlain}`);
    }
  }

  const transLines = [];
  if (languageTrans) {
    for (let i = 0; i < lineStartTimes.length && i < languageTrans.length; i++) {
      const arr = languageTrans[i];
      const str = Array.isArray(arr) ? arr.join('').trim() : String(arr || '').trim();
      if (str && str !== '//') {
        transLines.push(`${formatLrcTime(lineStartTimes[i])}${str}`);
      }
    }
  }

  const romaLines = [];
  if (languageRoma) {
    for (let i = 0; i < lineStartTimes.length && i < languageRoma.length; i++) {
      const arr = languageRoma[i];
      const str = Array.isArray(arr) ? arr.join('').trim() : String(arr || '').trim();
      if (str && str !== '//') {
        romaLines.push(`${formatLrcTime(lineStartTimes[i])}${str}`);
      }
    }
  }

  const finalRaw = rawLines.filter(Boolean).join('\n');
  const finalWord = wordLines.some((l) => /<\d{2}:\d{2}\.\d{3}>/.test(l))
    ? wordLines.filter(Boolean).join('\n')
    : '';

  return buildLyricPayload({
    rawLrc: finalRaw,
    wordLrc: finalWord,
    tlyric: transLines.join('\n'),
    rlyric: romaLines.join('\n'),
  });
}

/* ============================================================================
 * 3. 酷我音乐（kw）songinfoandlrc 解析（兼容双语交错时间戳分离）
 * ============================================================================ */

export function parseKuwoLyric(lrclist) {
  if (!Array.isArray(lrclist) || !lrclist.length) return buildLyricPayload();

  const normalized = [];
  for (const item of lrclist) {
    const sec = Number.parseFloat(item?.time);
    const text = decodeHtmlEntities(String(item?.lineLyric || '')).trim();
    if (!Number.isFinite(sec) || !text) continue;
    normalized.push({
      ms: Math.max(0, Math.round(sec * 1000)),
      rawTime: String(item.time),
      text,
    });
  }
  if (!normalized.length) return buildLyricPayload();

  const seenTimes = new Set();
  const mainList = [];
  const transList = [];

  for (const item of normalized) {
    if (seenTimes.has(item.rawTime) && mainList.length >= 2) {
      const transItem = mainList.pop();
      transItem.ms = mainList[mainList.length - 1].ms;
      transList.push(transItem);
      mainList.push(item);
    } else {
      mainList.push(item);
      seenTimes.add(item.rawTime);
    }
  }

  if (transList.length && mainList.length > transList.length && mainList.length >= 2) {
    const tail = mainList[mainList.length - 1];
    const prev = mainList[mainList.length - 2];
    // 只有明显双语交替且翻译条数占比足够高时才把尾行归为翻译
    if (transList.length >= mainList.length * 0.4 && tail.ms - prev.ms <= 6000) {
      const tItem = mainList.pop();
      tItem.ms = mainList[mainList.length - 1].ms;
      transList.push(tItem);
    }
  }

  // 若检测到零星重复时间戳但翻译不足总行数的 25%，视为普通单轨歌词（防止副歌同时间被误拆）
  if (transList.length > 0 && transList.length < mainList.length * 0.25) {
    const allLines = normalized
      .sort((a, b) => a.ms - b.ms)
      .map((item) => `${formatLrcTime(item.ms)}${item.text}`)
      .join('\n');
    return buildLyricPayload({ rawLrc: allLines });
  }

  const rawLrc = mainList.map((item) => `${formatLrcTime(item.ms)}${item.text}`).join('\n');
  const tlyric = transList.map((item) => `${formatLrcTime(item.ms)}${item.text}`).join('\n');
  return buildLyricPayload({ rawLrc, tlyric });
}

/* ============================================================================
 * 4. QQ 音乐（tx）LRC / Base64 解析
 * ============================================================================ */

function maybeDecodeBase64Utf8(str) {
  const s = String(str || '').trim();
  if (!s) return '';
  if (/\[\d{1,2}:\d{2}/.test(s)) return s;
  if (/^[A-Za-z0-9+/=\r\n]+$/.test(s) && s.length >= 16) {
    try {
      const decoded = Buffer.from(s, 'base64').toString('utf8');
      if (/\[\d{1,2}:\d{2}|\[ti:|\[ar:/i.test(decoded)) return decoded;
    } catch {
      // 保留原文
    }
  }
  return s;
}

export function parseQqLyric(lyricRaw, transRaw = '', romaRaw = '') {
  const lyricText = maybeDecodeBase64Utf8(lyricRaw);
  const transText = maybeDecodeBase64Utf8(transRaw);
  const romaText = maybeDecodeBase64Utf8(romaRaw);

  const rawLrc = normalizeStandardLrc(lyricText);
  const alignedTrans = transText ? alignAuxiliaryLrc(transText, rawLrc) : '';
  const alignedRoma = romaText ? alignAuxiliaryLrc(romaText, rawLrc) : '';

  return buildLyricPayload({
    rawLrc,
    tlyric: alignedTrans,
    rlyric: alignedRoma,
  });
}

/* ============================================================================
 * 5. 咪咕音乐（mg）MRC（XXTEA BigInt 解密）与 LRC 解析
 * ============================================================================ */

const MRC_DELTA = 2654435769n;
const MRC_MAX = 9223372036854775807n;
const MRC_MIN = -9223372036854775808n;
const MRC_KEY = [
  27303562373562475n,
  18014862372307051n,
  22799692160172081n,
  34058940340699235n,
  30962724186095721n,
  27303523720101991n,
  27303523720101998n,
  31244139033526382n,
  28992395054481524n,
];

function toSignedLong(value) {
  let num = typeof value === 'string' ? BigInt(`0x${value}`) : value;
  const mod = 1n << 64n;
  num = ((num % mod) + mod) % mod;
  if (num > MRC_MAX) num -= mod;
  if (num < MRC_MIN) num += mod;
  return num;
}

export function decryptMiguMrc(hexStr) {
  const input = String(hexStr || '').trim();
  if (!input || input.length < 32 || !/^[0-9a-fA-F]+$/.test(input)) return input;
  const length = Math.floor(input.length / 16);
  if (length < 1) return input;
  const data = new Array(length);
  for (let i = 0; i < length; i++) {
    data[i] = toSignedLong(input.slice(i * 16, i * 16 + 16));
  }
  const lenBig = BigInt(length);
  let j2 = data[0];
  let j3 = toSignedLong((6n + 52n / lenBig) * MRC_DELTA);
  while (j3 !== 0n) {
    const j4 = j3;
    const j5 = toSignedLong(3n & toSignedLong(j4 >> 2n));
    let j6 = lenBig;
    while (j6 > 1n) {
      j6 -= 1n;
      const idx = Number(j6);
      const j7 = data[idx - 1];
      const keyIdx = Number(toSignedLong(toSignedLong(3n & j6) ^ j5));
      j2 = toSignedLong(
        data[idx] -
          (toSignedLong(toSignedLong(j2 ^ j4) + toSignedLong(j7 ^ MRC_KEY[keyIdx])) ^
            toSignedLong(
              toSignedLong(toSignedLong(j7 >> 5n) ^ toSignedLong(j2 << 2n)) +
                toSignedLong(toSignedLong(j2 >> 3n) ^ toSignedLong(j7 << 4n))
            ))
      );
      data[idx] = j2;
    }
    const j8 = data[length - 1];
    const keyIdx0 = Number(toSignedLong(0n ^ j5));
    j2 = toSignedLong(
      data[0] -
        toSignedLong(
          toSignedLong(toSignedLong(MRC_KEY[keyIdx0] ^ j8) + toSignedLong(j2 ^ j4)) ^
            toSignedLong(
              toSignedLong(toSignedLong(j8 >> 5n) ^ toSignedLong(j2 << 2n)) +
                toSignedLong(toSignedLong(j2 >> 3n) ^ toSignedLong(j8 << 4n))
            )
        )
    );
    data[0] = j2;
    j3 = toSignedLong(j4 - MRC_DELTA);
  }
  const chunks = [];
  for (let l of data) {
    const buf = Buffer.alloc(8);
    for (let i = 0; i < 8; i++) {
      buf[i] = Number(l & 0xffn);
      l >>= 8n;
    }
    chunks.push(buf.toString('utf16le'));
  }
  return chunks.join('').replace(/\u0000+$/g, '');
}

export function parseMiguMrc(mrcPlain, trcRaw = '') {
  const text = decodeHtmlEntities(String(mrcPlain || '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'));
  const rawLines = [];
  const wordLines = [];

  for (const raw of text.split('\n')) {
    const line = raw.trim();
    const m = /^\[(\d+),(\d+)\](.*)$/.exec(line);
    if (!m) continue;

    const startMs = Number.parseInt(m[1], 10);
    const body = m[3];
    const lineStamp = formatLrcTime(startMs);

    const tokenRe = /([^(]+?)\((\d+),(\d+)\)/g;
    let tok;
    let plainText = '';
    const wordParts = [];
    let prevMs = startMs;

    while ((tok = tokenRe.exec(body)) !== null) {
      const chunk = tok[1];
      const tokMs = Math.max(prevMs, Number.parseInt(tok[2], 10));
      plainText += chunk;
      wordParts.push(`${formatWordTime(tokMs)}${chunk}`);
      prevMs = tokMs;
    }

    const cleanPlain = (plainText || body.replace(/\(\d+,\d+\)/g, '')).trim();
    if (!cleanPlain) continue;
    rawLines.push(`${lineStamp}${cleanPlain}`);
    if (wordParts.length) {
      wordLines.push(`${lineStamp}${wordParts.join('')}`);
    } else {
      wordLines.push(`${lineStamp}${cleanPlain}`);
    }
  }

  const rawLrc = rawLines.join('\n') || normalizeStandardLrc(text);
  const wordLrc = wordLines.some((l) => /<\d{2}:\d{2}\.\d{3}>/.test(l)) ? wordLines.join('\n') : '';
  const alignedTrans = trcRaw ? alignAuxiliaryLrc(trcRaw, rawLrc) : '';

  return buildLyricPayload({
    rawLrc,
    wordLrc,
    tlyric: alignedTrans,
  });
}
