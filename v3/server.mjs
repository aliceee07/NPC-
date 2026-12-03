import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createGame, GameError, getPublicView } from './game-controller.mjs';
import { createModelProvider } from './model-provider.mjs';
import { createSessionStore } from './session-store.mjs';
import { RuleError } from './rule-engine.mjs';

const DEFAULT_PORT = 8873;
const MAX_BODY = 8 * 1024 * 1024;
const REQUEST_ID = /^[A-Za-z0-9_-]{8,80}$/u;
const LOCAL_HOST = /^(localhost|127\.0\.0\.1)(:\d{1,5})?$/u;
const staticFiles = new Map([
  ['/v3/', ['index.html', 'text/html; charset=utf-8']],
  ['/v3/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/v3/game.css', ['game.css', 'text/css; charset=utf-8']],
  ['/v3/app.mjs', ['app.mjs', 'text/javascript; charset=utf-8']],
]);

function send(response, status, body, type = 'application/json; charset=utf-8') {
  const bytes = Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body), 'utf8');
  response.writeHead(status, {
    'content-type': type, 'content-length': bytes.length,
    'cache-control': 'no-store', 'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  });
  response.end(bytes);
}

async function readBody(request, maximum = 32 * 1024) {
  if (!String(request.headers['content-type']).startsWith('application/json')) {
    throw new GameError('JSON_REQUIRED', '请提交 JSON 请求。', 415);
  }
  const declared = Number(request.headers['content-length'] ?? 0);
  if (declared > maximum) throw new GameError('BODY_TOO_LARGE', '提交内容太长。', 413);
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maximum) throw new GameError('BODY_TOO_LARGE', '提交内容太长。', 413);
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('需要对象');
    return body;
  } catch {
    throw new GameError('JSON_INVALID', '提交内容无法读取。');
  }
}

function prepareAction(body) {
  const { requestId, rev, kind, actionId, text, attribute, memoryIds, npcId } = body;
  if (typeof requestId !== 'string' || !REQUEST_ID.test(requestId) || !Number.isInteger(rev) || rev < 0) {
    throw new GameError('ACTION_HEADER', '缺少有效的行动编号或存档版本。');
  }
  return { requestId, rev, kind, actionId, text, attribute, memoryIds, npcId };
}

function sessionQueue() {
  const pending = new Map();
  return async (id, operation) => {
    const job = (pending.get(id) ?? Promise.resolve()).then(operation);
    const tail = job.then(() => {}, () => {});
    pending.set(id, tail);
    try {
      return await job;
    } finally {
      if (pending.get(id) === tail) pending.delete(id);
    }
  };
}

export async function createV3Server({ dataDir, ...modelOptions }) {
  const store = await createSessionStore(dataDir);
  const provider = createModelProvider({ dataDir, ...modelOptions });
  const game = createGame(provider);
  const exclusive = sessionQueue();

  const server = createServer(async (request, response) => {
    try {
      const host = request.headers.host || '';
      if (!LOCAL_HOST.test(host)) throw new GameError('LOCAL_HOST', '请用本机回环地址访问。', 403);
      if (request.method === 'POST' && request.headers.origin && request.headers.origin !== 'http://' + host) {
        throw new GameError('ORIGIN_MISMATCH', '请从本游戏页面提交操作。', 403);
      }
      const path = new URL(request.url, 'http://' + host).pathname;

      if (request.method === 'GET') {
        if (path === '/' || path === '/v3') {
          response.writeHead(302, { location: '/v3/' });
          response.end();
          return;
        }
        if (staticFiles.has(path)) {
          const [file, contentType] = staticFiles.get(path);
          send(response, 200, await readFile(new URL('./' + file, import.meta.url)), contentType);
          return;
        }
        if (path === '/v3/api/options') {
          send(response, 200, { modes: provider.modes, defaultMode: 'mock' });
          return;
        }
      }

      if (request.method === 'POST' && path === '/v3/api/sessions') {
        const input = await readBody(request);
        const session = await game.create({ mode: input.mode ?? 'mock', seed: input.seed });
        await store.write(session);
        send(response, 201, getPublicView(session));
        return;
      }
      if (request.method === 'POST' && path === '/v3/api/import') {
        const session = store.unpack(await readBody(request, MAX_BODY));
        if (!provider.modes.some(mode => mode.id === session.mode && mode.available)) {
          session.mode = 'mock';
          session.notices.push('此环境未启用原存档的模型模式，现用本地模式继续。');
        }
        await store.write(session);
        send(response, 201, getPublicView(session));
        return;
      }

      const route = path.match(/^\/v3\/api\/sessions\/([a-f0-9-]{36})(?:\/(actions|export))?$/u);
      if (route) {
        const [, id, operation] = route;
        if (request.method === 'GET' && (!operation || operation === 'export')) {
          const session = await store.read(id);
          send(response, 200, operation === 'export' ? store.pack(session) : getPublicView(session));
          return;
        }
        if (request.method === 'POST' && operation === 'actions') {
          const input = prepareAction(await readBody(request));
          const signature = JSON.stringify(input);
          const session = await exclusive(id, async () => {
            const previous = await store.read(id);
            const recorded = Object.hasOwn(previous.receipts, input.requestId)
              ? previous.receipts[input.requestId]
              : undefined;
            if (recorded) {
              if (recorded !== signature) throw new GameError('REQUEST_REUSED', '这一行动编号已用于别的请求。', 409);
              return previous;
            }
            if (input.rev !== previous.rev) {
              throw new GameError('STALE_REVISION', '存档已有新进展。读取最新进度后再行动。', 409);
            }
            if (!provider.modes.some(mode => mode.id === previous.mode && mode.available)) {
              previous.mode = 'mock';
              previous.notices.push('此环境未启用该模型模式，现用本地模式继续。');
            }
            const next = await game.execute(previous, input);
            next.receipts = { ...previous.receipts, [input.requestId]: signature };
            next.rev = previous.rev + 1;
            next.updatedAt = new Date().toISOString();
            await store.write(next);
            return next;
          });
          send(response, 200, getPublicView(session));
          return;
        }
      }
      throw new GameError('NOT_FOUND', '没有这个 V3 页面或接口。', 404);
    } catch (error) {
      if (response.headersSent || response.destroyed) return;
      const known = error instanceof GameError || error instanceof RuleError;
      if (!known) console.error('[V3]', error);
      send(response, known ? (error.status ?? 409) : 500, {
        error: { code: known ? error.code : 'V3_ERROR', message: known ? error.message : '这次操作无法保存，进度仍在上一个保存点。' },
      });
    }
  });
  return { server, store, provider };
}

async function main() {
  const args = new Set(process.argv.slice(2));
  if ([...args].some(arg => arg !== '--codex')) throw new Error('支持的启动参数为 --codex');
  const port = Number(process.env.NPC_V3_PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('NPC_V3_PORT 无效');
  const dataDir = resolve(process.env.NPC_V3_DATA_DIR || fileURLToPath(new URL('../logs/v3-' + port + '/', import.meta.url)));
  const relayTimeoutMs = Number(process.env.NPC_V3_RELAY_TIMEOUT_MS ?? 180_000);
  if (!Number.isInteger(relayTimeoutMs) || relayTimeoutMs < 1_000 || relayTimeoutMs > 600_000) throw new Error('NPC_V3_RELAY_TIMEOUT_MS 无效');
  const { server } = await createV3Server({
    dataDir, enableRelay: args.has('--codex'), relayTimeoutMs,
    geminiKey: process.env.NPC_V3_GEMINI_KEY,
    geminiModel: process.env.NPC_V3_GEMINI_MODEL,
  });
  server.listen(port, '127.0.0.1', () => {
    console.log('V3: http://127.0.0.1:' + port + '/v3/');
    console.log('V3 data: ' + dataDir);
  });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  await main();
}
