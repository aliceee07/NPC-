(function () {
  'use strict';

  /* ═══════════════════════════════════════════════════════════
     FLOWER INVENTORY UI  —  场景左上花束库存（周目4+）
     依赖：LoopState.getFlowerInventory / getLoopIndex
     对外暴露：window.FlowerInventoryUi
  ═══════════════════════════════════════════════════════════ */

  var panelEl = null;
  var valueEl = null;
  var iconEl = null;
  var initialized = false;

  function prefersReducedMotion() {
    try {
      return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch (_) {}
    return false;
  }

  function getLoopIndex() {
    try {
      if (window.LoopState && typeof window.LoopState.getLoopIndex === 'function') {
        return Math.floor(Number(window.LoopState.getLoopIndex()) || 1);
      }
    } catch (_) {}
    return 1;
  }

  function getFlowerCount() {
    try {
      if (window.LoopState && typeof window.LoopState.getFlowerInventory === 'function') {
        return Math.max(0, Math.floor(Number(window.LoopState.getFlowerInventory()) || 0));
      }
    } catch (_) {}
    return 0;
  }

  function cacheDom() {
    panelEl = document.getElementById('flower-inventory-panel');
    valueEl = document.getElementById('flower-inventory-value');
    iconEl = document.querySelector('.flower-inventory-icon');
  }

  function pulseFlower() {
    if (!panelEl || prefersReducedMotion()) return;
    panelEl.classList.remove('flower-inventory--pulse');
    void panelEl.offsetWidth;
    panelEl.classList.add('flower-inventory--pulse');
  }

  function applySync(options) {
    if (!panelEl || !valueEl) return;

    var loopIdx = getLoopIndex();
    var count = getFlowerCount();
    /* 周目 4 起送花机制已解锁；库存为 0 时也显示，避免与「已进六周目」预期脱节 */
    var visible = loopIdx >= 4;

    panelEl.hidden = !visible;
    valueEl.textContent = String(count);

    if (options && options.pulse && visible && count > 0) {
      pulseFlower();
    }
  }

  function sync(options) {
    ensureInit();
    applySync(options);
  }

  function init() {
    cacheDom();
    initialized = true;
    applySync();
  }

  function ensureInit() {
    if (!initialized) init();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.FlowerInventoryUi = {
    init: init,
    sync: sync,
  };
})();
