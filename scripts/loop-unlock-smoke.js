#!/usr/bin/env node

(function () {
  "use strict";

  const fs = require("fs");
  const path = require("path");
  const vm = require("vm");

  const PROJECT_ROOT = path.resolve(__dirname, "..");
  const LOAD_CHAIN = [
    "candor-metrics.js",
    "notebook-config.js",
    "condition-evaluator.js",
    "loop-unlock-catalog.js",
    "loop-branch-router.js",
    "loop-release-gate-copy.js",
    "loop-release-gate.js",
    "loop-unlock-gate.js",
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

  function createLocalStorageStub() {
    const store = Object.create(null);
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
      clear() {
        Object.keys(store).forEach((k) => delete store[k]);
      },
    };
  }

  function createSandbox() {
    const localStorage = createLocalStorageStub();
    const loopStateStub = {
      meta: { readyForLoop10: false, visitedLoopFlags: {}, reincarnationOrdinal: 0, releaseGateVerdicts: {} },
      isReadyForLoop10() {
        return !!loopStateStub.meta.readyForLoop10;
      },
      getMeta() {
        return Object.assign({}, loopStateStub.meta);
      },
      setReleaseGateVerdict(gateId, verdict) {
        loopStateStub.meta.releaseGateVerdicts[gateId] = Object.assign({}, verdict);
      },
      getReleaseGateVerdict(gateId) {
        var v = loopStateStub.meta.releaseGateVerdicts[gateId];
        return v ? Object.assign({}, v) : null;
      },
    };
    const windowObject = {
      localStorage,
      NPCConfig: { MAX_CANDOR: 6 },
      LoopState: loopStateStub,
    };
    const sandbox = {
      window: windowObject,
      localStorage,
      console,
    };
    windowObject.window = windowObject;
    windowObject.console = console;
    return sandbox;
  }

  function loadModules() {
    const sandbox = createSandbox();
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
    if (o.loop) {
      base.loop = Object.assign({}, base.loop, o.loop);
      if (o.loop.fullyLitCharIds) base.loop.fullyLitCharIds = o.loop.fullyLitCharIds.slice();
    }
    if (o.crossReincarnation) {
      base.crossReincarnation = Object.assign({}, base.crossReincarnation, o.crossReincarnation);
      if (o.crossReincarnation.fullyLitCharIds) {
        base.crossReincarnation.fullyLitCharIds = o.crossReincarnation.fullyLitCharIds.slice();
      }
    }
    return base;
  }

  function ctxFromMetrics(m) {
    return { candorMetrics: m };
  }

  function bucketSnapshot(bucket) {
    return {
      totalGained: bucket.totalGained || 0,
      totalLost: bucket.totalLost || 0,
      fullyLitCount: (bucket.fullyLitCharIds || []).length,
      fullyLitCharIds: (bucket.fullyLitCharIds || []).slice(),
    };
  }

  function withCandorSnapshot(win, rawMetrics, fn) {
    const m = metrics(rawMetrics);
    const original = win.CandorMetrics.getSnapshot;
    win.CandorMetrics.getSnapshot = function () {
      return {
        loop: bucketSnapshot(m.loop),
        crossReincarnation: bucketSnapshot(m.crossReincarnation),
      };
    };
    try {
      return fn();
    } finally {
      win.CandorMetrics.getSnapshot = original;
    }
  }

  function checkModulesLoad(win) {
    const names = [
      "CandorMetrics",
      "NotebookConfig",
      "ConditionEvaluator",
      "LoopUnlockCatalog",
      "LoopBranchRouter",
      "LoopUnlockGate",
    ];
    const missing = names.filter((n) => !win[n]);
    if (missing.length) {
      fail("loop-unlock module chain", "Missing on window: " + missing.join(", "));
      return false;
    }
    pass("loop-unlock module chain", LOAD_CHAIN.join(" -> "));
    return true;
  }

  function checkCatalogShape(win) {
    const transitions = win.LoopUnlockCatalog.getAllTransitions();
    if (transitions.length !== 6) {
      fail("catalog has 6 transitions", "Got " + transitions.length);
      return;
    }
    const expected = [
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 5],
      [5, 6],
      [8, 9],
    ];
    const errors = [];
    expected.forEach(([from, to], i) => {
      const t = transitions[i];
      if (!t || t.fromLoop !== from || t.toLoop !== to) {
        errors.push("index " + i + ": expected " + from + "->" + to);
      }
    });
    if (win.LoopUnlockCatalog.getTransition(9, 10)) {
      errors.push("9->10 should be removed");
    }
    if (errors.length) {
      fail("catalog transition sequence", errors.join("\n"));
      return;
    }
    pass("catalog transition sequence", "1->2 … 8->9, no 9->10");
  }

  function checkConditionTypesRegistered(win) {
    const CE = win.ConditionEvaluator;
    const types = new Set();
    win.LoopUnlockCatalog.getAllTransitions().forEach((t) => {
      t.conditions.forEach((c) => types.add(c.type));
    });
    const unknown = [];
    const code = readText("condition-evaluator.js");
    types.forEach((type) => {
      if (!code.includes("register('" + type + "'")) {
        unknown.push(type);
      }
      CE.evaluate({ type, params: { value: 999999 } }, ctxFromMetrics(metrics()));
    });
    if (unknown.length) {
      fail("condition types registered", "Unregistered: " + unknown.join(", "));
      return;
    }
    pass("condition types registered", Array.from(types).sort().join(", "));
  }

  const THRESHOLD_CASES = [
    {
      from: 1,
      to: 2,
      type: null,
      passMetrics: metrics(),
      failMetrics: null,
      alwaysPass: true,
    },
    {
      from: 2,
      to: 3,
      type: "cross_max_side_gt",
      value: 18,
      passMetrics: { crossReincarnation: { totalGained: 19, totalLost: 0, fullyLitCharIds: [] } },
      failMetrics: { crossReincarnation: { totalGained: 18, totalLost: 18, fullyLitCharIds: [] } },
    },
    {
      from: 3,
      to: 4,
      type: "loop_fully_lit_count_gte",
      value: 1,
      passMetrics: { loop: { totalGained: 0, totalLost: 0, fullyLitCharIds: ["char1"] } },
      failMetrics: { loop: { totalGained: 0, totalLost: 0, fullyLitCharIds: [] } },
    },
    {
      from: 4,
      to: 5,
      type: "loop_light_delta_sum_gte",
      value: 6,
      passMetrics: { loop: { totalGained: 3, totalLost: 3, fullyLitCharIds: [] } },
      failMetrics: { loop: { totalGained: 2, totalLost: 3, fullyLitCharIds: [] } },
    },
    {
      from: 5,
      to: 6,
      type: "loop_light_delta_sum_gte",
      value: 6,
      passMetrics: { loop: { totalGained: 6, totalLost: 0, fullyLitCharIds: [] } },
      failMetrics: { loop: { totalGained: 2, totalLost: 3, fullyLitCharIds: [] } },
    },
    {
      from: 8,
      to: 9,
      type: "cross_gained_gt",
      value: 50,
      passMetrics: { crossReincarnation: { totalGained: 51, totalLost: 0, fullyLitCharIds: [] } },
      failMetrics: { crossReincarnation: { totalGained: 50, totalLost: 99, fullyLitCharIds: [] } },
    },
  ];

  function checkThresholdCases(win) {
    const CE = win.ConditionEvaluator;
    const catalog = win.LoopUnlockCatalog;
    const gate = win.LoopUnlockGate;
    const errors = [];

    THRESHOLD_CASES.forEach((tc) => {
      const transition = catalog.getTransition(tc.from, tc.to);
      if (!transition) {
        errors.push(tc.from + "->" + tc.to + ": missing transition");
        return;
      }
      if (tc.alwaysPass) {
        withCandorSnapshot(win, tc.passMetrics, function () {
          if (!gate.canEnterLoop(tc.to)) {
            errors.push("1->2 should always pass");
          }
          if (gate.resolveNextLoopIndex(1) !== 2) {
            errors.push("1->2 resolve should be 2");
          }
        });
        return;
      }
      const cond = transition.conditions[0];
      if (cond.type !== tc.type || Number(cond.params.value) !== tc.value) {
        errors.push(tc.from + "->" + tc.to + ": catalog mismatch");
      }
      const passCtx = ctxFromMetrics(metrics(tc.passMetrics));
      const failCtx = ctxFromMetrics(metrics(tc.failMetrics));
      if (!CE.evaluate(cond, passCtx)) {
        errors.push(tc.from + "->" + tc.to + ": should PASS at threshold");
      }
      if (CE.evaluate(cond, failCtx)) {
        errors.push(tc.from + "->" + tc.to + ": should FAIL below threshold");
      }
      withCandorSnapshot(win, tc.passMetrics, function () {
        if (!gate.canEnterLoop(tc.to)) {
          errors.push(tc.from + "->" + tc.to + ": canEnterLoop should allow");
        }
        if (gate.resolveNextLoopIndex(tc.from) !== tc.to) {
          errors.push(tc.from + "->" + tc.to + ": resolve should advance");
        }
      });
      withCandorSnapshot(win, tc.failMetrics, function () {
        if (gate.canEnterLoop(tc.to)) {
          errors.push(tc.from + "->" + tc.to + ": canEnterLoop should block");
        }
        var next = gate.resolveNextLoopIndex(tc.from);
        if (tc.from === 8 && tc.to === 9) {
          if (next !== 7) {
            errors.push("8->9 fail: resolve should branch to 7 when lost > gained");
          }
        } else if (next !== tc.from) {
          errors.push(tc.from + "->" + tc.to + ": resolve should stay");
        }
      });
    });

    if (errors.length) {
      fail("per-transition threshold logic", errors.join("\n"));
      return;
    }
    pass("per-transition threshold logic", "catalog transitions + gate");
  }

  function checkBranchRouter(win) {
    const router = win.LoopBranchRouter;
    const errors = [];
    const lostHeavy = ctxFromMetrics({ loop: { totalGained: 1, totalLost: 5, fullyLitCharIds: [] } });
    const gainedHeavy = ctxFromMetrics({ loop: { totalGained: 5, totalLost: 1, fullyLitCharIds: [] } });
    if (router.resolve(6, lostHeavy) !== 7) errors.push("6 lost>gained -> 7");
    if (router.resolve(6, gainedHeavy) !== 8) errors.push("6 lost<=gained -> 8");
    const canNine = ctxFromMetrics({
      crossReincarnation: { totalGained: 55, totalLost: 0, fullyLitCharIds: [] },
    });
    if (router.resolve(7, canNine) !== 9) errors.push("7 with cross gained -> 9");
    if (router.resolve(8, canNine) !== 9) errors.push("8 with cross gained -> 9");
    const noNine = ctxFromMetrics({
      crossReincarnation: { totalGained: 10, totalLost: 0, fullyLitCharIds: [] },
    });
    if (router.resolve(7, noNine) !== 8) errors.push("7 without gate -> 8");
    if (router.resolve(8, noNine) !== 7) errors.push("8 without gate -> 7");
    if (errors.length) {
      fail("branch router 6/7/8/9", errors.join("\n"));
      return;
    }
    pass("branch router 6/7/8/9", "dissolution + 8->9 cross gained");

    if (win.LoopState && win.LoopReleaseGate) {
      win.LoopState.setReleaseGateVerdict("dissolution_to_truth_9", {
        allowed: false,
        gate_id: "dissolution_to_truth_9",
        source: "mock",
      });
      if (router.resolve(8, canNine) !== 7) {
        errors.push("8 with denied AI verdict should alternate to 7");
      }
      win.LoopState.setReleaseGateVerdict("dissolution_to_truth_9", {
        allowed: true,
        gate_id: "dissolution_to_truth_9",
        source: "mock",
      });
      if (router.resolve(8, canNine) !== 9) {
        errors.push("8 with allowed AI verdict should enter 9");
      }
    }

    const loopState = win.LoopState;
    if (loopState) loopState.meta.readyForLoop10 = false;
    if (router.resolve(9, {}) !== 9) {
      errors.push("9 without readyForLoop10 should stay 9");
    }
    if (loopState) loopState.meta.readyForLoop10 = true;
    if (router.resolve(9, {}) !== 10) {
      errors.push("9 with readyForLoop10 should advance to 10");
    }
    if (router.resolve(10, {}) !== 10) {
      errors.push("10 should remain 10");
    }
    if (errors.length) {
      fail("branch router 9->10", errors.join("\n"));
      return;
    }
    pass("branch router 9->10", "readyForLoop10 gates 9->10");
  }

  function checkGateLoop6Branch(win) {
    const gate = win.LoopUnlockGate;
    let ok = false;
    withCandorSnapshot(
      win,
      { loop: { totalGained: 0, totalLost: 10, fullyLitCharIds: [] } },
      function () {
        ok = gate.resolveNextLoopIndex(6) === 7;
      }
    );
    if (!ok) {
      fail("gate branch from 6", "expected 7 when loop lost > gained");
      return;
    }
    pass("gate branch from 6", "resolveNextLoopIndex(6) -> 7");
  }

  function checkBypass(win, localStorage) {
    localStorage.clear();
    localStorage.setItem("npc_test_mode", "1");
    localStorage.setItem("npc_unlock_gate_bypass", "1");
    if (!win.LoopUnlockGate.isBypassEnabled()) {
      fail("test bypass flags", "isBypassEnabled() should be true");
      return;
    }
    if (win.LoopUnlockGate.resolveNextLoopIndex(1) !== 2) {
      fail("test bypass flags", "resolveNextLoopIndex(1) should be 2");
      return;
    }
    pass("test bypass flags", "bypass advances linearly");
  }

  function checkIndexHtmlWiring() {
    const html = fs.readFileSync(path.join(PROJECT_ROOT, "index.html"), "utf8");
    const required = [
      "condition-evaluator.js",
      "loop-unlock-catalog.js",
      "loop-branch-router.js",
      "loop-visit-tracker.js",
      "loop-unlock-gate.js",
      "candor-metrics.js",
    ];
    const idx = {};
    required.forEach((file) => {
      const m = html.match(new RegExp(file.replace(".", "\\.") + "[^\"']*"));
      idx[file] = m ? html.indexOf(m[0]) : -1;
    });
    const errors = [];
    required.forEach((file) => {
      if (idx[file] < 0) errors.push("missing script: " + file);
    });
    if (idx["loop-unlock-catalog.js"] > idx["loop-branch-router.js"]) {
      errors.push("catalog before branch-router");
    }
    if (idx["loop-branch-router.js"] > idx["loop-unlock-gate.js"]) {
      errors.push("branch-router before gate");
    }
    if (errors.length) {
      fail("index.html loop-unlock script order", errors.join("\n"));
      return;
    }
    pass("index.html loop-unlock script order", "evaluator -> catalog -> router -> visit -> gate");
  }

  function printResults() {
    console.log("NPC loop-unlock smoke tests");
    console.log("===========================");
    results.forEach((r) => {
      const mark = r.ok ? "[PASS]" : "[FAIL]";
      console.log(mark + " " + r.name);
      if (r.detail) {
        console.log(String(r.detail).split("\n").map((line) => "       " + line).join("\n"));
      }
    });
    console.log("===========================");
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
      checkIndexHtmlWiring();
      const win = loadModules();
      if (!checkModulesLoad(win)) {
        printResults();
        return;
      }
      checkCatalogShape(win);
      checkConditionTypesRegistered(win);
      checkThresholdCases(win);
      checkBranchRouter(win);
      checkGateLoop6Branch(win);
      checkBypass(win, win.localStorage);
    } catch (err) {
      fail("loop-unlock-smoke runner", err && err.stack ? err.stack : String(err));
    } finally {
      printResults();
    }
  }

  main();
})();
