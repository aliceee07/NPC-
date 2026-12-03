export const ATTRIBUTES = Object.freeze(["insight", "rapport", "adapt"]);
export const NPC_IDS = Object.freeze(["char1", "char2", "char3"]);

const INITIAL_NPC_ATTRIBUTES = {
  char1: { insight: 2, rapport: 1, adapt: 0 },
  char2: { insight: 1, rapport: 0, adapt: 2 },
  char3: { insight: 1, rapport: 2, adapt: 0 },
};
const GRADE_POINTS = { ordinary: 1, excellent: 2, perfect: 3 };
const FINAL_INDEX = 5;
const MAX_ATTRIBUTE = 4;
const MAX_FAMILIARITY = 3;
const POINTS_PER_LEVEL = 3;
const ID = /^[a-z][a-z0-9_-]{0,59}$/;

export class RuleError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "RuleError";
    this.code = code;
  }
}

export function newProfile(seed = Date.now()) {
  const npcs = Object.fromEntries(NPC_IDS.map((id) => [id, {
    attributes: { ...INITIAL_NPC_ATTRIBUTES[id] },
    xp: 0,
    familiarity: 0,
    stageBest: {},
    familiarStages: [],
  }]));
  return {
    seed: seedNumber(seed),
    stageIndex: 0,
    attempt: 0,
    attributes: { insight: 1, rapport: 1, adapt: 1 },
    xp: 0,
    unspent: 0,
    stageBest: {},
    npcs,
    memory: [],
    won: false,
  };
}

function seedNumber(seed) {
  if (Number.isSafeInteger(seed)) return seed >>> 0;
  let hash = 2166136261;
  for (const character of String(seed)) {
    hash = Math.imul(hash ^ character.codePointAt(0), 16777619);
  }
  return hash >>> 0;
}

export function matchesCondition(flags, condition) {
  if (!condition) return true;
  return (condition.all ?? []).every((flag) => flags.includes(flag))
    && (!condition.any || condition.any.some((flag) => flags.includes(flag)))
    && (condition.none ?? []).every((flag) => !flags.includes(flag));
}

function revealNpc(story, loop) {
  const next = story.appearances[loop.present.length];
  if (next && matchesCondition(loop.flags, next.requires)
      && (!next.leavesWhen || !matchesCondition(loop.flags, next.leavesWhen))) {
    loop.present.push(next.npc);
  }
}

export function startLoop(profile, stage, story) {
  if (profile.won) throw new RuleError("journey_complete", "这一段旅程已经结束。");
  if (stage.index !== profile.stageIndex) {
    throw new RuleError("stage_mismatch", "这不是当前要经历的轮回。");
  }
  const attempt = profile.attempt + 1;
  const rngState = (profile.seed ^ Math.imul(attempt, 0x9e3779b9)) >>> 0;
  const loop = {
    stageId: stage.id,
    attempt,
    remaining: story.budget,
    flags: [],
    completed: [],
    present: [],
    allies: [],
    usedMemories: [],
    usedFact: false,
    contributions: {},
    rngState: rngState || 1,
    turn: 0,
    grade: null,
  };
  revealNpc(story, loop);
  return { profile: { ...profile, attempt }, loop };
}

export function canSettle(story, loop) {
  return loop.grade === null && matchesCondition(loop.flags, story.goal.ordinary);
}

export function presentNpcs(story, loop) {
  return story.appearances.filter(entry => loop.present.includes(entry.npc) &&
    (!entry.leavesWhen || !matchesCondition(loop.flags, entry.leavesWhen))).map(entry => entry.npc);
}

export function availableActions(story, loop) {
  if (loop.grade !== null || loop.remaining === 0) return [];
  const present = presentNpcs(story, loop);
  return story.actions.filter((action) => (
    action.cost <= loop.remaining
    && !loop.completed.includes(action.id)
    && (!action.npc || present.includes(action.npc))
    && (action.interaction !== "assist" || loop.allies.includes(action.npc))
    && (action.interaction !== "recruit" || !loop.allies.includes(action.npc))
    && (!action.requiresFact || loop.flags.includes(story.fact.flag))
    && matchesCondition(loop.flags, action.requires)
  ));
}

const WAIT = {
  id: "wait",
  cost: 1,
  success: { flags: [], text: "你在原地等了一会。留给你的时间少了一段。" },
};
const SETTLE = {
  id: "settle",
  cost: 0,
  success: { flags: [], text: "你在这里结束这一轮。" },
};
const FALLBACK_FAILURE = { flags: [], text: "这件事没能办成。" };

function findAction(story, loop, actionId) {
  if (actionId === "wait") return WAIT;
  if (actionId === "settle") {
    if (canSettle(story, loop)) return SETTLE;
    throw new RuleError("settle_unavailable", "先完成眼前的任务才能主动收幕。");
  }
  const action = availableActions(story, loop).find((entry) => entry.id === actionId);
  if (!action) throw new RuleError("action_unavailable", "眼前还不能这样行动。");
  return action;
}

function checkMemory(profile, action, selected) {
  if (!action.memory) return;
  const exactSelection = Array.isArray(selected)
    && selected.length === action.memory.length
    && action.memory.every((id) => selected.includes(id));
  const inNotebook = action.memory.every((id) => profile.memory.some((entry) => entry.id === id));
  if (!exactSelection || !inNotebook) {
    throw new RuleError("memory_required", "先从笔记本中选出这次行动要用的记忆。");
  }
}

function nextRandom(state) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state >>> 0;
}

export function effectiveCheck(profile, action) {
  if (!action.check) return null;
  const familiarityBonus = action.interaction === "recruit"
    && profile.npcs[action.npc].familiarity >= 2 ? 1 : 0;
  return {
    ...action.check,
    modifier: Math.min(1, (action.check.modifier ?? 0) + familiarityBonus),
  };
}

function rollCheck(profile, loop, action) {
  const check = effectiveCheck(profile, action);
  if (!check) return null;
  const actor = action.interaction === "assist" ? action.npc : "player";
  const attributes = actor === "player" ? profile.attributes : profile.npcs[actor].attributes;
  const { modifier } = check;
  const attributeValue = attributes[check.attribute];
  const first = nextRandom(loop.rngState);
  loop.rngState = nextRandom(first);
  const dice = [first % 6 + 1, loop.rngState % 6 + 1];
  return {
    dice, actor, attribute: check.attribute, attributeValue, modifier,
    total: dice[0] + dice[1] + attributeValue + modifier,
    dc: check.dc,
  };
}

function npcReply(action, reply) {
  if (!action.npc || !reply || typeof reply.accepted !== "boolean") return null;
  const text = typeof reply.text === "string" ? reply.text.slice(0, 1200) : "";
  const result = { accepted: reply.accepted, text };
  if (typeof reply.answers === "boolean") result.answers = reply.answers;
  if (typeof reply.helps === "boolean") result.helps = reply.helps;
  if (typeof reply.offer === "string" && reply.offer.trim()) result.offer = reply.offer.slice(0, 280);
  return result;
}

function applyEffect(story, stage, loop, action, effect, succeeded) {
  const flags = effect.flags.filter((flag) => !loop.flags.includes(flag));
  loop.flags.push(...flags);
  if (succeeded) {
    loop.completed.push(action.id);
    if (action.interaction === "recruit") loop.allies.push(action.npc);
    const advancesSolution = flags.some((flag) => positiveFlags(story.goal.perfect).includes(flag));
    if (action.requiresFact && advancesSolution && (stage.index !== FINAL_INDEX || action.memory)) {
      loop.usedFact = true;
    }
    if (flags.length > 0 && action.memory) {
      loop.usedMemories.push(...action.memory.filter((id) => !loop.usedMemories.includes(id)));
    }
  }
  if (!effect.death) revealNpc(story, loop);
  return flags;
}

function gradeResult(story, stage, loop, force, dead) {
  if (dead) return "death";
  const quality = matchesCondition(loop.flags, story.goal.quality);
  const usedRequiredMemory = stage.index !== FINAL_INDEX || loop.usedMemories.length > 0;
  if (loop.usedFact && usedRequiredMemory && quality && matchesCondition(loop.flags, story.goal.perfect)) {
    return "perfect";
  }
  if (!force && loop.remaining > 0) return null;
  if (!matchesCondition(loop.flags, story.goal.ordinary)) return "failure";
  return quality ? "excellent" : "ordinary";
}

function addExperience(growth, stageId, grade) {
  const points = GRADE_POINTS[grade] ?? 0;
  const previous = GRADE_POINTS[growth.stageBest[stageId]] ?? 0;
  if (points <= previous) return 0;
  growth.stageBest[stageId] = grade;
  growth.xp += points - previous;
  const levels = Math.floor(growth.xp / POINTS_PER_LEVEL);
  growth.xp %= POINTS_PER_LEVEL;
  return levels;
}

function primaryAttribute(attributes) {
  return ATTRIBUTES.reduce((best, attribute) => (
    attributes[attribute] > attributes[best] ? attribute : best
  ), ATTRIBUTES[0]);
}

function recordNpcEffect(profile, stage, loop, action, flags, succeeded) {
  if (!action.npc) return;
  const npc = profile.npcs[action.npc];
  const meaningfulConversation = action.interaction === "speak" && flags.length > 0;
  if (succeeded && (meaningfulConversation || action.interaction === "recruit")
      && !npc.familiarStages.includes(stage.id)) {
    npc.familiarStages.push(stage.id);
    npc.familiarity = Math.min(MAX_FAMILIARITY, npc.familiarity + 1);
  }
  const helped = action.interaction === "assist" && flags.length > 0;
  if (helped) loop.contributions[action.npc] = action.check?.attribute ?? primaryAttribute(npc.attributes);
}

function settleProfile(profile, stage, loop) {
  profile.unspent += addExperience(profile, stage.id, loop.grade);
  for (const [id, attribute] of Object.entries(loop.contributions)) {
    const npc = profile.npcs[id];
    const levels = addExperience(npc, stage.id, loop.grade);
    npc.attributes[attribute] = Math.min(MAX_ATTRIBUTE, npc.attributes[attribute] + levels);
  }
  if (loop.grade !== "perfect") return;
  if (!profile.memory.some((entry) => entry.id === stage.memory.id)) {
    profile.memory.push({ ...stage.memory });
  }
  if (stage.index === FINAL_INDEX) {
    profile.won = true;
    return;
  }
  profile.stageIndex += 1;
}

export function resolveTurn(profile, stage, story, loop, { actionId, memoryIds } = {}, decision) {
  if (loop.grade !== null || loop.remaining === 0) {
    throw new RuleError("loop_settled", "这一轮已经结束。");
  }
  if (loop.stageId !== stage.id || loop.attempt !== profile.attempt || stage.index !== profile.stageIndex) {
    throw new RuleError("stage_mismatch", "这条行动不属于当前轮回。");
  }
  const action = findAction(story, loop, actionId);
  checkMemory(profile, action, memoryIds);
  const nextProfile = structuredClone(profile);
  const nextLoop = structuredClone(loop);
  const reply = npcReply(action, decision);
  const needsConsent = Boolean(action.npc);
  const refused = needsConsent && reply?.accepted !== true;
  const roll = refused ? null : rollCheck(profile, nextLoop, action);
  const succeeded = !refused && (!roll || roll.total >= roll.dc);
  const effect = refused
    ? { flags: [], text: "对方没有答应这项提议。" }
    : succeeded ? action.success : (action.failure ?? FALLBACK_FAILURE);
  const spent = succeeded ? action.cost : Math.max(1, action.cost);
  nextLoop.remaining -= spent;
  nextLoop.turn += 1;
  const flags = applyEffect(story, stage, nextLoop, action, effect, succeeded);
  recordNpcEffect(nextProfile, stage, nextLoop, action, flags, succeeded);
  nextLoop.grade = gradeResult(story, stage, nextLoop, actionId === "settle", effect.death);
  if (nextLoop.grade !== null) settleProfile(nextProfile, stage, nextLoop);

  const event = {
    actionId,
    success: succeeded,
    roll,
    changes: {
      flags,
      spent,
      remaining: nextLoop.remaining,
      present: presentNpcs(story, nextLoop).filter(id => !presentNpcs(story, loop).includes(id)),
      departed: presentNpcs(story, loop).filter(id => !presentNpcs(story, nextLoop).includes(id)),
      allies: nextLoop.allies.slice(loop.allies.length),
      usedMemories: nextLoop.usedMemories.slice(loop.usedMemories.length),
    },
    feedback: effect.text,
    grade: nextLoop.grade,
    npcDecision: reply,
  };
  return { profile: nextProfile, loop: nextLoop, event };
}

export function raiseAttribute(profile, attribute) {
  if (!ATTRIBUTES.includes(attribute)) throw new RuleError("attribute_invalid", "这个属性不存在。");
  if (profile.unspent < 1) throw new RuleError("no_growth", "目前没有可分配的成长点。");
  if (profile.attributes[attribute] >= MAX_ATTRIBUTE) {
    throw new RuleError("attribute_max", "这个属性已经达到上限。");
  }
  return {
    ...profile,
    unspent: profile.unspent - 1,
    attributes: { ...profile.attributes, [attribute]: profile.attributes[attribute] + 1 },
  };
}

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isId(value) {
  return typeof value === "string" && ID.test(value);
}

function isText(value, limit) {
  return typeof value === "string" && value.trim().length > 0 && value.length <= limit;
}

function isArrayOf(value, check, max = 80) {
  return Array.isArray(value) && value.length <= max && value.every(check);
}

function assertStory(condition, message) {
  if (!condition) throw new RuleError("invalid_story", message);
}

function isCondition(condition, required) {
  if (condition === undefined) return !required;
  if (!isRecord(condition) || !Object.keys(condition).every((key) => ["all", "any", "none"].includes(key))) {
    return false;
  }
  if (!Object.values(condition).every((list) => isArrayOf(list, isId) && list.length > 0)) return false;
  const excluded = condition.none ?? [];
  if (condition.all?.some(flag => excluded.includes(flag))) return false;
  if (condition.any?.every(flag => excluded.includes(flag))) return false;
  return !required || Boolean(condition.all?.length || condition.any?.length);
}

function conditionFlags(condition) {
  return condition ? Object.values(condition).flat() : [];
}

function positiveFlags(condition) {
  return [...(condition.all ?? []), ...(condition.any ?? [])];
}

function isEffect(effect, failure) {
  return isRecord(effect) && isArrayOf(effect.flags, isId, 16)
    && new Set(effect.flags).size === effect.flags.length && isText(effect.text, 1200)
    && (effect.death === undefined || (failure && typeof effect.death === "boolean"));
}

function validateAction(action, stage, seenIds) {
  assertStory(isRecord(action) && isId(action.id) && !["wait", "settle"].includes(action.id)
    && !seenIds.has(action.id), "故事行动的 ID 缺失、重复或保留。");
  seenIds.add(action.id);
  const path = "行动 " + action.id;
  assertStory(isText(action.label, 120) && isText(action.hint, 360)
    && isArrayOf(action.aliases, (value) => isText(value, 96), 16), path + " 缺少可用标签、提示或输入别名。");
  if (action.intentCues !== undefined) {
    assertStory(isArrayOf(action.intentCues, group => isArrayOf(group, cue => isText(cue, 32), 5)
      && group.length >= 2, 12), path + " 的自由输入线索格式无效。");
  }
  assertStory(Number.isInteger(action.cost) && action.cost >= 0 && action.cost <= 3, path + " 的行动代价超出范围。");
  assertStory(isCondition(action.requires, false) && (action.requiresFact === undefined || typeof action.requiresFact === "boolean")
    && (action.suggested === undefined || typeof action.suggested === "boolean"), path + " 的解锁条件不合法。");
  assertStory(action.npc === undefined
    ? action.interaction === undefined
    : NPC_IDS.includes(action.npc) && ["speak", "recruit", "assist"].includes(action.interaction),
  path + " 的角色职责不合法。");
  if (action.memory !== undefined) {
    assertStory(isArrayOf(action.memory, (id) => stage.priorMemories.includes(id), FINAL_INDEX)
      && action.memory.length > 0 && new Set(action.memory).size === action.memory.length,
    path + " 引用了无法在此前解锁的记忆。");
  }
  if (action.check !== undefined && action.check !== null) {
    const check = action.check;
    assertStory(isRecord(check) && ATTRIBUTES.includes(check.attribute) && [7, 9, 11].includes(check.dc)
      && (check.modifier === undefined || [-1, 0, 1].includes(check.modifier)), path + " 的鉴定超出规则范围。");
  }
  assertStory(isEffect(action.success, false)
    && (action.failure === undefined || isEffect(action.failure, true)), path + " 的鉴定效果无效。");
}

function routeKey(loop) {
  return [
    loop.remaining, loop.flags.slice().sort().join(","), loop.completed.slice().sort().join(","),
    loop.present.join(","), loop.usedFact, loop.usedMemories.slice().sort().join(","),
  ].join("|");
}

function proveVisibleRoutes(story, stage, appearancesOnly = false) {
  const profile = {
    ...newProfile(0),
    stageIndex: stage.index,
    memory: stage.priorMemories.map((id) => ({ id })),
  };
  const opening = startLoop(profile, stage, story).loop;
  const pending = [opening];
  const examined = new Set([routeKey(opening)]);
  const reachable = new Set();

  for (let index = 0; index < pending.length; index += 1) {
    const loop = pending[index];
    const publicGoal = matchesCondition(loop.flags, story.goal.ordinary);
    const grade = gradeResult(story, stage, loop, false, false);
    if (appearancesOnly && grade === null && loop.remaining > 0
        && loop.present.length === NPC_IDS.length) return true;
    if (grade === "perfect" && !publicGoal) reachable.add("perfect");
    if (publicGoal && grade !== "perfect") {
      reachable.add(gradeResult(story, stage, loop, true, false));
    }
    if (!appearancesOnly && reachable.size === 3) return true;
    if (grade !== null) continue;

    for (const action of availableActions(story, loop)) {
      // Completion must be available even when every NPC declines.
      if (action.suggested === false || (!appearancesOnly && (action.check || action.npc))
          || action.interaction === "recruit" || action.interaction === "assist") continue;
      checkMemory(profile, action, action.memory);
      const next = {
        ...loop,
        remaining: loop.remaining - action.cost,
        flags: [...loop.flags],
        completed: [...loop.completed],
        present: [...loop.present],
        usedMemories: [...loop.usedMemories],
      };
      applyEffect(story, stage, next, action, action.success, true);
      const key = routeKey(next);
      if (examined.has(key)) continue;
      if (examined.size >= 24_000) return false;
      examined.add(key);
      pending.push(next);
    }
  }
  return false;
}

export function validateStory(story, stage) {
  assertStory(isRecord(stage) && Number.isInteger(stage.index) && stage.index >= 0
    && stage.index <= FINAL_INDEX && isId(stage.id) && isText(stage.title, 120)
    && isArrayOf(stage.priorMemories, isId, FINAL_INDEX)
    && new Set(stage.priorMemories).size === stage.priorMemories.length, "当前阶段配置不合法。");
  assertStory(isRecord(stage.memory) && isId(stage.memory.id) && isText(stage.memory.title, 120)
    && isText(stage.memory.text, 1200) && !stage.priorMemories.includes(stage.memory.id), "阶段记忆缺失或已经使用。");

  assertStory(isRecord(story) && isText(story.title, 100) && isText(story.premise, 1800)
    && isText(story.objective, 320) && Number.isInteger(story.budget)
    && story.budget >= 4 && story.budget <= 24, "故事题面、公开任务或时限不合法。");
  assertStory(isRecord(story.fact) && isId(story.fact.flag) && isText(story.fact.title, 100)
    && isText(story.fact.text, 1200), "故事必须包含可调查的事实。");
  assertStory(isRecord(story.goal) && ["ordinary", "quality", "perfect"].every((key) => isCondition(story.goal[key], true)),
    "每个故事都需要公开、优秀和隐藏胜利条件。");
  assertStory(Array.isArray(story.appearances) && story.appearances.length === NPC_IDS.length
    && story.appearances.every((entry, index) => isRecord(entry) && entry.npc === NPC_IDS[index]
      && isCondition(entry.requires, false)
      && (entry.leavesWhen === undefined || isCondition(entry.leavesWhen, true))
      && (index === 0 || !matchesCondition([], entry.requires))),
  "三位路人必须按原顺序解锁，并为后两位设置事件条件。");
  assertStory(story.appearances.every(entry => entry.observation === undefined || isText(entry.observation, 400)),
    "路人的所见必须是 400 字以内的本人场景描述。");
  assertStory(Array.isArray(story.actions) && story.actions.length >= 3 && story.actions.length <= 24, "故事行动数量超出范围。");

  const seen = new Set();
  for (const action of story.actions) validateAction(action, stage, seen);
  const emittedFlags = new Set(story.actions.flatMap((action) => [...action.success.flags, ...(action.failure?.flags ?? [])]));
  const referencedConditions = [
    story.goal.ordinary, story.goal.quality, story.goal.perfect,
    ...story.appearances.flatMap((entry) => [entry.requires, entry.leavesWhen]),
    ...story.actions.map((action) => action.requires),
  ];
  assertStory(emittedFlags.has(story.fact.flag)
    && referencedConditions.flatMap(conditionFlags).every((flag) => emittedFlags.has(flag)), "故事引用了无法由行动获得的状态。");
  const gatedEffects = story.actions.filter((action) => action.requiresFact
    && action.success.flags.some((flag) => positiveFlags(story.goal.perfect).includes(flag)));
  assertStory(gatedEffects.length > 0, "隐藏胜利需要发现事实后执行能改变现场的行动。");
  assertStory(stage.index !== FINAL_INDEX || gatedEffects.some((action) => action.memory?.length > 0),
    "最后的隐藏解法需要把已取得的记忆用于实际行动。");
  assertStory(proveVisibleRoutes(story, stage), "普通、优秀、完美各需要不依赖对话或招募的可见的免掷骰路线，且完美独立于公开任务。");
  assertStory(proveVisibleRoutes(story, stage, true), "需要一条能依序遇见三位路人的可见路线。");
  const factText = story.fact.text.normalize("NFKC").replace(/\s/gu, "");
  const earlyText = [story.title, story.premise, story.objective, ...story.actions.filter(action => !action.requiresFact)
    .flatMap(action => [action.label, action.hint])];
  assertStory(!earlyText.some(text => text.normalize("NFKC").replace(/\s/gu, "").includes(factText)),
    "调查前的公开信息包含了整条隐藏事实。");
  return story;
}
