import { createHash, randomUUID } from 'node:crypto';
import { mkdir, open, readFile, readdir, rename, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import {
  buildLyricDocument,
  extractLrcMeta,
  formatLrcDocument,
  parseLrc,
  validateDocument,
} from '../public/js/lyrics/lyrics-model.js';

const ID = /^[0-9a-f]{32}$/u;
const VERSION = /^[0-9a-f]{64}$/u;
const RESERVED_WIN_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const INVALID_FILENAME_CHARS = /[<>:"/\\|?*\u0000-\u001F\u007F]+/gu;
const COVER_EXT_TO_MIME = Object.freeze({
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
});

async function atomicWriteBuffer(filePath, buffer) {
  const temporary = path.join(path.dirname(filePath), `.tmp-${randomUUID()}`);
  const file = await open(temporary, 'wx');
  try {
    try {
      await file.writeFile(buffer);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, filePath);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

function canonicalDoc(doc) {
  return doc.map((line) => {
    let tokens = line.tokens.map((token) => ({ start: token.start, text: token.text }));
    let text = line.text.trim();
    if (tokens.length) {
      while (tokens.length) {
        const trimmed = tokens[0].text.trimStart();
        if (trimmed) { tokens[0].text = trimmed; break; }
        tokens.shift();
      }
      while (tokens.length) {
        const last = tokens.length - 1;
        const trimmed = tokens[last].text.trimEnd();
        if (trimmed) { tokens[last].text = trimmed; break; }
        tokens.pop();
      }
      if (tokens.length) text = tokens.map((token) => token.text).join('');
    }
    const normalized = {
      start: line.start,
      text,
      tokens,
      credit: line.credit,
    };
    if (line.translation !== undefined) normalized.translation = line.translation.trim();
    if (line.end !== undefined) normalized.end = line.end;
    return normalized;
  });
}

const digest = (doc) => createHash('sha256').update(JSON.stringify(canonicalDoc(doc))).digest('hex');

export async function atomicWriteText(filePath, text) {
  const temporary = path.join(path.dirname(filePath), `.tmp-${randomUUID()}`);
  const file = await open(temporary, 'wx');
  try {
    try {
      await file.writeFile(text, 'utf8');
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, filePath);
  } catch (error) {
    await unlink(temporary).catch(() => {});
    throw error;
  }
}

export async function atomicWrite(filePath, data) {
  return atomicWriteText(filePath, `${JSON.stringify(data, null, 2)}\n`);
}

function songTitle(value) {
  if (typeof value !== 'string') throw new Error('请输入歌名。');
  const title = value.trim();
  if (!title || [...title].length > 100 || /[\u0000-\u001F\u007F]/u.test(title)) {
    throw new Error('歌名须为 1–100 个字符，且不能包含控制字符。');
  }
  return title;
}

function normalizeSongTitle(title) {
  return title.normalize('NFKC').trim().toLowerCase();
}

function songArtist(value = '') {
  if (typeof value !== 'string' || [...value.trim()].length > 100 || /[\u0000-\u001F\u007F]/u.test(value)) {
    throw new Error('歌手须为 100 个字符以内的文本，且不能包含控制字符。');
  }
  return value.trim();
}

function sanitizeFilePart(value, maxChars = 60) {
  const cleaned = String(value || '')
    .replace(INVALID_FILENAME_CHARS, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
    .replace(/\.+$/u, '')
    .trim();
  if (!cleaned) return '';
  const sliced = [...cleaned].slice(0, maxChars).join('').trim().replace(/\.+$/u, '').trim();
  if (!sliced) return '';
  return RESERVED_WIN_NAME.test(sliced) ? `${sliced}_` : sliced;
}

export function formatSongBaseName(title, artist = '') {
  const safeTitle = sanitizeFilePart(title, 60) || '未命名歌曲';
  const safeArtist = sanitizeFilePart(artist, 40);
  return safeArtist ? `${safeTitle} - ${safeArtist}` : safeTitle;
}

function deriveMetaFromFileName(fileName) {
  const stem = fileName.replace(/\.lrc$/i, '').replace(/\s*\(\d+\)$/u, '').trim();
  const sep = stem.indexOf(' - ');
  if (sep > 0) {
    const title = stem.slice(0, sep).trim();
    const artist = stem.slice(sep + 3).trim();
    if (title) return { title, artist };
  }
  return { title: stem || '未命名歌曲', artist: '' };
}

function stableIdFromFileName(fileName) {
  return createHash('sha256').update(`lrc-file:${fileName.normalize('NFKC').toLowerCase()}`).digest('hex').slice(0, 32);
}

export function validateSongReference(value) {
  if (!value || typeof value.id !== 'string' || typeof value.version !== 'string' ||
      !ID.test(value.id) || !VERSION.test(value.version) || Object.keys(value).length !== 2) {
    throw new Error('设置中的歌曲引用无效。');
  }
  return { id: value.id, version: value.version };
}

export async function openLyricLibrary(directory) {
  const catalog = new Map();
  const fileById = new Map();
  const coversDir = path.join(directory, 'covers');
  const coverById = new Map();

  function coverUrlOf(id) {
    const cover = coverById.get(id);
    return cover ? `/api/lyrics/cover/${id}?v=${cover.mtimeMs}` : '';
  }

  function remember(song, fileName) {
    const { id, title, artist, updatedAt } = song;
    catalog.set(id, { id, title, artist, updatedAt });
    fileById.set(id, fileName);
    return { ...song, coverUrl: coverUrlOf(id) };
  }

  function nameInUseByOther(candidate, selfId) {
    const lower = candidate.toLowerCase();
    for (const [existingId, existingName] of fileById) {
      if (existingId !== selfId && existingName.toLowerCase() === lower) return true;
    }
    return false;
  }

  async function pickLrcFileName(id, title, artist) {
    const base = formatSongBaseName(title, artist);
    const current = fileById.get(id);
    const primary = `${base}.lrc`;
    if (current) {
      const currentStem = current.replace(/\.lrc$/i, '');
      if (current.toLowerCase() === primary.toLowerCase()) return current;
      const escapedBase = base.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
      if (new RegExp(`^${escapedBase} \\(\\d+\\)$`, 'iu').test(currentStem) && nameInUseByOther(primary, id)) {
        return current;
      }
    }

    const onDisk = new Set(
      (await readdir(directory).catch((error) => (error.code === 'ENOENT' ? [] : Promise.reject(error))))
        .map((name) => name.toLowerCase()),
    );
    const currentLower = current?.toLowerCase() || '';

    for (let index = 1; index < 10_000; index += 1) {
      const candidate = index === 1 ? primary : `${base} (${index}).lrc`;
      const lower = candidate.toLowerCase();
      if (nameInUseByOther(candidate, id)) continue;
      if (onDisk.has(lower) && lower !== currentLower) continue;
      return candidate;
    }
    return `${base} (${id.slice(0, 6)}).lrc`;
  }

  async function readLrcFile(fileName, { fallbackId = '' } = {}) {
    const filePath = path.join(directory, fileName);
    const [source, info] = await Promise.all([readFile(filePath, 'utf8'), stat(filePath)]);
    const meta = extractLrcMeta(source);
    const fallback = deriveMetaFromFileName(fileName);
    const id = ID.test(meta.id) ? meta.id : (ID.test(fallbackId) ? fallbackId : stableIdFromFileName(fileName));
    const title = songTitle(meta.title || fallback.title);
    const artist = songArtist(meta.artist || (meta.title ? '' : fallback.artist));
    const entries = parseLrc(source);
    const { doc, endError } = buildLyricDocument(entries, { pairSameScript: true });
    if (endError) throw new Error(endError);
    const validated = canonicalDoc(validateDocument(doc));
    const updatedAt = Math.max(0, Math.trunc(info.mtimeMs));
    return { id, title, artist, updatedAt, doc: validated, version: digest(validated), fileName };
  }

  async function readLegacyJson(fileName) {
    const id = fileName.slice(0, -5);
    if (!ID.test(id)) throw new Error('歌曲编号无效。');
    const saved = JSON.parse(await readFile(path.join(directory, fileName), 'utf8'));
    const title = songTitle(saved.title);
    const artist = songArtist(saved.artist);
    if (!Number.isSafeInteger(saved.updatedAt) || saved.updatedAt < 0 || saved.updatedAt > 8.64e15) {
      throw new Error('歌曲保存时间无效。');
    }
    const doc = canonicalDoc(validateDocument(saved.doc));
    return { id, title, artist, updatedAt: saved.updatedAt, doc, version: digest(doc) };
  }

  async function readSong(id) {
    if (typeof id !== 'string' || !ID.test(id)) throw new Error('歌曲编号无效。');
    const fileName = fileById.get(id);
    if (!fileName) throw new Error('曲库中找不到这首歌，请检查 config/lyrics。');
    const loaded = await readLrcFile(fileName, { fallbackId: id });
    if (loaded.id !== id) throw new Error('歌词文件编号已变更，请重新载入曲库。');
    return { ...loaded, coverUrl: coverUrlOf(id) };
  }

  async function writeSong(id, title, artist, doc) {
    const normalizedDoc = canonicalDoc(validateDocument(doc));
    await mkdir(directory, { recursive: true });
    const previousFile = fileById.get(id);
    const targetFile = await pickLrcFileName(id, title, artist);
    const targetPath = path.join(directory, targetFile);
    const lrcText = formatLrcDocument(normalizedDoc, { title, artist, id });
    await atomicWriteText(targetPath, lrcText);
    if (previousFile && previousFile.toLowerCase() !== targetFile.toLowerCase()) {
      await unlink(path.join(directory, previousFile)).catch(() => {});
    }
    const info = await stat(targetPath);
    const updatedAt = Math.max(0, Math.trunc(info.mtimeMs));
    return remember({ id, title, artist, updatedAt, doc: normalizedDoc, version: digest(normalizedDoc) }, targetFile);
  }

  const files = await readdir(directory, { withFileTypes: true }).catch((error) => {
    if (error.code === 'ENOENT') return [];
    throw error;
  });

  // 1. 优先载入目录内所有 .lrc 文件（含用户直接拖入的标准 LRC 歌词）
  for (const file of files) {
    if (!file.isFile() || !/\.lrc$/i.test(file.name)) continue;
    try {
      const song = await readLrcFile(file.name);
      if (catalog.has(song.id)) {
        console.warn(`跳过重复编号的歌词文件 ${file.name}（编号 ${song.id} 已存在）`);
        continue;
      }
      remember(song, file.name);
    } catch (error) {
      console.warn(`跳过无法读取的歌词文件 ${file.name}：${error.message}`);
    }
  }

  // 2. 自动无损迁移旧版 <32位hex>.json 歌词文件为可读 .lrc，校验通过后清理旧 JSON
  for (const file of files) {
    if (!file.isFile() || !file.name.endsWith('.json')) continue;
    const legacyId = file.name.slice(0, -5);
    if (!ID.test(legacyId)) continue;
    try {
      if (catalog.has(legacyId)) {
        await unlink(path.join(directory, file.name)).catch(() => {});
        continue;
      }
      const legacy = await readLegacyJson(file.name);
      const written = await writeSong(legacy.id, legacy.title, legacy.artist, legacy.doc);
      const targetFile = fileById.get(legacy.id);
      try {
        const verified = await readLrcFile(targetFile);
        if (verified.id !== legacy.id || verified.version !== legacy.version) {
          throw new Error('LRC 迁移回读校验不一致，已保留原 JSON 文件。');
        }
      } catch (verifyError) {
        await unlink(path.join(directory, targetFile)).catch(() => {});
        catalog.delete(legacy.id);
        fileById.delete(legacy.id);
        throw verifyError;
      }
      await unlink(path.join(directory, file.name)).catch(() => {});
      console.log(`[曲库] 已迁移旧版 JSON 歌词为 LRC：${file.name} → ${targetFile}`);
      remember(written, targetFile);
    } catch (error) {
      console.warn(`跳过无法迁移的旧版歌曲配置 ${file.name}：${error.message}`);
    }
  }

  // 3. 扫描本地已缓存封面（config/lyrics/covers/<32位hex>.<ext>）
  const coverFiles = await readdir(coversDir, { withFileTypes: true }).catch((error) => {
    if (error.code === 'ENOENT') return [];
    return [];
  });
  for (const file of coverFiles) {
    if (!file.isFile()) continue;
    const ext = path.extname(file.name).toLowerCase();
    const mime = COVER_EXT_TO_MIME[ext];
    if (!mime) continue;
    const id = file.name.slice(0, -ext.length);
    if (!ID.test(id)) continue;
    try {
      const info = await stat(path.join(coversDir, file.name));
      coverById.set(id, { fileName: file.name, mime, mtimeMs: Math.max(0, Math.trunc(info.mtimeMs)) });
    } catch {
      // 忽略失效封面文件
    }
  }

  return {
    list() {
      return [...catalog.values()]
        .sort((a, b) => a.title.localeCompare(b.title, 'zh') ||
          b.updatedAt - a.updatedAt || a.id.localeCompare(b.id))
        .map((song) => ({ ...song, coverUrl: coverUrlOf(song.id) }));
    },
    fileNameOf(id) {
      return fileById.get(id) || null;
    },
    getCover(id) {
      if (typeof id !== 'string' || !ID.test(id)) return null;
      const cover = coverById.get(id);
      if (!cover) return null;
      return {
        filePath: path.join(coversDir, cover.fileName),
        mime: cover.mime,
        mtimeMs: cover.mtimeMs,
      };
    },
    async saveCover(id, buffer, ext) {
      if (typeof id !== 'string' || !ID.test(id)) throw new Error('歌曲编号无效。');
      const normalizedExt = String(ext || '').toLowerCase();
      const mime = COVER_EXT_TO_MIME[normalizedExt];
      if (!mime || !Buffer.isBuffer(buffer) || !buffer.length) throw new Error('封面格式无效。');
      await mkdir(coversDir, { recursive: true });
      const targetName = `${id}${normalizedExt}`;
      const targetPath = path.join(coversDir, targetName);
      const previous = coverById.get(id);
      await atomicWriteBuffer(targetPath, buffer);
      if (previous && previous.fileName.toLowerCase() !== targetName.toLowerCase()) {
        await unlink(path.join(coversDir, previous.fileName)).catch(() => {});
      }
      const info = await stat(targetPath);
      const mtimeMs = Math.max(0, Math.trunc(info.mtimeMs));
      coverById.set(id, { fileName: targetName, mime, mtimeMs });
      return coverUrlOf(id);
    },
    async load(id) {
      if (!catalog.has(id)) throw new Error('曲库中找不到这首歌，请检查 config/lyrics。');
      return remember(await readSong(id), fileById.get(id));
    },
    async preview(id) {
      if (!catalog.has(id)) throw new Error('曲库中找不到这首歌。');
      const { doc } = await readSong(id);
      return doc.map(({ text }) => text);
    },
    async save(title, doc, replaceId, saveKey, artist) {
      title = songTitle(title);
      artist = songArtist(artist);
      const normalizedDoc = canonicalDoc(validateDocument(doc));
      if (replaceId !== undefined) {
        const existing = catalog.get(replaceId);
        if (!existing || normalizeSongTitle(existing.title) !== normalizeSongTitle(title)) {
          throw new Error('要替换的同名版本已不存在，请重新选择。');
        }
      }
      if (saveKey !== undefined && (typeof saveKey !== 'string' || !ID.test(saveKey))) {
        throw new Error('歌曲保存编号无效。');
      }
      const id = replaceId ?? (saveKey
        ? createHash('sha256').update(`import:${saveKey}`).digest('hex').slice(0, 32)
        : randomUUID().replaceAll('-', ''));
      if (catalog.has(id)) {
        const previous = await readSong(id);
        if (previous.title === title && previous.artist === artist && previous.version === digest(normalizedDoc)) {
          return previous;
        }
        if (!replaceId) throw new Error('该导入编号已用于另一份歌词，请重新导入。');
      }
      return writeSong(id, title, artist, normalizedDoc);
    },
    async migrate(doc) {
      const normalizedDoc = canonicalDoc(validateDocument(doc));
      const id = digest(normalizedDoc).slice(0, 32);
      if (catalog.has(id)) return readSong(id);
      return writeSong(id, '旧版歌词', '', normalizedDoc);
    },
  };
}
