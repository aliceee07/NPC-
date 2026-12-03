(function () {
  'use strict';

  const assert = require('node:assert/strict');
  const fs = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');
  const root = path.resolve(__dirname, '..');
  const audit = [];
  let loopIndex = 1;
  let flowers = 0;
  let lost = 0;
  let farewelled = [];
  const window = {
    AuditLog: { write: (feature, payload) => { audit.push({ feature, payload }); } },
    LoopState: {
      getLoopIndex: () => loopIndex,
      getFlowerInventory: () => flowers,
      getLiberationCount: () => farewelled.length,
      getFarewellCharIds: () => farewelled.slice(),
      getCompletedStageIds: () => [],
      addFlower: (amount) => { flowers += amount; },
    },
    CandorMetrics: {
      getSnapshot: () => ({
        loop: { totalGained: 0, totalLost: lost, fullyLitCharIds: [] },
        crossReincarnation: { totalGained: 0, totalLost: 0, fullyLitCharIds: [] },
      }),
    },
  };
  const context = vm.createContext({ window, console });
  for (const name of [
    'stage-catalog.js', 'investigation-catalog.js', 'investigation.js', 'player-mastered-info.js',
    'condition-evaluator.js', 'loop-unlock-catalog.js', 'loop-branch-router.js', 'loop-unlock-gate.js', 'log-restore.js',
  ]) {
    vm.runInContext(fs.readFileSync(path.join(root, name), 'utf8'), context, { filename: name });
  }

  const investigation = window.Investigation;
  const gate = window.LoopUnlockGate;
  const witnesses = ['char1', 'char2', 'char3'];

  function checkDialogueContext(definition) {
    for (const id of witnesses) {
      const own = definition.witnesses[id];
      const prompt = window.PlayerMasteredInfo.formatDialogueBlock(loopIndex, id);
      assert(own.experience && prompt.includes(own.experience));
      for (const [witnessId, witness] of Object.entries(definition.witnesses)) {
        assert(!prompt.includes(witness.question) && !prompt.includes(witness.reply));
        if (id !== witnessId) assert(!prompt.includes(witness.experience));
      }
      assert(!prompt.includes(definition.conclusion));
      assert(definition.place.steps.every(({ finding }) => !prompt.includes(finding)));
    }
  }

  function finishCase() {
    const stage = investigation.getCase();
    assert(stage.definition.witnesses && witnesses.every((id) => stage.definition.witnesses[id]));
    assert.equal(investigation.inspectPlace(stage.definition.place.steps[1].id), false);
    for (const id of witnesses) {
      if (farewelled.includes(id)) continue;
      assert(investigation.getInterview(id));
      assert(investigation.hearWitness(id));
      assert.equal(investigation.hearWitness(id), null);
    }
    for (const step of stage.definition.place.steps) assert(investigation.inspectPlace(step.id));
    assert(investigation.getCase().complete);
    assert.equal(investigation.inspectPlace(stage.definition.place.steps[1].id), false);
  }

  async function check() {
    const destinations = [2, 3, 4, 5, 6, 8, 9, 9, 10, 10];
    for (loopIndex = 1; loopIndex <= 10; loopIndex++) {
      assert.equal(investigation.getCase().complete, false);
      checkDialogueContext(investigation.getCase().definition);
      finishCase();
      assert.equal(gate.resolveNextLoopIndex(loopIndex), destinations[loopIndex - 1]);
    }
    assert.equal(flowers, 3);
    investigation.arrive();
    assert.equal(flowers, 3);
    console.log('[PASS] Ten cases have reachable evidence and can advance with zero scored dialogue');
    console.log('[PASS] Dialogue receives only the active character’s experience, without scripted testimony or investigation results');

    loopIndex = 6;
    lost = 1;
    assert.equal(gate.resolveNextLoopIndex(loopIndex), 7);
    lost = 0;
    assert.equal(gate.resolveNextLoopIndex(loopIndex), 8);
    console.log('[PASS] Existing sixth-stage branches are preserved');

    loopIndex = 2;
    const completed = investigation.exportProgress();
    investigation.restore();
    assert.equal(gate.resolveNextLoopIndex(loopIndex), 2);
    investigation.hearWitness('char2');
    const secondStage = investigation.getCase();
    const [firstStep, secondStep] = secondStage.definition.place.steps;
    assert(investigation.inspectPlace(firstStep.id));
    assert.equal(investigation.inspectPlace(secondStep.id), false);
    assert.equal(investigation.noteEnding(loopIndex), false);
    assert.equal(investigation.noteEnding(loopIndex), true);
    const partial = JSON.parse(JSON.stringify(investigation.exportProgress()));
    investigation.restore(partial);
    assert.equal(investigation.getCase().evidence.length, 2);
    assert.equal(gate.resolveNextLoopIndex(loopIndex), 2);
    assert.equal(investigation.noteEnding(loopIndex), true);
    assert(!completed.stages.flower_resonance.includes('made_up'));
    console.log('[PASS] Sequential exploration, retained progress and repeat history');

    loopIndex = 10;
    investigation.restore();
    flowers = 0;
    farewelled = ['char1'];
    finishCase();
    assert.equal(flowers, 2);
    flowers = 0;
    investigation.arrive();
    assert.equal(flowers, 2);
    console.log('[PASS] Final investigation supplies remaining goodbyes and survives a retry');

    const rows = [
      {
        feature: 'investigation_progress', loop_index: 8, session_id: 'test',
        timestamp: '2026-12-03T01:00:00Z',
        payload: { kind: 'transition', resume_loop_index: 7, investigation: completed, completed_stage_ids: ['bitter_conflict'] },
      },
      {
        feature: 'investigation_progress', loop_index: 7, session_id: 'test',
        timestamp: '2026-12-03T01:01:00Z',
        payload: { kind: 'arrival', investigation: partial, is_replay: true, completed_stage_ids: ['bitter_conflict'] },
      },
    ];
    const restored = await window.LogRestore.resolveLatestRestoreFromLines(rows);
    assert.equal(restored.targetLoopIndex, 7);
    assert.equal(restored.archive.repeat_stage, true);
    assert.equal(restored.archive.investigation.stages.flower_resonance.length, 2);
    assert.equal(restored.archive.completed_stage_ids.join(','), 'bitter_conflict');
    const handoff = await window.LogRestore.resolveLatestRestoreFromLines([
      { ...rows[0], loop_index: 2, payload: { ...rows[0].payload, resume_loop_index: 3 } },
    ]);
    assert.equal(handoff.targetLoopIndex, 3);
    assert(handoff.archive.completed_stage_ids.includes('flower_resonance'));
    assert(audit.every((row) => row.feature === 'investigation_progress'));
    console.log('[PASS] Log resume preserves the actual branch, transition and partial evidence');
  }

  check().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
})();
