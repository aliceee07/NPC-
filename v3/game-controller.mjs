import { randomBytes, randomUUID } from 'node:crypto';
import { CHARACTERS } from './prompts.mjs';
import { STAGES } from './story-content.mjs';
import {
  availableActions,
  canSettle,
  effectiveCheck,
  matchesCondition,
  newProfile,
  presentNpcs,
  raiseAttribute,
  resolveTurn,
  startLoop,
  validateStory,
} from './rule-engine.mjs';

export const SAVE_VERSION = 1;

const gradeTitles = {
  ordinary: '普通完成',
  excellent: '优秀完成',
  perfect: '完美完成',
  failure: '本轮失败',
  death: '本轮死亡',
};

const gradeText = {
  ordinary: '眼前的急事解决了。这条街还有可调查的地方。',
  excellent: '眼前的事解决了，你也保住了重要的东西。你可以试着理解这件事为何发生。',
  failure: '这一轮到此为止。笔记和已经取得的成长仍在，你可以用另一条路线再试。',
  death: '你倒在这一轮里。醒来时，你还记得已经弄明白的事。',
};

const attrNames = { insight: '洞察', rapport: '交涉', adapt: '应变' };

export class GameError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

function shortText(value, max = 560) {
  if (typeof value !== 'string') throw new Error('模型文本格式错误');
  const text = value.trim();
  if (!text || text.length > max) throw new Error('模型文本长度不合要求');
  return text;
}

function normalize(text) {
  return text.normalize('NFKC').toLocaleLowerCase('zh-CN').replace(/[\p{P}\p{Z}\s]/gu, '');
}

function affirmativePart(clause) {
  const text = normalize(clause).replace(/可不可以|能不能|会不会/gu, question => question.length === 4 ? '可以' : question[0]);
  const directRefusal = /不要|没有|没打算|拒绝|取消|(?<![告分特差识辨离道区送永])别/u;
  const declinedAction = /(?:^|我|你|他|她|也|先|现在|暂时|决定|选择|还是|仍)(?:再|还|并)?(?=不(?!妨|过|论|仅|久))/u;
  const stop = [text.search(directRefusal), text.search(declinedAction)]
    .filter(position => position >= 0).reduce((first, position) => Math.min(first, position), text.length);
  return text.slice(0, stop);
}

function localIntent(text, actions) {
  const written = text.normalize('NFKC');
  const affirmative = written.split(/[。！？!?，,、；;：:\r\n]+/u).map(affirmativePart).filter(Boolean);
  const normalized = affirmative.join('');
  if (/^(等|等待|等一等|等一下|等一会儿|什么都不做)$/u.test(normalized)) return 'wait';

  const matches = [];
  for (const action of actions) {
    const aliases = [action.label, ...action.aliases].map(normalize);
    let score = 0;
    for (const alias of aliases) {
      if (normalized === alias) score = Math.max(score, 10_000 + alias.length);
      else if (alias.length >= 2 && normalized.includes(alias)) score = Math.max(score, alias.length);
    }
    for (const cueGroup of action.intentCues ?? []) {
      const cues = cueGroup.map(normalize);
      if (cues.every(cue => affirmative.some(clause => clause.includes(cue)))) {
        score = Math.max(score, 100 + cues.join('').length);
      }
    }
    if (score) matches.push({ id: action.id, score });
  }
  matches.sort((first, second) => second.score - first.score);
  return matches.length > 0 && matches[0].score !== matches[1]?.score ? matches[0].id : null;
}

function incidentNotice(session, text) {
  if (!session.notices.includes(text)) session.notices.push(text);
}

async function askModel(provider, session, role, input, normalizeResult, fallback, trace) {
  if (session.mode === 'mock') return fallback();
  const answer = await provider.ask({
    mode: session.mode,
    role,
    sessionId: session.id,
    attempt: session.loop?.attempt ?? session.profile.attempt + 1,
    turn: session.loop?.turn ?? 0,
    input,
  });
  const origin = { role, source: answer.source, id: answer.id };
  if (role === 'npc') origin.characterId = input.role.id;
  try {
    if (answer.error) throw new Error(answer.error);
    const result = normalizeResult(answer.result);
    trace.push({ ...origin, applied: true });
    return result;
  } catch (error) {
    trace.push({ ...origin, applied: false, reason: String(error.message).slice(0, 250) });
    if (role === 'plan') incidentNotice(session, '本轮已启用验算过的本地谜题。');
    else incidentNotice(session, '一次模型回复未能采用，该回合使用本地回应。');
    return fallback();
  }
}

function shortDecision(result) {
  const legacy = result?.answers === undefined && result?.helps === undefined && typeof result?.accepted === 'boolean';
  const answers = legacy ? result.accepted : result?.answers;
  const helps = legacy ? result.accepted : result?.helps;
  if (typeof answers !== 'boolean' || typeof helps !== 'boolean') throw new Error('缺少角色关于答复和帮忙的明确决定');
  const text = !answers && typeof result.text === 'string' && !result.text.trim()
    ? ''
    : shortText(result.text, 360);
  const decision = { answers, helps, text };
  if (result.offer) decision.offer = shortText(result.offer, 140);
  return decision;
}

function playerWords(value) {
  const words = typeof value === 'string' ? value.trim() : '';
  if (!words || words.length > 500) throw new GameError('ACTION_TEXT', '请输入一个 500 字以内的行动或对白。');
  return words;
}

function addressedDialogue(text) {
  const speech = text.match(/^(?:我\s*)?(?:对|跟|和|向)\s*(\S{2})\s*说(?:道)?\s*[，,：:]?\s*(.+)$/su)
    ?? text.match(/^(\S{2})\s*[，,：:]\s*(.+)$/su);
  const greeting = text.match(/^(?:我\s*)?(?:对|跟|和|向)\s*(\S{2})\s*打(?:个)?招呼[。！!]?$/u);
  const name = speech?.[1] ?? greeting?.[1];
  const npc = Object.values(CHARACTERS).find(character => character.name === name);
  return npc ? { npcId: npc.id, words: speech?.[2].trim() || '你好。' } : null;
}

function conversationReply(npc) {
  const greetings = {
    char1: '嗯，你好。我正等这边的人走过去。',
    char2: '你好。刚才的光真难抓住，转眼就没了。',
    char3: '你好呀……我刚刚在走神，你慢慢说。',
  };
  return { answers: true, helps: false, text: greetings[npc] };
}

function visibleReply(npcId, decision) {
  const { id, name } = CHARACTERS[npcId];
  return {
    id, name, text: decision.text || name + '没有开口。',
    offer: decision.offer, answers: decision.answers, helps: decision.helps,
  };
}

function localDecision(session, action) {
  const { npc, interaction } = action;
  const familiarity = session.profile.npcs[npc].familiarity;
  const grounded = Boolean(action.requires?.all?.length || action.requires?.any?.length) || familiarity >= 2;
  if (interaction === 'speak') {
    return {
      accepted: true,
      text: {
        char1: '我只能讲我眼睛看见的。你先说要弄清哪一段。',
        char2: '行，我听着。说具体点，这条街上多的是一句话说不清的事。',
        char3: '我、我其实也一直在想这个……你往下说吧。',
      }[npc],
    };
  }
  if (interaction === 'recruit') {
    if (npc === 'char1' && !grounded) {
      return { accepted: false, text: '你还没说我过去能改变什么。先让我看看你手里有什么。', offer: '先核实一条现场线索。' };
    }
    if (npc === 'char3' && !grounded && !familiarity) {
      return { accepted: false, text: '我现在走不开呀……你能先告诉我，要帮的到底是哪件事？', offer: '把要她承担的事说具体。' };
    }
    return {
      accepted: true,
      text: {
        char1: '好。我把我能做的那一件做到，剩下的还是你来决定。',
        char2: '光站着讨论可不算办法。行，真要动的时候叫我。',
        char3: '如果就这一段，我可以试试……你先别走太快。',
      }[npc],
    };
  }
  return {
    accepted: true,
    text: {
      char1: '看清楚了。那就照眼前这个办法试一次。',
      char2: '把位置让给我一点。我想亲自试试。',
      char3: '我会帮你的……到那儿以后我自己来开口。',
    }[npc],
  };
}

function visibleAction(action, profile) {
  return {
    id: action.id,
    label: action.label,
    hint: action.hint,
    cost: action.cost,
    check: effectiveCheck(profile, action),
    npc: action.npc,
    interaction: action.interaction,
    memoryCount: action.memory?.length ?? 0,
  };
}

function factFor(story, loop) {
  return loop.flags.includes(story.fact.flag) ? { title: story.fact.title, text: story.fact.text } : null;
}

function publicRulesInput(story, loop) {
  return {
    scene: story.title,
    objective: story.objective,
    remaining: loop.remaining,
    fact: factFor(story, loop),
    present: presentNpcs(story, loop).map(id => CHARACTERS[id].name),
  };
}

function currentSettlement(session, stage) {
  if (!session.loop.grade) return null;
  const grade = session.loop.grade;
  let text = gradeText[grade];
  if (grade === 'perfect') {
    text = session.profile.won
      ? '你把这些轮回带来的答案用在了最后的选择里。八月十五终于过去了。'
      : '你已经找到了这幕的另一种结局。新的记忆写进了笔记。';
  }
  return {
    title: gradeTitles[grade],
    text,
    stageAdvanced: grade === 'perfect' && stage.index < STAGES.length - 1,
    won: session.profile.won,
  };
}

export function getPublicView(session) {
  const { story, loop, profile } = session;
  const stage = STAGES.find(item => item.id === loop.stageId);
  const present = presentNpcs(story, loop);
  return {
    id: session.id,
    rev: session.rev,
    mode: session.mode,
    stage: { index: stage.index, total: STAGES.length, title: stage.title },
    story: { title: story.title, premise: story.premise, objective: story.objective, budget: story.budget },
    remaining: loop.remaining,
    objectiveMet: matchesCondition(loop.flags, story.goal.ordinary),
    canSettle: canSettle(story, loop),
    choices: availableActions(story, loop).filter(action => action.suggested !== false)
      .map(action => visibleAction(action, profile)),
    people: Object.values(CHARACTERS).map(({ id, name }) => ({
      id,
      name,
      here: present.includes(id),
      ally: present.includes(id) && loop.allies.includes(id),
      familiarity: profile.npcs[id].familiarity,
      attributes: { ...profile.npcs[id].attributes },
    })),
    player: { attributes: { ...profile.attributes }, xp: profile.xp, unspent: profile.unspent },
    journal: profile.memory.map(({ id, title, text }) => ({ id, title, text })),
    fact: factFor(story, loop),
    events: session.events,
    grade: loop.grade,
    settlement: currentSettlement(session, stage),
    won: profile.won,
    notices: session.notices,
  };
}

function openingInput(session, stage) {
  return {
    stage: { title: stage.title, index: stage.index + 1, memoryReward: stage.memory, previouslyEarned: session.profile.memory },
    characters: Object.values(CHARACTERS).map(({ id, name, persona }) => ({ id, name, persona })),
    referenceStory: stage.fixture,
  };
}

function pickKnownAction(result, actions) {
  if (!result || !Object.hasOwn(result, 'actionId')) throw new Error('缺少行动解析字段');
  if (result.actionId === null) return null;
  if (!actions.some(action => action.id === result.actionId)) throw new Error('模型选择了当前不可执行的行动');
  return result.actionId;
}

function notebookSelection(input) {
  const memories = input.memoryIds ?? [];
  if (!Array.isArray(memories) || memories.length > 6 || !memories.every(id => typeof id === 'string' && id.length <= 100)) {
    throw new GameError('MEMORY_SELECTION', '请选择笔记里的记忆。');
  }
  return [...new Set(memories)];
}

export function createGame(provider) {
  for (const stage of STAGES) validateStory(stage.fixture, stage);

  async function openLoop(session, requestId) {
    const stage = STAGES[session.profile.stageIndex];
    const trace = [];
    session.notices = [];
    session.loop = null;
    session.story = await askModel(
      provider, session, 'plan', openingInput(session, stage),
      plan => {
        validateStory(plan, stage);
        return plan;
      },
      () => structuredClone(stage.fixture),
      trace,
    );
    const started = startLoop(session.profile, stage, session.story);
    session.profile = started.profile;
    session.loop = started.loop;
    session.events = [{ type: 'opening', text: session.story.premise }];
    session.audit.push({
      type: 'opening', requestId, stageId: stage.id, attempt: session.loop.attempt,
      story: session.story, model: trace,
    });
  }

  async function create({ mode, seed }) {
    if (!provider.modes.some(item => item.id === mode && item.available)) {
      throw new GameError('MODE_DISABLED', '此模式尚未启用。');
    }
    if (seed !== undefined && (!Number.isInteger(seed) || seed < 0 || seed > 0xffff_ffff)) {
      throw new GameError('SEED_INVALID', '种子必须是 0 到 4294967295 之间的整数。');
    }
    const initialSeed = seed ?? (mode === 'mock' ? 815 : randomBytes(4).readUInt32LE());
    const date = new Date().toISOString();
    const session = {
      version: SAVE_VERSION, id: randomUUID(), rev: 0, mode,
      profile: newProfile(initialSeed), loop: null, story: null,
      events: [], notices: [], audit: [], receipts: {},
      createdAt: date, updatedAt: date,
    };
    await openLoop(session);
    return session;
  }

  async function askNpc(session, npcId, encounter, fallback, trace) {
    const role = CHARACTERS[npcId];
    const scene = session.story.appearances.find(entry => entry.npc === npcId);
    const recent = session.events.filter(event => event.npc?.id === npcId).slice(-6)
      .map(event => ({ player: event.encounter, reply: event.npc.text }));
    return askModel(provider, session, 'npc', {
      role,
      familiarity: session.profile.npcs[npcId].familiarity,
      observation: scene?.observation,
      encounter,
      recent,
    }, shortDecision, () => shortDecision(fallback()), trace);
  }

  async function talkToNpc(session, input, { npcId, words }, trace) {
    if (typeof npcId !== 'string' || !Object.hasOwn(CHARACTERS, npcId)) {
      throw new GameError('TALK_TARGET', '先选一个你要说话的人。');
    }
    if (!presentNpcs(session.story, session.loop).includes(npcId)) {
      throw new GameError('NPC_NOT_PRESENT', '这个人现在不在你面前。', 409);
    }
    const encounter = { words };
    const reply = await askNpc(session, npcId, encounter, () => conversationReply(npcId), trace);
    const npc = visibleReply(npcId, reply);
    const entry = { type: 'dialogue', action: '你对' + npc.name + '说', text: words, encounter, npc };
    session.events.push(entry);
    session.audit.push({
      type: 'dialogue', raw: input, npcId, stageId: session.loop.stageId, attempt: session.loop.attempt,
      presentation: entry, model: trace,
    });
    return session;
  }

  async function interpret(session, input, actions, trace, text) {
    if (input.kind === 'settle') return 'settle';
    if (input.kind === 'quick') {
      if (input.actionId === 'wait' || actions.some(action => action.id === input.actionId)) return input.actionId;
      throw new GameError('ACTION_UNAVAILABLE', '这个动作在当前局势下不可用。', 409);
    }
    const local = localIntent(text, actions);
    if (local === 'wait') return local;
    return askModel(
      provider, session, 'interpret', {
        ...publicRulesInput(session.story, session.loop), text,
        candidates: actions.map(action => ({
          id: action.id, label: action.label, aliases: action.aliases, intentCues: action.intentCues, hint: action.hint,
          npc: action.npc ? CHARACTERS[action.npc].name : undefined,
        })),
      },
      result => pickKnownAction(result, actions),
      () => local,
      trace,
    );
  }

  async function execute(original, input) {
    const session = structuredClone(original);
    const stage = STAGES.find(item => item.id === session.loop.stageId);
    if (input.kind === 'next') {
      if (!session.loop.grade || session.profile.won) throw new GameError('NEXT_UNAVAILABLE', '现在不能开启下一轮。', 409);
      await openLoop(session, input.requestId);
      return session;
    }
    if (input.kind === 'grow') {
      session.profile = raiseAttribute(session.profile, input.attribute);
      const text = '你的' + attrNames[input.attribute] + '提高了 1。';
      session.events.push({ type: 'system', text });
      session.audit.push({ type: 'growth', raw: input, stageId: stage.id, attributes: session.profile.attributes });
      return session;
    }
    if (!['quick', 'free', 'settle', 'talk'].includes(input.kind)) {
      throw new GameError('ACTION_KIND', '未知的操作类型。');
    }
    if (session.loop.grade) throw new GameError('LOOP_SETTLED', '本轮已经结算。', 409);
    const trace = [];
    const words = ['free', 'talk'].includes(input.kind) ? playerWords(input.text) : undefined;
    const dialogue = input.kind === 'talk' ? { npcId: input.npcId, words } : words && addressedDialogue(words);
    if (dialogue) return talkToNpc(session, input, dialogue, trace);

    const memoryIds = notebookSelection(input);
    const actions = availableActions(session.story, session.loop);
    const actionId = await interpret(session, input, actions, trace, words);
    if (!actionId) {
      throw new GameError('ACTION_UNCLEAR', '这里暂时找不到你说的做法。试着说清要对谁或什么做哪一件事。', 422);
    }
    const action = actions.find(candidate => candidate.id === actionId);
    if (action?.memory && (action.memory.length !== memoryIds.length ||
        action.memory.some(id => !memoryIds.includes(id) || !session.profile.memory.some(note => note.id === id)))) {
      throw new GameError('MEMORY_REQUIRED', '这一步需要笔记里的相关记忆。选择你要引用的记忆再试。', 409);
    }
    let encounter;
    let consent;
    if (action?.npc) {
      encounter = words ? { words } : { action: action.label };
      const decision = await askNpc(session, action.npc, encounter, () => localDecision(session, action), trace);
      consent = { ...decision, accepted: decision.helps };
    }
    const factBefore = factFor(session.story, session.loop);
    const result = resolveTurn(session.profile, stage, session.story, session.loop, { actionId, memoryIds }, consent);
    session.profile = result.profile;
    session.loop = result.loop;
    const event = result.event;
    const found = factFor(session.story, session.loop);
    const verb = action?.label || (actionId === 'settle' ? '结束这一轮' : '等一会儿');
    const entry = {
      type: 'turn',
      action: verb,
      text: event.feedback,
      resolution: { success: event.success, roll: event.roll },
    };
    if (event.npcDecision) {
      entry.encounter = encounter;
      entry.npc = visibleReply(action.npc, event.npcDecision);
    }
    if (event.roll || event.grade || (found && !factBefore)) {
      const narration = await askModel(provider, session, 'narrate', {
        ...publicRulesInput(session.story, session.loop),
        action: verb, feedback: event.feedback, success: event.success, roll: event.roll ?? undefined,
        grade: event.grade ? gradeTitles[event.grade] : undefined, npc: entry.npc,
      }, response => {
        if (typeof response?.text === 'string' && !response.text.trim()) return '';
        const text = shortText(response?.text, 560);
        const known = normalize(event.feedback);
        const proposed = normalize(text);
        return !proposed || known.includes(proposed) || proposed.includes(known) ? '' : text;
      }, () => '', trace);
      if (narration) entry.text += '\n' + narration;
    }
    session.events.push(entry);
    session.audit.push({
      type: 'turn', raw: input, stageId: stage.id, attempt: session.loop.attempt,
      interpreted: { actionId, memoryIds }, event, presentation: entry, model: trace,
    });
    return session;
  }

  return { create, execute };
}
