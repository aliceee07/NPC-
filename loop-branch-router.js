(function () {
  'use strict';

  /* ═══════════════════════════════════════════════════════════
     LOOP BRANCH ROUTER  —  周目 6→7/8、7↔8、8→9 失败回退、9→10 玩法链
     依赖：ConditionEvaluator, LoopUnlockCatalog, LoopState（9→10）
     对外暴露：window.LoopBranchRouter
  ═══════════════════════════════════════════════════════════ */

  function getMetrics(ctx) {
    if (ctx && ctx.candorMetrics) return ctx.candorMetrics;
    try {
      if (window.ConditionEvaluator && typeof window.ConditionEvaluator.getMetrics === 'function') {
        return window.ConditionEvaluator.getMetrics(ctx);
      }
    } catch (_) {}
    return {
      loop: { totalGained: 0, totalLost: 0, fullyLitCharIds: [] },
      crossReincarnation: { totalGained: 0, totalLost: 0, fullyLitCharIds: [] },
    };
  }

  /** 8→9 数值兜底（cross_gained_gt:50）。AI 释然为主，见 docs/RELEASE_GATE_PLAN.md */
  function canEnterLoop9Numeric(ctx) {
    var catalog = window.LoopUnlockCatalog;
    var evaluator = window.ConditionEvaluator;
    if (!catalog || !evaluator) return false;
    var transition = catalog.getTransition(8, 9);
    if (!transition || !Array.isArray(transition.conditions) || transition.conditions.length === 0) {
      return false;
    }
    return evaluator.evaluateAll(transition.conditions, ctx || {});
  }

  function canEnterLoop9(ctx) {
    try {
      if (window.LoopReleaseGate && typeof window.LoopReleaseGate.getCachedVerdict === 'function') {
        var verdict = window.LoopReleaseGate.getCachedVerdict('dissolution_to_truth_9');
        if (verdict) return !!verdict.allowed;
      }
    } catch (_) {}
    return canEnterLoop9Numeric(ctx);
  }

  function branchAfterLoop6(ctx) {
    var metrics = getMetrics(ctx);
    var loop = metrics.loop || {};
    var gained = Number(loop.totalGained) || 0;
    var lost = Number(loop.totalLost) || 0;
    return lost > gained ? 7 : 8;
  }

  function alternateDissolution(current) {
    return current === 7 ? 8 : 7;
  }

  function isReadyForLoop10() {
    try {
      if (window.LoopState && typeof window.LoopState.isReadyForLoop10 === 'function') {
        return !!window.LoopState.isReadyForLoop10();
      }
      if (window.LoopState && typeof window.LoopState.getMeta === 'function') {
        var meta = window.LoopState.getMeta();
        return !!(meta && meta.readyForLoop10);
      }
    } catch (_) {}
    return false;
  }

  /**
   * @param {number} currentLoopIndex
   * @param {object} ctx  gate buildCtx()
   * @returns {number|null} 非 null 时覆盖默认 catalog 推进
   */
  function resolve(currentLoopIndex, ctx) {
    var current = Math.floor(Number(currentLoopIndex));
    if (!Number.isFinite(current) || current < 1) return null;

    if (current === 6) {
      return branchAfterLoop6(ctx);
    }

    if (current === 7 || current === 8) {
      if (canEnterLoop9(ctx)) return 9;
      return alternateDissolution(current);
    }

    if (current === 9) {
      if (isReadyForLoop10()) return 10;
      return 9;
    }

    if (current === 10) {
      return 10;
    }

    return null;
  }

  window.LoopBranchRouter = {
    resolve: resolve,
    branchAfterLoop6: branchAfterLoop6,
    canEnterLoop9: canEnterLoop9,
    canEnterLoop9Numeric: canEnterLoop9Numeric,
  };
})();
