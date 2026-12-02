(function () {
  'use strict';

  /* ═══════════════════════════════════════════════════════════
     LOOP UNLOCK GATE  —  周目静默门控（未达标则停留当前周目，无玩家提示）
     依赖：ConditionEvaluator, LoopUnlockCatalog, CandorMetrics（可选）
     对外暴露：window.LoopUnlockGate
  ═══════════════════════════════════════════════════════════ */

  function getMaxLoopIndex() {
    try {
      if (window.NotebookConfig && typeof window.NotebookConfig.getFinalLoopIndex === 'function') {
        var n = Number(window.NotebookConfig.getFinalLoopIndex());
        if (Number.isFinite(n) && n >= 1) return Math.floor(n);
      }
    } catch (_) {}
    return 10;
  }

  function isBypassEnabled() {
    try {
      return localStorage.getItem('npc_test_mode') === '1'
        && localStorage.getItem('npc_unlock_gate_bypass') === '1';
    } catch (_) {}
    return false;
  }

  function buildCtx() {
    var ctx = {};
    if (window.ConditionEvaluator && typeof window.ConditionEvaluator.getMetrics === 'function') {
      ctx.candorMetrics = window.ConditionEvaluator.getMetrics(ctx);
    }
    return ctx;
  }

  function canAdvanceByInvestigation(target) {
    const investigation = window.Investigation;
    if (!investigation) return false;
    return investigation.resolveAdvance(target - 1) === target
      || (target === 9 && investigation.resolveAdvance(7) === 9);
  }

  function canEnterLoop(targetLoopIndex) {
    var target = Math.floor(Number(targetLoopIndex));
    if (!Number.isFinite(target) || target <= 1) return true;
    if (isBypassEnabled() || canAdvanceByInvestigation(target)) return true;

    var catalog = window.LoopUnlockCatalog;
    var evaluator = window.ConditionEvaluator;
    if (!catalog || !evaluator) return true;

    var transition = catalog.getTransition(target - 1, target);
    if (!transition || !Array.isArray(transition.conditions) || transition.conditions.length === 0) {
      return true;
    }

    return evaluator.evaluateAll(transition.conditions, buildCtx());
  }

  function resolveNextLoopIndex(currentLoopIndex) {
    var current = Math.floor(Number(currentLoopIndex));
    if (!Number.isFinite(current) || current < 1) current = 1;

    var maxLoop = getMaxLoopIndex();
    if (current >= maxLoop) return current;

    if (isBypassEnabled()) {
      return Math.min(current + 1, maxLoop);
    }

    const investigationTarget = window.Investigation?.resolveAdvance(current);
    if (Number.isInteger(investigationTarget)) return Math.min(investigationTarget, maxLoop);

    var ctx = buildCtx();

    if (window.LoopBranchRouter && typeof window.LoopBranchRouter.resolve === 'function') {
      var branchTarget = window.LoopBranchRouter.resolve(current, ctx);
      if (typeof branchTarget === 'number' && Number.isFinite(branchTarget)) {
        return Math.max(1, Math.min(Math.floor(branchTarget), maxLoop));
      }
    }

    var target = current + 1;
    if (canEnterLoop(target)) return target;
    return current;
  }

  function getBlockers(targetLoopIndex) {
    var target = Math.floor(Number(targetLoopIndex));
    if (!Number.isFinite(target) || target <= 1 || canAdvanceByInvestigation(target)) return [];

    var catalog = window.LoopUnlockCatalog;
    var evaluator = window.ConditionEvaluator;
    if (!catalog || !evaluator) return [];

    var transition = catalog.getTransition(target - 1, target);
    if (!transition || !Array.isArray(transition.conditions)) return [];

    var ctx = buildCtx();
    var blockers = [];
    transition.conditions.forEach(function (condition) {
      var progress = evaluator.getProgress(condition, ctx);
      if (!progress.met) blockers.push(progress);
    });
    return blockers;
  }

  function getUnlockedMaxLoopIndex() {
    var maxLoop = getMaxLoopIndex();
    for (var n = maxLoop; n >= 2; n--) {
      if (canEnterLoop(n)) return n;
    }
    return 1;
  }

  window.LoopUnlockGate = {
    canEnterLoop: canEnterLoop,
    resolveNextLoopIndex: resolveNextLoopIndex,
    getBlockers: getBlockers,
    getUnlockedMaxLoopIndex: getUnlockedMaxLoopIndex,
    isBypassEnabled: isBypassEnabled,
  };
})();
