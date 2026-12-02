#!/usr/bin/env node

(function () {
  "use strict";

  const fs = require("fs");
  const path = require("path");
  const vm = require("vm");

  const PROJECT_ROOT = path.resolve(__dirname, "..");
  const results = [];

  function pass(name, detail) {
    results.push({ ok: true, name, detail: detail || "" });
  }

  function fail(name, detail) {
    results.push({ ok: false, name, detail: detail || "" });
  }

  function readText(relativePath) {
    return fs.readFileSync(path.join(PROJECT_ROOT, relativePath), "utf8");
  }

  function createSandbox(options) {
    const opts = options || {};
    const messages = [];
    const uiCalls = { renderButtons: 0, syncQuick: 0, switchTo: null, passed: [] };
    const endingTriggers = { count: 0 };
    const browserCalls = { reloads: 0, victoryOverlays: 0 };
    const loopState = {
      loopIndex: 10,
      flowerInventory: 3,
      liberationCount: 0,
      meta: { readyForLoop10: true },
      getLoopIndex() {
        return loopState.loopIndex;
      },
      setLoopIndex(n) {
        loopState.loopIndex = Math.floor(Number(n) || 1);
      },
      getFlowerInventory() {
        return loopState.flowerInventory;
      },
      consumeFlower(n) {
        const need = Math.floor(Number(n) || 1);
        if (loopState.flowerInventory < need) return false;
        loopState.flowerInventory -= need;
        return true;
      },
      getLiberationCount() {
        return loopState.liberationCount;
      },
      incrementLiberation() {
        loopState.liberationCount += 1;
        return loopState.liberationCount;
      },
      isReadyForLoop10() {
        return !!loopState.meta.readyForLoop10;
      },
      setReadyForLoop10(v) {
        loopState.meta.readyForLoop10 = !!v;
      },
    };

    const dialogueState = {
      unlockedChars: ["char1", "char2", "char3"],
      passedChars: [],
      currentCharacterId: "char1",
      readOnly: false,
      characters: [
        { id: "char1", name: "小一" },
        { id: "char2", name: "小二" },
        { id: "char3", name: "三三" },
      ],
      activeRequests: {},
      dialogueHistories: { char1: [], char2: [], char3: [] },
      closingStreaks: { char1: 0, char2: 0, char3: 0 },
    };

    const PLAYABLE_ORDER = ["char1", "char2", "char3"];

    const NPCDialogue = {
      core: {
        PLAYABLE_ORDER,
        state: dialogueState,
        getActiveCharacter() {
          return dialogueState.characters.find((c) => c.id === dialogueState.currentCharacterId);
        },
        isPassed(id) {
          return dialogueState.passedChars.includes(id);
        },
        isUnlocked(id) {
          return dialogueState.unlockedChars.includes(id);
        },
        isCurrentCharacterThinking() {
          return false;
        },
      },
      flow: {
        appendMessageForCharacter(charId, role, text) {
          messages.push({ charId, role, text });
        },
        tryAdvanceUnlock(fromCharId, options) {
          const force = !!(options && options.force);
          if (!fromCharId || dialogueState.passedChars.includes(fromCharId)) return false;
          if (!force) return false;
          dialogueState.passedChars.push(fromCharId);
          uiCalls.passed.push(fromCharId);
          const ix = PLAYABLE_ORDER.indexOf(fromCharId);
          if (ix >= 0 && ix < PLAYABLE_ORDER.length - 1) {
            const nextId = PLAYABLE_ORDER[ix + 1];
            if (!dialogueState.unlockedChars.includes(nextId)) {
              dialogueState.unlockedChars.push(nextId);
            }
          }
          return true;
        },
        switchCharacter(id) {
          if (!id) return;
          dialogueState.currentCharacterId = id;
          dialogueState.readOnly = dialogueState.passedChars.includes(id);
          uiCalls.switchTo = id;
        },
      },
      render: {
        renderCharacterButtons() {
          uiCalls.renderButtons += 1;
        },
        syncQuickReplyUi() {
          uiCalls.syncQuick += 1;
        },
        updateInputState() {},
      },
    };

    const windowObject = {
      console,
      setTimeout(fn) {
        if (typeof fn === "function") fn();
      },
      LoopState: loopState,
      LoopFlowerActions: null,
      NPCConfig: {
        baseCharacters: dialogueState.characters,
      },
      NPCDialogue,
      DialogueState: {
        isPassed(id) {
          return dialogueState.passedChars.includes(id);
        },
      },
      document: {
        createElement() {
          return {
            style: {},
            set innerHTML(_) {},
            appendChild() {},
          };
        },
        body: {
          appendChild(node) {
            if (node && node.id === "liberation-victory-overlay") {
              browserCalls.victoryOverlays += 1;
            }
          },
        },
      },
      location: {
        reload() {
          browserCalls.reloads += 1;
        },
      },
      sessionStorage: {
        removeItem() {},
        setItem() {},
      },
    };
    if (!opts.noEndingState) {
      windowObject.EndingState = {
        triggered: false,
        triggerFinalFarewell() {
          if (opts.endingReturnsFalse) return false;
          if (this.triggered) return false;
          this.triggered = true;
          endingTriggers.count += 1;
          return true;
        },
      };
    }
    windowObject.window = windowObject;

    const context = vm.createContext(windowObject);
    vm.runInContext(readText("loop-flower-actions.js"), context, { filename: "loop-flower-actions.js" });
    vm.runInContext(readText("loop-branch-router.js"), context, { filename: "loop-branch-router.js" });

    return {
      win: windowObject,
      loopState,
      uiCalls,
      endingTriggers,
      browserCalls,
      messages,
    };
  }

  function checkSeeOffBeforeFlower(sandbox) {
    const LFA = sandbox.win.LoopFlowerActions;
    const r = LFA.handleAction("see_off", "char1");
    if (r.ok) {
      fail("see_off before send_flower", "should fail");
      return;
    }
    if (sandbox.loopState.liberationCount !== 0) {
      fail("see_off before send_flower", "liberationCount should stay 0");
      return;
    }
    pass("see_off before send_flower", "blocked, liberationCount unchanged");
  }

  function checkSendThenSeeOffPerNpc(sandbox) {
    const LFA = sandbox.win.LoopFlowerActions;
    const order = ["char1", "char2", "char3"];
    const errors = [];

    order.forEach((cid, idx) => {
      const qrBefore = LFA.getQuickReplies(cid, 10);
      const seeOffBtn = qrBefore && qrBefore.find((x) => x.actionId === "see_off");
      if (!seeOffBtn || !seeOffBtn.disabled) {
        errors.push(cid + ": see_off should be disabled before flower");
      }

      const send = LFA.handleAction("send_flower", cid);
      if (!send.ok) errors.push(cid + ": send_flower failed");

      if (LFA._testGetPendingSeeOffChar() !== cid) {
        errors.push(cid + ": pending see-off should be " + cid);
      }

      const qrPending = LFA.getQuickReplies(cid, 10);
      const seeReady = qrPending && qrPending.find((x) => x.actionId === "see_off");
      if (!seeReady || seeReady.disabled) {
        errors.push(cid + ": see_off should be enabled after send_flower");
      }

      const other = order[(idx + 1) % order.length];
      const qrOther = LFA.getQuickReplies(other, 10);
      const sendOther = qrOther && qrOther.find((x) => x.actionId === "send_flower");
      if (sendOther && !sendOther.disabled && idx < order.length - 1) {
        errors.push("while pending " + cid + ", send_flower on " + other + " should be disabled");
      }

      const off = LFA.handleAction("see_off", cid);
      if (!off.ok) errors.push(cid + ": see_off failed");
      if (idx < order.length - 1 && sandbox.endingTriggers.count !== 0) {
        errors.push(cid + ": formal ending should not trigger before all NPCs are gone");
      }
      if (!sandbox.win.NPCDialogue.core.isPassed(cid)) {
        errors.push(cid + ": should be passed after see_off");
      }
      if (sandbox.uiCalls.renderButtons < idx + 1) {
        errors.push(cid + ": renderCharacterButtons not called after see_off");
      }
    });

    if (errors.length) {
      fail("loop10 send_flower / see_off sequence", errors.join("\n"));
      return;
    }
    pass("loop10 send_flower / see_off sequence", "three NPCs, UI refresh, passed state");
  }

  function checkVictoryAfterThird(sandbox) {
    if (sandbox.loopState.liberationCount !== 3) {
      fail("three see_offs liberationCount", "expected 3, got " + sandbox.loopState.liberationCount);
      return;
    }
    if (sandbox.win.LoopFlowerActions._testGetPendingSeeOffChar() !== null) {
      fail("pending cleared after third see_off", "pending should be null");
      return;
    }
    const LFA = sandbox.win.LoopFlowerActions;
    const qr = LFA.getQuickReplies("char1", 10);
    if (qr !== null) {
      fail("passed NPC quick replies", "char1 passed should return null");
      return;
    }
    if (sandbox.endingTriggers.count !== 1) {
      fail("formal ending after third see_off", "expected trigger count 1, got " + sandbox.endingTriggers.count);
      return;
    }
    if (sandbox.browserCalls.reloads !== 0 || sandbox.browserCalls.victoryOverlays !== 0) {
      fail(
        "formal ending after third see_off",
        "should not use fallback victory overlay/reload; overlays=" +
          sandbox.browserCalls.victoryOverlays +
          ", reloads=" +
          sandbox.browserCalls.reloads
      );
      return;
    }
    pass("three see_offs liberationCount", "liberationCount === 3");
    pass("formal ending after third see_off", "EndingState.triggerFinalFarewell once, no reload fallback");
  }

  function checkNoLocalVictoryFallbackCode() {
    const code = readText("loop-flower-actions.js");
    const bad = [];
    if (code.includes("liberation-victory-overlay")) bad.push("liberation-victory-overlay");
    if (code.includes("location.reload")) bad.push("location.reload");
    if (code.includes("npc_fresh_journey")) bad.push("npc_fresh_journey");
    if (bad.length > 0) {
      fail("loop flower no local victory fallback", "unexpected local reset marker(s): " + bad.join(", "));
      return;
    }
    if (!code.includes("function getRequiredLiberationCount")) {
      fail("loop flower liberation threshold", "should read PLAYABLE_ORDER length via getRequiredLiberationCount");
      return;
    }
    pass("loop flower no local victory fallback", "no overlay/reload reset path in loop-flower-actions.js");
  }

  function checkEndingUnavailableDoesNotReload() {
    const sandbox = createSandbox({ noEndingState: true });
    const LFA = sandbox.win.LoopFlowerActions;
    const order = ["char1", "char2", "char3"];
    let finalResult = null;

    order.forEach((cid) => {
      const send = LFA.handleAction("send_flower", cid);
      if (!send.ok) return;
      finalResult = LFA.handleAction("see_off", cid);
    });

    if (!finalResult || !finalResult.ok || finalResult.victory) {
      fail("missing EndingState fallback", "third see_off should succeed without claiming victory");
      return;
    }
    if (sandbox.loopState.liberationCount !== 3) {
      fail("missing EndingState fallback", "liberationCount should still reach 3");
      return;
    }
    if (sandbox.browserCalls.reloads !== 0 || sandbox.browserCalls.victoryOverlays !== 0) {
      fail("missing EndingState fallback", "should not overlay/reload when EndingState is unavailable");
      return;
    }
    const hasHint = sandbox.messages.some((m) =>
      m && m.role === "system" && String(m.text || "").includes("结局入口暂时没有准备好")
    );
    if (!hasHint) {
      fail("missing EndingState fallback", "should append a diagnostic system hint");
      return;
    }
    pass("missing EndingState fallback", "no reload; diagnostic hint appended");
  }

  function checkNineToTenGate(sandbox) {
    const router = sandbox.win.LoopBranchRouter;
    sandbox.loopState.meta.readyForLoop10 = false;
    if (router.resolve(9, {}) !== 9) {
      fail("9->10 gate when false", "should stay at 9");
      return;
    }
    sandbox.loopState.meta.readyForLoop10 = true;
    if (router.resolve(9, {}) !== 10) {
      fail("9->10 gate when true", "should advance to 10");
      return;
    }
    pass("9->10 reachable via readyForLoop10", "LoopBranchRouter.resolve(9)->10");
  }

  function checkEndingSetsFlagBeforeResolve() {
    const code = readText("ending.js");
    const resolveIdx = code.indexOf("function resolveResumeLoopIndex");
    const startNextIdx = code.indexOf("async function doStartNextLoop");
    if (startNextIdx < 0 || resolveIdx < 0) {
      fail("ending.js readyForLoop10 order", "missing functions");
      return;
    }
    const block = code.slice(startNextIdx, startNextIdx + 2500);
    const setIdx = block.indexOf("setReadyForLoop10(");
    const resolveCallIdx = block.indexOf("resolveResumeLoopIndex()");
    if (setIdx < 0 || resolveCallIdx < 0 || setIdx > resolveCallIdx) {
      fail(
        "ending.js readyForLoop10 order",
        "setReadyForLoop10(...) must appear before resolveResumeLoopIndex() in doStartNextLoop"
      );
      return;
    }
    if (!code.includes("LoopReleaseGate") || !block.includes("getCachedVerdict")) {
      fail("ending.js release gate hook", "missing LoopReleaseGate.getCachedVerdict in doStartNextLoop");
      return;
    }
    if (!code.includes("runReleaseGateAssessments")) {
      fail("ending.js release gate assess", "missing runReleaseGateAssessments");
      return;
    }
    pass("ending.js readyForLoop10 order", "release gate before resolveResumeLoopIndex");
  }

  function checkFinalPlayAgainAwaitsArchive() {
    const code = readText("ending.js");
    const fnIdx = code.indexOf("async function doPlayAgain");
    if (fnIdx < 0) {
      fail("final play-again waits archive", "doPlayAgain should be async");
      return;
    }
    const block = code.slice(fnIdx, fnIdx + 1800);
    const waitIdx = block.indexOf("await waitForFinalArchiveBeforeReset");
    const abortIdx = block.indexOf('abortEndingRequests("play-again")');
    if (waitIdx < 0 || abortIdx < 0 || waitIdx > abortIdx) {
      fail("final play-again waits archive", "must wait for final archive before abort/reload");
      return;
    }
    if (!code.includes("async function saveFinalArchiveOnce") || !code.includes("window.SaveAdapter.save(archive)")) {
      fail("final archive save hook", "missing saveFinalArchiveOnce/SaveAdapter.save hook");
      return;
    }
    if (
      !code.includes('FINAL_ARCHIVE_BACKUP_KEY = "npc_final_archive_backup_v1"') ||
      !code.includes("localStorage.setItem(FINAL_ARCHIVE_BACKUP_KEY") ||
      !code.includes("sessionStorage.setItem(FINAL_ARCHIVE_BACKUP_KEY") ||
      !code.includes("finalArchiveSavePromise = null")
    ) {
      fail("final archive local backup", "missing durable final archive backup before reset");
      return;
    }
    if (!code.includes("const gateNotebook = onFinalLoop ? true : shouldGateNextLoopOnNotebook()")) {
      fail("final notebook gate", "final loop should gate notebook/archive even without a real API key");
      return;
    }
    if (!code.includes("const canReset = await waitForFinalArchiveBeforeReset(statusEl)") || !code.includes("if (!canReset)")) {
      fail("final play-again waits archive", "doPlayAgain should not reset if final archive backup/save fails");
      return;
    }
    const finalEnableIdx = code.indexOf("async function waitForFinalArchiveThenEnable");
    const finalWaitIdx = code.indexOf("async function waitForFinalArchiveBeforeReset");
    if (
      finalEnableIdx < 0 ||
      !code.includes("async function waitForFinalNotebookThenEnable") ||
      code.slice(finalEnableIdx, finalEnableIdx + 1800).includes("waitForNotebookThenEnable")
    ) {
      fail("final notebook gate", "final loop must not reuse the timeout-based notebook wait helper");
      return;
    }
    const finalWaitBlock = finalWaitIdx >= 0 ? code.slice(finalWaitIdx, finalWaitIdx + 1700) : "";
    if (finalWaitBlock.includes("Promise.race") || finalWaitBlock.includes("NOTEBOOK_WAIT_TIMEOUT_MS")) {
      fail("final notebook gate", "final archive wait should not timeout before notebook post-stage finishes");
      return;
    }
    if (!code.includes("function triggerEndingOnce") || !code.includes("function triggerFinalFarewellEnding")) {
      fail("final farewell trigger guard", "generic trigger and final-only trigger should be split");
      return;
    }
    pass("final play-again waits archive", "wait/save occurs before play-again abort/reload");
    pass("final archive local backup", "local/session backup exists before play-again reset");
    pass("final notebook gate", "final loop always waits for notebook/archive readiness");
    pass("final farewell trigger guard", "final trigger is separate from normal ending button");
  }

  function printResults() {
    console.log("NPC demo-flow smoke tests");
    console.log("=========================");
    results.forEach((r) => {
      const mark = r.ok ? "[PASS]" : "[FAIL]";
      console.log(mark + " " + r.name);
      if (r.detail) {
        console.log(String(r.detail).split("\n").map((line) => "       " + line).join("\n"));
      }
    });
    console.log("=========================");
    const failed = results.filter((r) => !r.ok);
    if (failed.length > 0) {
      console.error("FAILED: " + failed.length + " check(s) failed.");
      process.exitCode = 1;
    } else {
      console.log("PASS: " + results.length + " check(s) passed.");
    }
  }

  function main() {
    try {
      checkNoLocalVictoryFallbackCode();
      checkEndingSetsFlagBeforeResolve();
      checkFinalPlayAgainAwaitsArchive();
      const sandbox = createSandbox();
      checkNineToTenGate(sandbox);
      checkSeeOffBeforeFlower(sandbox);
      checkSendThenSeeOffPerNpc(sandbox);
      checkVictoryAfterThird(sandbox);
      checkEndingUnavailableDoesNotReload();
    } catch (err) {
      fail("demo-flow-smoke runner", err && err.stack ? err.stack : String(err));
    } finally {
      printResults();
    }
  }

  main();
})();
