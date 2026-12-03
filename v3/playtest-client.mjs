import { randomUUID } from 'node:crypto';

const cliArgs = process.argv.slice(2);
const port = cliArgs[0] === '--port' ? cliArgs.splice(0, 2)[1] : undefined;
const base = port ? 'http://127.0.0.1:' + port : (process.env.NPC_V3_PLAYTEST_ORIGIN || 'http://127.0.0.1:8873');
if (!/^http:\/\/(?:127\.0\.0\.1|localhost):\d{1,5}$/u.test(base)) {
  throw new Error('请为 NPC_V3_PLAYTEST_ORIGIN 指定本地 V3 地址。');
}

async function request(path, payload) {
  const response = await fetch(base + '/v3/api' + path, payload === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
  });
  const body = await response.json();
  if (!response.ok) {
    throw Object.assign(new Error('行动请求未完成'), { response: { status: response.status, ...body } });
  }
  return body;
}

function print(view) {
  const recent = view.events.at(-1);
  console.log(JSON.stringify({
    session: view.id, revision: view.rev, mode: view.mode, stage: view.stage,
    title: view.story.title, premise: view.story.premise, goal: view.story.objective,
    remaining: view.remaining, publicGoalMet: view.objectiveMet,
    solvedByAlternative: view.grade === 'perfect' && !view.objectiveMet,
    available: view.choices, canSettle: view.canSettle,
    people: view.people.filter(person => person.here), stats: view.player,
    fact: view.fact, notebook: view.journal,
    last: recent?.type === 'opening' ? undefined : recent,
    grade: view.grade, settlement: view.settlement, won: view.won, notices: view.notices,
  }, null, 2));
}

async function main() {
  const [target, verb, argument, ...memoryIds] = cliArgs;
  if (target === 'start') {
    print(await request('/sessions', { mode: verb || 'mock', seed: argument === undefined ? undefined : Number(argument) }));
  } else if (target && ['show', 'quick', 'free', 'talk', 'wait', 'next', 'settle', 'grow'].includes(verb)) {
    const path = '/sessions/' + encodeURIComponent(target);
    const previous = await request(path);
    if (verb === 'show') print(previous);
    else {
      const payload = {
        requestId: randomUUID(), rev: previous.rev, kind: verb === 'wait' ? 'quick' : verb,
        actionId: verb === 'quick' ? argument : (verb === 'wait' ? 'wait' : undefined),
        text: verb === 'talk' ? memoryIds.join(' ') : (verb === 'free' ? argument : undefined),
        attribute: verb === 'grow' ? argument : undefined,
        memoryIds: verb === 'talk' ? undefined : memoryIds,
        npcId: verb === 'talk' ? argument : undefined,
      };
      print(await request(path + '/actions', payload));
    }
  } else {
    console.error('node v3/playtest-client.mjs start [mock|codex|gemini] [seed]');
    console.error('node v3/playtest-client.mjs SESSION show|wait|settle|next');
    console.error('node v3/playtest-client.mjs SESSION quick|free|grow VALUE [记忆ID ...]');
    console.error('node v3/playtest-client.mjs SESSION talk char1|char2|char3 "对白"');
    process.exitCode = 2;
  }
}

await main().catch(error => {
  if (error.response) console.log(JSON.stringify(error.response, null, 2));
  else console.error(error.message);
  process.exitCode = 1;
});
