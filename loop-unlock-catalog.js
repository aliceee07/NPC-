(function () {
  'use strict';

  /* ═══════════════════════════════════════════════════════════
     LOOP UNLOCK CATALOG  —  周目过渡解锁条件表（纯配置，可整表替换）
     6→7/8、7↔8 由 LoopBranchRouter；9→10 由玩法链；无 9→10 数值行
     对外暴露：window.LoopUnlockCatalog
  ═══════════════════════════════════════════════════════════ */

  var TRANSITIONS = [
    {
      fromLoop: 1,
      toLoop: 2,
      conditions: [],
    },
    {
      fromLoop: 2,
      toLoop: 3,
      conditions: [
        { id: '2to3_cross_max_side', type: 'cross_max_side_gt', params: { value: 18 } },
      ],
    },
    {
      fromLoop: 3,
      toLoop: 4,
      conditions: [
        { id: '3to4_loop_lit1', type: 'loop_fully_lit_count_gte', params: { value: 1 } },
      ],
    },
    {
      fromLoop: 4,
      toLoop: 5,
      conditions: [
        { id: '4to5_loop_delta6', type: 'loop_light_delta_sum_gte', params: { value: 6 } },
      ],
    },
    {
      fromLoop: 5,
      toLoop: 6,
      conditions: [
        { id: '5to6_loop_delta6', type: 'loop_light_delta_sum_gte', params: { value: 6 } },
      ],
    },
    {
      fromLoop: 8,
      toLoop: 9,
      conditions: [
        { id: '8to9_cross_gained', type: 'cross_gained_gt', params: { value: 50 } },
      ],
    },
  ];

  function getTransition(fromLoop, toLoop) {
    var from = Math.floor(Number(fromLoop));
    var to = Math.floor(Number(toLoop));
    if (!Number.isFinite(from) || !Number.isFinite(to)) return null;
    for (var i = 0; i < TRANSITIONS.length; i++) {
      var t = TRANSITIONS[i];
      if (t.fromLoop === from && t.toLoop === to) return t;
    }
    return null;
  }

  function getAllTransitions() {
    return TRANSITIONS.slice();
  }

  window.LoopUnlockCatalog = {
    TRANSITIONS: TRANSITIONS,
    getTransition: getTransition,
    getAllTransitions: getAllTransitions,
  };
})();
