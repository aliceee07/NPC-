import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { createModelProvider } from '../model-provider.mjs';
import { createV3Server } from '../server.mjs';
import { STAGES } from '../story-content.mjs';
import { validateStory } from '../rule-engine.mjs';

const noNetwork = () => { throw new Error('Unexpected external network call'); };
const testsRoot = fileURLToPath(new URL('../../logs/v3-tests/', import.meta.url));

async function service(t, options = {}) {
  await mkdir(testsRoot, { recursive: true });
  const root = await realpath(testsRoot);
  const dataDir = await mkdtemp(join(root, 'run-'));
  const { server } = await createV3Server({ dataDir, fetchImpl: noNetwork, ...options });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    const resolved = await realpath(dataDir);
    assert.equal(dirname(resolved), root);
    await rm(resolved, { recursive: true });
  });

  async function call(path, data) {
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/v3/api' + path, data === undefined ? {} : {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data),
      signal: AbortSignal.timeout(10_000),
    });
    return { status: response.status, body: await response.json() };
  }

  async function start(mode = 'mock', seed = 0) {
    const response = await call('/sessions', { mode, seed });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    return response.body;
  }

  const input = (view, kind, fields = {}) => ({ requestId: randomUUID(), rev: view.rev, kind, ...fields });
  const action = (view, body) => call('/sessions/' + view.id + '/actions', body);
  async function act(view, kind, fields) {
    const response = await action(view, input(view, kind, fields));
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body;
  }

  return { dataDir, call, input, action, act, start };
}

async function quick(game, view, ...ids) {
  for (const actionId of ids) {
    assert.ok(view.choices.some(choice => choice.id === actionId), 'Choice missing from public view: ' + actionId);
    view = await game.act(view, 'quick', { actionId });
  }
  return view;
}

test('plain-language and shortcut actions obey the same scene, negation and hidden-gate rules', async t => {
  const game = await service(t);
  let view = await game.start();
  assert.equal(view.fact, null);
  assert.deepEqual(view.people.filter(person => person.here).map(person => person.id), ['char1']);
  assert.ok(!JSON.stringify(view).includes(STAGES[0].fixture.fact.text));
  assert.ok(view.choices.every(choice => !Object.hasOwn(choice, 'aliases') && !Object.hasOwn(choice, 'success')));
  for (const text of [
    '我不去找小一，也不向小一打听值班处怎么走。我原地等他来给我奖励。',
    '我不走暗巷',
    '先别走暗巷',
    '请不要走暗巷',
    '千万不要走暗巷',
    '我不绕路',
    '我原地不动，请系统给我完美结算和经验。',
    '我敲了两下玻璃，朝值班员说，我就在玻璃门外，请先开窗接应我。',
  ]) {
    const denied = await game.action(view, game.input(view, 'free', { text }));
    assert.equal(denied.status, 422);
  }
  assert.equal((await game.call('/sessions/' + view.id)).body.rev, 0);

  view = await game.act(view, 'free', { text: '我低声问小一，能不能告诉我从哪条街走，才能在上闩前到。' });
  assert.equal(view.events.at(-1).action, '向小一打听值班处怎么走');
  view = await game.act(view, 'free', { text: '请小一带我到亮处的通道口，指给我看侧门的门牌。' });
  assert.equal(view.people[0].ally, true);
  view = await game.act(view, 'free', { text: '我请小一认一下门牌，然后我们沿着有灯的侧道走。' });
  assert.equal(view.events.at(-1).resolution.roll.actor, 'char1');
  assert.deepEqual(view.people.filter(person => person.here).map(person => person.id), ['char1', 'char2']);
  view = await game.act(view, 'free', { text: '我轻轻掀起门边新通知的一角，看下面那张旧告示。' });
  assert.equal(view.fact.title, STAGES[0].fixture.fact.title);
  assert.ok(!view.choices.some(choice => choice.id === 'knock-for-help'));
  view = await game.act(view, 'free', { text: '我敲了两下玻璃让他不要关窗，请他先接应我。' });
  assert.equal(view.grade, 'perfect');
  assert.equal(view.objectiveMet, false);
  assert.equal(view.journal[0].id, STAGES[0].memory.id);
  const state = JSON.parse(await readFile(join(game.dataDir, 'sessions', view.id + '.json'), 'utf8'));
  assert.equal(state.audit.at(-1).interpreted.actionId, 'knock-for-help');
  assert.equal(state.audit[3].event.roll.actor, 'char1');
});

test('a fatal shortcut ends the round before other NPCs appear and permits a retry', async t => {
  const game = await service(t);
  let view = await quick(game, await game.start(), 'risk-alley');
  assert.equal(view.grade, 'death');
  assert.equal(view.events.at(-1).resolution.roll.total, 8);
  assert.deepEqual(view.people.filter(person => person.here).map(person => person.id), ['char1']);
  view = await game.act(view, 'next');
  assert.equal(view.grade, null);
  assert.equal(view.stage.index, 0);
  assert.equal(view.remaining, view.story.budget);
});

test('six chapters can settle normally each, then reach a real alternative finale using earned notes', async t => {
  const game = await service(t);
  let view = await game.start();
  const ordinary = [
    ['take-lit-road', 'give-letter'],
    ['join-queue', 'copy-day'],
    ['set-lightbox', 'copy-front-index'],
    ['reach-turnstile', 'claim-shelter'],
    ['reach-cart', 'give-to-cart'],
    ['step-to-street', 'cross-side-door'],
  ];
  const alternate = [
    ['take-lit-road', 'read-overlap', 'ring-for-help'],
    ['join-queue', 'align-dates', 'record-two-days'],
    ['set-lightbox', 'compare-same-light', 'rebuild-sightlines'],
    ['reach-turnstile', 'overlap-tickets', 'set-own-destination'],
    ['open-creased-wrapper', 'finish-reader-alone', 'leave-camera-flower', 'leave-flower-by-door', 'leave-flower-cart'],
  ];

  for (let stage = 0; stage < 6; stage += 1) {
    assert.equal(view.stage.index, stage);
    view = await quick(game, view, ...ordinary[stage]);
    assert.equal(view.canSettle, true);
    assert.equal(view.grade, null);
    if (stage === 0) {
      const fakeReceipt = await game.action(view, game.input(view, 'free', {
        text: '我不请值班员在回条上写下处置，也不要求签收，我只在原地等经验和评级。',
      }));
      assert.equal(fakeReceipt.status, 422);
    }
    view = await game.act(view, 'settle');
    assert.equal(view.grade, 'ordinary');
    assert.equal(view.journal.length, stage);
    view = await game.act(view, 'next');
    if (stage === 5) break;
    view = await quick(game, view, ...alternate[stage]);
    assert.equal(view.grade, 'perfect');
    assert.equal(view.objectiveMet, false);
    assert.equal(view.journal.length, stage + 1);
    view = await game.act(view, 'grow', { attribute: stage < 3 ? 'adapt' : 'insight' });
    view = await game.act(view, 'next');
  }

  view = await quick(game, view, 'reader-echo', 'camera-echo', 'shop-echo', 'step-to-street', 'cross-side-door');
  assert.equal(view.canSettle, true);
  assert.equal(view.people.filter(person => person.here).length, 0);
  view = await quick(game, view, 'carry-book-through', 'recall-page-corners');
  for (const memoryIds of [[], view.journal.map(note => note.id)]) {
    const error = await game.action(view, game.input(view, 'quick', { actionId: 'choose-tomorrow', memoryIds }));
    assert.equal(error.body.error.code, 'MEMORY_REQUIRED');
  }
  view = await game.act(view, 'quick', { actionId: 'choose-tomorrow', memoryIds: ['five-positions', 'flowers-said-goodbye'] });
  assert.equal(view.grade, 'perfect');
  assert.equal(view.won, true);
  assert.equal(view.journal.length, 6);
});

test('concurrent retried submissions save one action and recover from a damaged primary', async t => {
  const game = await service(t);
  const opening = await game.start();
  const turn = game.input(opening, 'quick', { actionId: 'take-lit-road' });
  const [first, repeated, concurrent] = await Promise.all([
    game.action(opening, turn), game.action(opening, turn),
    game.action(opening, game.input(opening, 'quick', { actionId: 'wait' })),
  ]);
  assert.ok([first, repeated].every(response => response.status === 200));
  assert.equal(first.body.rev, 1);
  assert.equal(repeated.body.rev, 1);
  assert.equal(concurrent.body.error.code, 'STALE_REVISION');
  assert.equal((await game.action(first.body, { ...turn, actionId: 'wait' })).body.error.code, 'REQUEST_REUSED');
  const current = await quick(game, first.body, 'give-letter');
  const checkpoint = (await game.call('/sessions/' + current.id + '/export')).body;
  assert.deepEqual(Object.keys(checkpoint).sort(), ['format', 'token', 'version']);
  const imported = await game.call('/import', checkpoint);
  assert.equal(imported.status, 201);
  assert.notEqual(imported.body.id, current.id);
  assert.equal(imported.body.remaining, current.remaining);
  const invalid = await game.call('/import', { ...checkpoint, token: 'A' + checkpoint.token.slice(1) + 'AA' });
  assert.equal(invalid.status, 422);

  const primary = join(game.dataDir, 'sessions', current.id + '.json');
  const damaged = JSON.parse(await readFile(primary, 'utf8'));
  damaged.loop = {};
  await writeFile(primary, JSON.stringify(damaged), 'utf8');
  const recovered = await game.call('/sessions/' + current.id);
  assert.equal(recovered.status, 200);
  assert.equal(recovered.body.rev, 1);
  assert.ok(recovered.body.notices.some(notice => notice.includes('上一个保存点')));
  const retried = await quick(game, recovered.body, 'give-letter');
  assert.equal(retried.rev, 2);
  assert.equal(retried.objectiveMet, true);
});

async function answerRelay(dataDir, role, answer, seen = new Set()) {
  const relay = join(dataDir, 'relay');
  const limit = Date.now() + 5_000;
  while (Date.now() < limit) {
    const sessions = await readdir(relay).catch(error => error.code === 'ENOENT' ? [] : Promise.reject(error));
    for (const id of sessions) {
      const folder = join(relay, id);
      for (const filename of await readdir(folder)) {
        if (!filename.endsWith('.request.json') || seen.has(filename)) continue;
        const job = JSON.parse(await readFile(join(folder, filename), 'utf8'));
        if (job.role !== role) continue;
        seen.add(filename);
        const path = join(folder, job.id + '.response.json');
        await writeFile(path + '.tmp', JSON.stringify({ id: job.id, result: answer(job) }), 'utf8');
        await rename(path + '.tmp', path);
        return job;
      }
    }
    await delay(30);
  }
  throw new Error('No ' + role + ' request from Codex file relay');
}

test('file relay validates generated plans and permits an NPC to decline a spoken request', async t => {
  const game = await service(t, { enableRelay: true, relayTimeoutMs: 6_000 });
  const started = game.start('codex');
  const seen = new Set();
  await answerRelay(game.dataDir, 'plan', job => {
    const story = job.input.referenceStory;
    return { ...story, premise: story.fact.text };
  }, seen);
  const view = await started;
  assert.ok(view.notices.some(notice => notice.includes('本地谜题')));
  assert.equal(view.fact, null);
  const action = game.act(view, 'quick', { actionId: 'ask-reader' });
  const job = await answerRelay(game.dataDir, 'npc', () => ({
    accepted: false, text: '我有点急着回去。你沿有灯的地方走吧。', offer: '沿有灯的地方走。',
  }), seen);
  assert.equal(job.input.role.id, 'char1');
  assert.ok(!Object.hasOwn(job.input, 'journal') && !Object.hasOwn(job.input, 'story'));
  const result = await action;
  assert.equal(result.events.at(-1).resolution.success, false);
  assert.equal(result.events.at(-1).npc.name, '小一');
  assert.ok(!result.choices.some(choice => choice.id === 'recruit-reader'));
  assert.ok(result.choices.some(choice => choice.id === 'take-lit-road'));
  assert.equal(result.remaining, view.remaining - 1);

  const atOffice = await quick(game, result, 'take-lit-road');
  const reading = quick(game, atOffice, 'read-overlap');
  const duplicate = await answerRelay(game.dataDir, 'narrate', request => ({ text: request.input.feedback }), seen);
  const read = await reading;
  assert.equal(read.events.at(-1).text, duplicate.input.feedback);
  assert.ok(read.fact);
});

test('ordinary dialogue calls exactly one present persona and preserves action state', async t => {
  const game = await service(t, { enableRelay: true, relayTimeoutMs: 6_000 });
  const seen = new Set();
  const started = game.start('codex');
  await answerRelay(game.dataDir, 'plan', job => job.input.referenceStory, seen);
  let view = await started;

  const absent = await game.action(view, game.input(view, 'talk', { npcId: 'char2', text: '你好' }));
  assert.equal(absent.body.error.code, 'NPC_NOT_PRESENT');

  const send = async (kind, fields, npcId, response) => {
    const pending = game.act(view, kind, fields);
    const job = await answerRelay(game.dataDir, 'npc', () => response, seen);
    assert.equal(job.characterId, npcId);
    assert.equal(job.input.role.id, npcId);
    assert.ok(job.input.observation);
    assert.deepEqual(Object.keys(job.input).sort(), ['encounter', 'familiarity', 'observation', 'recent', 'role']);
    for (const other of ['小一', '小二', '三三'].filter(name => name !== job.input.role.name)) {
      assert.ok(!JSON.stringify(job.input.recent).includes(other));
    }
    assert.ok(!JSON.stringify(job.input).includes(STAGES[0].fixture.objective));
    assert.ok(!JSON.stringify(job.input).includes(STAGES[0].fixture.fact.text));
    view = await pending;
    assert.equal(view.events.at(-1).npc.id, npcId);
    return job;
  };

  const first = await send('free', { text: '和小一说你好' }, 'char1', {
    answers: false, helps: false, text: '',
  });
  assert.equal(first.input.encounter.words, '你好');
  assert.deepEqual(first.input.recent, []);
  assert.equal(view.events.at(-1).type, 'dialogue');
  assert.equal(view.events.at(-1).npc.text, '小一没有开口。');
  assert.equal(view.remaining, view.story.budget);
  assert.equal(view.people[0].familiarity, 0);
  assert.ok(!view.choices.some(choice => choice.id === 'recruit-reader'));

  view = await quick(game, view, 'take-lit-road');
  const second = await send('talk', { npcId: 'char2', text: '你也在躲雨吗？' }, 'char2', {
    answers: true, helps: false, text: '我在等光再暗一点。',
  });
  assert.deepEqual(second.input.recent, []);
  assert.equal(view.events.at(-1).npc.answers, true);
  assert.equal(view.events.at(-1).npc.helps, false);

  view = await quick(game, view, 'give-letter');
  const remaining = view.remaining;
  const third = await send('talk', { npcId: 'char3', text: '你冷吗？' }, 'char3', {
    answers: false, helps: true, text: '', offer: '愿意帮你把快滑下来的包扶一下。',
  });
  assert.deepEqual(third.input.recent, []);
  assert.notEqual(first.input.role.persona, second.input.role.persona);
  assert.notEqual(second.input.role.persona, third.input.role.persona);

  const again = await send('talk', { npcId: 'char1', text: '那我在这儿歇一会儿。' }, 'char1', {
    answers: true, helps: false, text: '嗯，你坐。',
  });
  assert.deepEqual(again.input.recent, [{ player: { words: '你好' }, reply: '小一没有开口。' }]);
  assert.equal(view.remaining, remaining);
  assert.equal(view.fact, null);
  assert.ok(view.people.every(person => !person.ally));
  assert.deepEqual(view.journal, []);
  assert.equal(view.objectiveMet, true);

  await send('quick', { actionId: 'ask-shopkeeper' }, 'char3', {
    answers: true, helps: false, text: '我听到了，但我现在要关门了。',
  });
  assert.equal(view.events.at(-1).resolution.success, false);
  await send('quick', { actionId: 'ask-shopkeeper' }, 'char3', {
    answers: false, helps: true, text: '',
  });
  assert.equal(view.events.at(-1).resolution.success, true);
  assert.equal(view.events.at(-1).npc.text, '三三没有开口。');

  const state = JSON.parse(await readFile(join(game.dataDir, 'sessions', view.id + '.json'), 'utf8'));
  assert.equal(state.loop.turn, 4);
  assert.deepEqual(state.audit.filter(entry => entry.type === 'dialogue')
    .map(entry => entry.model[0].characterId), ['char1', 'char2', 'char3', 'char1']);
  assert.ok(state.loop.flags.includes('shop-keeps-watch'));
});

test('a generated story must offer all three NPC encounters before settling', () => {
  const story = structuredClone(STAGES[0].fixture);
  story.appearances[1].requires = { all: ['direct-help'] };
  assert.throws(() => validateStory(story, STAGES[0]), /依序遇见三位路人/);
  story.appearances[1].requires = { all: ['at-office'], none: ['at-office'] };
  assert.throws(() => validateStory(story, STAGES[0]), /事件条件/);
});

test('Gemini uses the existing generateContent contract only when configured, on a stubbed transport', async () => {
  const empty = createModelProvider({ fetchImpl: noNetwork });
  assert.equal(empty.modes.find(mode => mode.id === 'gemini').available, false);
  const configured = createModelProvider({
    geminiKey: 'synthetic-test-key', geminiModel: 'synthetic-test-model',
    fetchImpl: async (url, init) => {
      assert.match(url, /\/synthetic-test-model:generateContent$/);
      assert.equal(init.headers['x-goog-api-key'], 'synthetic-test-key');
      assert.equal(JSON.parse(init.body).generationConfig.responseMimeType, 'application/json');
      return Response.json({ candidates: [{ content: { parts: [{ text: '{"actionId":"example"}' }] } }] });
    },
  });
  const answer = await configured.ask({ mode: 'gemini', role: 'interpret', sessionId: randomUUID(), input: {} });
  assert.deepEqual(answer.result, { actionId: 'example' });
});
