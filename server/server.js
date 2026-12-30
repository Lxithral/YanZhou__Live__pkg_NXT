import http from 'node:http';
import { networkInterfaces } from 'node:os';
import { applyManagement, defaultManagement, validateManagement } from './stage-management.js';
import { applyScoreboardManagement, defaultScoreboardManagement, validateScoreboardManagement } from './scoreboard-management.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { constants } from 'node:fs';
import { readFile, stat, mkdir, copyFile } from 'node:fs/promises';
import { WebSocket, WebSocketServer } from 'ws';
import { createLyricsSession, DEFAULT_LYRICS, LYRIC_COMMANDS, validateLyricSettings } from './lyrics-session.js';
import { createAsrCapture, readDashScopeConfig } from './asr-capture.js';
import { saveDashScopeConfig } from './asr-config.js';
import { createSpeechSession } from './speech-session.js';
import { atomicWrite, openLyricLibrary, validateSongReference } from './lyrics-library.js';
import { createLxMusicService, isAllowedCoverUrl, LX_SOURCES } from './lxmusic-service.js';

// 服务代码在 server/ 下；设置、public/、assets/ 都在项目根目录。
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 允许访问的 Host/Origin 主机名：本机回环 + 本机网卡 IPv4，供局域网内其他设备打开控制面板。
function localHostNames() {
  const names = new Set(['localhost', '127.0.0.1', '[::1]']);
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) names.add(entry.address);
    }
  }
  return names;
}

function primaryLanAddress() {
  for (const entries of Object.values(networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry.family === 'IPv4' && !entry.internal) return entry.address;
    }
  }
  return null;
}

export const MODULE_IDS = ['logo', 'hosts', 'program', 'lyrics', 'speech', 'eventMark', 'countdown', 'ticker', 'scoreboard'];
const TEMPORARY_MODULES = ['hosts', 'program', 'lyrics', 'speech', 'ticker', 'scoreboard'];
const CURTAIN_MODES = ['off', 'black', 'crimson'];
export const DEFAULT_CURTAIN_COUNTDOWN = Object.freeze({
  label: '距离开场',
  target: '',
  stretch: null,
});
export const DEFAULT_CURTAIN = Object.freeze({
  mode: 'off',
  title: '元旦联欢晚会',
  subtitle: '中山市烟洲中学',
  wingLeft: '烟雨长洲',
  wingRight: '岁启新章',
  year: '2027',
  seal: '烟洲',
  cornerBadge: '',
  showMark: true,
  showCountdown: false,
  blackTitle: '直播信号调试中',
  blackSubtitle: '现场正在快速处理，稍候恢复播出 · 中山市烟洲中学',
  blackShowText: true,
  countdown: DEFAULT_CURTAIN_COUNTDOWN,
});
const ANIMATION_PRESETS = ['none', 'fade', 'fade-up', 'fade-down', 'slide-left', 'slide-right', 'scale-in'];
const DEFAULT_ANIMATION = { enter: 'fade-up', exit: 'fade-down', duration: 600 };
// 与 program-renderer.js 的撕开动画时长一致；撕完后才执行节目单退场。
const PROGRAM_TEAR_DURATION_MS = 1080;
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/u;
const MAX_NOTES_LENGTH = 3000;
const ALLOWED_COVER_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);
const COVER_MIME_TO_EXT = Object.freeze({
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
});
const MAX_COVER_BYTES = 2 * 1024 * 1024;

async function fetchAllowedCover(rawUrl, fetchImpl = globalThis.fetch) {
  const url = String(rawUrl || '').trim();
  if (!isAllowedCoverUrl(url)) {
    return { ok: false, status: 400, message: '不支持的封面地址' };
  }
  try {
    const signal = AbortSignal.timeout(6000);
    const headers = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    };
    let currentUrl = url;
    let upstream;
    for (let hop = 0; hop <= 3; hop += 1) {
      upstream = await fetchImpl(currentUrl, { signal, headers, redirect: 'manual' });
      if (upstream.status >= 300 && upstream.status < 400) {
        const location = upstream.headers.get('location');
        await upstream.body?.cancel().catch(() => {});
        if (!location || hop === 3) {
          return { ok: false, status: 404, message: '封面不可用' };
        }
        let nextUrl = '';
        try { nextUrl = new URL(location, currentUrl).href; } catch {}
        if (!isAllowedCoverUrl(nextUrl)) {
          return { ok: false, status: 400, message: '不支持的封面地址' };
        }
        currentUrl = nextUrl;
        continue;
      }
      break;
    }
    const ct = String(upstream.headers.get('content-type') || '');
    const mime = ct.split(';')[0].trim().toLowerCase();
    const ext = COVER_MIME_TO_EXT[mime];
    if (!upstream.ok || !ALLOWED_COVER_MIMES.has(mime) || !ext) {
      await upstream.body?.cancel().catch(() => {});
      return { ok: false, status: 404, message: '封面不可用' };
    }
    const contentLength = Number(upstream.headers.get('content-length'));
    if (Number.isFinite(contentLength) && contentLength > MAX_COVER_BYTES) {
      await upstream.body?.cancel().catch(() => {});
      return { ok: false, status: 413, message: '封面体积超出限制' };
    }
    const chunks = [];
    let total = 0;
    if (upstream.body?.getReader) {
      const reader = upstream.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_COVER_BYTES) {
          await reader.cancel().catch(() => {});
          return { ok: false, status: 413, message: '封面体积超出限制' };
        }
        chunks.push(value);
      }
    } else {
      const fallback = Buffer.from(await upstream.arrayBuffer());
      total = fallback.length;
      if (total > MAX_COVER_BYTES) {
        return { ok: false, status: 413, message: '封面体积超出限制' };
      }
      chunks.push(fallback);
    }
    if (!total) {
      return { ok: false, status: 404, message: '封面不可用' };
    }
    return { ok: true, status: 200, mime, ext, buffer: Buffer.concat(chunks, total) };
  } catch {
    return { ok: false, status: 502, message: '封面拉取失败' };
  }
}

const FIELD_RULES = {
  visible: { kind: 'boolean', label: '显示状态' },
  variant: { kind: 'choice', values: ['school', 'rhythm'], label: '挂角样式' },
  showMark: { kind: 'boolean', label: '显示校徽' },
  title: { kind: 'text', max: 80, label: '主标题' },
  subtitle: { kind: 'text', max: 120, label: '副标题' },
  label: { kind: 'text', max: 40, label: '标签' },
  target: { kind: 'text', max: 40, label: '目标时间' },
  names: { kind: 'text', max: 240, label: '名单' },
  current: { kind: 'text', max: 80, label: '当前节目' },
  next: { kind: 'text', max: 80, label: '下一个节目' },
  nextLabel: { kind: 'text', max: 40, label: '下一个标签' },
  queue: { kind: 'text', max: 2000, label: '后续节目' },
  textColor: { kind: 'color', label: '文字颜色' },
  accentColor: { kind: 'color', label: '强调色' },
  x: { kind: 'number', min: 0, max: 1920, label: '水平 X' },
  y: { kind: 'number', min: 0, max: 1080, label: '垂直 Y' },
  scale: { kind: 'number', min: 0.25, max: 3, label: '大小' },
  opacity: { kind: 'number', min: 0, max: 100, label: '不透明度' },
  weight: { kind: 'number', min: 150, max: 700, label: '字重' },
  slotCount: { kind: 'number', min: 1, max: 4, label: '槽位数量' },
  style: { kind: 'choice', values: ['h', 'g', 'i'], label: '样式' },
  customColors: { kind: 'boolean', label: '自定义颜色' },
  autoHideAfterTear: { kind: 'boolean', label: '撕开票根后自动隐藏' },
  autoLoadLyrics: { kind: 'boolean', label: '切节目自动预载歌词' },
  activeSlot: { kind: 'number', min: 0, max: 3, label: '当前主持人' },
  displayMode: { kind: 'choice', values: ['auto', 'single', 'multi'], label: '主持人显示模式' },
  focusMode: { kind: 'choice', values: ['equal', 'spotlight'], label: '多人聚焦模式' },
  stretch: { kind: 'stretch', label: '倒计时暗延状态' },
  scrollMode: { kind: 'choice', values: ['scroll', 'static'], label: '公告模式' },
  lyricStyle: { kind: 'choice', values: ['bar', 'apple'], label: '歌词样式' },
  lyricAlign: { kind: 'choice', values: ['left', 'center', 'right'], label: '歌词对齐' },
  lyricKaraoke: { kind: 'boolean', label: '逐字显示' },
  text: { kind: 'text', max: 1000, label: '公告内容' },
  speed: { kind: 'number', min: 30, max: 240, label: '滚动速度' },
  boxWidth: { kind: 'number', min: 480, max: 1920, label: '框体宽度' },
  presets: { kind: 'presets', maxItems: 30, maxLength: 240, label: '常用公告' },
  viewMode: { kind: 'choice', values: ['single', 'ranking', 'awards'], label: '评分卡模式' },
  boardTitle: { kind: 'text', max: 40, label: '榜单标题' },
  topCount: { kind: 'number', min: 1, max: 12, label: '榜单显示人数' },
};
// Fields that older settings files may lack; a missing value takes the default.
const OPTIONAL_DEFAULTS = {
  logo: { variant: 'school' },
  hosts: { style: 'h', customColors: false, activeSlot: 0, displayMode: 'auto', focusMode: 'equal' },
  program: { autoHideAfterTear: false, autoLoadLyrics: true },
  eventMark: { showMark: true, label: '烟洲中学', title: '第四届歌手大赛', textColor: '#F5E2BC' },
  lyrics: { lyricStyle: 'bar', lyricAlign: 'left', lyricKaraoke: true, boxWidth: 1440 },
  speech: { boxWidth: 1440 },
  countdown: { stretch: null },
  ticker: { scrollMode: 'scroll', label: '现场通知', text: '', speed: 90, boxWidth: 1728, presets: [], accentColor: '#772B2C', textColor: '#F4F0E8' },
  scoreboard: { viewMode: 'single', label: '现场得分', boardTitle: '实时得分榜', topCount: 5 },
};

const MODULE_FIELDS = {
  logo: ['visible', 'variant', 'showMark', 'title', 'subtitle', 'textColor', 'weight', 'x', 'y', 'scale', 'opacity'],
  hosts: ['visible', 'label', 'names', 'slotCount', 'activeSlot', 'displayMode', 'focusMode', 'style', 'customColors', 'accentColor', 'textColor', 'x', 'y', 'scale', 'opacity'],
  program: ['visible', 'autoHideAfterTear', 'autoLoadLyrics', 'label', 'current', 'nextLabel', 'next', 'queue', 'accentColor', 'textColor', 'x', 'y', 'scale', 'opacity'],
  lyrics: ['visible', 'lyricStyle', 'lyricAlign', 'lyricKaraoke', 'accentColor', 'textColor', 'boxWidth', 'x', 'y', 'scale', 'opacity'],
  speech: ['visible', 'textColor', 'boxWidth', 'x', 'y', 'scale', 'opacity'],
  eventMark: ['visible', 'showMark', 'label', 'title', 'textColor', 'x', 'y', 'scale', 'opacity'],
  countdown: ['visible', 'label', 'target', 'stretch', 'textColor', 'x', 'y', 'scale', 'opacity'],
  ticker: ['visible', 'scrollMode', 'label', 'text', 'speed', 'boxWidth', 'presets', 'accentColor', 'textColor', 'x', 'y', 'scale', 'opacity'],
  scoreboard: ['visible', 'viewMode', 'label', 'boardTitle', 'topCount', 'x', 'y', 'scale', 'opacity'],
};

const clone = (value) => structuredClone(value);

export const DEFAULT_SETTINGS = {
  version: 5,
  canvas: { width: 1920, height: 1080 },
  modules: {
    logo: {
      visible: true,
      variant: 'school',
      showMark: true,
      title: 'YZBTVS',
      subtitle: '',
      textColor: '#FFFFFF',
      weight: 500,
      x: 112,
      y: 70,
      scale: 1,
      opacity: 100,
      animation: clone(DEFAULT_ANIMATION),
    },
    hosts: {
      visible: false,
      label: '主持人',
      names: '张三\n李四',
      slotCount: 4,
      activeSlot: 0,
      displayMode: 'auto',
      focusMode: 'equal',
      style: 'h',
      customColors: false,
      accentColor: '#71C4DE',
      textColor: '#2C2C2E',
      x: 96,
      y: 912,
      scale: 1,
      opacity: 100,
      animation: clone(DEFAULT_ANIMATION),
    },
    program: {
      visible: false,
      autoHideAfterTear: false,
      autoLoadLyrics: true,
      label: '正在演出',
      current: '节目名称',
      nextLabel: '接下来',
      next: '下一个节目',
      accentColor: '#A69AF5',
      textColor: '#F4F0E8',
      x: 1280,
      y: 770,
      scale: 1,
      opacity: 100,
      animation: clone(DEFAULT_ANIMATION),
    },
    lyrics: {
      visible: true, lyricStyle: 'bar', lyricAlign: 'left', lyricKaraoke: true, accentColor: '#F4F0E8', textColor: '#F4F0E8', boxWidth: 1440,
      x: 240, y: 678, scale: 1, opacity: 100,
      animation: { enter: 'none', exit: 'none', duration: 200 },
      ...clone(DEFAULT_LYRICS),
    },
    speech: {
      visible: false, textColor: '#F4F0E8', boxWidth: 1440,
      x: 240, y: 848, scale: 1, opacity: 100,
      animation: { enter: 'fade', exit: 'fade', duration: 200 },
    },
    eventMark: {
      visible: true, showMark: true, label: '烟洲中学', title: '第四届歌手大赛', textColor: '#F5E2BC',
      x: 1460, y: 928, scale: 1, opacity: 100,
      animation: { enter: 'none', exit: 'none', duration: 200 },
    },
    countdown: {
      visible: false, label: '距离开始', target: '', stretch: null, textColor: '#F4F0E8',
      x: 760, y: 96, scale: 1, opacity: 100,
      animation: { enter: 'fade-up', exit: 'fade-down', duration: 400 },
    },
    ticker: {
      visible: false,
      scrollMode: 'scroll',
      label: '现场通知',
      text: '欢迎收看中山市烟洲中学直播',
      speed: 90,
      boxWidth: 1728,
      presets: [
        '欢迎收看中山市烟洲中学直播',
        '中场休息 10 分钟，精彩节目稍后继续',
        '请下一组参赛选手提前到舞台左侧候场',
      ],
      accentColor: '#772B2C',
      textColor: '#F4F0E8',
      x: 96,
      y: 956,
      scale: 1,
      opacity: 100,
      animation: { enter: 'fade-up', exit: 'fade-down', duration: 400 },
    },
    scoreboard: {
      visible: false,
      viewMode: 'single',
      label: '现场得分',
      boardTitle: '实时得分榜',
      topCount: 5,
      x: 1360,
      y: 520,
      scale: 1,
      opacity: 100,
      animation: { enter: 'fade-up', exit: 'fade-down', duration: 500 },
      ...defaultScoreboardManagement(),
    },
  },
};

for (const kind of ['hosts', 'program']) Object.assign(DEFAULT_SETTINGS.modules[kind], defaultManagement(kind, DEFAULT_SETTINGS.modules[kind]));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.ogg': 'audio/ogg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateField(field, value, moduleId = '') {
  const rule = FIELD_RULES[field];
  if (field === 'slotCount' && !Number.isInteger(value)) throw new Error('槽位数量必须是整数。');
  if (field === 'activeSlot' && !Number.isInteger(value)) throw new Error('当前主持人必须是整数。');
  if (field === 'topCount' && !Number.isInteger(value)) throw new Error('榜单显示人数必须是整数。');
  if (rule.kind === 'presets') {
    if (!Array.isArray(value) || value.length > rule.maxItems) {
      throw new Error(`${rule.label}最多 ${rule.maxItems} 条。`);
    }
    return value.map((item) => {
      if (typeof item !== 'string' || !item.trim() || [...item].length > rule.maxLength || CONTROL_CHARS.test(item)) {
        throw new Error(`${rule.label}每条不能为空且最多 ${rule.maxLength} 个字符。`);
      }
      return item.trim();
    });
  }
  if (rule.kind === 'stretch') {
    if (value === null) return null;
    if (!isObject(value)) throw new Error(`${rule.label}格式无效。`);
    const allowed = ['anchorAt', 'anchorDisplayMs', 'realEndAt', 'pace'];
    if (Object.keys(value).some((key) => !allowed.includes(key))) {
      throw new Error(`${rule.label}包含不支持的字段。`);
    }
    const { anchorAt, anchorDisplayMs, realEndAt, pace } = value;
    if (![anchorAt, anchorDisplayMs, realEndAt, pace].every((n) => typeof n === 'number' && Number.isFinite(n))) {
      throw new Error(`${rule.label}必须为有效数字。`);
    }
    if (anchorDisplayMs < 0 || anchorDisplayMs > 7 * 86400_000 || realEndAt < anchorAt) {
      throw new Error(`${rule.label}时间范围无效。`);
    }
    if (pace < 0.55 || pace > 1) {
      throw new Error(`${rule.label}流速系数必须在 0.55–1.0 之间。`);
    }
    return {
      anchorAt: Math.round(anchorAt),
      anchorDisplayMs: Math.round(anchorDisplayMs),
      realEndAt: Math.round(realEndAt),
      pace: Math.round(pace * 10000) / 10000,
    };
  }
  if (rule.kind === 'boolean') {
    if (typeof value !== 'boolean') throw new Error(`${rule.label}必须是布尔值。`);
    return value;
  }
  if (rule.kind === 'text') {
    if (typeof value !== 'string') throw new Error(`${rule.label}必须是文本。`);
    if ([...value].length > rule.max) throw new Error(`${rule.label}最多 ${rule.max} 个字符。`);
    if (CONTROL_CHARS.test(value)) throw new Error(`${rule.label}包含不支持的控制字符。`);
    if (field === 'queue' && value.split(/\r?\n/u).some((line) => [...line.trim()].length > FIELD_RULES.next.max)) {
      throw new Error('后续节目每行最多 80 个字符。');
    }
    return value;
  }
  if (rule.kind === 'choice') {
    if (!rule.values.includes(value)) throw new Error(`${rule.label}无效，可选：${rule.values.join(' / ')}。`);
    return value;
  }
  if (rule.kind === 'color') {
    if (typeof value !== 'string' || !/^#[\da-f]{6}$/i.test(value)) {
      throw new Error('颜色需要使用六位 HEX 格式，例如 #71C4DE。');
    }
    return value.toUpperCase();
  }
  const maxBound = field === 'boxWidth' && (moduleId === 'lyrics' || moduleId === 'speech') ? 1760 : rule.max;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < rule.min || value > maxBound) {
    throw new Error(`${rule.label} 的有效范围是 ${rule.min}–${maxBound}。`);
  }
  return Math.round(value * 1000) / 1000;
}

function validateAnimationPreset(key, value) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !ANIMATION_PRESETS.includes(value)) throw new Error('动画预设无效。');
  return value;
}

function validateAnimationDuration(value) {
  if (value === undefined) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 100 || value > 3000) {
    throw new Error('动画时长应为 100–3000 毫秒。');
  }
  return Math.round(value);
}

function validateAnimationPatch(patch) {
  if (!isObject(patch) || Object.keys(patch).length === 0) throw new Error('动画设置不能为空。');
  const result = {};
  for (const [key, value] of Object.entries(patch)) {
    if (key === 'enter' || key === 'exit') result[key] = validateAnimationPreset(key, value);
    else if (key === 'duration') result.duration = validateAnimationDuration(value);
    else throw new Error(`不支持的动画设置项：${key}`);
  }
  return result;
}

function validateAnimation(animation) {
  if (!isObject(animation)) throw new Error('动画设置格式不正确。');
  for (const key of Object.keys(animation)) {
    if (!['enter', 'exit', 'duration'].includes(key)) throw new Error(`不支持的动画设置项：${key}`);
  }
  const enter = validateAnimationPreset('enter', animation.enter);
  const exit = validateAnimationPreset('exit', animation.exit);
  const duration = validateAnimationDuration(animation.duration);
  if (enter === undefined || exit === undefined || duration === undefined) {
    throw new Error('settings.json 缺少动画设置。');
  }
  return { enter, exit, duration };
}

function validateModulePatch(moduleId, patch) {
  if (!isObject(patch) || Object.keys(patch).length === 0) throw new Error('修改内容不能为空。');
  const allowed = new Set([...MODULE_FIELDS[moduleId], 'animation']);
  const result = {};
  for (const [key, value] of Object.entries(patch)) {
    if (!allowed.has(key)) throw new Error(`不支持的设置项：${key}`);
    result[key] = key === 'animation' ? validateAnimationPatch(value) : validateField(key, value, moduleId);
  }
  return result;
}

function validateModule(moduleId, module) {
  if (!isObject(module)) throw new Error(`settings.json 缺少模块：${moduleId}`);
  const allowed = new Set([...MODULE_FIELDS[moduleId], 'animation']);
  if (moduleId === 'hosts') ['people', 'slots'].forEach((key) => allowed.add(key));
  if (moduleId === 'logo') allowed.add('color');
  if (moduleId === 'program') ['items', 'selectedId'].forEach((key) => allowed.add(key));
  // v10 测试版曾保存 program.cardStyle（ticket / classic）；现在只有票根卡，读到时直接忽略。
  if (moduleId === 'program') allowed.add('cardStyle');
  if (moduleId === 'scoreboard') ['entries', 'selectedId', 'awards', 'mode', 'awardFilter'].forEach((key) => allowed.add(key));
  if (moduleId === 'lyrics') {
    Object.keys(DEFAULT_LYRICS).forEach((key) => allowed.add(key));
    allowed.add('song');
    allowed.add('songOrder');
    allowed.add('preparedSong'); // 忽略旧设置中的候场状态。
  }
  // v5 曾保存主持人字幕的停顿清屏秒数；现在不再自动清屏，读到时直接忽略。
  if (moduleId === 'speech') allowed.add('holdSeconds');
  for (const key of Object.keys(module)) {
    if (!allowed.has(key)) throw new Error(`不支持的设置项：${moduleId}.${key}`);
  }
  const result = {};
  for (const field of MODULE_FIELDS[moduleId]) {
    if (field === 'queue' && !Object.hasOwn(module, field)) continue;
    if (!Object.hasOwn(module, field) && Object.hasOwn(OPTIONAL_DEFAULTS[moduleId] ?? {}, field)) {
      result[field] = OPTIONAL_DEFAULTS[moduleId][field];
      continue;
    }
    // A style saved by an earlier version (or any unknown name) falls back to the default style.
    if (FIELD_RULES[field].kind === 'choice' && !FIELD_RULES[field].values.includes(module[field])) {
      result[field] = OPTIONAL_DEFAULTS[moduleId][field];
      continue;
    }
    if (!Object.hasOwn(module, field)) throw new Error(`settings.json 缺少设置项：${moduleId}.${field}`);
    result[field] = validateField(field, module[field], moduleId);
  }
  result.animation = validateAnimation(module.animation);
  if (moduleId !== 'lyrics') {
    if ((moduleId === 'hosts' && ('people' in module || 'slots' in module)) ||
        (moduleId === 'program' && ('items' in module || 'selectedId' in module))) {
      Object.assign(result, validateManagement(module, moduleId));
    }
    if (moduleId === 'scoreboard') {
      Object.assign(result, validateScoreboardManagement(module));
    }
    return result;
  }
  const { songOrder } = module;
  if (songOrder !== undefined && (!Array.isArray(songOrder) ||
      songOrder.some((id) => typeof id !== 'string' || !/^[0-9a-f]{32}$/u.test(id)) ||
      new Set(songOrder).size !== songOrder.length)) {
    throw new Error('歌曲播放顺序无效。');
  }
  return { ...result, ...validateLyricSettings(module), ...(module.song !== undefined && {
    song: validateSongReference(module.song),
  }), ...(songOrder !== undefined && { songOrder }) };
}

function validateSettings(settings) {
  if (!isObject(settings) || settings.version !== 5) {
    throw new Error('settings.json 格式不正确：版本应为 5。');
  }
  if (!isObject(settings.canvas) || settings.canvas.width !== 1920 || settings.canvas.height !== 1080) {
    throw new Error('settings.json 格式不正确，画布应为 1920 × 1080。');
  }
  if (!isObject(settings.modules)) throw new Error('settings.json 缺少包装模块设置。');
  for (const key of Object.keys(settings.modules)) {
    if (!MODULE_IDS.includes(key)) throw new Error(`settings.json 包含未知模块：${key}`);
  }
  const modules = {};
  for (const moduleId of MODULE_IDS) {
    const module = Object.hasOwn(settings.modules, moduleId) ? settings.modules[moduleId] : clone(DEFAULT_SETTINGS.modules[moduleId]);
    modules[moduleId] = validateModule(moduleId, module);
  }
  return {
    version: 5,
    canvas: { width: 1920, height: 1080 },
    modules,
    ...(Object.hasOwn(settings, 'layout') && { layout: validateLayout(settings.layout) }),
    ...(Object.hasOwn(settings, 'curtain') && { curtain: validateCurtain(settings.curtain) }),
    ...(Object.hasOwn(settings, 'notes') && { notes: validateNotes(settings.notes) }),
  };
}

/** 导播现场便签（可选）：多端实时同步并随设置落盘，旧文件缺省为空。 */
function validateNotes(notes) {
  if (typeof notes !== 'string') throw new Error('导播便签必须是文字。');
  const normalized = notes.replace(/\r\n?/gu, '\n');
  if ([...normalized].length > MAX_NOTES_LENGTH || CONTROL_CHARS.test(normalized) || normalized.includes('\u007F')) {
    throw new Error(`导播便签最多 ${MAX_NOTES_LENGTH} 字，且不能包含控制字符。`);
  }
  return normalized;
}

/** 画面整体设置（可选）：autoAvoid 自动避让，缺省视为开启，旧文件不需要补写。 */
function validateLayout(layout, partial = false) {
  if (!isObject(layout)) throw new Error('画面设置格式不正确。');
  for (const key of Object.keys(layout)) {
    if (key !== 'autoAvoid') throw new Error(`不支持的画面设置：${key}`);
  }
  if (!partial && !Object.hasOwn(layout, 'autoAvoid')) throw new Error('画面设置缺少 autoAvoid。');
  if (Object.hasOwn(layout, 'autoAvoid') && typeof layout.autoAvoid !== 'boolean') throw new Error('自动避让必须是开或关。');
  return { ...layout };
}

/** 独立幕布倒计时设置（与画面 07 倒计时互不干扰，仅随朱红幕正中下方显示）。 */
function validateCurtainCountdown(countdown, partial = false) {
  if (!isObject(countdown)) throw new Error('幕布倒计时设置格式不正确。');
  const allowed = ['label', 'target', 'stretch'];
  for (const key of Object.keys(countdown)) {
    if (!allowed.includes(key)) throw new Error(`不支持的幕布倒计时设置：${key}`);
  }
  const result = {};
  if (Object.hasOwn(countdown, 'label')) {
    if (typeof countdown.label !== 'string' || [...countdown.label].length > 40 || CONTROL_CHARS.test(countdown.label)) {
      throw new Error('幕布倒计时标签最多 40 个字符且不能含控制字符。');
    }
    result.label = countdown.label;
  } else if (!partial) {
    result.label = DEFAULT_CURTAIN_COUNTDOWN.label;
  }
  if (Object.hasOwn(countdown, 'target')) {
    if (typeof countdown.target !== 'string' || [...countdown.target].length > 40 || CONTROL_CHARS.test(countdown.target)) {
      throw new Error('幕布倒计时目标时间格式无效。');
    }
    result.target = countdown.target;
  } else if (!partial) {
    result.target = DEFAULT_CURTAIN_COUNTDOWN.target;
  }
  if (Object.hasOwn(countdown, 'stretch')) {
    result.stretch = validateField('stretch', countdown.stretch);
  } else if (!partial) {
    result.stretch = DEFAULT_CURTAIN_COUNTDOWN.stretch;
  }
  return result;
}

/** 全屏最高层幕布设置（可选）：缺省视为关闭，旧文件不需要补写。 */
function validateCurtain(curtain, partial = false) {
  if (!isObject(curtain)) throw new Error('幕布设置格式不正确。');
  const allowed = [
    'mode', 'title', 'subtitle', 'wingLeft', 'wingRight', 'year', 'seal', 'cornerBadge',
    'showMark', 'showCountdown', 'blackTitle', 'blackSubtitle', 'blackShowText', 'countdown',
  ];
  for (const key of Object.keys(curtain)) {
    if (!allowed.includes(key)) throw new Error(`不支持的幕布设置：${key}`);
  }
  const result = {};
  if (Object.hasOwn(curtain, 'mode') || !partial) {
    const mode = curtain.mode ?? DEFAULT_CURTAIN.mode;
    if (!CURTAIN_MODES.includes(mode)) throw new Error(`幕布模式无效，可选：${CURTAIN_MODES.join(' / ')}。`);
    result.mode = mode;
  }
  const textRules = [
    ['title', 60, '幕布主标题'],
    ['subtitle', 80, '幕布副标题'],
    ['wingLeft', 16, '幕布左翼题词'],
    ['wingRight', 16, '幕布右翼题词'],
    ['year', 12, '幕布年份'],
    ['seal', 6, '幕布竖排小印'],
    ['cornerBadge', 6, '幕布左上角印'],
    ['blackTitle', 60, '黑幕应急主标题'],
    ['blackSubtitle', 80, '黑幕应急副标题'],
  ];
  for (const [key, max, label] of textRules) {
    if (Object.hasOwn(curtain, key)) {
      if (typeof curtain[key] !== 'string' || [...curtain[key]].length > max || CONTROL_CHARS.test(curtain[key])) {
        throw new Error(`${label}最多 ${max} 个字符且不能含控制字符。`);
      }
      result[key] = curtain[key];
    } else if (!partial) {
      result[key] = DEFAULT_CURTAIN[key];
    }
  }
  if (Object.hasOwn(curtain, 'showMark')) {
    if (typeof curtain.showMark !== 'boolean') throw new Error('幕布校徽开关必须是布尔值。');
    result.showMark = curtain.showMark;
  } else if (!partial) {
    result.showMark = DEFAULT_CURTAIN.showMark;
  }
  if (Object.hasOwn(curtain, 'showCountdown')) {
    if (typeof curtain.showCountdown !== 'boolean') throw new Error('幕布倒计时开关必须是布尔值。');
    result.showCountdown = curtain.showCountdown;
  } else if (!partial) {
    result.showCountdown = DEFAULT_CURTAIN.showCountdown;
  }
  if (Object.hasOwn(curtain, 'blackShowText')) {
    if (typeof curtain.blackShowText !== 'boolean') throw new Error('黑幕应急文案开关必须是布尔值。');
    result.blackShowText = curtain.blackShowText;
  } else if (!partial) {
    result.blackShowText = DEFAULT_CURTAIN.blackShowText;
  }
  if (Object.hasOwn(curtain, 'countdown')) {
    result.countdown = validateCurtainCountdown(curtain.countdown, partial);
  } else if (!partial) {
    result.countdown = clone(DEFAULT_CURTAIN_COUNTDOWN);
  }
  return result;
}

/** 人物条中实际上屏的槽位序号（4 个槽位直接按勾选状态动态决定人数）。 */
function shownSlots(hosts) {
  return (hosts.slots ?? []).slice(0, 4).flatMap((slot, index) => (!slot.hidden && slot.personId ? [index] : []));
}

/** Upgrade older settings files stepwise to the current schema
 *  (v3 added logo.showMark, v4 logo.weight, v5 hosts.slotCount). */
export function migrateSettings(raw) {
  if (!isObject(raw)) return raw;
  let settings = raw;
  if (settings.version === 1 && isObject(settings.logo)) {
    const logo = clone(DEFAULT_SETTINGS.modules.logo);
    for (const field of MODULE_FIELDS.logo) {
      if (field === 'showMark' || field === 'weight') continue;
      if (Object.hasOwn(settings.logo, field)) logo[field] = settings.logo[field];
    }
    settings = {
      version: 2,
      canvas: { width: 1920, height: 1080 },
      modules: {
        logo,
        hosts: clone(DEFAULT_SETTINGS.modules.hosts),
        program: clone(DEFAULT_SETTINGS.modules.program),
      },
    };
  }
  if (settings.version === 2 && isObject(settings.modules)) {
    const modules = clone(settings.modules);
    if (isObject(modules.logo)) modules.logo = { showMark: true, ...modules.logo };
    settings = { ...settings, version: 3, modules };
  }
  if (settings.version === 3 && isObject(settings.modules)) {
    const modules = clone(settings.modules);
    if (isObject(modules.logo) && !Object.hasOwn(modules.logo, 'weight')) modules.logo.weight = 500;
    settings = { ...settings, version: 4, modules };
  }
  if (settings.version === 4 && isObject(settings.modules)) {
    const modules = clone(settings.modules);
    // The legacy caption bar is white: a name in the old default near-white
    // would be unreadable, so only untouched defaults move to the dark ink.
    if (isObject(modules.hosts)) {
      if (!Object.hasOwn(modules.hosts, 'slotCount')) modules.hosts.slotCount = 2;
      if (modules.hosts.textColor === '#F4F0E8') modules.hosts.textColor = '#2C2C2E';
    }
    settings = { ...settings, version: 5, modules };
  }
  if (isObject(settings.modules?.eventMark) && Object.hasOwn(settings.modules.eventMark, 'kicker')) {
    // v5 的一版把活动角标上方小字保存成 kicker；现在统一用 label，读到时直接迁移。
    const modules = clone(settings.modules);
    const mark = modules.eventMark;
    if (!Object.hasOwn(mark, 'label')) mark.label = mark.kicker;
    delete mark.kicker;
    settings = { ...settings, modules };
  }
  if (isObject(settings.modules?.hosts) && settings.modules.hosts.displayMode === 'single') {
    // 旧版固定单人模式迁移为按勾选人数动态排版：仅保留原 activeSlot 在屏，避免升级后突然弹出多人。
    const modules = clone(settings.modules);
    const hosts = modules.hosts;
    const activeIdx = Math.min(3, Math.max(0, Math.trunc(Number(hosts.activeSlot) || 0)));
    const oldLimit = Math.min(4, Math.max(1, Math.trunc(Number(hosts.slotCount) || 2)));
    if (Array.isArray(hosts.slots)) {
      hosts.slots = hosts.slots.map((slot, index) => (
        isObject(slot)
          ? { ...slot, hidden: index !== activeIdx || index >= oldLimit || Boolean(slot.hidden) }
          : slot
      ));
    }
    hosts.slotCount = 4;
    hosts.displayMode = 'auto';
    settings = { ...settings, modules };
  }
  return settings;
}

function settingsForDisk(settings) {
  const lyrics = settings.modules.lyrics;
  if (!lyrics.song) return settings;
  return { ...settings, modules: { ...settings.modules, lyrics: { ...lyrics, doc: [] } } };
}

export async function createPackagingServer({
  settingsPath = path.join(ROOT, 'settings.json'),
  saveDelayMs = 120,
  rootDir = ROOT,
  asr,
  asrConfigPath = path.join(path.dirname(settingsPath), '.env'),
  lxMusic,
  coverFetch = null,
} = {}) {
  const resolveCoverFetch = () => coverFetch ?? globalThis.fetch;
  const lxMusicService = lxMusic ?? createLxMusicService();
  let settings;
  let savedAt;
  let hasSettings = false;
  let skippedSong = null;
  const library = await openLyricLibrary(path.join(path.dirname(settingsPath), 'config', 'lyrics'));
  try {
    const contents = await readFile(settingsPath, 'utf8');
    hasSettings = true;
    const raw = JSON.parse(contents);
    const migrated = migrateSettings(raw);
    const previousLyrics = migrated?.modules?.lyrics;
    let updatedSong = false;
    if (previousLyrics?.song !== undefined &&
        !library.list().some((entry) => entry.id === validateSongReference(previousLyrics.song).id)) {
      // 曲库里没有设置中引用的歌（例如干净解压、config/lyrics 未随包拷贝）：按未选歌处理，其余设置不变。
      // 不主动改写 settings.json；下次保存设置时自然去掉这条引用。
      const { id } = validateSongReference(previousLyrics.song);
      skippedSong = {
        id,
        message: `曲库中找不到上次使用的歌曲（编号 ${id.slice(0, 8)}），已跳过。请从曲库重新选择，或在歌词台导入 LRC。`,
      };
      delete previousLyrics.song;
      previousLyrics.doc = [];
      previousLyrics.transport = { ...previousLyrics.transport, position: 0 };
      if (previousLyrics.manual?.lines === null) {
        previousLyrics.manual = { ...previousLyrics.manual, index: null, current: '' };
      }
      console.warn(`[提示] 曲库中找不到歌曲（编号 ${id}），已跳过，请在歌词台重新选择或导入。曲库目录：${path.join(path.dirname(settingsPath), 'config', 'lyrics')}`);
    }
    if (previousLyrics?.song !== undefined) {
      const reference = validateSongReference(previousLyrics.song);
      const song = await library.load(reference.id);
      previousLyrics.doc = song.doc;
      if (reference.version !== song.version) {
        previousLyrics.song = { id: song.id, version: song.version };
        previousLyrics.transport = { ...previousLyrics.transport, position: 0 };
        if (previousLyrics.manual?.lines === null) {
          previousLyrics.manual = { ...previousLyrics.manual, index: null, current: '' };
        }
        updatedSong = true;
      }
    }
    settings = validateSettings(migrated);
    const needsManagement = !settings.modules.hosts.people || !settings.modules.program.items;
    if (needsManagement) {
      try {
        await copyFile(settingsPath, `${settingsPath}.pre-management.bak`, constants.COPYFILE_EXCL);
      } catch (error) { if (error.code !== 'EEXIST') throw error; }
      for (const kind of ['hosts', 'program']) {
        const module = settings.modules[kind];
        if (!(kind === 'hosts' ? module.people : module.items)) Object.assign(module, defaultManagement(kind, module));
      }
    }
    const currentLyrics = settings.modules.lyrics;
    const legacyDoc = !currentLyrics.song && currentLyrics.doc.length > 0;
    if (legacyDoc) {
      const song = await library.migrate(currentLyrics.doc);
      currentLyrics.song = { id: song.id, version: song.version };
    }
    const migratedSettings = needsManagement || legacyDoc || updatedSong || migrated !== raw || !Object.hasOwn(raw.modules, 'lyrics');
    if (migratedSettings) {
      try {
        const backup = legacyDoc || updatedSong ? 'pre-library' : 'pre-lyrics';
        await copyFile(settingsPath, `${settingsPath}.${backup}.bak`, constants.COPYFILE_EXCL);
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      await atomicWrite(settingsPath, settingsForDisk(settings));
    }
    savedAt = (await stat(settingsPath)).mtime.toISOString();
  } catch (error) {
    if (hasSettings || error.code !== 'ENOENT') throw new Error(`无法读取设置文件；原文件已保留。${error.message}`, { cause: error });
    settings = clone(DEFAULT_SETTINGS);
    await mkdir(path.dirname(settingsPath), { recursive: true });
    await atomicWrite(settingsPath, settings);
    savedAt = new Date().toISOString();
  }

  let revision = 0;
  let savedRevision = 0;
  let saveTimer;
  let writeQueue = Promise.resolve();
  let songQueue = Promise.resolve();
  let commandQueue = Promise.resolve();
  let closing = false;
  const clients = new Set();
  // 上屏先后顺序只保存在内存里（不写入 settings.json）：先出现的模块在前，自动避让时后出现的让开。
  let showOrder;
  let ticket = { cycle: 0, tornAt: null };
  let ticketHideTimer;
  let ticketHideGeneration = 0;
  let ticketHideForced = false;
  const cancelTicketHide = () => {
    clearTimeout(ticketHideTimer);
    ticketHideTimer = undefined;
    ticketHideForced = false;
    ticketHideGeneration += 1;
  };
  const stageSnapshot = () => ({ showOrder: [...getShowOrder()], ticket: { ...ticket } });
  const getShowOrder = () => (showOrder ??= MODULE_IDS.filter((id) => settings.modules[id].visible));
  const trackShown = (previous, next) => {
    if ((!previous.program.visible && next.program.visible) || previous.program.selectedId !== next.program.selectedId ||
        (!next.program.current && !next.program.next && (previous.program.current || previous.program.next))) {
      ticket = { cycle: ticket.cycle + 1, tornAt: null };
      cancelTicketHide();
    }
    if (!next.program.visible || (!ticketHideForced && !next.program.autoHideAfterTear)) cancelTicketHide();
    let order = getShowOrder();
    for (const id of MODULE_IDS) {
      const was = Boolean(previous[id]?.visible);
      const now = Boolean(next[id]?.visible);
      let bump = !was && now;
      if (id === 'hosts' && was && now) {
        const before = new Set(shownSlots(previous.hosts));
        bump = shownSlots(next.hosts).some((index) => !before.has(index));
      }
      if (!now) order = order.filter((entry) => entry !== id);
      else if (bump || !order.includes(id)) order = [...order.filter((entry) => entry !== id), id];
    }
    showOrder = order;
  };
  const getClientSummary = () => {
    const counts = { total: clients.size, overlay: 0, control: 0, lyrics: 0, dock: 0, other: 0 };
    for (const client of clients) {
      const role = client.meta?.role || 'other';
      if (Object.hasOwn(counts, role)) counts[role] += 1;
      else counts.other += 1;
    }
    return counts;
  };
  const getDiagnostics = () => {
    const songs = orderedSongs();
    const songIds = new Set(songs.map((s) => s.id));
    const songNames = new Set(songs.map((s) => String(s.title || '').normalize('NFKC').trim().toLowerCase()).filter(Boolean));
    const programItems = settings.modules.program?.items ?? [];
    let boundPrograms = 0;
    let missingPrograms = 0;
    for (const item of programItems) {
      if (!item?.title) continue;
      const linked = item.songId && songIds.has(item.songId);
      const byName = songNames.has(String(item.title).normalize('NFKC').trim().toLowerCase());
      if (linked || byName) boundPrograms += 1;
      else missingPrograms += 1;
    }
    const addr = server.address();
    return {
      ok: true,
      serverNow: Date.now(),
      uptimeSeconds: Math.round(process.uptime()),
      pid: process.pid,
      port: addr?.port ?? null,
      lanAddress: primaryLanAddress(),
      revision,
      savedRevision,
      savedAt,
      clients: getClientSummary(),
      asr: {
        configured: capture.configured,
        phase: recognition.phase,
        owner: recognition.owner,
        model: capture.model,
        testing: capture.testing,
        message: capture.message,
      },
      library: {
        songCount: songs.length,
        coverCount: songs.filter((s) => Boolean(s.coverUrl)).length,
        programCount: programItems.length,
        boundPrograms,
        missingPrograms,
      },
    };
  };
  const getState = () => ({ type: 'state', settings: clone(settings), stage: stageSnapshot(), revision, savedRevision, savedAt });
  const getWireState = () => {
    const { doc, manual, songOrder, ...module } = settings.modules.lyrics;
    const { lines, ...manualState } = manual;
    return {
      type: 'state', revision, savedRevision, savedAt,
      serverNow: Date.now(),
      stage: stageSnapshot(),
      settings: {
        ...settings,
        modules: {
          ...settings.modules,
          lyrics: { ...module, ...(!doc.length && { doc }), manual: lines?.length ? manualState : manual },
        },
      },
    };
  };
  const send = (client, message) => {
    if (client.readyState === WebSocket.OPEN) client.send(JSON.stringify(message));
  };
  const broadcast = (message) => {
    for (const client of clients) send(client, message);
  };
  const scheduleTicketHide = ({ forceHide = false } = {}) => {
    cancelTicketHide();
    if ((!forceHide && !settings.modules.program.autoHideAfterTear) || ticket.tornAt === null) return;
    const tornTicket = ticket;
    const generation = ticketHideGeneration;
    ticketHideForced = forceHide;
    ticketHideTimer = setTimeout(() => {
      ticketHideTimer = undefined;
      // 与控制指令串行执行，避免资料库保存期间旧节目把新节目隐藏。
      const task = commandQueue.then(() => {
        const program = settings.modules.program;
        if (closing || generation !== ticketHideGeneration || ticket !== tornTicket || !program.visible ||
            (!forceHide && !program.autoHideAfterTear)) return;
        const next = { ...settings, modules: { ...settings.modules, program: { ...program, visible: false } } };
        trackShown(settings.modules, next.modules);
        settings = next;
        revision += 1;
        broadcast(getWireState());
        scheduleSave();
      });
      commandQueue = task.catch(() => {});
    }, PROGRAM_TEAR_DURATION_MS);
    ticketHideTimer.unref();
  };
  const lyrics = createLyricsSession(settings.modules.lyrics, () => publishLyrics());
  const activeSongId = () => settings.modules.lyrics.song?.id ?? null;
  const activeSongMeta = () => {
    const id = activeSongId();
    if (!id) return null;
    const entry = library.list().find((song) => song.id === id);
    return entry ? { id: entry.id, title: entry.title, artist: entry.artist || '' } : null;
  };
  const lyricState = (include, id) => ({
    type: 'lyrics:state', ...lyrics.snapshot(include), songId: activeSongId(), song: activeSongMeta(), revision, savedRevision, id,
  });
  function orderedSongs() {
    const songs = new Map(library.list().map((song) => [song.id, song]));
    const ordered = [];
    for (const id of settings.modules.lyrics.songOrder ?? []) {
      if (songs.has(id)) ordered.push(songs.get(id));
      songs.delete(id);
    }
    return [...ordered, ...songs.values()];
  }
  const songState = () => ({
    type: 'lyrics:songs', songs: orderedSongs(), activeId: activeSongId(),
    ...(skippedSong && { skipped: { ...skippedSong } }),
  });

  function moveSong(payload, id) {
    if (!isObject(payload) || Object.keys(payload).length !== 2 ||
        typeof payload.id !== 'string' || ![-1, 1].includes(payload.direction)) {
      throw new Error('歌曲排序操作无效。');
    }
    const order = orderedSongs().map((song) => song.id);
    const from = order.indexOf(payload.id);
    if (from < 0) throw new Error('曲库中找不到这首歌。');
    const to = from + payload.direction;
    if (to < 0 || to >= order.length) return;
    order.splice(from, 1);
    order.splice(to, 0, payload.id);
    settings.modules.lyrics.songOrder = order;
    broadcast(songState());
    publishLyrics(undefined, id);
  }

  function bindSongToProgram(programId, songId) {
    if (typeof programId !== 'string' || !programId.trim() || !songId) return false;
    const program = settings.modules.program;
    if (!Array.isArray(program?.items)) return false;
    let found = false;
    const nextItems = program.items.map((item) => {
      if (item.id !== programId) return item;
      found = true;
      return item.songId === songId ? item : { ...item, songId };
    });
    if (!found) return false;
    settings = {
      ...settings,
      modules: {
        ...settings.modules,
        program: { ...program, items: nextItems },
      },
    };
    revision += 1;
    broadcast(getWireState());
    scheduleSave();
    return true;
  }

  async function persistSongCover(songId, rawCoverUrl, prefetched = null) {
    if (typeof rawCoverUrl !== 'string') return '';
    const trimmed = rawCoverUrl.trim();
    if (!trimmed || trimmed.length > 2048 || CONTROL_CHARS.test(trimmed)) return '';
    const fetched = prefetched ?? await fetchAllowedCover(trimmed, resolveCoverFetch());
    if (!fetched.ok) return '';
    try {
      return await library.saveCover(songId, fetched.buffer, fetched.ext);
    } catch (err) {
      console.warn(`保存歌曲封面失败（${songId}）：${err?.message || '未知错误'}`);
      return '';
    }
  }

  async function saveSongOnly(payload, id, client, prefetchedCover = null) {
    const keys = ['doc', 'title', 'artist', 'replaceId', 'saveKey', 'programId', 'coverUrl'];
    if (!isObject(payload) || Object.keys(payload).some((key) => !keys.includes(key)) ||
        (payload.replaceId !== undefined && typeof payload.title !== 'string') ||
        (payload.programId !== undefined && payload.programId !== null && typeof payload.programId !== 'string') ||
        (payload.coverUrl !== undefined && payload.coverUrl !== null && typeof payload.coverUrl !== 'string')) {
      throw new Error('歌曲入库格式无效。');
    }
    const order = orderedSongs().map((song) => song.id);
    const song = await library.save(
      payload.title === undefined ? '未命名歌曲' : payload.title,
      payload.doc,
      payload.replaceId,
      payload.saveKey,
      payload.artist,
    );
    const savedCoverUrl = payload.coverUrl ? await persistSongCover(song.id, payload.coverUrl, prefetchedCover) : '';
    if (!order.includes(song.id)) {
      settings.modules.lyrics.songOrder = [...order, song.id];
      revision += 1;
      scheduleSave();
    }
    const boundProgram = bindSongToProgram(payload.programId, song.id);
    broadcast(songState());
    send(client, {
      type: 'lyrics:saved',
      id,
      song: { id: song.id, title: song.title, artist: song.artist, version: song.version, coverUrl: savedCoverUrl || song.coverUrl || '' },
      programId: payload.programId || null,
      boundProgram,
    });
  }

  async function changeSong(type, payload, id, prefetchedCover = null) {
    const keys = type === 'lyrics:load' ? ['doc', 'title', 'artist', 'replaceId', 'saveKey', 'programId', 'coverUrl'] : ['id'];
    if (!isObject(payload) || Object.keys(payload).some((key) => !keys.includes(key)) ||
        (type === 'lyrics:load' && payload.replaceId !== undefined && typeof payload.title !== 'string') ||
        (type === 'lyrics:load' && payload.programId !== undefined && payload.programId !== null && typeof payload.programId !== 'string') ||
        (type === 'lyrics:load' && payload.coverUrl !== undefined && payload.coverUrl !== null && typeof payload.coverUrl !== 'string')) {
      throw new Error('歌曲操作格式无效。');
    }
    const order = orderedSongs().map((song) => song.id);
    const song = type === 'lyrics:load'
      ? await library.save(payload.title === undefined ? '未命名歌曲' : payload.title, payload.doc, payload.replaceId, payload.saveKey, payload.artist)
      : await library.load(payload.id);
    if (type === 'lyrics:load' && payload.coverUrl) {
      await persistSongCover(song.id, payload.coverUrl, prefetchedCover);
    }
    const include = lyrics.apply('lyrics:load', { doc: song.doc });
    if (!order.includes(song.id)) {
      settings.modules.lyrics.songOrder = [...order, song.id];
    }
    settings.modules.lyrics.song = { id: song.id, version: song.version };
    skippedSong = null;
    if (type === 'lyrics:load' && payload.programId) {
      bindSongToProgram(payload.programId, song.id);
    }
    broadcast(songState());
    publishLyrics(include, id);
    broadcast({ type: 'program:lyric-cue', status: 'dismissed', songId: song.id });
    broadcast(asrState());
  }
  const speech = createSpeechSession({ onChange: broadcast });
  let recognition = { phase: 'idle', owner: null, resultOwner: null, message: '', partial: '', finals: [] };
  const capture = createAsrCapture({
    ...(asr ?? await readDashScopeConfig(asrConfigPath)),
    onService() {
      if (recognition.phase === 'error') recognition = { ...recognition, phase: 'idle', message: '' };
      broadcast(asrState());
    },
    onStatus(status) {
      recognition = {
        ...recognition, ...status, partial: '',
        ...(status.phase === 'loading' && { resultOwner: status.owner, finals: [] }),
      };
      if (status.phase !== 'listening') speech.clear();
      broadcast(asrState());
    },
    onResult(event) {
      const listening = recognition.phase === 'listening';
      if (listening && recognition.owner === 'speech') speech.accept(event);
      if (event.final) {
        recognition = {
          ...recognition, partial: '',
          finals: [...recognition.finals, { text: event.text, at: Date.now() }].slice(-20),
        };
      } else recognition = { ...recognition, partial: event.text };
      if (listening && recognition.owner === 'lyrics' && event.final &&
          Number.isFinite(event.at) && lyrics.correct(event)) {
        const { from, to } = lyrics.correction().history[0];
        publishLyrics(undefined, undefined, to - from);
      }
      broadcast(asrState());
    },
  });
  const asrState = () => ({
    type: 'lyrics:asr', ...recognition, configured: capture.configured, testing: capture.testing,
    credentialsEditable: true, workspaceId: capture.workspaceId,
    model: capture.model,
    serviceMessage: capture.message, correction: lyrics.correction(),
  });

  function scheduleSave() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(queueSave, saveDelayMs);
  }

  function checkpointLyrics() {
    settings.modules.lyrics = { ...settings.modules.lyrics, ...lyrics.persisted() };
    revision += 1;
  }

  function publishLyrics(include, id, correctionDelta) {
    checkpointLyrics();
    broadcast({ ...lyricState(include, id), correctionDelta });
    scheduleSave();
  }

  const lyricHeartbeat = setInterval(() => broadcast(lyricState()), 2000);
  const lyricCheckpoint = setInterval(() => {
    if (lyrics.checkpointNeeded()) publishLyrics();
  }, 5000);
  lyricHeartbeat.unref();
  lyricCheckpoint.unref();

  function queueSave() {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    const task = writeQueue.catch(() => {}).then(async () => {
      const snapshot = clone(settingsForDisk(settings));
      const targetRevision = revision;
      await atomicWrite(settingsPath, snapshot);
      savedRevision = targetRevision;
      savedAt = new Date().toISOString();
      broadcast({ type: 'saved', revision: savedRevision, savedAt });
    });
    writeQueue = task;
    task.catch((error) => {
      console.error('设置保存失败：', error.message);
      broadcast({ type: 'error', scope: 'save', message: '本地设置保存失败，请检查文件是否可写。当前画面仍保持最新状态。' });
    });
    return task;
  }

  const server = http.createServer(async (req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' });
      res.end('Method not allowed');
      return;
    }
    try {
      const url = new URL(req.url, 'http://localhost');
      const pathname = decodeURIComponent(url.pathname);
      if (pathname === '/api/state' || pathname === '/health' || pathname === '/api/diagnostics' || pathname === '/api/settings/export') {
        const health = {
          ok: true,
          uptimeSeconds: Math.round(process.uptime()),
          clients: clients.size,
          pid: process.pid,
          host: server.address()?.address,
          port: server.address()?.port,
        };
        if (pathname === '/api/settings/export') {
          const exported = `${JSON.stringify(settingsForDisk(settings), null, 2)}\n`;
          res.writeHead(200, {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'no-store',
            'Content-Disposition': 'attachment; filename="yanzhou-live-settings.json"',
          });
          res.end(req.method === 'HEAD' ? undefined : exported);
          return;
        }
        const payload = pathname === '/health' ? health : (pathname === '/api/diagnostics' ? getDiagnostics() : getState());
        const body = JSON.stringify(payload);
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(req.method === 'HEAD' ? undefined : body);
        return;
      }
      // 诊断用：列出当前连着的页面（控制台/OBS/歌词台），便于确认 overlay 是否真的连上。
      if (pathname === '/api/clients') {
        const body = JSON.stringify({
          ok: true,
          uptimeSeconds: Math.round(process.uptime()),
          pid: process.pid,
          count: clients.size,
          clients: [...clients].map((client) => ({
            peer: `${client._socket?.remoteAddress || '?'}:${client._socket?.remotePort || '?'}`,
            origin: client.meta?.origin || '',
            userAgent: client.meta?.userAgent || '',
            connectedSeconds: client.meta?.since ? Math.round((Date.now() - client.meta.since) / 1000) : null,
          })),
        });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(req.method === 'HEAD' ? undefined : body);
        return;
      }
      if (pathname === '/api/lyrics/song') {
        const lines = await library.preview(url.searchParams.get('id'));
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(req.method === 'HEAD' ? undefined : JSON.stringify(lines));
        return;
      }
      if (pathname.startsWith('/api/lyrics/cover/')) {
        const songId = pathname.slice('/api/lyrics/cover/'.length);
        const cover = library.getCover(songId);
        if (!cover) {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end(req.method === 'HEAD' ? undefined : '未找到歌曲封面');
          return;
        }
        try {
          const buf = req.method === 'HEAD' ? undefined : await readFile(cover.filePath);
          const info = buf ? null : await stat(cover.filePath);
          res.writeHead(200, {
            'Content-Type': cover.mime,
            'Content-Length': buf ? buf.length : info.size,
            'Cache-Control': 'public, max-age=86400',
            'X-Content-Type-Options': 'nosniff',
            'Content-Security-Policy': "default-src 'none'; sandbox",
          });
          res.end(buf);
        } catch {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end(req.method === 'HEAD' ? undefined : '未找到歌曲封面');
        }
        return;
      }
      if (pathname === '/api/lxmusic/search') {
        const sendJson = (status, data) => {
          res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(req.method === 'HEAD' ? undefined : JSON.stringify(data));
        };
        const q = String(url.searchParams.get('q') || '').trim();
        const source = String(url.searchParams.get('source') || 'wy').trim();
        const pageRaw = url.searchParams.get('page');
        const limitRaw = url.searchParams.get('limit');
        const page = pageRaw === null ? 1 : Number(pageRaw);
        const limit = limitRaw === null ? 20 : Number(limitRaw);
        if (!q || q.length > 100 || CONTROL_CHARS.test(q)) {
          sendJson(400, { ok: false, message: '请输入 1–100 字的有效关键词。' });
          return;
        }
        if (!LX_SOURCES.includes(source)) {
          sendJson(400, { ok: false, message: `仅支持单平台音源：${LX_SOURCES.join(' / ')}` });
          return;
        }
        if (!Number.isInteger(page) || page < 1 || page > 20 || !Number.isInteger(limit) || limit < 1 || limit > 30) {
          sendJson(400, { ok: false, message: '分页参数超出范围。' });
          return;
        }
        try {
          const result = await lxMusicService.search({ query: q, source, page, limit });
          sendJson(200, { ok: true, ...result });
        } catch (err) {
          sendJson(502, { ok: false, message: `在线搜歌失败：${err?.message || '上游服务暂不可用'}` });
        }
        return;
      }
      if (pathname === '/api/lxmusic/lyric') {
        const sendJson = (status, data) => {
          res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(req.method === 'HEAD' ? undefined : JSON.stringify(data));
        };
        const source = String(url.searchParams.get('source') || '').trim();
        const trackId = String(url.searchParams.get('id') || '').trim();
        if (!LX_SOURCES.includes(source) || !trackId || trackId.length > 128 || CONTROL_CHARS.test(trackId)) {
          sendJson(400, { ok: false, message: '音源或曲目 ID 参数无效。' });
          return;
        }
        const durationMs = Number(url.searchParams.get('durationMs') || 0);
        try {
          const result = await lxMusicService.getLyric({
            source,
            id: trackId,
            hash: String(url.searchParams.get('hash') || '').slice(0, 128),
            title: String(url.searchParams.get('title') || '').slice(0, 120),
            artist: String(url.searchParams.get('artist') || '').slice(0, 120),
            durationMs: Number.isFinite(durationMs) && durationMs > 0 ? durationMs : 0,
            lrcUrl: String(url.searchParams.get('lrcUrl') || '').slice(0, 512),
            mrcUrl: String(url.searchParams.get('mrcUrl') || '').slice(0, 512),
            trcUrl: String(url.searchParams.get('trcUrl') || '').slice(0, 512),
          });
          sendJson(200, { ok: true, ...result });
        } catch (err) {
          sendJson(502, { ok: false, message: `歌词拉取失败：${err?.message || '上游服务暂不可用'}` });
        }
        return;
      }
      if (pathname === '/api/lxmusic/cover') {
        const rawUrl = String(url.searchParams.get('url') || '').trim();
        const fetched = await fetchAllowedCover(rawUrl, resolveCoverFetch());
        if (!fetched.ok) {
          res.writeHead(fetched.status, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end(req.method === 'HEAD' ? undefined : fetched.message);
          return;
        }
        res.writeHead(200, {
          'Content-Type': fetched.mime,
          'Content-Length': fetched.buffer.length,
          'Cache-Control': 'public, max-age=3600',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'none'; sandbox",
        });
        res.end(req.method === 'HEAD' ? undefined : fetched.buffer);
        return;
      }
      if (pathname.includes('\\') || pathname.includes('\0')) throw new Error('Invalid path');
      const isAsset = pathname.startsWith('/assets/');
      const base = path.resolve(rootDir, isAsset ? 'assets' : 'public');
      const relative = isAsset ? pathname.slice('/assets/'.length) : (pathname === '/' ? 'control.html' : pathname.slice(1));
      const target = path.resolve(base, relative);
      if (!target.startsWith(`${base}${path.sep}`)) throw new Error('Invalid path');
      const metadata = await stat(target);
      if (!metadata.isFile()) throw new Error('Not a file');
      const body = req.method === 'HEAD' ? undefined : await readFile(target);
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(target).toLowerCase()] || 'application/octet-stream',
        'Content-Length': metadata.size,
        'Cache-Control': isAsset ? 'public, max-age=3600' : 'no-cache',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(body);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(req.method === 'HEAD' ? undefined : '文件不存在');
    }
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024, perMessageDeflate: false });
  server.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      const audio = url.pathname === '/asr';
      if ((!audio && url.pathname !== '/ws') || closing) {
        socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
        return;
      }
      if (req.headers.origin || audio) {
        const origin = req.headers.origin ? new URL(req.headers.origin) : null;
        const allowedHosts = localHostNames();
        const currentPort = String(server.address()?.port);
        const originPort = origin ? (origin.port || (origin.protocol === 'https:' ? '443' : origin.protocol === 'http:' ? '80' : '')) : '';
        if (!origin || !allowedHosts.has(origin.hostname) || originPort !== currentPort) {
          socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
          return;
        }
      }
      const explicitRole = url.searchParams.get('role');
      const ref = String(req.headers.referer || '');
      const inferredRole = ['control', 'lyrics', 'overlay', 'dock'].includes(explicitRole) ? explicitRole :
        ref.includes('/overlay.html') ? 'overlay' :
        ref.includes('/dock.html') ? 'dock' :
        ref.includes('/lyrics.html') ? 'lyrics' :
        (ref.includes('/control.html') || /\/(?:\?|#|$)/.test(ref)) ? 'control' : 'other';
      wss.handleUpgrade(req, socket, head, (client) => {
        client.meta = {
          role: inferredRole,
          origin: req.headers.origin || '',
          userAgent: String(req.headers['user-agent'] || '').slice(0, 180),
          since: Date.now(),
        };
        wss.emit('connection', client, url);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (client, url) => {
    client.isAlive = true;
    client.on('pong', () => { client.isAlive = true; });
    client.on('error', () => {});
    if (url.pathname === '/asr') {
      const owner = url.searchParams.get('owner') || 'lyrics';
      const replace = url.searchParams.get('replace') === '1';
      if (url.searchParams.get('options') !== '1') {
        capture.attach(client, owner, undefined, { replace });
        return;
      }
      const reject = () => {
        send(client, { type: 'error', message: '识别设置未收到或格式无效，请重试。' });
        client.close(1008);
      };
      const timer = setTimeout(reject, 5000);
      client.once('close', () => clearTimeout(timer));
      client.once('message', (data, binary) => {
        clearTimeout(timer);
        if (closing || binary || data.length > 16 * 1024) return reject();
        try { capture.attach(client, owner, JSON.parse(data.toString()), { replace }); }
        catch { reject(); }
      });
      return;
    }
    clients.add(client);
    client.on('close', () => clients.delete(client));
    send(client, getWireState());
    send(client, lyricState({ doc: true, lines: true }));
    send(client, songState());
    send(client, asrState());
    send(client, speech.snapshot());
    const handleMessage = async (data, isBinary, { prefetchedCover = null } = {}) => {
      let id;
      try {
        if (closing) throw new Error('服务正在关闭。');
        if (isBinary) throw new Error('只支持 JSON 文本消息。');
        const message = JSON.parse(data.toString());
        id = typeof message.id === 'string' ? message.id.slice(0, 80) : undefined;
        if (message.type === 'asr:configure') {
          try {
            if (data.length > 16 * 1024) throw new Error('消息超过 16 KiB。');
            if (Object.keys(message).some((key) => !['type', 'id', 'options'].includes(key))) throw new Error('百炼凭证设置格式无效。');
            await capture.configure(message.options, (credentials) => saveDashScopeConfig(asrConfigPath, credentials));
            send(client, { type: 'asr:config', ok: true, id, message: '百炼凭证已保存，可直接测试连接。' });
          } catch (error) {
            send(client, { type: 'asr:config', ok: false, id, message: error.message });
          }
          return;
        }
        if (message.type === 'scoreboard:manage' && data.length > 128 * 1024) throw new Error('消息超过 128 KiB。');
        if (!['lyrics:load', 'lyrics:save', 'settings:import', 'scoreboard:manage'].includes(message.type) && data.length > 16 * 1024) throw new Error('消息超过 16 KiB。');
        if (message.type === 'settings:import') {
          if (Object.keys(message).some((key) => !['type', 'id', 'payload'].includes(key)) || !isObject(message.payload)) {
            throw new Error('配置导入格式无效。');
          }
          const rawImport = clone(isObject(message.payload.settings) ? message.payload.settings : message.payload);
          const existingSongs = new Set(library.list().map((s) => s.id));
          if (isObject(rawImport?.modules?.lyrics)) {
            const curLyrics = settings.modules.lyrics;
            const impLyrics = rawImport.modules.lyrics;
            if (!Array.isArray(impLyrics.songOrder)) impLyrics.songOrder = clone(curLyrics.songOrder || orderedSongs().map((s) => s.id));
            if (isObject(impLyrics.manual) && !Object.hasOwn(impLyrics.manual, 'lines')) {
              impLyrics.manual.lines = clone(curLyrics.manual?.lines ?? null);
            }
            if (!Array.isArray(impLyrics.doc) || !impLyrics.doc.length) {
              const refId = isObject(impLyrics.song) && typeof impLyrics.song.id === 'string' ? impLyrics.song.id : '';
              if (refId && existingSongs.has(refId)) {
                try {
                  const loadedSong = await library.load(refId);
                  impLyrics.doc = loadedSong.doc;
                  impLyrics.song = { id: loadedSong.id, version: loadedSong.version };
                } catch {
                  impLyrics.doc = [];
                }
              } else {
                impLyrics.doc = [];
              }
            }
            const lineTotal = Array.isArray(impLyrics.manual?.lines)
              ? impLyrics.manual.lines.length
              : (Array.isArray(impLyrics.doc) ? impLyrics.doc.length : 0);
            if (isObject(impLyrics.manual) && impLyrics.manual.index !== null &&
                (!Number.isInteger(impLyrics.manual.index) || impLyrics.manual.index < 0 || impLyrics.manual.index >= lineTotal)) {
              impLyrics.manual.index = null;
              impLyrics.manual.current = '';
            }
          }
          const migrated = migrateSettings(rawImport);
          let candidate = validateSettings(migrated);
          const needsManagement = !candidate.modules.hosts.people || !candidate.modules.program.items;
          if (needsManagement) {
            for (const kind of ['hosts', 'program']) {
              const module = candidate.modules[kind];
              if (!(kind === 'hosts' ? module.people : module.items)) Object.assign(module, defaultManagement(kind, module));
            }
            candidate = validateSettings(candidate);
          }
          // 若导入配置指向曲库内存在的歌则同步，缺失则静默忽略歌曲引用
          if (candidate.modules.lyrics.song && !existingSongs.has(candidate.modules.lyrics.song.id)) {
            delete candidate.modules.lyrics.song;
            candidate.modules.lyrics.doc = [];
            candidate.modules.lyrics.transport = { ...candidate.modules.lyrics.transport, position: 0 };
            if (candidate.modules.lyrics.manual?.lines === null) {
              candidate.modules.lyrics.manual = { ...candidate.modules.lyrics.manual, index: null, current: '' };
            }
          }
          if (Array.isArray(candidate.modules.lyrics.songOrder)) {
            candidate.modules.lyrics.songOrder = candidate.modules.lyrics.songOrder.filter((sid) => existingSongs.has(sid));
          }
          const task = writeQueue.catch(() => {}).then(async () => {
            clearTimeout(saveTimer);
            saveTimer = undefined;
            await atomicWrite(settingsPath, settingsForDisk(candidate));
            trackShown(settings.modules, candidate.modules);
            settings = candidate;
            lyrics.restore(candidate.modules.lyrics);
            skippedSong = null;
            revision += 1;
            savedRevision = revision;
            savedAt = new Date().toISOString();
          });
          writeQueue = task.catch(() => {});
          await task;
          send(client, { type: 'settings:result', action: 'import', ok: true, id, message: '配置已导入并同步至所有端。' });
          broadcast({ ...getWireState(), id });
          broadcast(lyricState({ doc: true, lines: true }));
          broadcast(asrState());
          broadcast(songState());
          return;
        }
        if (message.type === 'settings:reset') {
          if (Object.keys(message).some((key) => !['type', 'id', 'payload'].includes(key))) {
            throw new Error('重置参数格式无效。');
          }
          const scope = message.payload?.scope;
          if (scope !== 'layout' && scope !== 'all') {
            throw new Error('不支持的重置范围，仅支持 layout 或 all。');
          }
          let candidate;
          if (scope === 'layout') {
            candidate = clone(settings);
            const geomKeys = ['x', 'y', 'scale', 'opacity', 'boxWidth'];
            for (const moduleId of MODULE_IDS) {
              const defMod = DEFAULT_SETTINGS.modules[moduleId];
              for (const k of geomKeys) {
                if (Object.hasOwn(defMod, k)) candidate.modules[moduleId][k] = defMod[k];
              }
            }
            candidate.layout = { autoAvoid: true };
          } else {
            // 清空所有配置：所有开关默认关闭、文字/名单/预设清空、坐标/缩放/字号等数值归默认，完整保留磁盘曲库（.lrc 与封面）
            const def = clone(DEFAULT_SETTINGS);
            candidate = validateSettings({
              version: def.version,
              canvas: def.canvas,
              layout: { autoAvoid: false },
              curtain: {
                mode: 'off',
                title: '',
                subtitle: '',
                wingLeft: '',
                wingRight: '',
                year: '',
                seal: '',
                cornerBadge: '',
                showMark: false,
                showCountdown: false,
                blackTitle: '',
                blackSubtitle: '',
                blackShowText: false,
                countdown: { label: '', target: '', stretch: null },
              },
              modules: {
                logo: { ...def.modules.logo, visible: false, showMark: false, title: '', subtitle: '' },
                hosts: {
                  ...def.modules.hosts,
                  visible: false,
                  label: '',
                  names: '',
                  customColors: false,
                  people: [],
                  slots: Array.from({ length: 4 }, () => ({
                    personId: null,
                    hidden: true,
                    style: 'h',
                    customColors: false,
                    accentColor: '#143B83',
                    textColor: '#123571',
                  })),
                },
                program: {
                  ...def.modules.program,
                  visible: false,
                  autoHideAfterTear: false,
                  autoLoadLyrics: false,
                  label: '',
                  current: '',
                  nextLabel: '',
                  next: '',
                  queue: '',
                  items: [],
                  selectedId: null,
                },
                lyrics: {
                  ...def.modules.lyrics,
                  visible: false,
                  ...clone(DEFAULT_LYRICS),
                  songOrder: orderedSongs().map((s) => s.id),
                },
                speech: { ...def.modules.speech, visible: false },
                eventMark: { ...def.modules.eventMark, visible: false, showMark: false, label: '', title: '' },
                countdown: { ...def.modules.countdown, visible: false, label: '', target: '', stretch: null },
                ticker: { ...def.modules.ticker, visible: false, label: '', text: '', presets: [] },
                scoreboard: {
                  ...def.modules.scoreboard,
                  visible: false,
                  label: '',
                  boardTitle: '',
                  entries: [],
                  selectedId: null,
                  awards: { title: '', activeTierId: '', tiers: [], pool: [] },
                },
              },
            });
          }
          const task = writeQueue.catch(() => {}).then(async () => {
            clearTimeout(saveTimer);
            saveTimer = undefined;
            await atomicWrite(settingsPath, settingsForDisk(candidate));
            trackShown(settings.modules, candidate.modules);
            settings = candidate;
            if (scope === 'all') {
              capture.stop();
              lyrics.reset();
              speech.clear();
              skippedSong = null;
              cancelTicketHide();
              ticket = { cycle: ticket.cycle + 1, tornAt: null };
            }
            revision += 1;
            savedRevision = revision;
            savedAt = new Date().toISOString();
          });
          writeQueue = task.catch(() => {});
          await task;
          send(client, {
            type: 'settings:result',
            action: 'reset',
            scope,
            ok: true,
            id,
            message: scope === 'layout'
              ? '已重置全部模块画面坐标与大小。'
              : '已清空所有配置，开关已全部关闭、数值已恢复默认（已保留曲库文件）。',
          });
          broadcast({ ...getWireState(), id });
          if (scope === 'all') {
            broadcast(lyricState({ doc: true, lines: true }));
            broadcast(asrState());
            broadcast(speech.snapshot());
            broadcast({ type: 'program:ticket', ticket: { ...ticket }, id });
          }
          broadcast(songState());
          return;
        }
        if (message.type === 'stage:clear') {
          if (Object.keys(message).some((key) => !['type', 'id'].includes(key))) throw new Error('应急清屏指令格式无效。');
          const modules = { ...settings.modules };
          if (TEMPORARY_MODULES.some((key) => modules[key].visible)) {
            for (const key of TEMPORARY_MODULES) modules[key] = { ...modules[key], visible: false };
            trackShown(settings.modules, modules);
            settings = { ...settings, modules };
            revision += 1;
            scheduleSave();
          }
          broadcast({ ...getWireState(), cleared: TEMPORARY_MODULES, id });
          return;
        }
        if (message.type === 'program:ticket-set') {
          if (Object.keys(message).some((key) => !['type', 'id', 'cycle', 'torn', 'hideAfter'].includes(key)) ||
              !Number.isSafeInteger(message.cycle) || typeof message.torn !== 'boolean' ||
              (message.hideAfter !== undefined && typeof message.hideAfter !== 'boolean')) {
            throw new Error('票根指令格式无效。');
          }
          const program = settings.modules.program;
          if (message.cycle === ticket.cycle && (ticket.tornAt !== null) !== message.torn &&
              program.visible && (program.current || program.next)) {
            ticket = { ...ticket, tornAt: message.torn ? Date.now() : null };
            scheduleTicketHide({ forceHide: message.torn && message.hideAfter === true });
            broadcast({ type: 'program:ticket', ticket: { ...ticket }, id });
          } else send(client, { type: 'program:ticket', ticket: { ...ticket }, id });
          return;
        }
        if (['asr:test', 'asr:stop', 'speech:clear'].includes(message.type)) {
          const allowed = message.type === 'asr:test' ? ['type', 'id', 'options'] : ['type', 'id'];
          if (Object.keys(message).some((key) => !allowed.includes(key))) throw new Error('识别控制消息包含未知字段。');
          if (message.type === 'asr:test') capture.test(message.options);
          else if (message.type === 'asr:stop') capture.stop();
          else speech.clear();
          send(client, { ...asrState(), id });
          return;
        }
        if (message.type === 'scoreboard:manage') {
          if (Object.keys(message).some((key) => !['type', 'id', 'payload'].includes(key))) throw new Error('评分消息包含未知字段。');
          const task = writeQueue.catch(() => {}).then(async () => {
            const next = applyScoreboardManagement(settings.modules.scoreboard, message.payload, {
              programItems: settings.modules.program.items ?? [],
            });
            if (JSON.stringify(next) === JSON.stringify(settings.modules.scoreboard)) return false;
            const revisionBefore = revision;
            const candidate = { ...settings, modules: { ...settings.modules, scoreboard: next } };
            await atomicWrite(settingsPath, settingsForDisk(candidate));
            const concurrent = revision !== revisionBefore;
            trackShown(settings.modules, candidate.modules);
            settings.modules.scoreboard = next;
            revision += 1;
            if (!concurrent) {
              savedRevision = revision;
              savedAt = new Date().toISOString();
            }
            return true;
          });
          writeQueue = task.catch(() => {});
          const changed = await task;
          if (changed) {
            broadcast({ ...getWireState(), id });
            if (savedRevision < revision) scheduleSave();
          }
          send(client, { type: 'management:result', id });
          return;
        }
        if (['hosts:manage', 'program:manage'].includes(message.type)) {
          if (Object.keys(message).some((key) => !['type', 'id', 'payload'].includes(key))) throw new Error('管理消息包含未知字段。');
          const kind = message.type.split(':')[0];
          // 主持人槽位上下屏（在屏开关）属于高频直播播控动作：校验后立即内存生效并广播，走防抖落盘，避免每次点击被磁盘 fsync 阻塞。
          if (kind === 'hosts' && isObject(message.payload) && message.payload.action === 'slot') {
            const next = applyManagement(settings.modules.hosts, 'hosts', message.payload);
            if (JSON.stringify(next) !== JSON.stringify(settings.modules.hosts)) {
              const candidateModules = { ...settings.modules, hosts: next };
              trackShown(settings.modules, candidateModules);
              settings = { ...settings, modules: candidateModules };
              revision += 1;
              broadcast({ ...getWireState(), id });
              scheduleSave();
            }
            send(client, { type: 'management:result', id });
            return;
          }
          const previousSelectedId = kind === 'program' ? settings.modules.program.selectedId : null;
          const task = writeQueue.catch(() => {}).then(async () => {
            const next = applyManagement(settings.modules[kind], kind, message.payload);
            // 已经在最后一项再按「下一项」，或重复提交同一个槽位：画面没变，就不要重写文件。
            if (JSON.stringify(next) === JSON.stringify(settings.modules[kind])) return false;
            const revisionBefore = revision;
            const candidate = { ...settings, modules: { ...settings.modules, [kind]: next } };
            await atomicWrite(settingsPath, settingsForDisk(candidate));
            const concurrent = revision !== revisionBefore;
            trackShown(settings.modules, candidate.modules);
            settings.modules[kind] = next;
            revision += 1;
            // 写盘期间歌词进度如果又往前走了，这份文件不含那次进度，不能把它标成已保存。
            if (!concurrent) {
              savedRevision = revision;
              savedAt = new Date().toISOString();
            }
            return true;
          });
          // A rejected management edit leaves the accepted state unchanged.
          writeQueue = task.catch(() => {});
          const changed = await task;
          if (changed) {
            broadcast({ ...getWireState(), id });
            if (savedRevision < revision) scheduleSave();
            // 切到新节目后，如已关联曲库歌曲且开启提示开关：不再自动覆盖歌词，广播切歌确认提示，由导播点击切换。
            if (kind === 'program') {
              const program = settings.modules.program;
              if (program.autoLoadLyrics !== false && program.selectedId && program.selectedId !== previousSelectedId) {
                const selectedItem = program.items?.find(({ id: itemId }) => itemId === program.selectedId);
                const linkedSongId = selectedItem?.songId;
                if (linkedSongId && linkedSongId !== activeSongId()) {
                  const songMeta = library.list().find((entry) => entry.id === linkedSongId);
                  const lrcFileName = songMeta ? library.fileNameOf(linkedSongId) : null;
                  let fileExists = false;
                  if (lrcFileName) {
                    try {
                      await stat(path.join(path.dirname(settingsPath), 'config', 'lyrics', lrcFileName));
                      fileExists = true;
                    } catch {
                      fileExists = false;
                    }
                  }
                  if (!songMeta || !fileExists) {
                    broadcast({
                      type: 'program:lyric-cue',
                      status: 'missing',
                      programId: selectedItem.id,
                      programNumber: selectedItem.number || '',
                      programTitle: selectedItem.title,
                      songId: linkedSongId,
                    });
                  } else {
                    broadcast({
                      type: 'program:lyric-cue',
                      status: 'prompt',
                      programId: selectedItem.id,
                      programNumber: selectedItem.number || '',
                      programTitle: selectedItem.title || '',
                      songId: linkedSongId,
                      songTitle: songMeta.title,
                      songArtist: songMeta.artist || '',
                      coverUrl: songMeta.coverUrl || '',
                      playing: Boolean(lyrics.snapshot().transport.playing),
                    });
                  }
                } else {
                  broadcast({
                    type: 'program:lyric-cue',
                    status: 'dismissed',
                    programId: selectedItem?.id || '',
                  });
                }
              }
            }
          }
          send(client, { type: 'management:result', id });
          return;
        }
        if (LYRIC_COMMANDS.includes(message.type) || ['lyrics:select-song', 'lyrics:move-song', 'lyrics:save'].includes(message.type)) {
          if (Object.keys(message).some((key) => !['type', 'id', 'payload'].includes(key))) {
            throw new Error('歌词消息包含未知字段。');
          }
          const task = songQueue.then(async () => {
            if (closing) throw new Error('服务正在关闭。');
            if (['lyrics:load', 'lyrics:select-song'].includes(message.type)) {
              await changeSong(message.type, message.payload, id, prefetchedCover);
            } else if (message.type === 'lyrics:save') {
              await saveSongOnly(message.payload, id, client, prefetchedCover);
            } else if (message.type === 'lyrics:move-song') {
              moveSong(message.payload, id);
            } else if (message.type === 'lyrics:clear-correction-log') {
              lyrics.apply(message.type, message.payload);
              broadcast(asrState());
            } else {
              const change = lyrics.apply(message.type, message.payload);
              if (change) publishLyrics(change, id);
              else send(client, lyricState(undefined, id));
              if (message.type === 'lyrics:correct') broadcast(asrState());
            }
          });
          songQueue = task.catch(() => {});
          await task;
          return;
        }
        if (message.type === 'patch' && isObject(message.patch) && Object.keys(message.patch).length === 1 && isObject(message.patch.layout)) {
          const layout = { autoAvoid: true, ...settings.layout, ...validateLayout(message.patch.layout, true) };
          if (JSON.stringify(layout) === JSON.stringify({ autoAvoid: true, ...settings.layout })) {
            send(client, { ...getWireState(), id });
            return;
          }
          settings = { ...settings, layout };
          revision += 1;
          broadcast({ ...getWireState(), id });
          scheduleSave();
          return;
        }
        if (message.type === 'patch' && isObject(message.patch) && Object.keys(message.patch).length === 1 && Object.hasOwn(message.patch, 'notes')) {
          const notes = validateNotes(message.patch.notes);
          if (notes === (settings.notes ?? '')) {
            send(client, { ...getWireState(), id });
            return;
          }
          settings = { ...settings, notes };
          revision += 1;
          broadcast({ ...getWireState(), id });
          scheduleSave();
          return;
        }
        if (message.type === 'patch' && isObject(message.patch) && Object.keys(message.patch).length === 1 && isObject(message.patch.curtain)) {
          const previous = {
            ...clone(DEFAULT_CURTAIN),
            ...settings.curtain,
            countdown: { ...DEFAULT_CURTAIN_COUNTDOWN, ...(settings.curtain?.countdown ?? {}) },
          };
          const delta = validateCurtain(message.patch.curtain, true);
          const curtain = {
            ...previous,
            ...delta,
            countdown: delta.countdown ? { ...previous.countdown, ...delta.countdown } : previous.countdown,
          };
          if (JSON.stringify(curtain) === JSON.stringify(previous)) {
            send(client, { ...getWireState(), id });
            return;
          }
          settings = { ...settings, curtain };
          revision += 1;
          broadcast({ ...getWireState(), id });
          scheduleSave();
          return;
        }
        if (message.type !== 'patch' || !isObject(message.patch) || !isObject(message.patch.modules)) {
          throw new Error('只支持包装模块设置修改。');
        }
        if (Object.keys(message.patch).some((key) => key !== 'modules')) throw new Error('画面设置需要单独修改。');
        const moduleIds = Object.keys(message.patch.modules);
        if (moduleIds.length !== 1) throw new Error('每次只能修改一个包装模块。');
        const moduleId = moduleIds[0];
        if (!MODULE_IDS.includes(moduleId)) throw new Error(`未知模块：${moduleId}`);
        const values = validateModulePatch(moduleId, message.patch.modules[moduleId]);
        const current = settings.modules[moduleId];
        const nextModule = { ...current };
        for (const [key, value] of Object.entries(values)) {
          if (key === 'animation') nextModule.animation = { ...current.animation, ...value };
          else nextModule[key] = value;
        }
        if (JSON.stringify(nextModule) === JSON.stringify(current)) {
          send(client, { ...getWireState(), id });
          return;
        }
        trackShown(settings.modules, { ...settings.modules, [moduleId]: nextModule });
        settings = { ...settings, modules: { ...settings.modules, [moduleId]: nextModule } };
        revision += 1;
        broadcast({ ...getWireState(), id });
        scheduleSave();
      } catch (error) {
        send(client, { type: 'error', message: error.message, id });
      }
    };
    client.on('message', (data, isBinary) => {
      // 极轻量的时间同步与状态补拉直接即时响应，不进磁盘写队列，保证 RTT 亚毫秒级精度
      if (!closing && !isBinary && data.length <= 512) {
        try {
          const quick = JSON.parse(data.toString());
          if (quick?.type === 'time:sync') {
            send(client, { type: 'time:sync', clientSentAt: quick.clientSentAt, serverNow: Date.now() });
            return;
          }
          if (quick?.type === 'state:sync') {
            send(client, getWireState());
            send(client, lyricState({ doc: true, lines: true }));
            send(client, speech.snapshot());
            return;
          }
        } catch {
          // 交给主处理流程统一报错
        }
      }
      // 远程封面拉取放在 commandQueue 之外预取，避免外网慢响应阻塞全站应急清屏与幕布操作
      if (!closing && !isBinary && data.length <= 256 * 1024 && data.includes('coverUrl')) {
        try {
          const parsed = JSON.parse(data.toString());
          if ((parsed?.type === 'lyrics:load' || parsed?.type === 'lyrics:save') && typeof parsed?.payload?.coverUrl === 'string') {
            const trimmed = parsed.payload.coverUrl.trim();
            if (trimmed && trimmed.length <= 2048 && !CONTROL_CHARS.test(trimmed)) {
              Promise.resolve()
                .then(() => fetchAllowedCover(trimmed, resolveCoverFetch()))
                .then((prefetchedCover) => {
                  if (closing) return;
                  const task = commandQueue.then(() => handleMessage(data, isBinary, { prefetchedCover }));
                  commandQueue = task.catch(() => {});
                });
              return;
            }
          }
        } catch {
          // 交给主处理流程统一报错
        }
      }
      const task = commandQueue.then(() => handleMessage(data, isBinary));
      commandQueue = task.catch(() => {});
    });
  });

  const heartbeat = setInterval(() => {
    for (const client of wss.clients) {
      if (!client.isAlive) {
        client.terminate();
        continue;
      }
      client.isAlive = false;
      client.ping();
    }
  }, 15000);
  heartbeat.unref();

  return {
    server,
    getState,
    listen(port = 3000, host = '127.0.0.1') {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          resolve({ port: server.address().port, host });
        });
      });
    },
    async close() {
      if (closing) return;
      closing = true;
      cancelTicketHide();
      clearInterval(heartbeat);
      clearInterval(lyricHeartbeat);
      clearInterval(lyricCheckpoint);
      await capture.close();
      await commandQueue;
      await songQueue;
      lyrics.close();
      if (lyrics.checkpointNeeded()) checkpointLyrics();
      clearTimeout(saveTimer);
      if (savedRevision < revision) await queueSave();
      else await writeQueue;
      for (const client of wss.clients) client.terminate();
      await new Promise((resolve) => wss.close(resolve));
      if (server.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let app;
  try {
    app = await createPackagingServer();
    const port = Number(process.env.PORT || 3000);
    // 直接默认监听所有网卡供局域网控制；--local（start.cmd local）只监听本机。
    // HOST 环境变量仍可显式指定监听地址。
    const host = process.argv.includes('--local') ? '127.0.0.1' : (process.env.HOST || '0.0.0.0');
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT 必须为 1–65535 的整数。');
    await app.listen(port, host);
    // 只有真正监听非回环地址时才提示局域网入口，避免与「仅本机可访问」提示自相矛盾。
    const exposedToLan = host !== '127.0.0.1' && host !== '::1' && host !== 'localhost';
    const lanAddress = exposedToLan ? primaryLanAddress() : null;
    const lanBase = lanAddress ? `http://${lanAddress}:${port}` : null;
    const lines = [
      '',
      '烟洲直播包装服务已启动。',
      exposedToLan
        ? '本机是局域网内的 OBS 显示端，在 OBS 里按下表添加浏览器来源即可。'
        : '当前为仅本机模式：包装输出和控制都在这台电脑上完成。',
      '',
      '【本机 OBS 浏览器来源】宽 1920 × 高 1080，自定义帧率 60：',
      `  http://localhost:${port}/overlay.html`,
      '',
      '【本机 OBS 停靠面板】菜单「停靠窗口 → 自定义浏览器停靠窗口」填入：',
      `  http://localhost:${port}/dock.html`,
      '',
    ];
    if (lanBase) {
      lines.push(
        '【控制电脑】在同一局域网的电脑或手机浏览器地址栏填入：',
        `  控制面板：${lanBase}/control.html`,
        `  歌词控制台：${lanBase}/lyrics.html`,
        `  提示：画面控制与歌词走表可直接局域网操作；如需浏览器语音采集，请在本机打开 http://localhost:${port}（或在控制端浏览器 flags 中将 ${lanBase} 加入安全白名单）。`,
        '',
      );
    } else if (exposedToLan) {
      lines.push('【控制电脑】未检测到本机的局域网 IP，请检查网络连接后重启服务。', '');
    } else {
      lines.push(
        '【本机控制】',
        `  控制面板：http://localhost:${port}/control.html`,
        `  歌词控制台：http://localhost:${port}/lyrics.html`,
        '',
        '需要局域网内的其他电脑控制时：双击 start.cmd 重新启动（不带 local 参数）。',
        '',
      );
    }
    lines.push(`设置文件：${path.join(ROOT, 'settings.json')}`, '按 Ctrl+C 可保存设置并退出。');
    console.log(lines.join('\n'));
    let shuttingDown = false;
    const shutdown = async () => {
      if (shuttingDown) return;
      shuttingDown = true;
      try { await app.close(); process.exitCode = 0; }
      catch (error) { console.error('关闭时保存失败：', error.message); process.exitCode = 1; }
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
  } catch (error) {
    console.error(`启动失败：${error.code === 'EADDRINUSE' ? '端口已被占用，请关闭该端口的旧服务或通过 PORT 指定其他端口。' : error.message}`);
    if (app) await app.close().catch(() => {});
    process.exitCode = 1;
  }
}
