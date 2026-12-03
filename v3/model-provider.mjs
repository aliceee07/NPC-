import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { PROMPTS } from './prompts.mjs';

const MAX_RESPONSE_BYTES = 512 * 1024;

function parseObject(text) {
  const value = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('需要 JSON 对象');
  }
  return value;
}

export function createModelProvider({
  dataDir,
  enableRelay = false,
  relayTimeoutMs = 180_000,
  geminiKey = '',
  geminiModel = '',
  fetchImpl = globalThis.fetch,
} = {}) {
  const geminiAvailable = Boolean(geminiKey && /^[a-zA-Z0-9_.-]{1,96}$/.test(geminiModel));
  const modes = [
    { id: 'mock', label: '本地试玩', available: true },
    { id: 'codex', label: 'Codex 中继', available: Boolean(enableRelay) },
    { id: 'gemini', label: 'Gemini', available: geminiAvailable },
  ];

  async function askRelay(job) {
    const folder = join(dataDir, 'relay', job.sessionId);
    await mkdir(folder, { recursive: true });
    const path = join(folder, job.id + '.request.json');
    const temporary = path + '.tmp';
    await writeFile(temporary, JSON.stringify(job, null, 2), 'utf8');
    await rename(temporary, path);
    const reply = join(folder, job.id + '.response.json');
    const until = Date.now() + relayTimeoutMs;
    while (Date.now() < until) {
      try {
        const contents = await readFile(reply, 'utf8');
        if (Buffer.byteLength(contents) > MAX_RESPONSE_BYTES) throw new Error('中继回复过长');
        const response = parseObject(contents.replace(/^\uFEFF/, ''));
        if (response.id !== job.id || !Object.hasOwn(response, 'result')) {
          throw new Error('中继回复的请求 ID 或格式不匹配');
        }
        return response.result;
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      await delay(Math.min(100, Math.max(0, until - Date.now())));
    }
    throw new Error('Codex 中继等待超时');
  }

  async function askGemini(job) {
    const endpoint = 'https://generativelanguage.googleapis.com/v1beta/models/'
      + encodeURIComponent(geminiModel) + ':generateContent';
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': geminiKey },
      signal: AbortSignal.timeout(35_000),
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: job.prompt }] },
        contents: [{ role: 'user', parts: [{ text: JSON.stringify(job.input) }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          maxOutputTokens: job.role === 'plan' ? 8192 : 1024,
        },
      }),
    });
    if (!response.ok) throw new Error('Gemini 请求失败（HTTP ' + response.status + '）');
    const result = await response.json();
    const parts = result?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) throw new Error('Gemini 未返回有效内容');
    const text = parts.filter(part => !part.thought && typeof part.text === 'string')
      .map(part => part.text).join('');
    if (Buffer.byteLength(text) > MAX_RESPONSE_BYTES) throw new Error('Gemini 回复过长');
    return parseObject(text);
  }

  async function ask({ mode, role, sessionId, attempt, turn, input }) {
    if (mode === 'mock') throw new Error('本地模式由规则与固定故事提供内容');
    if (!modes.some(candidate => candidate.id === mode && candidate.available)) {
      throw new Error('模型模式尚未启用');
    }
    if (!Object.hasOwn(PROMPTS, role)) throw new Error('未知的模型职责');
    const job = {
      id: randomUUID(), sessionId, attempt, turn, role,
      ...(role === 'npc' ? { characterId: input.role.id } : {}),
      prompt: PROMPTS[role], input,
    };
    try {
      const result = mode === 'codex' ? await askRelay(job) : await askGemini(job);
      return { id: job.id, source: mode, result };
    } catch (error) {
      return { id: job.id, source: mode, error: String(error.message || error) };
    }
  }

  return { modes, ask };
}
