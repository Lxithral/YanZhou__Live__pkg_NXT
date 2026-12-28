// 主持人字幕支持的两种百炼 Qwen 语音识别接口：
// 1. 流式任务接口（streaming，支持临时热词）
// 2. 普通 Qwen3 实时会话接口（realtime，不带热词）
export const STREAMING_MODEL = 'qwen-audio-3.1-asr-flash-streaming';
export const REALTIME_MODEL = 'qwen3-asr-flash-realtime';
export const ASR_MODEL = STREAMING_MODEL;
export const ASR_MODELS = Object.freeze([STREAMING_MODEL, REALTIME_MODEL]);
export const MAX_HOTWORDS = 50;
export const MAX_HOTWORD_TEXT = 3000;
const MODEL_ID = /^[a-z0-9](?:[a-z0-9._-]{0,63})$/iu;

// 型号名里带 streaming 的走流式任务接口，其余走实时会话接口。
export function usesStreamingProtocol(model) {
  return /streaming/iu.test(model);
}

export const SCHOOL_HOTWORDS = Object.freeze([
  '烟洲', '烟洲中学', '中山市烟洲中学',
  '烟洲中学广播电视总台', '中山市烟洲中学广播电视总台',
]);

// 2027“星火烟洲·新岁同歌”元旦联欢晚会主持稿与节目单专有名词词表（预留 4 项给现场领导/嘉宾）。
export const NEW_YEAR_GALA_HOTWORDS_2027 = Object.freeze([
  ...SCHOOL_HOTWORDS,
  '星火烟洲', '新岁同歌', '元旦联欢晚会',
  '烟中大舞台', '烟洲大舞台', '烟中人', '烟中儿',
  '韦国仁', '杨加璐', '汤子勋', '瞿洁',
  '潘章丽', '宋键威', '颜慕雅', '王馨媛',
  '李泽林', '陈浩天', '赵家淳', '部珊伊',
  'KPY', 'KIC', '器乐社', '拉丁舞社团',
  '国防战术社', '筝乐团', '烟雨话剧社',
  '跃起新年', '手心的蔷薇', 'forever', 'letting go',
  '依昕逆袭', 'Bonse Ab', '飞花令',
  'Ignis 炽', '任我行', '丝路天青',
  'Nocturne Marionette The One', 'Jazz', 'Hiphop',
  '光年之外', '课间十分钟',
]);

// 活动称呼和主持人来自第四届歌手大赛主持稿，选手、嘉宾代号和曲名来自节目单。
export const CONTEST_HOTWORDS_2026 = Object.freeze([
  ...SCHOOL_HOTWORDS,
  '第四届歌手大赛', '校园歌手大赛',
  '周子谈', '程紫芸', '罗智健', '瞿洁',
  '高可心', '黄珈翎', '陈咏怡',
  '张芷萍', '吴靖', '郗彬皓', '陈羽斯瀚',
  '缪宇峰', '李殷悦', '温子晴', '部珊伊',
  '张媛', '陈浩天', '魏子渝',
  'kic', 'kpy',
  '绿光',
  '身骑白马',
  '天若有情',
  '素颜',
  '背对背拥抱',
  '天上掉下个林妹妹',
  '至少还有你',
  'Rolling in the Deep',
  'For the First Time in Forever',
  '够钟',
  '大眠',
  'RUDE',
]);

export const DEFAULT_EVENT_HOTWORDS = NEW_YEAR_GALA_HOTWORDS_2027;

export function splitHotwords(text) {
  return [...new Set(text.split(/[,，、\n]/u).map((word) => word.trim()).filter(Boolean))];
}

// 补入当前活动词表：优先保留手工新增词；若因旧活动词表残留导致超限，则自动替换为当前活动词表。
export function mergePresetHotwords(
  currentText,
  preset = DEFAULT_EVENT_HOTWORDS,
  legacyPresets = [CONTEST_HOTWORDS_2026],
) {
  const existing = splitHotwords(currentText);
  const combined = [...new Set([...existing, ...preset])];
  if (combined.length <= MAX_HOTWORDS) {
    return {
      words: combined,
      added: combined.length - existing.length,
      replacedLegacy: false,
      overflow: false,
    };
  }
  const presetSet = new Set(preset);
  const legacyOnly = new Set(legacyPresets.flat().filter((word) => !presetSet.has(word)));
  const retained = existing.filter((word) => !legacyOnly.has(word));
  if (retained.length < existing.length) {
    const replaced = [...new Set([...retained, ...preset])];
    if (replaced.length <= MAX_HOTWORDS) {
      return {
        words: replaced,
        added: replaced.length - retained.length,
        replacedLegacy: true,
        overflow: false,
      };
    }
  }
  return { words: combined, added: 0, replacedLegacy: false, overflow: true };
}

export function validateAsrOptions(options = {}) {
  if (!options || typeof options !== 'object' || Array.isArray(options) ||
      Object.keys(options).some((key) => !['model', 'hotwords'].includes(key))) {
    throw new Error('识别设置格式无效。');
  }
  const { model = ASR_MODEL, hotwords = '' } = options;
  if (typeof model !== 'string' || !MODEL_ID.test(model) ||
      typeof hotwords !== 'string' || hotwords.length > MAX_HOTWORD_TEXT) {
    throw new Error('识别模型 ID 或热词格式无效。');
  }
  const words = splitHotwords(hotwords);
  if (words.length && !usesStreamingProtocol(model)) throw new Error('请切换到流式模型再使用热词。');
  if (words.length > MAX_HOTWORDS || words.some((word) =>
    /[\u0000-\u001f\u007f]/u.test(word) ||
    (/[^\x00-\x7f]/u.test(word) ? [...word].length > 15 : word.length > 80 || word.split(/ +/u).length > 7))) {
    throw new Error(`最多 ${MAX_HOTWORDS} 个热词。含中文时每项最多 15 字，英文每项最多 7 个单词、80 字符。`);
  }
  return { model, vocabulary: Object.fromEntries(words.map((word) => [word, 5])) };
}
