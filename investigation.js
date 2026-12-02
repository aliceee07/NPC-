(function () {
  'use strict';

  const witnessIds = ['char1', 'char2', 'char3'];
  const names = { char1: '小一', char2: '小二', char3: '三三' };
  let journal = { stages: {}, seenEndings: [] };

  function currentLoopIndex() {
    return window.LoopState?.getLoopIndex() || 1;
  }

  function normalize(raw) {
    const stages = {};
    const seenEndings = [];
    for (const { stageId } of window.StageCatalog.getAll()) {
      const definition = window.InvestigationCatalog.get(stageId);
      if (!definition) continue;
      const validIds = witnessIds.concat(definition.place.steps.map((step) => step.id));
      const recorded = raw?.stages?.[stageId];
      const accepted = Array.isArray(recorded) ? validIds.filter((id) => recorded.includes(id)) : [];
      if (accepted.length) stages[stageId] = accepted;
      if (Array.isArray(raw?.seenEndings) && raw.seenEndings.includes(stageId)) seenEndings.push(stageId);
    }
    return { stages, seenEndings };
  }

  function requiredWitnesses(definition, loopIndex, alreadyFarewelled) {
    const needed = definition.requiredWitnesses || witnessIds;
    return loopIndex === 10 ? needed.filter((id) => !alreadyFarewelled.includes(id)) : needed;
  }

  function getCase(loopIndex = currentLoopIndex(), snapshot = journal, farewellIds) {
    const stageId = window.StageCatalog.fromLoopIndex(loopIndex);
    const definition = window.InvestigationCatalog.get(stageId);
    if (!definition) return null;

    const seen = Array.isArray(snapshot?.stages?.[stageId]) ? snapshot.stages[stageId] : [];
    const gone = loopIndex === 10 ? (farewellIds || window.LoopState?.getFarewellCharIds() || []) : [];
    const needed = requiredWitnesses(definition, loopIndex, gone);
    const evidence = witnessIds.filter((id) => seen.includes(id)).map((id) => ({
      id, source: names[id], text: definition.witnesses[id].finding,
    }));
    for (const step of definition.place.steps) {
      if (seen.includes(step.id)) evidence.push({ id: step.id, source: definition.place.name, text: step.finding });
    }
    const placeOpen = [definition.place.openedBy].flat().some((id) => seen.includes(id) || gone.includes(id));
    const nextStep = placeOpen ? definition.place.steps.find((step) => !seen.includes(step.id)) : null;
    const missingForStep = (nextStep?.requires || []).filter((id) => !seen.includes(id) && !gone.includes(id));
    const missingWitnesses = needed.filter((id) => !seen.includes(id));
    const missingSite = definition.place.steps.filter((step) => !seen.includes(step.id));
    return {
      stageId, loopIndex, definition, evidence, seen: seen.slice(), gone,
      needed, missingWitnesses, missingSite, placeOpen, nextStep, missingForStep,
      complete: missingWitnesses.length === 0 && missingSite.length === 0,
    };
  }

  function getInterview(charId, loopIndex = currentLoopIndex()) {
    const stage = getCase(loopIndex);
    const interview = stage && witnessIds.includes(charId) ? stage.definition.witnesses[charId] : null;
    return interview && !stage.gone.includes(charId) && !stage.seen.includes(charId) ? interview : null;
  }

  function exportProgress() {
    return normalize(journal);
  }

  function checkpoint(kind, details = {}) {
    if (!window.AuditLog) return;
    const state = window.LoopState;
    void window.AuditLog.write('investigation_progress', {
      kind,
      investigation: exportProgress(),
      flower_inventory: state?.getFlowerInventory() || 0,
      farewell_char_ids: state?.getFarewellCharIds() || [],
      completed_stage_ids: state?.getCompletedStageIds() || [],
      is_replay: Boolean(state?.isRepeatedStage?.()),
      ...details,
    }, { label: '调查进度', keepalive: true });
  }

  function replenishFarewellFlowers() {
    const stage = getCase();
    if (stage?.loopIndex !== 10 || !stage.complete) return;
    const state = window.LoopState;
    const deficit = witnessIds.length - state.getLiberationCount() - state.getFlowerInventory();
    if (deficit > 0) state.addFlower(deficit);
  }

  function record(stage, id) {
    if (stage.seen.includes(id)) return false;
    journal.stages[stage.stageId] = stage.seen.concat(id);
    if (!stage.complete) replenishFarewellFlowers();
    checkpoint('evidence');
    return true;
  }

  function hearWitness(charId) {
    const interview = getInterview(charId);
    return interview && record(getCase(), charId) ? interview : null;
  }

  function inspectPlace(stepId) {
    const stage = getCase();
    if (!stage?.nextStep || stage.nextStep.id !== stepId || stage.missingForStep.length) return false;
    return record(stage, stepId);
  }

  function resolveAdvance(loopIndex, snapshot = journal) {
    const stage = getCase(loopIndex, snapshot);
    if (!stage?.complete || loopIndex === 6 || loopIndex >= 10) return null;
    return loopIndex === 7 || loopIndex === 8 ? 9 : loopIndex + 1;
  }

  function noteEnding(loopIndex) {
    const stageId = window.StageCatalog.fromLoopIndex(loopIndex);
    if (!stageId) return false;
    const seenBefore = journal.seenEndings.includes(stageId);
    if (!seenBefore) journal.seenEndings.push(stageId);
    checkpoint('ending');
    return seenBefore;
  }

  function formatDialogueBlock(loopIndex, charId) {
    const definition = getCase(loopIndex)?.definition;
    if (!definition || !witnessIds.includes(charId)) return '';
    const own = definition.witnesses[charId];
    return [
      '【本周目的调查证词】',
      '玩家问及相关经历时，只用你自己的见闻回答。其他人的经历需要玩家再去核对，地点的调查结果由玩家自己确认。',
      own.reply,
    ].join('\n');
  }

  window.Investigation = {
    names,
    getCase,
    getInterview,
    hearWitness,
    inspectPlace,
    resolveAdvance,
    exportProgress,
    restore(raw) { journal = normalize(raw); },
    arrive() {
      replenishFarewellFlowers();
      checkpoint('arrival');
    },
    noteEnding,
    checkpoint,
    formatDialogueBlock,
  };
})();
