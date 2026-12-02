#!/usr/bin/env node

(function () {
  "use strict";

  const fs = require("fs");
  const path = require("path");
  const vm = require("vm");

  const PROJECT_ROOT = path.resolve(__dirname, "..");
  const LOAD_CHAIN = [
    "candor-metrics.js",
    "condition-evaluator.js",
    "loop-unlock-catalog.js",
    "loop-branch-router.js",
    "loop-release-gate-copy.js",
    "loop-release-gate.js",
  ];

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

  function createLocalStorageStub(initial) {
    const store = Object.assign(Object.create(null), initial || {});
    return {
      getItem(key) {
        return Object.prototype.hasOwnProperty.call(store, key) ? store[key] : null;
      },
      setItem(key, value) {
        store[key] = String(value);
      },
      removeItem(key) {
        delete store[key];
      },
    };
  }

  function createSandbox(opts) {
    const auditWrites = [];
    const loopStateStub = {
      meta: { releaseGateVerdicts: {}, readyForLoop10: false },
      setReleaseGateVerdict(gateId, verdict) {
        loopStateStub.meta.releaseGateVerdicts[gateId] = Object.assign({}, verdict);
      },
      getReleaseGateVerdict(gateId) {
        const v = loopStateStub.meta.releaseGateVerdicts[gateId];
        return v ? Object.assign({}, v) : null;
      },
    };
    const callGeminiCalls = [];
    const windowObject = {
      localStorage: createLocalStorageStub(opts && opts.localStorage),
      NPCConfig: { MAX_CANDOR: 6 },
      LoopState: loopStateStub,
      AuditLog: {
        write: async function (feature, payload) {
          auditWrites.push({ feature, payload });
          return "log-mock-" + auditWrites.length;
        },
        getLoopMemoryLogId: function () { return "lm-1"; },
        getAllCharDialogueLogIds: function () { return ["d-1"]; },
      },
      DialogueState: {
        callGemini: async function () {
          callGeminiCalls.push(arguments);
          return null;
        },
      },
    };
    const sandbox = {
      window: windowObject,
      localStorage: windowObject.localStorage,
      console,
      auditWrites,
      callGeminiCalls,
      loopStateStub,
    };
    windowObject.window = windowObject;
    return sandbox;
  }

  function loadModules(sandbox) {
    const context = vm.createContext(sandbox);
    LOAD_CHAIN.forEach((relativePath) => {
      vm.runInContext(readText(relativePath), context, { filename: relativePath });
    });
    return sandbox.window;
  }

  function metrics(overrides) {
    const base = {
      loop: { totalGained: 0, totalLost: 0, fullyLitCharIds: [] },
      crossReincarnation: { totalGained: 0, totalLost: 0, fullyLitCharIds: [] },
    };
    const o = overrides || {};
    if (o.crossReincarnation) {
      base.crossReincarnation = Object.assign({}, base.crossReincarnation, o.crossReincarnation);
    }
    return base;
  }

  async function run() {
    const auditSrc = readText("audit-log.js");
    if (!auditSrc.includes("release_gate_assessment")) {
      fail("audit feature registered", "ALLOWED_FEATURES missing release_gate_assessment");
    } else {
      pass("audit feature registered", "release_gate_assessment in audit-log.js");
    }

    const sandboxLow = createSandbox({ localStorage: { npc_test_mode: "1" } });
    const winLow = loadModules(sandboxLow);
    const vLow = await winLow.LoopReleaseGate.assess({
      gateId: "dissolution_to_truth_9",
      fromLoop: 8,
      toLoop: 9,
      loopMemory: "测试记忆",
      dialogueDigests: { a: "x" },
      metrics: metrics({ crossReincarnation: { totalGained: 10 } }),
    });
    if (sandboxLow.callGeminiCalls.length !== 0) {
      fail("test mode skips real API", "callGemini invoked " + sandboxLow.callGeminiCalls.length);
    } else {
      pass("test mode skips real API", "mock path only");
    }
    if (!vLow || vLow.allowed !== false) {
      fail("low cross no safety valve", JSON.stringify(vLow));
    } else {
      pass("low cross no safety valve", "allowed=false when cross<=50");
    }
    const auditLow = sandboxLow.auditWrites.filter((w) => w.feature === "release_gate_assessment");
    if (auditLow.length < 1) {
      fail("numeric audit", "expected release_gate_assessment log");
    } else {
      pass("numeric audit", "wrote release_gate_assessment");
    }

    const sandboxOk = createSandbox({ localStorage: { npc_test_mode: "1" } });
    const winOk = loadModules(sandboxOk);
    const vOk = await winOk.LoopReleaseGate.assess({
      gateId: "dissolution_to_truth_9",
      fromLoop: 8,
      toLoop: 9,
      loopMemory: "测试记忆",
      dialogueDigests: { a: "x" },
      metrics: metrics({ crossReincarnation: { totalGained: 60 } }),
    });
    if (sandboxOk.callGeminiCalls.length !== 0) {
      fail("mock skips real API", "callGemini should not run in test mode");
    } else {
      pass("mock skips real API", "test mode deterministic mock");
    }
    if (!vOk || !vOk.allowed || vOk.source !== "mock") {
      fail("mock numeric safety", JSON.stringify(vOk));
    } else {
      pass("mock numeric safety", "cross>50 allows via numeric兜底 when mock AI not relieved");
    }

    const sandboxAi = createSandbox({ localStorage: {} });
    sandboxAi.window.DialogueState.callGemini = async function () {
      sandboxAi.callGeminiCalls.push(arguments);
      return {
        relief: false,
        letting_go: false,
        willing_to_farewell: false,
        confidence: "high",
        rationale_short: "仍未释然",
      };
    };
    const winAi = loadModules(sandboxAi);
    const vAi = await winAi.LoopReleaseGate.assess({
      gateId: "dissolution_to_truth_9",
      fromLoop: 8,
      toLoop: 9,
      loopMemory: "测试记忆",
      dialogueDigests: { a: "x" },
      metrics: metrics({ crossReincarnation: { totalGained: 60 } }),
      callGemini: sandboxAi.window.DialogueState.callGemini,
    });
    if (sandboxAi.callGeminiCalls.length < 1) {
      fail("AI always invoked", "expected callGemini");
    } else if (!vAi || !vAi.allowed || vAi.source !== "numeric_fallback") {
      fail("AI no + numeric兜底", JSON.stringify(vAi));
    } else {
      pass("AI no + numeric兜底", "relief false but cross>50 allows");
    }
    const cached = winOk.LoopReleaseGate.getCachedVerdict("dissolution_to_truth_9");
    if (!cached || !cached.allowed) {
      fail("verdict cache", "getCachedVerdict missing allowed verdict");
    } else {
      pass("verdict cache", "cached after assess");
    }

    winOk.LoopState.setReleaseGateVerdict("dissolution_to_truth_9", {
      allowed: false,
      gate_id: "dissolution_to_truth_9",
      source: "mock",
    });
    const ctx = { candorMetrics: metrics({ crossReincarnation: { totalGained: 60 } }) };
    if (winOk.LoopBranchRouter.canEnterLoop9(ctx) !== false) {
      fail("router reads verdict", "canEnterLoop9 should be false when cached denied");
    } else {
      pass("router reads verdict", "canEnterLoop9 respects cached allowed=false");
    }

    const sandbox10 = createSandbox({ localStorage: { npc_test_mode: "1" } });
    const win10 = loadModules(sandbox10);
    const v10 = await win10.LoopReleaseGate.assess({
      gateId: "truth_to_farewell_10",
      fromLoop: 9,
      toLoop: 10,
      loopMemory: "第九周目记忆",
      dialogueDigests: {},
      metrics: metrics(),
    });
    if (!v10 || !v10.allowed || v10.source !== "mock") {
      fail("truth_to_farewell mock", JSON.stringify(v10));
    } else {
      pass("truth_to_farewell mock", "loop 9 mock allowed");
    }
  }

  function printResults() {
    console.log("NPC release-gate smoke tests");
    console.log("==============================");
    results.forEach((r) => {
      const mark = r.ok ? "[PASS]" : "[FAIL]";
      console.log(mark + " " + r.name);
      if (r.detail) console.log("       " + r.detail);
    });
    const failed = results.filter((r) => !r.ok).length;
    console.log("------------------------------");
    console.log(failed === 0 ? "All passed." : failed + " failed.");
    process.exit(failed === 0 ? 0 : 1);
  }

  run()
    .then(printResults)
    .catch(function (err) {
      fail("runner exception", err && err.stack ? err.stack : String(err));
      printResults();
    });
})();
