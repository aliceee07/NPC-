import test from "node:test";
import assert from "node:assert/strict";
import {
  RuleError,
  availableActions,
  canSettle,
  newProfile,
  raiseAttribute,
  resolveTurn,
  startLoop,
  validateStory,
} from "../rule-engine.mjs";

const FIRST_STAGE = {
  index: 0,
  id: "first",
  title: "初入迷茫",
  memory: { id: "first-memory", title: "第一道门", text: "我看见了第一道门。" },
  priorMemories: [],
};

function action(id, flags, extra = {}) {
  return {
    id,
    label: id,
    hint: "你可以试一试。",
    aliases: [],
    cost: 1,
    success: { flags, text: "事情变了。" },
    ...extra,
  };
}

function makeStory() {
  return {
    title: "最后一封信",
    premise: "你得在关门前把信送到。门闩旁边有人留下记号。",
    objective: "把信送到屋里。",
    budget: 7,
    appearances: [
      { npc: "char1" },
      { npc: "char2", requires: { all: ["protected"] } },
      { npc: "char3", requires: { all: ["delivered"] } },
    ],
    fact: { flag: "saw-mark", title: "门闩的记号", text: "上锁的人也在求助。" },
    goal: {
      ordinary: { all: ["delivered"] },
      quality: { all: ["protected"] },
      perfect: { all: ["freed"] },
    },
    actions: [
      action("deliver", ["delivered"]),
      action("protect", ["protected"]),
      action("observe", ["saw-mark"], { cost: 0 }),
      action("free", ["freed"], { requiresFact: true, requires: { all: ["protected"] } }),
      action("greet", ["greeted"], { npc: "char1", interaction: "speak", cost: 0 }),
      action("recruit", ["invited"], {
        npc: "char2",
        interaction: "recruit",
        failure: { flags: ["danger"], text: "出了事。", death: true },
      }),
      action("carry", ["supplies"], { npc: "char2", interaction: "assist" }),
      action("cross", ["shortcut"], {
        npc: "char2",
        interaction: "assist",
        check: { attribute: "adapt", dc: 7 },
      }),
      action("drop", ["dropped"], {
        check: { attribute: "adapt", dc: 11, modifier: -1 },
        failure: { flags: ["danger"], text: "你摔下去了。", death: true },
      }),
      action("reach", ["reached"], {
        check: { attribute: "insight", dc: 11, modifier: -1 },
        failure: { flags: ["missed"], text: "没够着。" },
      }),
    ],
  };
}

function errorCode(code) {
  return (error) => error instanceof RuleError && error.code === code;
}

function open(story = makeStory(), stage = FIRST_STAGE, profile = newProfile(123)) {
  return startLoop(profile, stage, validateStory(story, stage));
}

function turn(state, actionId, { story = makeStory(), stage = FIRST_STAGE, memoryIds, decision } = {}) {
  return resolveTurn(state.profile, stage, story, state.loop, { actionId, memoryIds }, decision);
}

function ids(story, loop) {
  return availableActions(story, loop).map(({ id }) => id);
}

test("valid choices preserve NPC appearance order and hide unrevealed actions", () => {
  const active = open();
  const story = makeStory();
  assert.deepEqual(active.loop.present, ["char1"]);
  assert.ok(ids(story, active.loop).includes("greet"));
  for (const gated of ["free", "recruit", "carry"]) {
    assert.ok(!ids(story, active.loop).includes(gated));
    assert.throws(() => turn(active, gated), errorCode("action_unavailable"));
  }
  const publicGoal = turn(active, "deliver");
  assert.deepEqual(publicGoal.loop.present, ["char1"]);
  assert.equal(publicGoal.loop.grade, null);
  assert.equal(canSettle(story, publicGoal.loop), true);

  const safer = turn(publicGoal, "protect");
  assert.deepEqual(safer.event.changes.present, ["char2"]);
  const later = turn(safer, "wait");
  assert.deepEqual(later.event.changes.present, ["char3"]);
  assert.ok(ids(story, safer.loop).includes("recruit"));
  assert.ok(!ids(story, safer.loop).includes("deliver"));
});

test("discovering the fact does not solve the puzzle, but using it with protection can skip the public goal", () => {
  const discovered = turn(open(), "observe");
  assert.equal(discovered.event.changes.spent, 0);
  assert.equal(discovered.loop.usedFact, false);
  assert.equal(discovered.loop.grade, null);
  assert.ok(discovered.loop.flags.includes("saw-mark"));
  assert.throws(() => turn(discovered, "free"), errorCode("action_unavailable"));

  const finished = turn(turn(discovered, "protect"), "free");
  assert.equal(finished.loop.grade, "perfect");
  assert.ok(!finished.loop.flags.includes("delivered"));
  assert.equal(finished.loop.usedFact, true);
  assert.equal(finished.profile.stageIndex, 1);
  assert.deepEqual(finished.profile.memory, [FIRST_STAGE.memory]);
  assert.throws(() => turn(finished, "wait"), errorCode("loop_settled"));
});

test("public objective leaves room for more investigation before a player chooses to settle", () => {
  const publicGoal = turn(open(), "deliver");
  assert.equal(turn(publicGoal, "settle").loop.grade, "ordinary");
  const protectedGoal = turn(publicGoal, "protect");
  assert.equal(turn(protectedGoal, "settle").loop.grade, "excellent");
  const solved = turn(turn(protectedGoal, "observe"), "free");
  assert.equal(solved.loop.grade, "perfect");
});

test("settlement awards only grade improvements in a stage", () => {
  const ordinary = turn(turn(open(), "deliver"), "settle");
  assert.equal(ordinary.profile.xp, 1);
  assert.equal(ordinary.profile.unspent, 0);
  const repeated = turn(turn(open(makeStory(), FIRST_STAGE, ordinary.profile), "deliver"), "settle");
  assert.equal(repeated.profile.xp, 1);
  const improvedAttempt = open(makeStory(), FIRST_STAGE, repeated.profile);
  const excellent = turn(turn(turn(improvedAttempt, "deliver"), "protect"), "settle");
  assert.equal(excellent.profile.xp, 2);
  const perfectAttempt = open(makeStory(), FIRST_STAGE, excellent.profile);
  const perfect = turn(turn(turn(perfectAttempt, "observe"), "protect"), "free");
  assert.equal(perfect.profile.xp, 0);
  assert.equal(perfect.profile.unspent, 1);
  assert.deepEqual(perfect.profile.stageBest, { first: "perfect" });
  const raised = raiseAttribute(perfect.profile, "insight");
  assert.equal(raised.attributes.insight, 2);
  assert.equal(raised.unspent, 0);
  assert.throws(() => raiseAttribute(raised, "insight"), errorCode("no_growth"));
  const nearCap = { ...raised, unspent: 2, attributes: { ...raised.attributes, insight: 3 } };
  const capped = raiseAttribute(nearCap, "insight");
  assert.equal(capped.attributes.insight, 4);
  assert.throws(() => raiseAttribute(capped, "insight"), errorCode("attribute_max"));
});

function waitToEnd(state) {
  let current = state;
  while (current.loop.grade === null) current = turn(current, "wait");
  return current;
}

test("running out of time preserves an earned outcome and permits a clean retry after failure", () => {
  const failure = waitToEnd(turn(open(), "greet", { decision: { accepted: true, text: "你好" } }));
  assert.equal(failure.loop.grade, "failure");
  assert.deepEqual(failure.loop.present, ["char1"]);
  assert.equal(failure.profile.stageIndex, 0);
  assert.equal(failure.profile.xp, 0);
  assert.equal(failure.profile.npcs.char1.familiarity, 1);
  const retry = open(makeStory(), FIRST_STAGE, failure.profile);
  assert.equal(retry.loop.remaining, 7);
  assert.deepEqual(retry.loop.flags, []);
  const second = waitToEnd(turn(turn(retry, "greet", { decision: { accepted: true, text: "你好" } }), "deliver"));
  assert.equal(second.loop.grade, "ordinary");
  assert.equal(second.profile.npcs.char1.familiarity, 1);
});

test("a failed hazardous check may kill the player before the others are present", () => {
  const opening = open(makeStory(), FIRST_STAGE, newProfile(0));
  const danger = turn(opening, "drop");
  assert.equal(danger.loop.grade, "death");
  assert.equal(danger.event.success, false);
  assert.equal(danger.event.roll.actor, "player");
  assert.deepEqual(danger.loop.present, ["char1"]);
  assert.deepEqual(danger.event.changes.flags, ["danger"]);
  assert.equal(danger.profile.stageIndex, 0);
  assert.equal(danger.profile.xp, 0);
});

test("saved state replays the same roll and a failed check consumes a retry opportunity", () => {
  const opening = open(makeStory(), FIRST_STAGE, newProfile(0));
  const replayable = JSON.parse(JSON.stringify(opening));
  const failed = turn(opening, "reach");
  assert.equal(failed.event.success, false);
  assert.deepEqual(turn(replayable, "reach"), failed);
  assert.equal(failed.loop.remaining, 6);
  assert.notEqual(failed.loop.rngState, opening.loop.rngState);
  const retry = turn(failed, "reach");
  assert.equal(retry.loop.remaining, 5);
  assert.notEqual(retry.loop.rngState, failed.loop.rngState);
});

test("NPCs can refuse without executing risks or applying supplied ledger flags", () => {
  const visible = turn(open(), "protect");
  const declined = turn(visible, "recruit", {
    decision: { accepted: false, text: "今天不行。", flags: ["freed"], grade: "perfect" },
  });
  assert.equal(declined.event.success, false);
  assert.equal(declined.event.roll, null);
  assert.equal(declined.loop.remaining, visible.loop.remaining - 1);
  assert.deepEqual(declined.event.changes.flags, []);
  assert.deepEqual(declined.loop.allies, []);
  assert.deepEqual(declined.event.npcDecision, { accepted: false, text: "今天不行。" });
  const enlisted = turn(declined, "recruit", { decision: { accepted: true, text: "我跟你过去。" } });
  assert.deepEqual(enlisted.loop.allies, ["char2"]);
  assert.ok(ids(makeStory(), enlisted.loop).includes("carry"));
});

test("allied checks use the companion's attributes and real help earns experience", () => {
  const visible = turn(open(), "protect");
  const decision = { accepted: true, text: "我来试试。" };
  const enlisted = turn(visible, "recruit", { decision });
  const acted = turn(enlisted, "cross", { decision });
  assert.equal(acted.event.roll.actor, "char2");
  assert.equal(acted.event.roll.attribute, "adapt");
  assert.equal(acted.event.roll.attributeValue, 2);
  const helped = turn(enlisted, "carry", { decision });
  const excellent = turn(turn(helped, "deliver"), "settle");
  assert.equal(excellent.profile.npcs.char2.xp, 2);
  const retry = open(makeStory(), FIRST_STAGE, excellent.profile);
  const protectedAgain = turn(retry, "protect");
  const enlistedAgain = turn(protectedAgain, "recruit", { decision });
  const helpAgain = turn(enlistedAgain, "carry", { decision });
  const perfect = turn(turn(helpAgain, "observe"), "free");
  assert.equal(perfect.profile.npcs.char2.attributes.adapt, 3);
  assert.equal(perfect.profile.npcs.char2.xp, 0);
  assert.equal(perfect.profile.npcs.char2.familiarity, 1);
});

test("the finale requires the exact notebook evidence in the action that changes the ending", () => {
  const stage = {
    index: 5, id: "final", title: "第四个人",
    memory: { id: "new-day", title: "明天", text: "街钟过后。" },
    priorMemories: ["first-memory", "second-memory", "third-memory"],
  };
  const story = makeStory();
  story.actions.find(({ id }) => id === "free").memory = ["first-memory", "second-memory"];
  const profile = {
    ...newProfile(1),
    stageIndex: 5,
    memory: stage.priorMemories.map((id) => ({ id })),
  };
  const prepare = (state) => turn(turn(state, "protect", { story, stage }), "observe", { story, stage });
  const prepared = prepare(open(story, stage, profile));
  const finish = (state, memoryIds) => turn(state, "free", { story, stage, memoryIds });

  for (const selected of [undefined, ["first-memory"], stage.priorMemories, ["first-memory", "third-memory"]]) {
    assert.throws(() => finish(prepared, selected), errorCode("memory_required"));
  }
  const noNotebook = { ...prepared, profile: { ...prepared.profile, memory: [] } };
  assert.throws(() => finish(noNotebook, ["first-memory", "second-memory"]), errorCode("memory_required"));

  const ending = finish(prepared, ["second-memory", "first-memory"]);
  assert.equal(ending.loop.grade, "perfect");
  assert.equal(ending.profile.won, true);
  assert.deepEqual(ending.event.changes.usedMemories, ["first-memory", "second-memory"]);
  assert.throws(() => open(story, stage, ending.profile), errorCode("journey_complete"));
});

test("story validation requires all three grades using visible no-dice paths", () => {
  assert.equal(validateStory(makeStory(), FIRST_STAGE).title, "最后一封信");
  const hiddenAction = makeStory();
  hiddenAction.actions.find(({ id }) => id === "free").suggested = false;
  assert.throws(() => validateStory(hiddenAction, FIRST_STAGE), /可见的免掷骰路线/);
  const rolledFact = makeStory();
  rolledFact.actions.find(({ id }) => id === "observe").check = { attribute: "insight", dc: 7 };
  assert.throws(() => validateStory(rolledFact, FIRST_STAGE), /可见的免掷骰路线/);
  const recruitGate = makeStory();
  recruitGate.actions.find(({ id }) => id === "free").requires.all.push("invited");
  assert.throws(() => validateStory(recruitGate, FIRST_STAGE), /可见的免掷骰路线/);
  const mandatoryPublicGoal = makeStory();
  mandatoryPublicGoal.goal.perfect.all.push("delivered");
  assert.throws(() => validateStory(mandatoryPublicGoal, FIRST_STAGE), /独立于公开任务/);
});

test("invalid flag references and ungrounded victory flags are rejected", () => {
  const missingFact = makeStory();
  missingFact.fact.flag = "not-present";
  assert.throws(() => validateStory(missingFact, FIRST_STAGE), /无法由行动获得/);
  const ungated = makeStory();
  delete ungated.actions.find(({ id }) => id === "free").requiresFact;
  assert.throws(() => validateStory(ungated, FIRST_STAGE), /发现事实后执行/);
  const noMemory = makeStory();
  const final = {
    index: 5, id: "final", title: "最后", priorMemories: ["first-memory"],
    memory: { id: "new-day", title: "明天", text: "街钟过后。" },
  };
  assert.throws(() => validateStory(noMemory, final), /已取得的记忆/);
});
