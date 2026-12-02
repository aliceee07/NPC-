(function () {
  'use strict';

  /* ═══════════════════════════════════════════════════════════
     CANDOR HEART FX  —  场景左上双心 UI + 粒子（仅跨轮回 crossReincarnation）
     依赖：CandorMetrics
     对外暴露：window.CandorHeartFx
  ═══════════════════════════════════════════════════════════ */

  var CHAR_TO_NPC_EL = {
    char1: 'npc-1',
    char2: 'npc-2',
    char3: 'npc-3',
  };

  var gainedValueEl = null;
  var lostValueEl = null;
  var gainedHeartEl = null;
  var lostHeartEl = null;
  var particleLayerEl = null;
  var scenePanelEl = null;
  var initialized = false;

  function prefersReducedMotion() {
    try {
      return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (_) {}
    return false;
  }

  function getCrossMetrics() {
    try {
      if (window.CandorMetrics && typeof window.CandorMetrics.getSnapshot === 'function') {
        var snap = window.CandorMetrics.getSnapshot();
        return (snap && snap.crossReincarnation) ? snap.crossReincarnation : null;
      }
    } catch (_) {}
    return null;
  }

  function cacheDom() {
    gainedValueEl = document.getElementById('candor-heart-gained-value');
    lostValueEl = document.getElementById('candor-heart-lost-value');
    gainedHeartEl = document.querySelector('.candor-heart--gained');
    lostHeartEl = document.querySelector('.candor-heart--lost');
    particleLayerEl = document.getElementById('candor-particle-layer');
    scenePanelEl = document.querySelector('.scene-panel');
  }

  function pulseHeart(heartEl) {
    if (!heartEl || prefersReducedMotion()) return;
    heartEl.classList.remove('candor-heart--pulse');
    void heartEl.offsetWidth;
    heartEl.classList.add('candor-heart--pulse');
  }

  function syncFromMetrics() {
    if (!gainedValueEl || !lostValueEl) return;
    var cr = getCrossMetrics();
    var gained = (cr && typeof cr.totalGained === 'number') ? cr.totalGained : 0;
    var lost = (cr && typeof cr.totalLost === 'number') ? cr.totalLost : 0;
    gainedValueEl.textContent = String(gained);
    lostValueEl.textContent = String(lost);
  }

  function getNpcElement(charId) {
    var elId = CHAR_TO_NPC_EL[charId];
    return elId ? document.getElementById(elId) : null;
  }

  function getCenterInLayer(el, layerEl) {
    if (!el || !layerEl) return null;
    var r = el.getBoundingClientRect();
    var lr = layerEl.getBoundingClientRect();
    return {
      x: r.left + r.width / 2 - lr.left,
      y: r.top + r.height / 2 - lr.top,
    };
  }

  function spawnParticles(from, to, kind, count) {
    if (!particleLayerEl || !from || !to || prefersReducedMotion()) return;

    var n = Math.max(1, Math.min(count || 3, 6));
    var arcY = Math.min(90, Math.max(36, Math.abs(from.y - to.y) * 0.42 + 24));
    var isLight = kind === 'light';
    for (var i = 0; i < n; i++) {
      (function (idx) {
        var p = document.createElement('span');
        p.className = 'candor-particle candor-particle--' + kind;
        var spread = isLight ? 18 : 14;
        var jx = (Math.random() - 0.5) * spread;
        var jy = (Math.random() - 0.5) * spread;
        var delay = idx * (isLight ? 110 : 45);
        p.style.setProperty('--from-x', (from.x + jx) + 'px');
        p.style.setProperty('--from-y', (from.y + jy) + 'px');
        p.style.setProperty('--to-x', to.x + 'px');
        p.style.setProperty('--to-y', to.y + 'px');
        p.style.setProperty('--arc-y', arcY + 'px');
        p.style.animationDelay = delay + 'ms';
        particleLayerEl.appendChild(p);
        p.addEventListener('animationend', function () {
          if (p.parentNode) p.parentNode.removeChild(p);
        });
      })(i);
    }
  }

  function playStep(charId, prevCandor, nextCandor) {
    ensureInit();

    var prev = Math.max(0, Math.floor(prevCandor || 0));
    var next = Math.max(0, Math.floor(nextCandor || 0));
    var gained = Math.max(0, next - prev);
    var lost = Math.max(0, prev - next);

    if (gained === 0 && lost === 0) return;

    syncFromMetrics();

    if (!particleLayerEl) return;

    var npcEl = getNpcElement(charId);
    var from = getCenterInLayer(npcEl, particleLayerEl);
    if (!from) return;

    if (gained > 0 && gainedHeartEl) {
      var toG = getCenterInLayer(gainedHeartEl, particleLayerEl);
      if (toG) {
        spawnParticles(from, toG, 'light', Math.min(gained, 4));
        pulseHeart(gainedHeartEl);
      }
    }

    if (lost > 0 && lostHeartEl) {
      var toL = getCenterInLayer(lostHeartEl, particleLayerEl);
      if (toL) {
        spawnParticles(from, toL, 'shard', Math.min(lost, 4));
        pulseHeart(lostHeartEl);
      }
    }
  }

  function reset() {
    ensureInit();
    syncFromMetrics();
  }

  function syncFromMetricsPublic() {
    ensureInit();
    syncFromMetrics();
  }

  function init() {
    cacheDom();
    syncFromMetrics();
    initialized = true;
  }

  function ensureInit() {
    if (!initialized) init();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.CandorHeartFx = {
    init: init,
    syncFromMetrics: syncFromMetricsPublic,
    playStep: playStep,
    reset: reset,
  };
})();
