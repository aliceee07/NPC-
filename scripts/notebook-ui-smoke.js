#!/usr/bin/env node

(function () {
  "use strict";

  const assert = require("node:assert/strict");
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

  /** 与 index.html 内联 renderNotebookBodyHtml 保持一致 */
  function renderNotebookBodyHtml(body) {
    if (!body || typeof body !== "string") return "";
    let esc = body
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;");
    esc = esc
      .replace(/&lt;del&gt;/g, "<del>")
      .replace(/&lt;\/del&gt;/g, "</del>")
      .replace(/&lt;br\s*\/?&gt;/g, "<br>");
    return esc;
  }

  function notebookBodyHasDelMarkup(html) {
    return /<del\b/i.test(String(html || ""));
  }

  function extractFunctionBody(source, fnName) {
    const startRe = new RegExp("function\\s+" + fnName + "\\s*\\(");
    const startMatch = startRe.exec(source);
    if (!startMatch) return null;
    const startIdx = startMatch.index;
    const braceStart = source.indexOf("{", startIdx);
    if (braceStart < 0) return null;
    let depth = 0;
    for (let i = braceStart; i < source.length; i += 1) {
      const ch = source[i];
      if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) return source.slice(startIdx, i + 1);
      }
    }
    return null;
  }

  function checkNotebookHeaderLabelStatic() {
    const loopJs = readText("loop.js");
    const indexHtml = readText("index.html");
    const errors = [];
    if (!loopJs.includes("function formatNotebookHeaderLabel")) {
      errors.push("loop.js missing formatNotebookHeaderLabel");
    }
    if (!loopJs.includes("function relabelNotebookHeaders")) {
      errors.push("loop.js missing relabelNotebookHeaders");
    }
    if (!indexHtml.includes("getNotebookHeaderLabel")) {
      errors.push("index.html should use LoopState.getNotebookHeaderLabel");
    }
    if (indexHtml.includes("entry.headerLabel")) {
      errors.push("index.html must not prefer stale entry.headerLabel for display");
    }
    if (errors.length) {
      fail("notebook header uses page ordinal", errors.join("; "));
      return;
    }
    pass("notebook header uses page ordinal", "display + inject relabel");
  }

  function checkFallbackVisitedStatic() {
    const ending = readText("ending.js");
    const fnBody = extractFunctionBody(ending, "appendCurrentLoopFallbackEntry");
    if (!fnBody) {
      fail("appendCurrentLoopFallbackEntry exists", "function not found");
      return;
    }
    const errors = [];
    if (fnBody.includes("markNotebookVisitComplete(loopIndex)")) {
      errors.push("must not mark visited on fallback append (breaks firstVisit tone before AI notebook)");
    }
    if (!fnBody.includes("appendNotebookEntry(entry)")) {
      errors.push("must still append fallback entry");
    }
    if (errors.length) {
      fail("fallback notebook does not pre-mark visited", errors.join("; "));
      return;
    }
    pass("fallback notebook does not pre-mark visited", "visit flag only after AI/mock success");
  }

  function checkPenAnimationStatic() {
    const html = readText("index.html");
    const errors = [];
    if (!html.includes("function notebookBodyHasDelMarkup")) {
      errors.push("missing notebookBodyHasDelMarkup");
    }
    if (!html.includes("notebookBodyHasDelMarkup(whitelistedHtml)")) {
      errors.push("runPenWriteAnimation should skip pages with <del>");
    }
    if (!html.includes("pageBodyEl.innerHTML = whitelistedHtml")) {
      errors.push("runPenWriteAnimation should restore whitelisted HTML after animation");
    }
    if (!html.includes("renderNotebookBodyHtml: renderNotebookBodyHtml")) {
      errors.push("NPCNotebookUi should export renderNotebookBodyHtml for tests");
    }
    if (errors.length) {
      fail("pen animation preserves <del> static", errors.join("; "));
      return;
    }
    pass("pen animation preserves <del> static", "skip <del> or restore whitelistedHtml");
  }

  function checkRenderNotebookBodyHtmlDel() {
    const raw = "我又<del>不想</del>走了<br>街角";
    const html = renderNotebookBodyHtml(raw);
    const errors = [];
    if (!html.includes("<del>")) errors.push("missing <del> tag");
    if (!html.includes("</del>")) errors.push("missing </del> tag");
    if (html.includes("&lt;del&gt;")) errors.push("del should not stay escaped");
    if (!html.includes("<br>")) errors.push("missing <br>");
    if (html.includes("<script")) errors.push("unexpected tag leakage");
    const xss = renderNotebookBodyHtml("<img onerror=1><del>ok</del>");
    if (xss.includes("<img")) errors.push("non-whitelist tags must be escaped");
    if (!xss.includes("<del>")) errors.push("del inside unsafe input should remain whitelisted");
    if (errors.length) {
      fail("renderNotebookBodyHtml keeps <del>", errors.join("; "));
      return;
    }
    pass("renderNotebookBodyHtml keeps <del>", "whitelist del/br only");
  }

  function loadVisitTrackerVm() {
    const loopState = {
      meta: { visitedLoopFlags: {} },
      notebook: [],
      getLoopIndex() {
        return 8;
      },
      getNotebookEntries() {
        return loopState.notebook.slice();
      },
      appendNotebookEntry(entry) {
        loopState.notebook.push(entry);
      },
      markLoopVisited(loopIndex) {
        const idx = Math.floor(Number(loopIndex));
        if (!Number.isFinite(idx) || idx < 1) return;
        loopState.meta.visitedLoopFlags[String(idx)] = true;
      },
      getVisitedLoopFlags() {
        return Object.assign({}, loopState.meta.visitedLoopFlags);
      },
    };

    const windowObject = {
      console,
      LoopState: loopState,
      LoopVisitTracker: null,
    };
    windowObject.window = windowObject;
    const context = vm.createContext(windowObject);
    vm.runInContext(readText("loop-visit-tracker.js"), context, { filename: "loop-visit-tracker.js" });
    return { win: windowObject, loopState };
  }

  /** VM：模拟 ending fallback append 契约（与 appendCurrentLoopFallbackEntry 同序） */
  function simulateFallbackAppend(loopState, tracker, loopIndex) {
    const existing = loopState.getNotebookEntries();
    if (existing.some(function (e) {
      return e && e.loopIndex === loopIndex;
    })) {
      return "existing";
    }
    loopState.appendNotebookEntry({ loopIndex, body: "", source: "fallback" });
    return "appended";
  }

  function checkFallbackVisitedVm() {
    const { win, loopState } = loadVisitTrackerVm();
    const tracker = win.LoopVisitTracker;
    if (!tracker || typeof tracker.isFirstVisit !== "function") {
      fail("fallback visited VM", "LoopVisitTracker not loaded");
      return;
    }
    const loopIndex = 8;
    if (!tracker.isFirstVisit(loopIndex)) {
      fail("fallback visited VM", "precondition: loop 8 should be first visit");
      return;
    }
    const first = simulateFallbackAppend(loopState, tracker, loopIndex);
    if (first !== "appended") {
      fail("fallback visited VM", "expected first append, got " + first);
      return;
    }
    if (!tracker.isFirstVisit(loopIndex)) {
      fail("fallback visited VM", "fallback append must not mark visited before AI notebook");
      return;
    }
    const second = simulateFallbackAppend(loopState, tracker, loopIndex);
    if (second !== "existing") {
      fail("fallback visited VM", "expected existing entry path, got " + second);
      return;
    }
    if (!tracker.isFirstVisit(loopIndex)) {
      fail("fallback visited VM", "idempotent early-return must not mark visited");
      return;
    }
    if (loopState.notebook.length !== 1) {
      fail("fallback visited VM", "should not duplicate notebook entries");
      return;
    }
    pass("fallback visited VM", "fallback append keeps firstVisit until AI success");
  }

  function buildPenAnimationVmScript(html) {
    const hasDelFn = extractFunctionBody(html, "notebookBodyHasDelMarkup");
    const penFn = extractFunctionBody(html, "runPenWriteAnimation");
    if (!hasDelFn || !penFn) return null;
    return hasDelFn + ";\n" + penFn + ";\n";
  }

  function checkPenAnimationVm() {
    const html = readText("index.html");
    const vmScript = buildPenAnimationVmScript(html);
    if (!vmScript) {
      fail("pen animation VM", "notebookBodyHasDelMarkup / runPenWriteAnimation not found");
      return;
    }
    const whitelisted = renderNotebookBodyHtml("第二周目<del>划掉</del>的字");
    if (!notebookBodyHasDelMarkup(whitelisted)) {
      fail("pen animation VM", "fixture should contain <del> in whitelisted html");
      return;
    }
    if (!notebookBodyHasDelMarkup(whitelisted)) {
      fail("pen animation VM", "hasDel detection failed");
      return;
    }
    const plain = renderNotebookBodyHtml("第二周目笔记本正文");
    const pageBodyEl = {
      innerHTML: plain,
      innerText: "第二周目笔记本正文",
      textContent: "第二周目笔记本正文",
      style: {},
      appendChild() {},
    };
    const created = [];
    const documentStub = {
      getElementById(id) {
        return id === "notebook-page-body" ? pageBodyEl : null;
      },
      createElement() {
        const el = {
          className: "",
          classList: { add() {} },
          style: {},
          textContent: "",
          appendChild() {},
          parentNode: pageBodyEl,
        };
        created.push(el);
        return el;
      },
    };
    function drainTimeouts(queue) {
      while (queue.length > 0) {
        const fn = queue.shift();
        if (typeof fn === "function") fn();
      }
    }
    const timeoutQueue = [];
    const sandbox = {
      document: documentStub,
      setTimeout(fn) {
        if (typeof fn === "function") timeoutQueue.push(fn);
        return 0;
      },
      setInterval(fn) {
        let guard = 0;
        while (guard < 500) {
          fn();
          guard += 1;
          if (pageBodyEl.innerHTML === plain) break;
        }
        return 0;
      },
      clearInterval() {},
      Array,
    };
    try {
      vm.runInContext(
        vmScript + "runPenWriteAnimation();",
        vm.createContext(sandbox),
        { filename: "runPenWriteAnimation-vm.js" }
      );
      drainTimeouts(timeoutQueue);
    } catch (err) {
      fail("pen animation VM", err && err.message ? err.message : String(err));
      return;
    }
    if (pageBodyEl.innerHTML !== plain) {
      fail("pen animation VM", "plain page should restore whitelisted HTML, got: " + pageBodyEl.innerHTML);
      return;
    }

    const delPage = {
      innerHTML: whitelisted,
      innerText: "第二周目划掉的字",
      textContent: "第二周目划掉的字",
      style: {},
      appendChild() {},
    };
    const delDoc = {
      getElementById() {
        return delPage;
      },
      createElement() {
        return { className: "", classList: { add() {} }, style: {}, appendChild() {} };
      },
    };
    const delTimeoutQueue = [];
    const delSandbox = {
      document: delDoc,
      setTimeout(fn) {
        if (typeof fn === "function") delTimeoutQueue.push(fn);
        return 0;
      },
      setInterval: sandbox.setInterval,
      clearInterval: sandbox.clearInterval,
      Array,
    };
    const delHtmlBefore = delPage.innerHTML;
    try {
      vm.runInContext(
        vmScript + "runPenWriteAnimation();",
        vm.createContext(delSandbox),
        { filename: "runPenWriteAnimation-del-vm.js" }
      );
      drainTimeouts(delTimeoutQueue);
    } catch (err) {
      fail("pen animation skips <del> VM", err && err.message ? err.message : String(err));
      return;
    }
    if (delPage.innerHTML !== delHtmlBefore) {
      fail("pen animation skips <del> VM", "innerHTML changed when <del> present");
      return;
    }
    pass("pen animation VM", "plain restores HTML; <del> page skipped");
  }

  function printResults() {
    console.log("NPC notebook-ui smoke tests");
    console.log("============================");
    results.forEach((r) => {
      const mark = r.ok ? "[PASS]" : "[FAIL]";
      console.log(mark + " " + r.name);
      if (r.detail) {
        console.log(String(r.detail).split("\n").map((line) => "       " + line).join("\n"));
      }
    });
    console.log("============================");
    const failed = results.filter((r) => !r.ok);
    if (failed.length > 0) {
      console.error("FAILED: " + failed.length + " check(s) failed.");
      process.exitCode = 1;
    } else {
      console.log("PASS: " + results.length + " check(s) passed.");
    }
  }

  async function checkNotebookGroundingVm() {
    const entries = [
      { loopIndex: 1, body: "她让我叫她Gemini。回去的时候街上还很热。" },
      { loopIndex: 1, body: "" },
    ];
    const requests = [];
    const acceptedBody = "我还记得那个守店的人。回到街口时，外面还是那么热。";
    const window = {
      DialogueState: {
        callGemini(request) {
          requests.push(request);
          const body = requests.length === 1 ? "那个守店的人还让我叫她Gemini。" : acceptedBody;
          return Promise.resolve({ body });
        },
      },
      LoopState: {
        getLoopIndex: () => 1,
        getLastLoopSummary: () => "她说起守店的寂寞；接受主角给予的名字Gemini。街上很热。",
        getNotebookEntries: () => entries,
        replaceLastNotebookEntry: (entry) => { entries[1] = entry; },
      },
    };
    const context = vm.createContext({
      window, console,
      document: { readyState: "loading", addEventListener() {} },
      localStorage: { getItem: () => null },
    });
    for (const name of ["notebook-config.js", "ending.js"]) {
      vm.runInContext(readText(name), context, { filename: name });
    }
    const retry = window.EndingState.retryCurrentLoopNotebookGeneration;
    const bad = await retry();
    assert.equal(bad.error, "invalid_body");
    assert.equal(entries[1].source, "fallback");
    const input = requests[0].messages[0].content;
    assert.match(input, /她说起守店的寂寞/);
    assert.match(input, /回去的时候街上还很热/);
    assert.doesNotMatch(input, /Gemini|给予的名字/);
    assert.match(requests[0].systemPrompt, /说话人、主动方和事件顺序/);
    assert.match(requests[0].systemPrompt, /别在两场对话之间另外补一次重来/);
    const good = await retry();
    assert.equal(good.body, acceptedBody);
    assert.equal(entries[1].source, "ai");
    pass("notebook grounding on retry", "old context is filtered, model-name leak is rejected, valid diary is saved");
  }

  async function main() {
    try {
      checkNotebookHeaderLabelStatic();
      checkFallbackVisitedStatic();
      checkFallbackVisitedVm();
      checkPenAnimationStatic();
      checkRenderNotebookBodyHtmlDel();
      checkPenAnimationVm();
      await checkNotebookGroundingVm();
    } catch (err) {
      fail("notebook-ui-smoke runner", err && err.stack ? err.stack : String(err));
    } finally {
      printResults();
    }
  }

  main();
})();
