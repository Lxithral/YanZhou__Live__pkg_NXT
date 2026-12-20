import { createCipheriv, createHash } from 'node:crypto';
import {
  alignAuxiliaryLrc,
  buildLyricPayload,
  decodeHtmlEntities,
  decodeKugouKrc,
  decryptMiguMrc,
  normalizeStandardLrc,
  parseKugouKrc,
  parseKuwoLyric,
  parseMiguMrc,
  parseNeteaseLyric,
  parseQqLyric,
} from './lxmusic-format.js';

export const LX_SOURCES = ['wy', 'tx', 'kw', 'kg', 'mg'];
export const LX_SOURCE_LABELS = {
  all: '聚合',
  wy: '网易云',
  tx: 'QQ',
  kw: '酷我',
  kg: '酷狗',
  mg: '咪咕',
};

const EAPI_KEY = Buffer.from('e82ckenh8dichen8', 'utf8');
const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function md5Hex(input) {
  return createHash('md5').update(String(input)).digest('hex');
}

function eapiParams(urlPath, payload) {
  const text = typeof payload === 'string' ? payload : JSON.stringify(payload);
  const digest = md5Hex(`nobody${urlPath}use${text}md5forencrypt`);
  const raw = `${urlPath}-36cd479b6b5-${text}-36cd479b6b5-${digest}`;
  const cipher = createCipheriv('aes-128-ecb', EAPI_KEY, null);
  const encrypted = Buffer.concat([cipher.update(Buffer.from(raw, 'utf8')), cipher.final()]);
  return new URLSearchParams({ params: encrypted.toString('hex').toUpperCase() }).toString();
}

function createMiguSignature(timestamp, keyword) {
  const deviceId = '963B7AA0D21511ED807EE5846EC87D20';
  const signatureMd5 = '6cdc72a439cef99a3418d2a78aa28c73';
  const sign = md5Hex(`${keyword}${signatureMd5}yyapp2d16148780a1dcc7408e06336b98cfd50${deviceId}${timestamp}`);
  return { sign, deviceId };
}

function formatDurationMs(ms) {
  const sec = Math.max(0, Math.round((Number(ms) || 0) / 1000));
  if (!sec) return '';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function isAllowedMiguUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'migu.cn' || host.endsWith('.migu.cn') || host.endsWith('.cmvideo.cn');
  } catch {
    return false;
  }
}

const ALLOWED_COVER_HOSTS = [
  '.music.126.net',
  'music.126.net',
  '.gtimg.cn',
  'y.gtimg.cn',
  '.kuwo.cn',
  '.kugou.com',
  '.migu.cn',
  '.cmvideo.cn',
];

export function isAllowedCoverUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return ALLOWED_COVER_HOSTS.some((suffix) => (suffix.startsWith('.') ? host.endsWith(suffix) : host === suffix));
  } catch {
    return false;
  }
}

function createTtlCache(ttlMs, maxSize = 120) {
  const map = new Map();
  return {
    get(key) {
      const hit = map.get(key);
      if (!hit) return null;
      if (Date.now() > hit.expiresAt) {
        map.delete(key);
        return null;
      }
      return hit.value;
    },
    set(key, value) {
      if (map.size >= maxSize) {
        const oldest = map.keys().next().value;
        if (oldest !== undefined) map.delete(oldest);
      }
      map.set(key, { value, expiresAt: Date.now() + ttlMs });
    },
  };
}

function normalizeForScore(str) {
  return String(str || '')
    .toLowerCase()
    .replace(/[\s\-_()（）【】[\]·.,!?，。！？'’"“”/\\]+/g, '');
}

function scoreTrack(track, query, rankIndex) {
  const qNorm = normalizeForScore(query);
  const tokens = String(query || '')
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);
  const titleNorm = normalizeForScore(track.title);
  const artistNorm = normalizeForScore(track.artist);
  const combinedNorm = `${titleNorm}${artistNorm}`;

  let score = Math.max(0, 28 - rankIndex * 2.2);
  if (qNorm) {
    if (titleNorm === qNorm) score += 60;
    else if (titleNorm.startsWith(qNorm)) score += 38;
    else if (titleNorm.includes(qNorm)) score += 24;
    else if (combinedNorm.includes(qNorm)) score += 18;
  }
  if (tokens.length > 1) {
    let matched = 0;
    for (const tok of tokens) {
      const tn = normalizeForScore(tok);
      if (!tn) continue;
      if (titleNorm.includes(tn) || artistNorm.includes(tn)) matched++;
    }
    score += (matched / tokens.length) * 32;
  }
  if (track.cover) score += 4;
  if (track.durationMs > 0) score += 2;
  // 轻微偏好通常提供逐字/高完整度歌词的来源
  const sourceBonus = { wy: 3.5, kg: 3.0, tx: 2.8, kw: 2.0, mg: 1.5 }[track.source] || 0;
  return score + sourceBonus;
}

export function createLxMusicService({
  fetchImpl = globalThis.fetch,
  timeoutMs = 6000,
  searchCacheTtlMs = 90_000,
  lyricCacheTtlMs = 600_000,
} = {}) {
  const searchCache = createTtlCache(searchCacheTtlMs, 100);
  const lyricCache = createTtlCache(lyricCacheTtlMs, 160);

  async function fetchWithTimeout(url, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(url, {
        ...options,
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      return res;
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchJson(url, options = {}) {
    const res = await fetchWithTimeout(url, options);
    const text = await res.text();
    try {
      return JSON.parse(text);
    } catch {
      // 酷我等极少数接口可能带非法控制字符，做一次安全清理重试
      const cleaned = text.replace(/[\u0000-\u001f]+/g, ' ');
      return JSON.parse(cleaned);
    }
  }

  async function fetchText(url, options = {}) {
    const res = await fetchWithTimeout(url, options);
    return res.text();
  }

  /* ------------------------------ wy (网易云) ------------------------------ */

  async function searchWy(query, page, limit) {
    const offset = (page - 1) * limit;
    const headers = {
      'Content-Type': 'application/x-www-form-urlencoded',
      Origin: 'https://music.163.com',
      Referer: 'https://music.163.com/',
      'User-Agent': DEFAULT_UA,
    };

    let list = [];
    try {
      const body = await fetchJson('http://interface.music.163.com/eapi/batch', {
        method: 'POST',
        headers,
        body: eapiParams('/api/search/song/list/page', {
          keyword: query,
          needCorrect: '1',
          channel: 'typing',
          offset,
          scene: 'normal',
          total: page === 1,
          limit,
        }),
      });
      const resources = body?.data?.resources;
      if (body?.code === 200 && Array.isArray(resources)) {
        list = resources
          .map((entry) => entry?.baseInfo?.simpleSongData)
          .filter((item) => item && item.id);
      }
    } catch {
      // 降级到 cloudsearch/pc
    }

    if (!list.length) {
      const body = await fetchJson('https://music.163.com/api/cloudsearch/pc', {
        method: 'POST',
        headers,
        body: new URLSearchParams({
          s: query,
          type: '1',
          limit: String(limit),
          offset: String(offset),
        }).toString(),
      });
      if (body?.code === 200 && Array.isArray(body?.result?.songs)) {
        list = body.result.songs.filter((item) => item && item.id);
      }
    }

    return list.slice(0, limit).map((item) => {
      const durationMs = Number(item.dt) || 0;
      const artists = Array.isArray(item.ar) ? item.ar.map((a) => a?.name).filter(Boolean) : [];
      return {
        source: 'wy',
        sourceLabel: LX_SOURCE_LABELS.wy,
        id: String(item.id),
        title: decodeHtmlEntities(item.name || ''),
        artist: decodeHtmlEntities(artists.join(' / ')),
        album: decodeHtmlEntities(item.al?.name || ''),
        durationMs,
        durationText: formatDurationMs(durationMs),
        cover: item.al?.picUrl ? `${item.al.picUrl.replace(/^http:/, 'https:')}${item.al.picUrl.includes('?') ? '&' : '?'}param=120y120` : '',
      };
    });
  }

  async function lyricWy({ id }) {
    const body = await fetchJson('https://interface3.music.163.com/eapi/song/lyric/v1', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Origin: 'https://music.163.com',
        Referer: 'https://music.163.com/',
        'User-Agent': DEFAULT_UA,
      },
      body: eapiParams('/api/song/lyric/v1', {
        id: String(id),
        cp: false,
        tv: 0,
        lv: 0,
        rv: 0,
        kv: 0,
        yv: 0,
        ytv: 0,
        yrv: 0,
      }),
    });
    return parseNeteaseLyric(body);
  }

  /* ------------------------------ tx (QQ 音乐) ----------------------------- */

  function makeQqSearchId() {
    let guid = '';
    for (let i = 0; i < 32; i++) guid += Math.floor(Math.random() * 16).toString(16);
    return guid.toUpperCase() + String(Math.floor(Math.random() * 100000)).padStart(5, '0');
  }

  async function searchTx(query, page, limit) {
    let songs = null;
    try {
      const body = await fetchJson('https://u.y.qq.com/cgi-bin/musicu.fcg', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Referer: 'https://y.qq.com/',
          'User-Agent': DEFAULT_UA,
        },
        body: JSON.stringify({
          comm: { ct: '19', cv: '1859', uin: '0' },
          req: {
            module: 'music.search.SearchCgiService',
            method: 'DoSearchForQQMusicDesktop',
            param: {
              grp: 1,
              num_per_page: limit,
              page_num: page,
              query,
              remoteplace: 'txt.newclient.top',
              search_type: 0,
              searchid: makeQqSearchId(),
            },
          },
        }),
      });
      const candidate = body?.req?.data?.body?.song?.list;
      if (Array.isArray(candidate) && candidate.length) songs = candidate;
    } catch {
      // 降级到 client_search_cp
    }

    if (!songs) {
      const fallbackUrl =
        `https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w=${encodeURIComponent(query)}` +
        `&p=${page}&n=${limit}&format=json&cr=1&new_json=1`;
      const body = await fetchJson(fallbackUrl, {
        headers: {
          Referer: 'https://y.qq.com/',
          'User-Agent': DEFAULT_UA,
        },
      });
      const candidate = body?.data?.song?.list;
      if (Array.isArray(candidate) && candidate.length) songs = candidate;
    }

    if (!Array.isArray(songs)) return [];
    return songs
      .filter((item) => item && item.mid)
      .slice(0, limit)
      .map((item) => {
        const durationMs = (Number(item.interval) || 0) * 1000;
        const artists = Array.isArray(item.singer) ? item.singer.map((s) => s?.name).filter(Boolean) : [];
        const albumMid = item.album?.mid || '';
        const cover =
          albumMid && albumMid !== '空'
            ? `https://y.gtimg.cn/music/photo_new/T002R300x300M000${albumMid}.jpg`
            : item.singer?.[0]?.mid
              ? `https://y.gtimg.cn/music/photo_new/T001R300x300M000${item.singer[0].mid}.jpg`
              : '';
        return {
          source: 'tx',
          sourceLabel: LX_SOURCE_LABELS.tx,
          id: String(item.mid),
          songId: item.id ? String(item.id) : '',
          title: decodeHtmlEntities(item.title || item.name || ''),
          artist: decodeHtmlEntities(artists.join(' / ')),
          album: decodeHtmlEntities(item.album?.name || ''),
          durationMs,
          durationText: formatDurationMs(durationMs),
          cover,
        };
      });
  }

  async function lyricTx({ id }) {
    const url =
      `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg` +
      `?songmid=${encodeURIComponent(id)}&g_tk=5381&loginUin=0&hostUin=0&format=json&inCharset=utf8&outCharset=utf-8&platform=yqq`;
    const body = await fetchJson(url, {
      headers: {
        Referer: 'https://y.qq.com/portal/player.html',
        'User-Agent': DEFAULT_UA,
      },
    });
    if (!body || body.code !== 0 || !body.lyric) {
      return buildLyricPayload();
    }
    return parseQqLyric(body.lyric, body.trans || '');
  }

  /* ------------------------------ kw (酷我音乐) ---------------------------- */

  async function searchKw(query, page, limit) {
    const url =
      `http://search.kuwo.cn/r.s?client=kt&all=${encodeURIComponent(query)}` +
      `&pn=${page - 1}&rn=${limit}&uid=794762570&ver=kwplayer_ar_9.2.2.1&vipver=1` +
      `&show_copyright_off=1&newver=1&ft=music&cluster=0&strategy=2012` +
      `&encoding=utf8&rformat=json&vermerge=1&mobi=1&issubtitle=1`;
    const body = await fetchJson(url, {
      headers: { 'User-Agent': DEFAULT_UA },
    });
    const list = body?.abslist;
    if (!Array.isArray(list)) return [];
    return list
      .filter((item) => item && item.MUSICRID)
      .slice(0, limit)
      .map((item) => {
        const rid = String(item.MUSICRID).replace(/^MUSIC_/i, '');
        const durationMs = (Number.parseInt(item.DURATION, 10) || 0) * 1000;
        const artist = decodeHtmlEntities(String(item.ARTIST || '')).replace(/&/g, ' / ');
        let cover = '';
        if (item.web_albumpic_short) {
          cover = `https://img4.kuwo.cn/star/albumcover/${String(item.web_albumpic_short).replace(/^\/+/, '')}`;
        } else if (item.web_artistpic_short) {
          cover = `https://img1.kuwo.cn/star/starheads/${String(item.web_artistpic_short).replace(/^\/+/, '')}`;
        }
        return {
          source: 'kw',
          sourceLabel: LX_SOURCE_LABELS.kw,
          id: rid,
          title: decodeHtmlEntities(item.SONGNAME || ''),
          artist,
          album: decodeHtmlEntities(item.ALBUM || ''),
          durationMs,
          durationText: formatDurationMs(durationMs),
          cover,
        };
      });
  }

  async function lyricKw({ id }) {
    const url = `http://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${encodeURIComponent(id)}`;
    const body = await fetchJson(url, {
      headers: { 'User-Agent': DEFAULT_UA },
    });
    const lrclist = body?.data?.lrclist;
    const coverRaw = body?.data?.songinfo?.pic || '';
    const cover = coverRaw ? coverRaw.replace(/^http:/, 'https:') : '';
    if (!Array.isArray(lrclist) || !lrclist.length) {
      return { ...buildLyricPayload(), ...(cover && { cover }) };
    }
    return { ...parseKuwoLyric(lrclist), ...(cover && { cover }) };
  }

  /* ------------------------------ kg (酷狗音乐) ---------------------------- */

  async function searchKg(query, page, limit) {
    const url =
      `http://songsearch.kugou.com/song_search_v2?platform=AndroidFilter&iscorrection=1` +
      `&keyword=${encodeURIComponent(query)}&pagesize=${limit}&page=${page}`;
    const body = await fetchJson(url, {
      headers: { 'User-Agent': DEFAULT_UA },
    });
    const lists = body?.data?.lists;
    if (!Array.isArray(lists)) return [];
    const seen = new Set();
    const out = [];
    for (const item of lists) {
      const hash = String(item?.FileHash || '').trim();
      if (!hash || seen.has(hash)) continue;
      seen.add(hash);
      const durationMs = (Number(item.Duration) || 0) * 1000;
      const singers = Array.isArray(item.Singers)
        ? item.Singers.map((s) => s?.name).filter(Boolean).join(' / ')
        : decodeHtmlEntities(String(item.SingerName || '')).replace(/、/g, ' / ');
      let cover = '';
      if (item.Image && typeof item.Image === 'string') {
        cover = item.Image.replace('{size}', '240').replace(/^http:/, 'https:');
      }
      out.push({
        source: 'kg',
        sourceLabel: LX_SOURCE_LABELS.kg,
        id: hash,
        hash,
        title: decodeHtmlEntities(item.SongName || ''),
        artist: decodeHtmlEntities(singers),
        album: decodeHtmlEntities(item.AlbumName || ''),
        durationMs,
        durationText: formatDurationMs(durationMs),
        cover,
      });
      if (out.length >= limit) break;
    }
    return out;
  }

  async function lyricKg({ id, hash, title = '', artist = '', durationMs = 0 }) {
    const songHash = hash || id;
    const kw = [artist, title].filter(Boolean).join(' - ') || title || '';
    const searchUrl =
      `http://lyrics.kugou.com/search?ver=1&man=yes&client=pc` +
      `&keyword=${encodeURIComponent(kw)}` +
      `&hash=${encodeURIComponent(songHash)}` +
      `&timelength=${Math.max(0, Math.round(Number(durationMs) || 0))}` +
      `&lrctxt=1`;
    const searchBody = await fetchJson(searchUrl, {
      headers: { 'User-Agent': DEFAULT_UA },
    });
    const cand = Array.isArray(searchBody?.candidates) ? searchBody.candidates[0] : null;
    if (!cand?.id || !cand?.accesskey) return buildLyricPayload();

    const krcUrl =
      `http://lyrics.kugou.com/download?ver=1&client=pc` +
      `&id=${encodeURIComponent(cand.id)}&accesskey=${encodeURIComponent(cand.accesskey)}` +
      `&fmt=krc&charset=utf8`;
    try {
      const krcBody = await fetchJson(krcUrl, { headers: { 'User-Agent': DEFAULT_UA } });
      if (krcBody?.content) {
        const plainKrc = decodeKugouKrc(krcBody.content);
        const parsed = parseKugouKrc(plainKrc);
        if (parsed.rawLrc) return parsed;
      }
    } catch {
      // 回落到标准 LRC
    }

    const lrcUrl =
      `http://lyrics.kugou.com/download?ver=1&client=pc` +
      `&id=${encodeURIComponent(cand.id)}&accesskey=${encodeURIComponent(cand.accesskey)}` +
      `&fmt=lrc&charset=utf8`;
    const lrcBody = await fetchJson(lrcUrl, { headers: { 'User-Agent': DEFAULT_UA } });
    if (!lrcBody?.content) return buildLyricPayload();
    const text = Buffer.from(String(lrcBody.content), 'base64').toString('utf8');
    return buildLyricPayload({ rawLrc: normalizeStandardLrc(text) });
  }

  /* ------------------------------ mg (咪咕音乐) ---------------------------- */

  async function searchMg(query, page, limit) {
    const time = String(Date.now());
    const { sign, deviceId } = createMiguSignature(time, query);
    const url =
      `https://jadeite.migu.cn/music_search/v3/search/searchAll?isCorrect=0&isCopyright=1` +
      `&searchSwitch=%7B%22song%22%3A1%2C%22album%22%3A0%2C%22singer%22%3A0%2C%22tagSong%22%3A1%2C%22mvSong%22%3A0%2C%22bestShow%22%3A1%2C%22songlist%22%3A0%2C%22lyricSong%22%3A0%7D` +
      `&pageSize=${limit}&text=${encodeURIComponent(query)}&pageNo=${page}&sort=0&sid=USS`;
    const body = await fetchJson(url, {
      headers: {
        uiVersion: 'A_music_3.6.1',
        deviceId,
        timestamp: time,
        sign,
        channel: '0146921',
        'User-Agent':
          'Mozilla/5.0 (Linux; U; Android 11.0.0; zh-cn; MI 11 Build/OPR1.170623.032) AppleWebKit/534.30 (KHTML, like Gecko) Version/4.0 Mobile Safari/534.30',
      },
    });
    if (!body || body.code !== '000000') return [];
    const groups = body?.songResultData?.resultList;
    if (!Array.isArray(groups)) return [];
    const seen = new Set();
    const out = [];
    for (const group of groups) {
      if (!Array.isArray(group)) continue;
      for (const item of group) {
        const cid = item?.copyrightId || item?.songId;
        if (!cid || seen.has(cid)) continue;
        seen.add(cid);
        const durationMs = (Number(item.duration) || 0) * 1000;
        const singers = Array.isArray(item.singerList)
          ? item.singerList.map((s) => s?.name).filter(Boolean).join(' / ')
          : '';
        let cover = item.img3 || item.img2 || item.img1 || '';
        if (cover && !/^https?:/.test(cover)) {
          cover = `https://d.musicapp.migu.cn${cover.startsWith('/') ? '' : '/'}${cover}`;
        }
        out.push({
          source: 'mg',
          sourceLabel: LX_SOURCE_LABELS.mg,
          id: String(item.songId || cid),
          title: decodeHtmlEntities(item.name || ''),
          artist: decodeHtmlEntities(singers),
          album: decodeHtmlEntities(item.album || ''),
          durationMs,
          durationText: formatDurationMs(durationMs),
          cover,
          lrcUrl: isAllowedMiguUrl(item.lrcUrl) ? item.lrcUrl : '',
          mrcUrl: isAllowedMiguUrl(item.mrcurl) ? item.mrcurl : '',
          trcUrl: isAllowedMiguUrl(item.trcUrl) ? item.trcUrl : '',
        });
        if (out.length >= limit) break;
      }
      if (out.length >= limit) break;
    }
    return out;
  }

  async function lyricMg({ lrcUrl = '', mrcUrl = '', trcUrl = '' }) {
    const headers = {
      Referer: 'https://app.c.nf.migu.cn/',
      channel: '0146921',
      'User-Agent': DEFAULT_UA,
    };
    const trcPromise = isAllowedMiguUrl(trcUrl)
      ? fetchText(trcUrl, { headers }).catch(() => '')
      : Promise.resolve('');

    if (isAllowedMiguUrl(mrcUrl)) {
      try {
        const [rawMrc, trcText] = await Promise.all([fetchText(mrcUrl, { headers }), trcPromise]);
        const decrypted = decryptMiguMrc(rawMrc);
        const parsed = parseMiguMrc(decrypted, trcText);
        if (parsed.rawLrc) return parsed;
      } catch {
        // 降级到普通 LRC
      }
    }

    if (isAllowedMiguUrl(lrcUrl)) {
      const [lrcText, trcText] = await Promise.all([fetchText(lrcUrl, { headers }), trcPromise]);
      const rawLrc = normalizeStandardLrc(lrcText);
      const tlyric = trcText ? alignAuxiliaryLrc(trcText, rawLrc) : '';
      return buildLyricPayload({ rawLrc, tlyric });
    }

    return buildLyricPayload();
  }

  /* ------------------------------ 对外统一入口 ------------------------------ */

  const searchHandlers = {
    wy: searchWy,
    tx: searchTx,
    kw: searchKw,
    kg: searchKg,
    mg: searchMg,
  };

  const lyricHandlers = {
    wy: lyricWy,
    tx: lyricTx,
    kw: lyricKw,
    kg: lyricKg,
    mg: lyricMg,
  };

  async function search({ query, source = 'all', page = 1, limit = 20 } = {}) {
    const q = String(query || '').trim();
    const src = source === 'all' || LX_SOURCES.includes(source) ? source : 'all';
    const safePage = Math.max(1, Math.min(20, Number.parseInt(page, 10) || 1));
    const safeLimit = Math.max(1, Math.min(30, Number.parseInt(limit, 10) || 20));
    if (!q) {
      return { query: '', source: src, page: safePage, list: [], sources: {} };
    }

    const cacheKey = `${src}|${safePage}|${safeLimit}|${q.toLowerCase()}`;
    const cached = searchCache.get(cacheKey);
    if (cached) return cached;

    const targetSources = src === 'all' ? LX_SOURCES : [src];
    const perSourceLimit = src === 'all' ? Math.min(10, safeLimit) : safeLimit;
    const sourcesMeta = {};

    const settled = await Promise.allSettled(
      targetSources.map(async (s) => {
        const started = Date.now();
        try {
          const items = await searchHandlers[s](q, safePage, perSourceLimit);
          sourcesMeta[s] = { ok: true, count: items.length, ms: Date.now() - started };
          return items;
        } catch (err) {
          sourcesMeta[s] = {
            ok: false,
            count: 0,
            ms: Date.now() - started,
            error: err?.name === 'AbortError' ? 'timeout' : String(err?.message || 'error'),
          };
          return [];
        }
      })
    );

    const collected = [];
    const seenKeys = new Set();
    for (const outcome of settled) {
      if (outcome.status !== 'fulfilled') continue;
      const items = outcome.value;
      items.forEach((track, idx) => {
        const key = `${track.source}:${track.id}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        collected.push({
          track,
          score: scoreTrack(track, q, idx),
        });
      });
    }

    const maxOut = Math.max(20, safeLimit * 2);
    const list =
      src === 'all'
        ? collected.sort((a, b) => b.score - a.score).map((entry) => entry.track).slice(0, maxOut)
        : collected.map((entry) => entry.track);

    const result = {
      query: q,
      source: src,
      page: safePage,
      list,
      sources: sourcesMeta,
    };
    if (list.length > 0) {
      searchCache.set(cacheKey, result);
    }
    return result;
  }

  async function getLyric(params = {}) {
    const source = String(params.source || '').trim();
    const id = String(params.id || '').trim();
    if (!LX_SOURCES.includes(source) || !id) {
      throw new Error('无效的音源或曲目 ID');
    }
    const cacheKey = `${source}:${id}:${params.hash || ''}:${params.mrcUrl || ''}:${params.lrcUrl || ''}:${params.trcUrl || ''}`;
    const cached = lyricCache.get(cacheKey);
    if (cached) return cached;

    const payload = await lyricHandlers[source](params);
    const result = {
      source,
      sourceLabel: LX_SOURCE_LABELS[source],
      id,
      ...payload,
    };
    if (result.rawLrc) {
      lyricCache.set(cacheKey, result);
    }
    return result;
  }

  return {
    search,
    getLyric,
  };
}
