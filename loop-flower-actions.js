(function () {

  'use strict';



  /* ═══════════════════════════════════════════════════════════

     LOOP FLOWER ACTIONS  —  周目10送花/超度、7/8行动选项（MVP）

     对外暴露：window.LoopFlowerActions

  ═══════════════════════════════════════════════════════════ */



  /** 已送花、待目送的角色 id；null 表示当前无待目送 */

  var PENDING_SEE_OFF_CHAR = null;



  function getLoopIndex() {

    try {

      if (window.LoopState && typeof window.LoopState.getLoopIndex === 'function') {

        return window.LoopState.getLoopIndex();

      }

    } catch (_) {}

    return 1;

  }



  function getCharName(charId) {

    try {

      if (window.NPCConfig && window.NPCConfig.baseCharacters) {

        var c = window.NPCConfig.baseCharacters.find(function (x) { return x.id === charId; });

        if (c && c.name) return c.name;

      }

    } catch (_) {}

    return charId || '对方';

  }



  function isCharPassed(charId) {

    try {

      if (window.NPCDialogue && window.NPCDialogue.core && typeof window.NPCDialogue.core.isPassed === 'function') {

        return window.NPCDialogue.core.isPassed(charId);

      }

      if (window.DialogueState && typeof window.DialogueState.isPassed === 'function') {

        return window.DialogueState.isPassed(charId);

      }

    } catch (_) {}

    return false;

  }



  function appendSystem(charId, text) {

    if (!window.DialogueState && !window.NPCDialogue) return;

    var D = window.NPCDialogue;

    if (D && D.flow && typeof D.flow.appendMessageForCharacter === 'function') {

      D.flow.appendMessageForCharacter(charId, 'system', text);

    }

  }



  function refreshDialogueUiAfterFlowerAction() {

    try {

      var D = window.NPCDialogue;

      if (!D || !D.render || !D.core) return;

      if (typeof D.render.renderCharacterButtons === 'function') {

        D.render.renderCharacterButtons();

      }

      var active = typeof D.core.getActiveCharacter === 'function' ? D.core.getActiveCharacter() : null;

      if (active && typeof D.render.syncQuickReplyUi === 'function') {

        D.render.syncQuickReplyUi(active);

      }

      if (typeof D.render.updateInputState === 'function') {

        D.render.updateInputState(D.core.isCurrentCharacterThinking());

      }

    } catch (_) {}

  }



  function switchToNextUnpassedNpc() {

    try {

      var D = window.NPCDialogue;

      if (!D || !D.core || !D.flow) return;

      var order = D.core.PLAYABLE_ORDER || ['char1', 'char2', 'char3'];

      for (var i = 0; i < order.length; i++) {

        var nid = order[i];

        if (D.core.isUnlocked(nid) && !D.core.isPassed(nid)) {

          if (typeof D.flow.switchCharacter === 'function') {

            D.flow.switchCharacter(nid);

          }

          return nid;

        }

      }

    } catch (_) {}

    return null;

  }



  function markCharPassedAfterSeeOff(charId) {

    try {

      var D = window.NPCDialogue;

      if (D && D.flow && typeof D.flow.tryAdvanceUnlock === 'function') {

        D.flow.tryAdvanceUnlock(charId, { force: true });

      }

    } catch (_) {}

    if (PENDING_SEE_OFF_CHAR === charId) {

      PENDING_SEE_OFF_CHAR = null;

    }

    switchToNextUnpassedNpc();

    refreshDialogueUiAfterFlowerAction();

  }



  function triggerFormalEndingAfterLiberation() {

    try {

      var endingState = window.EndingState;

      if (endingState && endingState.triggered) return true;

      if (endingState && typeof endingState.triggerFinalFarewell === 'function') {

        return endingState.triggerFinalFarewell();

      }

    } catch (_) {}

    return false;

  }

  function getRequiredLiberationCount() {

    try {

      var D = window.NPCDialogue;

      if (D && D.core && Array.isArray(D.core.PLAYABLE_ORDER) && D.core.PLAYABLE_ORDER.length > 0) {

        return D.core.PLAYABLE_ORDER.length;

      }

    } catch (_) {}

    return 3;

  }



  function appendFinalEndingUnavailableHint(charId) {

    appendSystem(charId, '结局入口暂时没有准备好，请不要刷新；重新点一次底部结局按钮或刷新后继续第十周目即可。');

  }



  function checkLiberationVictory(charId) {

    try {

      if (window.LoopState && typeof window.LoopState.getLiberationCount === 'function') {

        if (window.LoopState.getLiberationCount() >= getRequiredLiberationCount()) {

          if (triggerFormalEndingAfterLiberation()) return true;

          appendFinalEndingUnavailableHint(charId);

          return false;

        }

      }

    } catch (_) {}

    return false;

  }



  function getQuickReplies(charId, loopIndex) {

    var loop = Math.floor(Number(loopIndex));

    if (!charId) return null;

    if (loop === 7 || loop === 8) {

      return [

        { text: '【行动】深吸一口气，继续往前走', actionId: 'dissolve_breathe' },

        { text: '【行动】停下来，什么也不做', actionId: 'dissolve_pause' },

      ];

    }

    if (loop === 10) {

      if (isCharPassed(charId)) return null;



      var flowers = 0;

      if (window.LoopState && typeof window.LoopState.getFlowerInventory === 'function') {

        flowers = window.LoopState.getFlowerInventory();

      }

      var pendingOther = PENDING_SEE_OFF_CHAR && PENDING_SEE_OFF_CHAR !== charId;

      var canSeeOff = PENDING_SEE_OFF_CHAR === charId;

      return [

        {

          text: flowers > 0 ? '【行动】送出一朵花' : '【行动】送花（暂无花）',

          actionId: 'send_flower',

          disabled: flowers <= 0 || !!pendingOther,

        },

        {

          text: canSeeOff ? '【行动】目送 TA 离开' : '【行动】目送（须先送花）',

          actionId: 'see_off',

          disabled: !canSeeOff,

        },

      ];

    }

    return null;

  }



  function handleAction(actionId, charId) {

    var action = String(actionId || '');

    var cid = charId || '';

    if (!action || !cid) return { ok: false };



    if (action === 'dissolve_breathe' || action === 'dissolve_pause') {

      var msg = action === 'dissolve_breathe'

        ? '你深吸一口气，继续往前走。风还是这条街的风。'

        : '你停下来。街口的灯照得地面发白，你什么也没做。';

      appendSystem(cid, msg);

      return { ok: true };

    }



    if (action === 'send_flower') {

      if (getLoopIndex() !== 10) {

        return { ok: false, error: 'wrong_loop' };

      }

      if (isCharPassed(cid)) {

        appendSystem(cid, 'TA 已经离开了。');

        return { ok: false, error: 'already_passed' };

      }

      if (PENDING_SEE_OFF_CHAR && PENDING_SEE_OFF_CHAR !== cid) {

        appendSystem(cid, '你先处理上一位的告别。');

        return { ok: false, error: 'pending_other' };

      }

      if (!window.LoopState || typeof window.LoopState.consumeFlower !== 'function') {

        return { ok: false, error: 'no_loop_state' };

      }

      if (!window.LoopState.consumeFlower(1)) {

        appendSystem(cid, '你没有花了。点亮更多的人，才能再送出祝福。');

        return { ok: false, error: 'no_flower' };

      }

      var name = getCharName(cid);

      appendSystem(cid, '你把花递给' + name + '。' + name + '愣了一下，轻声说：「我要走了。」');

      PENDING_SEE_OFF_CHAR = cid;

      setTimeout(function () {

        appendSystem(cid, '【选择】目送离开 — 点「目送」快捷按钮；或输入对话挽留。');

        refreshDialogueUiAfterFlowerAction();

      }, 400);

      refreshDialogueUiAfterFlowerAction();

      return { ok: true };

    }



    if (action === 'see_off') {

      if (getLoopIndex() !== 10) {

        return { ok: false, error: 'wrong_loop' };

      }

      if (isCharPassed(cid)) {

        return { ok: false, error: 'already_passed' };

      }

      if (PENDING_SEE_OFF_CHAR !== cid) {

        appendSystem(cid, '要先送出花，才能目送 TA 离开。');

        return { ok: false, error: 'no_flower_sent' };

      }

      var n = getCharName(cid);

      appendSystem(cid, n + '接过花，朝街角走去。身影淡下去，像被风吹散的墨。');

      PENDING_SEE_OFF_CHAR = null;

      if (window.LoopState && typeof window.LoopState.incrementLiberation === 'function') {

        window.LoopState.incrementLiberation();

      }

      if (window.LoopState && typeof window.LoopState.addFarewellChar === 'function') {

        window.LoopState.addFarewellChar(cid);

      }

      markCharPassedAfterSeeOff(cid);

      if (checkLiberationVictory(cid)) return { ok: true, victory: true };

      return { ok: true };

    }



    return { ok: false, error: 'unknown_action' };

  }



  function resetLoop10SessionState() {

    PENDING_SEE_OFF_CHAR = null;

  }



  window.LoopFlowerActions = {

    getQuickReplies: getQuickReplies,

    handleAction: handleAction,

    checkLiberationVictory: checkLiberationVictory,

    resetLoop10SessionState: resetLoop10SessionState,

    _testGetPendingSeeOffChar: function () { return PENDING_SEE_OFF_CHAR; },

  };

})();

