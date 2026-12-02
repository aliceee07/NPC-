(function () {
  const D = window.NPCDialogue = window.NPCDialogue || {};

  function patchCharacter(charId, patch) {
    const idx = D.core.state.characters.findIndex((c) => c.id === charId);
    if (idx < 0) return;
    D.core.state.characters[idx] = { ...D.core.state.characters[idx], ...patch };
  }

  function resetForNewLoop(opts) {
    D.request.abortAllRequests("reset-for-new-loop");
    if (window.AuditLog && typeof window.AuditLog.resetLoopTracking === "function") {
      window.AuditLog.resetLoopTracking();
    }
    if (window.CandorMetrics && typeof window.CandorMetrics.resetLoop === "function") {
      window.CandorMetrics.resetLoop();
    }
    var initialMap = (opts && opts.initialCandorByCharId && typeof opts.initialCandorByCharId === "object")
      ? opts.initialCandorByCharId
      : null;
    D.core.state.characters = D.core.state.characters.map(function (c) {
      var initial = 0;
      if (initialMap && initialMap[c.id] != null) {
        var parsed = Number(initialMap[c.id]);
        if (Number.isFinite(parsed)) initial = Math.floor(parsed);
      }
      return D.core.NPC_CONFIG.updateCandorAndColor(c, initial);
    });
    D.core.state.characters.forEach(function (c) {
      D.core.state.dialogueHistories[c.id] = [];
      D.core.state.closingStreaks[c.id] = 0;
    });
    D.core.state.unlockedChars = ["char1"];
    D.core.state.passedChars = [];
    D.core.state.readOnly = false;
    D.render.renderDialogueHistory();
    D.render.renderSceneCharacters();
    D.render.renderCharacterButtons();
    D.render.updateClosingHint();
    D.render.updateInputState(false);
  }

  function getCurrentLoopIndexSafe() {
    try {
      if (window.LoopState && typeof window.LoopState.getLoopIndex === "function") {
        var n = Math.floor(Number(window.LoopState.getLoopIndex()));
        if (Number.isFinite(n) && n >= 1) return n;
      }
    } catch (_) {}
    return 1;
  }

  function getLiberationCountSafe() {
    try {
      if (window.LoopState && typeof window.LoopState.getLiberationCount === "function") {
        var n = Math.floor(Number(window.LoopState.getLiberationCount()));
        if (Number.isFinite(n) && n >= 0) return n;
      }
    } catch (_) {}
    return 0;
  }

  function isLoop10LiberationComplete() {
    return getLiberationCountSafe() >= D.core.PLAYABLE_ORDER.length;
  }

  function applyFarewellCharacters(farewellCharIds) {
    const ids = Array.isArray(farewellCharIds) ? farewellCharIds : [];
    const order = D.core.PLAYABLE_ORDER;
    ids.forEach(function (charId) {
      if (!order.includes(charId)) return;
      if (!D.core.state.passedChars.includes(charId)) {
        D.core.state.passedChars.push(charId);
      }
    });
    let firstActive = null;
    for (let i = 0; i < order.length; i += 1) {
      const nid = order[i];
      if (!D.core.state.passedChars.includes(nid)) {
        firstActive = nid;
        break;
      }
    }
    if (firstActive) {
      D.core.state.unlockedChars = [firstActive];
      D.core.state.readOnly = false;
      D.core.state.currentCharacterId = firstActive;
    }
    D.render.renderDialogueHistory();
    D.render.renderCharacterButtons();
    D.render.renderSceneCharacters();
    D.render.updateClosingHint();
    D.render.updateInputState(false);
  }

  function advanceLoop10Walk(fromCharId) {
    D.request.abortCharacterRequest(fromCharId, "advance");
    const order = D.core.PLAYABLE_ORDER;
    const ix = order.indexOf(fromCharId);
    if (ix >= 0 && ix < order.length - 1) {
      const unlockId = order[ix + 1];
      if (unlockId && !D.core.state.unlockedChars.includes(unlockId)) {
        D.core.state.unlockedChars.push(unlockId);
        D.render.renderCharacterButtons();
      }
    }
    let switchIx = ix >= 0 ? (ix + 1) % order.length : 0;
    for (let n = 0; n < order.length; n += 1) {
      const nid = order[switchIx];
      if (D.core.isUnlocked(nid) && !D.core.isPassed(nid)) {
        D.flow.switchCharacter(nid);
        break;
      }
      switchIx = (switchIx + 1) % order.length;
    }
    D.render.updateClosingHint();
    D.render.updateInputState(false);
    return "advanced";
  }

  function advanceOrTriggerEnding() {
    const id = D.core.state.currentCharacterId;
    if (!id) return undefined;
    const onLoop10 = getCurrentLoopIndexSafe() === 10;
    if (D.core.isEndingCharacter(onLoop10)) {
      const action = onLoop10 && !isLoop10LiberationComplete()
        ? "trigger-loop10-cycle-ending"
        : "trigger-ending";
      D.request.abortAllRequests(action);
      return action;
    }
    if (onLoop10) return advanceLoop10Walk(id);
    D.request.abortCharacterRequest(id, "advance");
    D.flow.tryAdvanceUnlock(id, { force: true });
    const ix = D.core.PLAYABLE_ORDER.indexOf(id);
    const nextId = D.core.PLAYABLE_ORDER[ix + 1];
    if (nextId && D.core.isUnlocked(nextId) && !D.core.isPassed(nextId)) {
      D.flow.switchCharacter(nextId);
    }
    D.render.updateClosingHint();
    D.render.updateInputState(false);
    return "advanced";
  }

  function createPublicApi() {
    return {
      getSnapshot() {
        return {
          characters: D.core.state.characters.map((c) => ({ ...c })),
          dialogueHistories: JSON.parse(JSON.stringify(D.core.state.dialogueHistories)),
        };
      },
      getCharacters: () => D.core.state.characters,
      getDialogueHistories: () => D.core.state.dialogueHistories,
      callGemini: D.provider.callGemini,
      appendAiOutput: D.output.appendAiOutput,
      patchCharacter,
      resetForNewLoop,
      abortAllRequests: D.request.abortAllRequests,
      isUnlocked: D.core.isUnlocked,
      isPassed: D.core.isPassed,
      tryAdvanceUnlock: D.flow.tryAdvanceUnlock,
      advanceOrTriggerEnding,
      applyFarewellCharacters,
    };
  }

  D.publicApi = {
    patchCharacter,
    resetForNewLoop,
    advanceOrTriggerEnding,
    applyFarewellCharacters,
    createPublicApi,
  };
})();
