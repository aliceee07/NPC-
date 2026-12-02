(function () {
  'use strict';

  /* ═══════════════════════════════════════════════════════════
     CONDITION EVALUATOR  —  通用条件求值（与周目/解锁配置解耦）
     对外暴露：window.ConditionEvaluator
  ═══════════════════════════════════════════════════════════ */

  var handlers = Object.create(null);
  var progressHandlers = Object.create(null);

  function num(v, fallback) {
    var n = Number(v);
    return Number.isFinite(n) ? n : (fallback || 0);
  }

  function getMetrics(ctx) {
    if (ctx && ctx.candorMetrics) return ctx.candorMetrics;
    try {
      if (window.CandorMetrics && typeof window.CandorMetrics.getSnapshot === 'function') {
        return window.CandorMetrics.getSnapshot();
      }
    } catch (_) {}
    return {
      loop: { totalGained: 0, totalLost: 0, fullyLitCharIds: [] },
      crossReincarnation: { totalGained: 0, totalLost: 0, fullyLitCharIds: [] },
    };
  }

  function register(type, evaluateFn, progressFn) {
    handlers[type] = evaluateFn;
    progressHandlers[type] = progressFn || evaluateFn;
  }

  function evaluate(condition, ctx) {
    if (!condition || !condition.type) return false;
    var fn = handlers[condition.type];
    if (!fn) {
      console.warn('[ConditionEvaluator] unknown type:', condition.type);
      return false;
    }
    try {
      var metrics = getMetrics(ctx);
      return !!fn(condition.params || {}, ctx || {}, metrics);
    } catch (err) {
      console.warn('[ConditionEvaluator] evaluate failed:', condition.type, err);
      return false;
    }
  }

  function evaluateAll(conditions, ctx) {
    if (!Array.isArray(conditions) || conditions.length === 0) return true;
    for (var i = 0; i < conditions.length; i++) {
      if (!evaluate(conditions[i], ctx)) return false;
    }
    return true;
  }

  function getProgress(condition, ctx) {
    if (!condition || !condition.type) {
      return { type: '', current: 0, required: 0, met: false };
    }
    var fn = progressHandlers[condition.type];
    if (!fn) {
      return { type: condition.type, current: 0, required: 0, met: false };
    }
    try {
      var metrics = getMetrics(ctx);
      var params = condition.params || {};
      var current = 0;
      var required = num(params.value, 0);
      var met = !!fn(params, ctx || {}, metrics);

      if (condition.type === 'cross_gained_gte') {
        current = num(metrics.crossReincarnation && metrics.crossReincarnation.totalGained, 0);
      } else if (condition.type === 'cross_lost_gte') {
        current = num(metrics.crossReincarnation && metrics.crossReincarnation.totalLost, 0);
      } else if (condition.type === 'loop_fully_lit_count_gte') {
        current = (metrics.loop && metrics.loop.fullyLitCharIds)
          ? metrics.loop.fullyLitCharIds.length : 0;
      } else if (condition.type === 'loop_lost_gte') {
        current = num(metrics.loop && metrics.loop.totalLost, 0);
      } else if (condition.type === 'cross_fully_lit_count_gte') {
        current = (metrics.crossReincarnation && metrics.crossReincarnation.fullyLitCharIds)
          ? metrics.crossReincarnation.fullyLitCharIds.length : 0;
      } else if (condition.type === 'cross_max_side_gt') {
        var crossM = metrics.crossReincarnation || {};
        current = Math.max(
          num(crossM.totalGained, 0),
          num(crossM.totalLost, 0)
        );
      } else if (condition.type === 'loop_light_delta_sum_gte') {
        var loopM = metrics.loop || {};
        current = num(loopM.totalGained, 0) + num(loopM.totalLost, 0);
      } else if (condition.type === 'cross_gained_gt') {
        current = num(metrics.crossReincarnation && metrics.crossReincarnation.totalGained, 0);
      }

      return {
        id: condition.id || condition.type,
        type: condition.type,
        current: current,
        required: required,
        met: met || current >= required,
      };
    } catch (err) {
      console.warn('[ConditionEvaluator] getProgress failed:', condition.type, err);
      return { id: condition.id, type: condition.type, current: 0, required: 0, met: false };
    }
  }

  register('cross_gained_gte', function (params, ctx, metrics) {
    var current = num(metrics.crossReincarnation && metrics.crossReincarnation.totalGained, 0);
    return current >= num(params.value, 0);
  });

  register('cross_lost_gte', function (params, ctx, metrics) {
    var current = num(metrics.crossReincarnation && metrics.crossReincarnation.totalLost, 0);
    return current >= num(params.value, 0);
  });

  register('loop_fully_lit_count_gte', function (params, ctx, metrics) {
    var current = (metrics.loop && metrics.loop.fullyLitCharIds)
      ? metrics.loop.fullyLitCharIds.length : 0;
    return current >= num(params.value, 0);
  });

  register('loop_lost_gte', function (params, ctx, metrics) {
    var current = num(metrics.loop && metrics.loop.totalLost, 0);
    return current >= num(params.value, 0);
  });

  register('cross_fully_lit_count_gte', function (params, ctx, metrics) {
    var current = (metrics.crossReincarnation && metrics.crossReincarnation.fullyLitCharIds)
      ? metrics.crossReincarnation.fullyLitCharIds.length : 0;
    return current >= num(params.value, 0);
  });

  register('cross_max_side_gt', function (params, ctx, metrics) {
    var cross = metrics.crossReincarnation || {};
    var side = Math.max(num(cross.totalGained, 0), num(cross.totalLost, 0));
    return side > num(params.value, 0);
  });

  register('loop_light_delta_sum_gte', function (params, ctx, metrics) {
    var loop = metrics.loop || {};
    var sum = num(loop.totalGained, 0) + num(loop.totalLost, 0);
    return sum >= num(params.value, 0);
  });

  register('cross_gained_gt', function (params, ctx, metrics) {
    var current = num(metrics.crossReincarnation && metrics.crossReincarnation.totalGained, 0);
    return current > num(params.value, 0);
  });

  window.ConditionEvaluator = {
    register: register,
    evaluate: evaluate,
    evaluateAll: evaluateAll,
    getProgress: getProgress,
    getMetrics: getMetrics,
  };
})();
