import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { GameError, getPublicView, SAVE_VERSION } from './game-controller.mjs';

const CHECKPOINT_FORMAT = 'npc-v3-checkpoint';
const CHECKPOINT_SCOPE = Buffer.from(CHECKPOINT_FORMAT + '/' + SAVE_VERSION);
const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

function validateSession(state, id) {
  if (!state || state.version !== SAVE_VERSION || state.id !== id ||
      !Number.isInteger(state.rev) || state.rev < 0 ||
      !state.story || !state.loop || !state.profile ||
      !Array.isArray(state.events) || !Array.isArray(state.audit) ||
      !Array.isArray(state.notices) || !state.receipts) {
    throw new Error('存档结构无效');
  }
  const view = getPublicView(state);
  if (typeof view.story.objective !== 'string' || !Number.isInteger(view.remaining) ||
      view.remaining < 0 || view.remaining > view.story.budget ||
      state.profile.attempt !== state.loop.attempt ||
      !Array.isArray(state.loop.completed) || !Array.isArray(state.loop.usedMemories) ||
      ['insight', 'rapport', 'adapt'].some(stat => !Number.isInteger(view.player.attributes[stat]))) {
    throw new Error('存档的场景或角色状态无效');
  }
  return state;
}

function digest(state) {
  return createHash('sha256').update(JSON.stringify(state)).digest('hex');
}

async function readSessionFile(path, id) {
  const text = await readFile(path, 'utf8');
  const { integrity, ...state } = JSON.parse(text);
  if (integrity !== undefined && integrity !== digest(state)) throw new Error('存档内容不完整');
  return { text, state: validateSession(state, id) };
}

async function atomicWrite(path, content) {
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    await writeFile(temporary, content);
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true }).catch(() => {});
  }
}

async function readKey(path) {
  try {
    const existing = await readFile(path);
    if (existing.length !== 32) throw new Error('V3 存档密钥大小无效');
    return existing;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    const key = randomBytes(32);
    try {
      await writeFile(path, key, { flag: 'wx', mode: 0o600 });
      return key;
    } catch (createError) {
      if (createError.code !== 'EEXIST') throw createError;
      return readKey(path);
    }
  }
}

export async function createSessionStore(dataDir) {
  const sessionsDir = join(dataDir, 'sessions');
  await mkdir(sessionsDir, { recursive: true });
  const key = await readKey(join(dataDir, 'checkpoint.key'));

  const paths = id => {
    if (typeof id !== 'string' || !ID_PATTERN.test(id)) {
      throw new GameError('SESSION_MISSING', '找不到这份轮回存档。', 404);
    }
    const primary = join(sessionsDir, id + '.json');
    return { primary, backup: primary + '.bak' };
  };

  async function read(id) {
    const { primary, backup } = paths(id);
    try {
      return (await readSessionFile(primary, id)).state;
    } catch (error) {
      try {
        const { state } = await readSessionFile(backup, id);
        state.notices.push('最新存档损坏，已回到上一个保存点。');
        return state;
      } catch (backupError) {
        if (error.code === 'ENOENT' && backupError.code === 'ENOENT') {
          throw new GameError('SESSION_MISSING', '找不到这份轮回存档。', 404);
        }
        throw new GameError('SAVE_DAMAGED', '存档和备份都无法读取。可以导入之前导出的本地备份。', 409);
      }
    }
  }

  async function write(state) {
    const { primary, backup } = paths(state.id);
    let lastGood;
    try {
      lastGood = (await readSessionFile(primary, state.id)).text;
    } catch (error) {
      // A damaged primary must never replace the known-good backup.
      if (error.code && error.code !== 'ENOENT') throw error;
    }
    if (lastGood) await atomicWrite(backup, lastGood);
    validateSession(state, state.id);
    await atomicWrite(primary, JSON.stringify({ ...state, integrity: digest(state) }, null, 2));
  }

  function pack(state) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(CHECKPOINT_SCOPE);
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(state), 'utf8'), cipher.final()]);
    const token = Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
    return { format: CHECKPOINT_FORMAT, version: SAVE_VERSION, token };
  }

  function unpack(value) {
    try {
      if (value?.format !== CHECKPOINT_FORMAT || value.version !== SAVE_VERSION ||
          typeof value.token !== 'string' || !/^[A-Za-z0-9_-]+$/u.test(value.token)) {
        throw new Error('不能识别的存档');
      }
      const data = Buffer.from(value.token, 'base64url');
      if (data.length < 29) throw new Error('存档不完整');
      const decipher = createDecipheriv('aes-256-gcm', key, data.subarray(0, 12));
      decipher.setAAD(CHECKPOINT_SCOPE);
      decipher.setAuthTag(data.subarray(12, 28));
      const state = JSON.parse(Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8'));
      validateSession(state, state.id);
      const id = randomUUID();
      return { ...state, id, rev: 0, receipts: {}, updatedAt: new Date().toISOString() };
    } catch {
      throw new GameError('CHECKPOINT_INVALID', '这份存档无法导入。请使用同一本地 V3 环境导出的完整文件。', 422);
    }
  }

  return { read, write, pack, unpack };
}
