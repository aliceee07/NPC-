(function () {
  'use strict';

  /* ═══════════════════════════════════════════════════════════
     LOOP VISIT TRACKER  —  本局旅程内周目首次/重复访问标记
     依赖：window.LoopState（持久化 visitedLoopFlags）
     对外暴露：window.LoopVisitTracker
  ═══════════════════════════════════════════════════════════ */

  function getFlags() {
    try {
      if (window.LoopState && typeof window.LoopState.getVisitedLoopFlags === 'function') {
        return window.LoopState.getVisitedLoopFlags();
      }
    } catch (_) {}
    return {};
  }

  function isFirstVisit(loopIndex) {
    var idx = Math.floor(Number(loopIndex));
    if (!Number.isFinite(idx) || idx < 1) return true;
    var flags = getFlags();
    return !flags[String(idx)] && !flags[idx];
  }

  function markLoopVisited(loopIndex) {
    try {
      if (window.LoopState && typeof window.LoopState.markLoopVisited === 'function') {
        window.LoopState.markLoopVisited(loopIndex);
      }
    } catch (err) {
      console.warn('[LoopVisitTracker] markLoopVisited failed:', err);
    }
  }

  function clearVisitedFlags() {
    try {
      if (window.LoopState && typeof window.LoopState.clearVisitedLoopFlags === 'function') {
        window.LoopState.clearVisitedLoopFlags();
      }
    } catch (_) {}
  }

  window.LoopVisitTracker = {
    isFirstVisit: isFirstVisit,
    markLoopVisited: markLoopVisited,
    clearVisitedFlags: clearVisitedFlags,
    getFlags: getFlags,
  };
})();
