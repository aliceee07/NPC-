(function () {
  'use strict';

  /* ═══════════════════════════════════════════════════════════
     CANDOR METRICS  —  光值统计（与 audit-log / 存档 完全独立）

     术语（与游戏一致）：
       周目  = loop_index（第 1 / 2 / 3 … 周目）
       轮回  = 一次完整旅程（可经历多个周目，直到「再玩一次」）

     loop               — 本周目统计（进入下一周目 resetForNewLoop 时清零）
     crossReincarnation — 跨轮回统计（跨多个周目累加，「再玩一次」时清零）

     增减按 prev → next 实际差值计；数值不变则不计入增或减。
     依赖：window.NPCConfig（可选，读取 MAX_CANDOR）
     持久化：localStorage('npc_candor_cross_reincarnation_v1') 仅存 crossReincarnation
     加载时机：不在模块 init 时读 localStorage；由 loop.js 在「继续/续档」路径调用 loadFromStorage()
     对外暴露：window.CandorMetrics
  ═══════════════════════════════════════════════════════════ */

  var LS_KEY = 'npc_candor_cross_reincarnation_v1';
  var LEGACY_LS_KEYS = ['npc_candor_lifetime_v1'];

  function emptyBucket() {
    return {
      totalGained: 0,
      totalLost: 0,
      fullyLitCharIds: [],
    };
  }

  var loopState = emptyBucket();
  var crossReincarnationState = emptyBucket();
  var crossReincarnationLoaded = false;

  function normalizeBucket(raw) {
    var bucket = emptyBucket();
    if (!raw || typeof raw !== 'object') return bucket;
    if (typeof raw.totalGained === 'number' && isFinite(raw.totalGained)) {
      bucket.totalGained = Math.max(0, Math.floor(raw.totalGained));
    }
    if (typeof raw.totalLost === 'number' && isFinite(raw.totalLost)) {
      bucket.totalLost = Math.max(0, Math.floor(raw.totalLost));
    }
    if (Array.isArray(raw.fullyLitCharIds)) {
      bucket.fullyLitCharIds = raw.fullyLitCharIds.filter(function (id) {
        return typeof id === 'string' && id.length > 0;
      });
    }
    return bucket;
  }

  function bucketSnapshot(bucket) {
    return {
      totalGained: bucket.totalGained,
      totalLost: bucket.totalLost,
      fullyLitCount: bucket.fullyLitCharIds.length,
      fullyLitCharIds: bucket.fullyLitCharIds.slice(),
    };
  }

  function parseStoredCrossReincarnation(parsed) {
    if (!parsed || typeof parsed !== 'object') return emptyBucket();
    if (parsed.crossReincarnation) return normalizeBucket(parsed.crossReincarnation);
    if (parsed.lifetime) return normalizeBucket(parsed.lifetime);
    return normalizeBucket(parsed);
  }

  function syncHeartUiFromMetrics() {
    try {
      if (window.CandorHeartFx && typeof window.CandorHeartFx.syncFromMetrics === 'function') {
        window.CandorHeartFx.syncFromMetrics();
      }
    } catch (_) {}
  }

  /** 续档/继续旅程：从 localStorage 恢复跨轮回统计（幂等） */
  function loadFromStorage() {
    if (crossReincarnationLoaded) {
      syncHeartUiFromMetrics();
      return;
    }
    crossReincarnationLoaded = true;
    var keys = [LS_KEY].concat(LEGACY_LS_KEYS);
    for (var i = 0; i < keys.length; i++) {
      try {
        var raw = localStorage.getItem(keys[i]);
        if (!raw) continue;
        crossReincarnationState = parseStoredCrossReincarnation(JSON.parse(raw));
        if (keys[i] !== LS_KEY) {
          persistCrossReincarnation();
          try { localStorage.removeItem(keys[i]); } catch (_) {}
        }
        syncHeartUiFromMetrics();
        return;
      } catch (_) {}
    }
    syncHeartUiFromMetrics();
  }

  function persistCrossReincarnation() {
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({
        crossReincarnation: crossReincarnationState,
      }));
    } catch (_) {}
  }

  function getMaxCandor() {
    try {
      if (window.NPCConfig && typeof window.NPCConfig.MAX_CANDOR === 'number') {
        return window.NPCConfig.MAX_CANDOR;
      }
    } catch (_) {}
    return 6;
  }

  function applyStepToBucket(bucket, charId, prevCandor, nextCandor) {
    var prev = Math.max(0, Math.floor(prevCandor || 0));
    var next = Math.max(0, Math.floor(nextCandor || 0));
    var gained = Math.max(0, next - prev);
    var lost = Math.max(0, prev - next);

    if (gained > 0) bucket.totalGained += gained;
    if (lost > 0) bucket.totalLost += lost;

    var maxCandor = getMaxCandor();
    if (next >= maxCandor && bucket.fullyLitCharIds.indexOf(charId) < 0) {
      bucket.fullyLitCharIds.push(charId);
    }
  }

  /**
   * 记录一步光值变化（按 prev → next 实际差值）。
   * resetForNewLoop 清零 currentCandor 时不应调用本函数。
   */
  function recordStep(charId, prevCandor, nextCandor) {
    if (!charId || typeof charId !== 'string') return;

    applyStepToBucket(loopState, charId, prevCandor, nextCandor);
    applyStepToBucket(crossReincarnationState, charId, prevCandor, nextCandor);
    persistCrossReincarnation();
  }

  function getSnapshot() {
    return {
      loop: bucketSnapshot(loopState),
      crossReincarnation: bucketSnapshot(crossReincarnationState),
    };
  }

  /** 进入下一周目时清零本周目统计（跨轮回 crossReincarnation 保留） */
  function resetLoop() {
    loopState = emptyBucket();
  }

  /**
   * 从日志续接 / 存档注入跨轮回统计（旧日志无字段时由调用方传入空桶）。
   * 覆盖内存与 localStorage，并标记已加载以免 loadFromStorage 再覆盖。
   */
  function restoreCrossReincarnation(raw) {
    crossReincarnationState = normalizeBucket(raw);
    crossReincarnationLoaded = true;
    persistCrossReincarnation();
    syncHeartUiFromMetrics();
  }

  /** 「再玩一次」/「开启新的旅程」：本周目 + 跨轮回全部清零 */
  function reset() {
    loopState = emptyBucket();
    crossReincarnationState = emptyBucket();
    crossReincarnationLoaded = false;
    try { localStorage.removeItem(LS_KEY); } catch (_) {}
    LEGACY_LS_KEYS.forEach(function (key) {
      try { localStorage.removeItem(key); } catch (_) {}
    });
    syncHeartUiFromMetrics();
  }

  window.CandorMetrics = {
    recordStep: recordStep,
    getSnapshot: getSnapshot,
    resetLoop: resetLoop,
    reset: reset,
    loadFromStorage: loadFromStorage,
    restoreCrossReincarnation: restoreCrossReincarnation,
  };
})();
