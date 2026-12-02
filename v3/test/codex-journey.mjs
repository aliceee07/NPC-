import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

const port = Number(process.argv[2] ?? 8875);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Bad test port');
const base = 'http://127.0.0.1:' + port + '/v3/api';

async function post(path, payload) {
  const response = await fetch(base + path, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
    signal: AbortSignal.timeout(12 * 60_000),
  });
  const data = await response.json();
  assert.ok(response.ok, JSON.stringify(data));
  return data;
}

let view = await post('/sessions', { mode: 'codex', seed: 0 });
console.log(JSON.stringify({ session: view.id, mode: view.mode, story: view.story.title, notices: view.notices }));

async function act(kind, data = {}) {
  view = await post('/sessions/' + view.id + '/actions',
    { requestId: randomUUID(), rev: view.rev, kind, ...data });
  const event = view.events.at(-1);
  console.log(JSON.stringify({
    stage: view.stage.index + 1, title: view.story.title, command: data.actionId ?? data.text ?? kind,
    left: view.remaining, text: event.text, roll: event.resolution?.roll, npc: event.npc,
    won: view.won, grade: view.grade, notices: view.notices,
  }));
}

const has = id => view.choices.some(choice => choice.id === id);
async function quick(id, memoryIds) {
  assert.ok(has(id), 'Expected a player-visible choice: ' + id);
  await act('quick', { actionId: id, memoryIds });
}
async function perfectAndNext() {
  assert.equal(view.grade, 'perfect');
  assert.deepEqual(view.notices, []);
  await act('next');
}

await quick('ask-reader');
if (has('recruit-reader')) await quick('recruit-reader');
if (has('reader-shortcut')) await quick('reader-shortcut');
if (has('take-lit-road')) await quick('take-lit-road');
if (has('ask-camera')) await quick('ask-camera');
if (has('read-overlap')) await quick('read-overlap');
if (has('ask-shopkeeper')) await quick('ask-shopkeeper');
await act('free', { text: '我站到值班员能看见我的地方，敲几下门边玻璃，告诉对方我需要当面接应。' });
await perfectAndNext();

for (const route of [
  ['join-queue', 'align-dates', 'record-two-days'],
  ['set-lightbox', 'compare-same-light', 'rebuild-sightlines'],
  ['reach-turnstile', 'overlap-tickets', 'set-own-destination'],
]) {
  for (const choice of route) await quick(choice);
  await perfectAndNext();
}

await quick('open-creased-wrapper');
for (const [withNpc, alone] of [
  ['finish-reader-page', 'finish-reader-alone'],
  ['choose-colour', 'leave-camera-flower'],
  ['say-what-door-did', 'leave-flower-by-door'],
]) {
  if (has(withNpc)) await quick(withNpc);
  if (has(alone)) await quick(alone);
}
await quick('leave-flower-cart');
await perfectAndNext();

for (const choice of ['step-to-street', 'cross-side-door', 'carry-book-through', 'recall-page-corners']) await quick(choice);
await quick('choose-tomorrow', ['five-positions', 'flowers-said-goodbye']);
assert.equal(view.grade, 'perfect');
assert.equal(view.won, true);
assert.deepEqual(view.notices, []);
assert.equal(view.journal.length, 6);
console.log(JSON.stringify({ session: view.id, result: 'won', journal: view.journal.map(note => note.title) }));
