(function () {
  const DialogueState = window.DialogueState;

  const endingState = {
    triggered: false,
    stage1Results: {},
    stage2Results: {},
    stage3Results: {},
    dialogueSnapshot: null,
    loopSummary: null,       // 轮回记忆整理（原 summary；写入 archive.summary 与日记 prompt，不在尾声页展示）
  };

  let endingAbortController = null;
  let endingPostStagePromise = null;
  let loopTransitionStarted = false;
  let finalArchiveSavePromise = null;
  let playAgainStarted = false;
  let endingRunMode = "normal";

  const NOTEBOOK_WAIT_TIMEOUT_MS = 90000;
  const FINAL_ARCHIVE_BACKUP_KEY = "npc_final_archive_backup_v1";
  const LOOP_TRANSITION_HINTS = [
    "记忆正在沉淀……",
    "街道在褪色……",
    "又一次轮回即将开始……",
    "笔记本上的字迹渐渐清晰……",
  ];
  /* 可配置：哪些周目的 stage3 使用「被害者反击成功」事件输入并展示 NPC 反馈（周目10无反馈）。 */
  const COUNTERATTACK_FEEDBACK_LOOPS = Object.freeze(new Set([9]));

  function isAbortError(err) {
    return !!err && (err.name === "AbortError" || err.code === 20);
  }

  function createEndingController() {
    if (endingAbortController) {
      endingAbortController.abort();
    }
    endingAbortController = new AbortController();
    return endingAbortController;
  }

  function abortEndingRequests(reason) {
    if (!endingAbortController) return;
    console.log(`[abort] ending requests cancelled by ${reason || "unknown"}`);
    endingAbortController.abort();
    endingAbortController = null;
  }

  function isNpcTestMode() {
    try {
      return localStorage.getItem("npc_test_mode") === "1";
    } catch (_) {
      return false;
    }
  }

  function getEndingApiProvider() {
    const el = document.getElementById("api-provider-select");
    return (el ? el.value : "") || window.AI_PROVIDER || "gemini";
  }

  function hasRealApiKeyForEnding() {
    const el = document.getElementById("api-key-input");
    const inputVal = el ? el.value.trim() : "";
    if (inputVal) return true;
    return getEndingApiProvider() === "siliconflow"
      ? !!(window.SILICONFLOW_PRESET_KEY || "")
      : !!(window.GEMINI_PRESET_KEY || "");
  }

  /** 真实 API 路线：需等日记生成完成再允许进入下一轮，避免 abort 后只剩 fallback。 */
  function shouldGateNextLoopOnNotebook() {
    return !isNpcTestMode() && hasRealApiKeyForEnding();
  }

  /** 测试模式：终局日记直接使用 loop-script 占位文案，不走真实 API。 */
  function shouldUseDefaultNotebookText() {
    return isNpcTestMode();
  }

  /** 进入下一轮前须等待当前周目日记就绪（含测试模式默认文案路径）。 */
  function shouldWaitForNotebookBeforeNextLoop() {
    return shouldGateNextLoopOnNotebook() || shouldUseDefaultNotebookText();
  }

  function getDefaultNotebookBodyForLoop(loopIndex) {
    const idx = Number(loopIndex);
    if (!Number.isFinite(idx)) return "";
    try {
      if (window.LoopScript && typeof window.LoopScript.getTestNotebookBody === "function") {
        const body = window.LoopScript.getTestNotebookBody(idx);
        if (typeof body === "string" && body.trim().length > 0) return body;
      }
    } catch (_) { /* ignore */ }
    return "[测试占位] 第 " + idx + " 周目日记。";
  }

  function applyDefaultNotebookEntry(loopIndex, tone, errorCode) {
    if (!window.LoopState || typeof window.LoopState.replaceLastNotebookEntry !== "function") {
      return false;
    }
    const body = getDefaultNotebookBodyForLoop(loopIndex);
    if (!body || body.trim().length === 0) return false;
    window.LoopState.replaceLastNotebookEntry({
      loopIndex,
      headerLabel: tone.headerLabel || buildNotebookHeaderLabel(loopIndex),
      body,
      tonePreset: tone,
      generatedAt: new Date().toISOString(),
      source: "mock",
      error: typeof errorCode === "string" ? errorCode : null,
    });
    markNotebookVisitComplete(loopIndex);
    return true;
  }

  function isCurrentLoopNotebookReady() {
    if (!window.LoopState || typeof window.LoopState.getNotebookEntries !== "function") {
      return true;
    }
    let entries = [];
    try {
      entries = window.LoopState.getNotebookEntries();
    } catch (_) {
      return true;
    }
    const last = entries[entries.length - 1];
    if (!last) return true;
    const loopIndex = (typeof window.LoopState.getLoopIndex === "function")
      ? window.LoopState.getLoopIndex()
      : 1;
    if (last.loopIndex !== loopIndex) return true;
    if (last.source === "ai" || last.source === "mock") return true;
    if (typeof last.body === "string" && last.body.trim().length > 0) return true;
    return false;
  }

  /* ═══════════════════════════════════════════════════════════
     QUEUE  —  2 entries, one per screen:
       0: 终局一幕（三段固定叙述 + NPC 反应 slots，API 返回后原地填充）
       1: epilogue
     All entries are pushed immediately so the user can page
     forward even before API results arrive; slots update in-place.
  ═══════════════════════════════════════════════════════════ */

  const queue  = [];
  let   cursor = -1;

  function enqueue(data) { queue.push({ data }); }

  function setProgress(f) {
    const el = document.getElementById("eo-progress-fill");
    if (el) el.style.width = Math.max(0, Math.min(1, f) * 100) + "%";
  }

  /* ─── Advance (click or timer) ─────────────────────────────── */

  function advance() {
    const current = queue[cursor];
    if (current && current.data.type === "phase" && current.data.showNpcSlots === false) {
      /* 纯叙述阶段，无需等待 NPC */
    } else if (current && current.data.slots && current.data.slots.length > 0) {
      const slots = current.data.slots;
      const readyCount = slots.filter((s) => s.ready).length;
      const allReady = slots.every((s) => s.ready);
      if (!allReady) {
        setHint(`正在等待回复…（已完成 ${readyCount}/3）`);
        setProgress(readyCount / 3);
        return;
      }
    }
    const next = cursor + 1;
    if (next >= queue.length) return;
    cursor = next;
    renderEntry(queue[next].data);
  }

  /* ═══════════════════════════════════════════════════════════
     REACTIVE SLOTS  —  characters within a phase
  ═══════════════════════════════════════════════════════════ */

  function makeSlot(c, action, line, ready) {
    return {
      charId: c.id, name: c.name || c.id,
      color: getColor(c),
      ready: !!ready,
      action: action || null,
      line:   line   || null,
      domEl:  null,
    };
  }

  /* Called when an API result arrives; updates slot DOM in-place */
  function fillSlot(slot, action, line) {
    slot.ready  = true;
    slot.action = action;
    slot.line   = line;
    if (!slot.domEl) {
      refreshEndingFooter();
      return;
    }

    const actionEl = slot.domEl.querySelector(".eo-slot-action");
    const lineEl   = slot.domEl.querySelector(".eo-slot-line");

    if (actionEl) {
      actionEl.style.opacity = "0";
      setTimeout(() => {
        actionEl.textContent = action || "";
        actionEl.style.opacity = "1";
        actionEl.classList.remove("eo-loading-shimmer");
      }, 200);
    }
    if (lineEl) {
      setTimeout(() => {
        lineEl.textContent = line ? `「${line}」` : "";
      }, 220);
    }
    slot.domEl.classList.replace("eo-slot-loading", "eo-slot-filled");
    refreshEndingFooter();
  }

  /* ═══════════════════════════════════════════════════════════
     OVERLAY  &  RENDERING
  ═══════════════════════════════════════════════════════════ */

  function createOverlay() {
    const ov = document.createElement("div");
    ov.id = "ending-overlay";
    ov.innerHTML = `
      <div class="eo-body">
        <div class="eo-slot" id="eo-slot"></div>
      </div>
      <footer class="eo-footer">
        <div class="eo-progress-track">
          <div class="eo-progress-fill" id="eo-progress-fill"></div>
        </div>
        <div class="eo-hint" id="eo-hint">点击任意位置继续</div>
      </footer>`;

    document.body.appendChild(ov);

    ov.addEventListener("click", (e) => {
      if (e.target.closest(".eo-actions")) return;
      if (e.target.closest(".eo-btn-retry")) return;
      if (e.target.closest("#eo-loop-transition")) return;
      const cur = queue[cursor];
      if (cur && cur.data.type === "epilogue") {
        if (shouldOfferNextLoopAfterEpilogue() && !loopTransitionStarted) {
          beginNextLoopTransition();
        }
        return;
      }
      advance();
    });

    requestAnimationFrame(() => ov.classList.add("eo-visible"));
    return ov;
  }

  function setHint(text) {
    const el = document.getElementById("eo-hint");
    if (el) el.textContent = text;
  }

  function refreshEndingFooter() {
    const cur = queue[cursor];
    if (!cur || cur.data.type !== "phase") {
      return;
    }
    if (cur.data.showNpcSlots === false) {
      setHint("点击任意位置继续 →");
      setProgress(1);
      return;
    }
    const slots = cur.data.slots;
    if (!slots || slots.length === 0) {
      setHint("点击任意位置继续 →");
      setProgress(1);
      return;
    }
    const readyCount = slots.filter((s) => s.ready).length;
    const allReady = slots.every((s) => s.ready);
    if (!allReady) {
      setHint(`正在等待回复…（已完成 ${readyCount}/3）`);
      setProgress(readyCount / 3);
    } else {
      setHint("点击任意位置继续 →");
      setProgress(1);
    }
  }

  /* Swap content with fade */
  function renderEntry(data) {
    const slotEl = document.getElementById("eo-slot");
    if (!slotEl) return;

    slotEl.classList.add("eo-out");
    setTimeout(() => {
      slotEl.innerHTML = "";
      const child = data.type === "phase"    ? buildPhaseEl(data)
                  : data.type === "epilogue" ? buildEpilogueEl(data)
                  : null;
      if (child) slotEl.appendChild(child);
      slotEl.classList.remove("eo-out");
      slotEl.classList.add("eo-in");
      setTimeout(() => slotEl.classList.remove("eo-in"), 500);
      if (data.type === "phase") {
        refreshEndingFooter();
      } else {
        if (shouldShowFinalLoopEndingActions()) {
          setHint("选择下方操作，或翻阅笔记本");
        } else {
          setHint("点击任意位置继续");
        }
        setProgress(0);
      }
    }, 220);

  }

  /* ─── Phase screen ─────────────────────────────────────────── */

  function buildPhaseEl(data) {
    const wrap = document.createElement("div");
    wrap.className = "eo-phase";

    const hdr = document.createElement("div");
    hdr.className = "eo-phase-header";
    if (data.label) {
      const num = document.createElement("div");
      num.className = "eo-phase-num";
      num.textContent = data.label;
      hdr.appendChild(num);
    }
    const descs = Array.isArray(data.descs)
      ? data.descs.filter((t) => typeof t === "string" && t.trim())
      : (data.desc ? [data.desc] : []);
    if (descs.length > 0) {
      const descWrap = document.createElement("div");
      descWrap.className = "eo-phase-descs";
      descs.forEach((text) => {
        const p = document.createElement("div");
        p.className = "eo-phase-desc";
        p.textContent = text;
        descWrap.appendChild(p);
      });
      hdr.appendChild(descWrap);
    }
    wrap.appendChild(hdr);

    if (data.showNpcSlots !== false) {
      const slots = data.slots || [];
      if (slots.length > 0) {
        const slotsWrap = document.createElement("div");
        slotsWrap.className = "eo-char-slots";
        slots.forEach((slot) => {
          const el = buildSlotEl(slot);
          slot.domEl = el;
          slotsWrap.appendChild(el);
        });
        wrap.appendChild(slotsWrap);
      }
    }

    return wrap;
  }

  function buildSlotEl(slot) {
    const el = document.createElement("div");
    el.className = "eo-char-slot " + (slot.ready ? "eo-slot-filled" : "eo-slot-loading");

    const dot = document.createElement("div");
    dot.className = "eo-slot-dot";
    dot.style.backgroundColor = slot.color;

    const body = document.createElement("div");
    body.className = "eo-slot-body";

    const name = document.createElement("div");
    name.className = "eo-slot-name";
    name.textContent = slot.name;

    const action = document.createElement("div");
    action.className = "eo-slot-action" + (slot.ready ? "" : " eo-loading-shimmer");
    action.style.transition = "opacity 200ms ease";
    action.textContent = slot.ready ? (slot.action || "") : "";

    const line = document.createElement("div");
    line.className = "eo-slot-line";
    line.textContent = (slot.ready && slot.line) ? `「${slot.line}」` : "";

    body.appendChild(name);
    body.appendChild(action);
    body.appendChild(line);
    el.appendChild(dot);
    el.appendChild(body);
    return el;
  }

  /* ─── Epilogue screen ──────────────────────────────────────── */

  function getNextLoopHint() {
    if (endingRunMode === "loop10_cycle") return "点击屏幕，回到第 10 周目继续送别";
    const current = getCurrentLoopIndex();
    if (current > 6 && !window.Investigation?.resolveAdvance(current)) {
      return "点击屏幕，进入下一轮轮回";
    }
    const target = resolveResumeLoopIndex();
    return target === current
      ? "点击屏幕，回到第 " + current + " 周目继续调查"
      : "点击屏幕，进入第 " + target + " 周目";
  }

  function buildEpilogueEl(data) {
    const wrap = document.createElement("div");
    wrap.className = "eo-epilogue-screen";

    const title = document.createElement("div");
    title.className = "eo-epilogue-title";
    title.textContent = data.label;
    wrap.appendChild(title);

    const onFinalLoop = shouldShowFinalLoopEndingActions();
    if (onFinalLoop) {
      const leaveHint = document.createElement("p");
      leaveHint.className = "eo-final-leave-hint";
      leaveHint.textContent = "似乎留下了什么。";
      wrap.appendChild(leaveHint);
    } else {
      const nextHint = document.createElement("p");
      nextHint.className = "eo-next-loop-hint";
      nextHint.textContent = getNextLoopHint();
      wrap.appendChild(nextHint);
    }

    const investigation = window.Investigation?.getCase();
    if (investigation && !onFinalLoop) {
      const note = document.createElement("p");
      note.className = "eo-next-loop-hint";
      const left = investigation.missingWitnesses.length + investigation.missingSite.length;
      note.textContent = investigation.complete
        ? "线索已经拼齐，可以带着结论继续。"
        : "本周目还有 " + left + " 项待核对。已找到的线索会跟你回去。";
      wrap.appendChild(note);
    }

    const actions = document.createElement("div");
    actions.className = "eo-actions";

    const gateNotebook = onFinalLoop ? true : shouldGateNextLoopOnNotebook();
    let notebookStatus = null;

    if (onFinalLoop) {
      const openNotebookBtn = document.createElement("button");
      openNotebookBtn.className = "eo-btn";
      openNotebookBtn.id = "eo-open-notebook-btn";
      openNotebookBtn.textContent = "打开笔记本";
      openNotebookBtn.addEventListener("click", () => {
        if (gateNotebook && !isCurrentLoopNotebookReady()) {
          if (notebookStatus) {
            notebookStatus.textContent = "日记仍在记录中，请稍候片刻再打开。";
          }
          return;
        }
        openNotebookFromEnding();
      });

      const playAgainBtn = document.createElement("button");
      playAgainBtn.className = "eo-btn eo-btn-secondary";
      playAgainBtn.textContent = "再玩一次";
      playAgainBtn.addEventListener("click", () => {
        void doPlayAgain(playAgainBtn, notebookStatus);
      });

      if (gateNotebook) {
        notebookStatus = document.createElement("p");
        notebookStatus.className = "eo-notebook-status";
        notebookStatus.id = "eo-notebook-status";

        var hourglassElFinal = document.createElement("span");
        hourglassElFinal.className = "eo-hourglass-anim";
        hourglassElFinal.setAttribute("aria-hidden", "true");
        hourglassElFinal.textContent = "⏳";
        notebookStatus.appendChild(hourglassElFinal);

        var statusTextFinal = document.createElement("span");
        statusTextFinal.className = "eo-notebook-status-text";
        statusTextFinal.textContent = "写存档中请不要离开……";
        notebookStatus.appendChild(statusTextFinal);

        actions.appendChild(notebookStatus);
        openNotebookBtn.disabled = true;
        playAgainBtn.disabled = true;
        void waitForFinalArchiveThenEnable(openNotebookBtn, playAgainBtn, notebookStatus, {
          ready: "存档完成，笔记本已记下全部轮回，点击「打开」翻阅。",
          partial: "日记仍有些模糊",
          retryCallGemini: DialogueState && DialogueState.callGemini,
        });
      }

      actions.appendChild(openNotebookBtn);
      actions.appendChild(playAgainBtn);
      wrap.appendChild(actions);
    }

    return wrap;
  }

  function showLoopTransitionOverlay() {
    const ov = document.getElementById("ending-overlay");
    if (!ov || document.getElementById("eo-loop-transition")) return;

    const layer = document.createElement("div");
    layer.id = "eo-loop-transition";
    layer.className = "eo-loop-transition";
    if (getCurrentLoopIndex() === 1) {
      layer.classList.add("eo-loop-transition--loop1-handoff");
    }
    layer.setAttribute("role", "status");
    layer.setAttribute("aria-live", "polite");

    const glow = document.createElement("div");
    glow.className = "eo-loop-transition-glow";
    layer.appendChild(glow);

    const ring = document.createElement("div");
    ring.className = "eo-loop-transition-ring";
    layer.appendChild(ring);

    const hourglass = document.createElement("div");
    hourglass.className = "eo-loop-transition-hourglass eo-hourglass-anim";
    hourglass.setAttribute("aria-hidden", "true");
    hourglass.textContent = "⏳";
    layer.appendChild(hourglass);

    const status = document.createElement("p");
    status.className = "eo-loop-transition-status";
    status.id = "eo-loop-transition-status";
    status.textContent = "写存档中请不要离开……";
    layer.appendChild(status);

    const hint = document.createElement("p");
    hint.className = "eo-loop-transition-hint";
    hint.id = "eo-loop-transition-hint";
    hint.textContent = LOOP_TRANSITION_HINTS[0];
    layer.appendChild(hint);

    ov.appendChild(layer);
    requestAnimationFrame(() => layer.classList.add("eo-loop-transition-visible"));

    let hintIdx = 0;
    const hintTimer = setInterval(() => {
      if (!document.getElementById("eo-loop-transition-hint")) {
        clearInterval(hintTimer);
        return;
      }
      hintIdx = (hintIdx + 1) % LOOP_TRANSITION_HINTS.length;
      hint.textContent = LOOP_TRANSITION_HINTS[hintIdx];
    }, 2400);

    layer._hintTimer = hintTimer;
  }

  function setLoopTransitionStatus(text) {
    const el = document.getElementById("eo-loop-transition-status");
    if (el) el.textContent = text;
  }

  function beginNextLoopTransition() {
    if (loopTransitionStarted) return;
    loopTransitionStarted = true;

    const ov = document.getElementById("ending-overlay");
    if (ov) ov.classList.add("eo-loop-transition-active");

    const actions = document.querySelector("#ending-overlay .eo-actions");
    if (actions) actions.style.visibility = "hidden";

    setHint("");
    const progressFill = document.getElementById("eo-progress-fill");
    if (progressFill) progressFill.style.width = "0%";

    showLoopTransitionOverlay();
    void waitForNotebookThenStartNextLoop();
  }

  async function waitForNotebookThenStartNextLoop() {
    const gate = shouldWaitForNotebookBeforeNextLoop();
    if (!gate) {
      setLoopTransitionStatus(
        endingRunMode === "loop10_cycle" ? "再次踏上这条街……" : "轮回即将开启……"
      );
      await sleep(480);
      if (endingRunMode === "loop10_cycle") {
        await doRestartLoop10Cycle();
      } else {
        doStartNextLoop();
      }
      return;
    }

    setLoopTransitionStatus(
      shouldUseDefaultNotebookText()
        ? "正在记下本轮记忆……"
        : "写存档中请不要离开……"
    );
    const deadline = Date.now() + NOTEBOOK_WAIT_TIMEOUT_MS;
    try {
      if (endingPostStagePromise) {
        await Promise.race([
          endingPostStagePromise,
          sleep(NOTEBOOK_WAIT_TIMEOUT_MS),
        ]);
      }
      while (!isCurrentLoopNotebookReady() && Date.now() < deadline) {
        await sleep(300);
      }
    } catch (_) { /* ignore */ }

    const ready = isCurrentLoopNotebookReady();
    const cycleRestart = endingRunMode === "loop10_cycle";
    setLoopTransitionStatus(
      cycleRestart
        ? (ready ? "记忆已记下，再次踏上这条街……" : "记忆有些模糊，仍回到这条街……")
        : (ready ? "记忆已记下，轮回开启……" : "记忆有些模糊，仍踏入下一轮……")
    );
    await sleep(ready ? 720 : 520);
    if (cycleRestart) {
      await doRestartLoop10Cycle();
    } else {
      doStartNextLoop();
    }
  }

  function showHourglassInStatus(el, textContent) {
    el.innerHTML = "";
    var hg = document.createElement("span");
    hg.className = "eo-hourglass-anim";
    hg.setAttribute("aria-hidden", "true");
    hg.textContent = "⏳";
    el.appendChild(hg);
    var tx = document.createElement("span");
    tx.className = "eo-notebook-status-text";
    tx.textContent = textContent || "写存档中请不要离开……";
    el.appendChild(tx);
  }

  function showPartialWithRetry(btn, statusEl, msgs) {
    statusEl.innerHTML = "";
    var partialMsg = document.createElement("span");
    partialMsg.textContent = (msgs.partial || "日记仍有些模糊") + "，网络不好，可点击重新尝试";
    statusEl.appendChild(partialMsg);
    var retryBtn = document.createElement("button");
    retryBtn.className = "eo-btn eo-btn-retry";
    retryBtn.textContent = "重新尝试";
    statusEl.appendChild(retryBtn);
    retryBtn.addEventListener("click", async function () {
      retryBtn.disabled = true;
      btn.disabled = true;
      showHourglassInStatus(statusEl, "写存档中请不要离开……");
      try {
        const callGemini = msgs.retryCallGemini;
        if (typeof callGemini !== "function") throw new Error("no callGemini");
        const loopIndex = (window.LoopState && typeof window.LoopState.getLoopIndex === "function")
          ? window.LoopState.getLoopIndex() : 1;
        const tone = resolveNotebookTonePreset(loopIndex);
        if (!tone) throw new Error("no tone preset");
        const allEntries = (window.LoopState && typeof window.LoopState.getNotebookEntries === "function")
          ? window.LoopState.getNotebookEntries() : [];
        const previousNotebook = allEntries.slice(0, Math.max(0, allEntries.length - 1));
        const loopMemory = endingState.loopSummary || "（本轮记忆整理未完成或为空）";
        const result = await runNotebookGeneration({
          loopIndex,
          tonePreset: tone,
          loopMemory,
          previousNotebook,
          callGemini,
          signal: endingAbortController ? endingAbortController.signal : undefined,
          retryAttempt: 1,
        });
        if (result && result.body) {
          if (window.LoopState && typeof window.LoopState.replaceLastNotebookEntry === "function") {
            window.LoopState.replaceLastNotebookEntry({
              loopIndex,
              headerLabel: tone.headerLabel,
              body: result.body,
              tonePreset: tone,
              generatedAt: new Date().toISOString(),
              source: "ai",
              error: null,
            });
          }
          statusEl.innerHTML = "";
          statusEl.textContent = msgs.ready || "存档完成，可以继续。";
          if (typeof msgs.onReady === "function") {
            await msgs.onReady();
          }
        } else {
          showPartialWithRetry(btn, statusEl, msgs);
        }
      } catch (err) {
        if (!isAbortError(err)) console.error("[ending.js] retry notebook failed", err);
        showPartialWithRetry(btn, statusEl, msgs);
      }
      btn.disabled = false;
      btn.title = "";
    });
  }

  async function waitForNotebookThenEnable(btn, statusEl, messages) {
    if (!btn || !statusEl) return;
    const msgs = messages || {};
    const deadline = Date.now() + NOTEBOOK_WAIT_TIMEOUT_MS;
    try {
      if (endingPostStagePromise) {
        await Promise.race([
          endingPostStagePromise,
          sleep(NOTEBOOK_WAIT_TIMEOUT_MS),
        ]);
      }
      while (!isCurrentLoopNotebookReady() && Date.now() < deadline) {
        await sleep(300);
      }
    } catch (_) { /* ignore */ }

    const ready = isCurrentLoopNotebookReady();
    /* 清空 status 内容（含沙漏动画） */
    statusEl.innerHTML = "";

    if (ready) {
      statusEl.textContent = msgs.ready || "本轮日记已记下，可以开启下一轮。";
    } else {
      /* 部分失败：显示"日记仍有些模糊"+ 重试提示 + 重试按钮 */
      showPartialWithRetry(btn, statusEl, msgs);
    }
    btn.disabled = false;
    btn.title = "";
  }

  async function waitForFinalNotebookThenEnable(btn, statusEl, messages) {
    if (!btn || !statusEl) return false;
    const msgs = messages || {};
    try {
      if (endingPostStagePromise) {
        await endingPostStagePromise;
      }
    } catch (err) {
      console.error("[ending.js] final notebook post-stage failed:", err);
      statusEl.innerHTML = "";
      statusEl.textContent = "最后一页日记还没有写完，请先不要重开。";
      return false;
    }

    statusEl.innerHTML = "";
    if (isCurrentLoopNotebookReady()) {
      statusEl.textContent = msgs.ready || "最终日记已写完。";
      btn.disabled = false;
      btn.title = "";
      return true;
    }

    showPartialWithRetry(btn, statusEl, msgs);
    btn.disabled = false;
    btn.title = "";
    return false;
  }

  /* ═══════════════════════════════════════════════════════════
     EXPORT FUNCTIONS
  ═══════════════════════════════════════════════════════════ */

  /* ① 保存对话数据（增强版：含初始人设） */
  function doExportTxt() {
    const snap = endingState.dialogueSnapshot;
    if (!snap) return;

    const lines = [];
    const now   = new Date().toLocaleString("zh-CN");

    lines.push("流浪者与三个路人 — 本轮对话记录");
    lines.push(`导出时间：${now}`);
    if (endingState.loopSummary) {
      lines.push(`本轮记忆整理：${endingState.loopSummary}`);
    }
    lines.push("=".repeat(48));
    lines.push("");

    snap.characters.forEach((c) => {
      lines.push(`【${c.name || c.id}】`);
      lines.push("─".repeat(32));

      // 初始人设（新增）
      if (c.systemPrompt) {
        lines.push("【初始人设】");
        lines.push(c.systemPrompt);
        lines.push("─".repeat(32));
      }

      const hist = snap.dialogueHistories[c.id] || [];
      if (hist.length === 0) {
        lines.push("（无对话记录）");
      } else {
        hist.forEach((m) => {
          lines.push(m.role === "user" ? `你：${m.content}` : `对方：${m.content}`);
        });
      }

      lines.push("");
      lines.push("[ 终局 ]");

      lines.push("阶段 1  （叙述阶段，无路人反馈）");
      lines.push("阶段 2  （叙述阶段，无路人反馈）");

      const p3 = endingState.stage3Results[c.id] || {};
      lines.push(`阶段 3  ${p3.action || "（未知）"}`);
      if (p3.line) lines.push(`        「${p3.line}」`);

      lines.push("");
      lines.push("");
    });

    const blob = new Blob([lines.join("\n")], { type: "text/plain;charset=utf-8" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href     = url;
    a.download = `对话记录_${now.replace(/[/:]/g, "-").replace(/\s/g, "_")}.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function resolveResumeLoopIndex() {
    const currentLoopIdx = getCurrentLoopIndex();
    const maxLoop = typeof getFinalLoopIndex === "function" ? getFinalLoopIndex() : 10;
    let resumeLoopIndex = currentLoopIdx + 1;
    if (window.LoopUnlockGate && typeof window.LoopUnlockGate.resolveNextLoopIndex === "function") {
      resumeLoopIndex = window.LoopUnlockGate.resolveNextLoopIndex(currentLoopIdx);
    }
    if (!Number.isFinite(resumeLoopIndex) || resumeLoopIndex < 1) {
      resumeLoopIndex = currentLoopIdx;
    }
    if (resumeLoopIndex > maxLoop) {
      resumeLoopIndex = maxLoop;
    }
    return resumeLoopIndex;
  }

  /* ─── 构建 loop archive 对象（② 和 ③ 共用）—— Phase 2 输出 v2 resume-state schema ── */
  function buildArchiveObject(resumeLoopIndexOverride) {
    const snap = endingState.dialogueSnapshot;
    const characters = {};

    if (snap) {
      snap.characters.forEach((c) => {
        const sub = c.mutableSubconscious
          ? { ...c.mutableSubconscious }
          : { dejaVuLevel: 0, subconsciousImpression: "", thresholdAdjustment: "", nextLoopPromptPatch: "" };
        // dejaVuLevel 由代码（currentCandor）决定，不使用 AI 结算返回的 deja_vu_level。
        sub.dejaVuLevel = c.currentCandor || 0;

        characters[c.id] = {
          immutableCore: {
            id:          c.id,
            name:        c.name        || c.id,
            targetColor: c.targetColor || "#000000",
            candorRates: c.candorRates || { rise: 1, fall: 1 },
          },
          mutableSubconscious: sub,
        };
      });
    }

    // 读取 LoopState 中已 append 的 notebook entries（含当前轮的占位/真实 entry）
    let notebook = [];
    if (window.LoopState && typeof window.LoopState.getNotebookEntries === "function") {
      try {
        notebook = window.LoopState.getNotebookEntries();
      } catch (_) {
        notebook = [];
      }
    }

    // Phase 2：计算 v2 resume-state schema 字段
    // legacy_loop_index = 下次加载时要进入的周目（静默门控：未达标则停留当前周目）
    const maxLoop = typeof getFinalLoopIndex === "function" ? getFinalLoopIndex() : 10;
    let legacyLoopIndex = (typeof resumeLoopIndexOverride === "number" && Number.isFinite(resumeLoopIndexOverride))
      ? Math.floor(resumeLoopIndexOverride)
      : resolveResumeLoopIndex();
    if (legacyLoopIndex > maxLoop) legacyLoopIndex = maxLoop;
    if (legacyLoopIndex < 1) legacyLoopIndex = 1;

    let resumeStageId = null;
    if (window.StageCatalog) {
      resumeStageId = window.StageCatalog.fromLoopIndex(legacyLoopIndex);
    }

    // completed_stage_ids：仅在实际推进周目时由 doStartNextLoop 预先 append
    const completedStageIds = (window.LoopState && typeof window.LoopState.getCompletedStageIds === "function")
      ? window.LoopState.getCompletedStageIds()
      : [];

    var gameplay = {};
    if (window.LoopState && typeof window.LoopState.exportGameplayFields === "function") {
      try {
        gameplay = window.LoopState.exportGameplayFields();
      } catch (_) {
        gameplay = {};
      }
    }

    return {
      // v2 resume-state schema（§3.4）
      archive_version:     2,
      current_stage_id:    resumeStageId,
      completed_stage_ids: completedStageIds,
      legacy_loop_index:   legacyLoopIndex,
      loop_index:          legacyLoopIndex,
      ran_at:              new Date().toISOString(),
      characters,
      summary:             endingState.loopSummary || "",
      notebook,
      investigation:       window.Investigation?.exportProgress(),
      repeat_stage:        legacyLoopIndex === getCurrentLoopIndex() && endingRunMode !== "loop10_final",
      flowerInventory:     typeof gameplay.flowerInventory === "number" ? gameplay.flowerInventory : 0,
      liberationCount:     typeof gameplay.liberationCount === "number" ? gameplay.liberationCount : 0,
      farewellCharIds:     Array.isArray(gameplay.farewellCharIds) ? gameplay.farewellCharIds.slice() : [],
      meta:                gameplay.meta || { visitedLoopFlags: {}, reincarnationOrdinal: 0, readyForLoop10: false },
    };
    // 注意：next_stage_id 字段已删除（v3 修正 R-15）
  }

  /* ─── F-004a fallback notebook entry ───────────────────────── */
  /* F-004a 阶段每轮终局都 append 一条 fallback entry（body=""）；
     F-004c 阶段会被 AI 真生成路径替换/覆盖。                       */
  function buildFallbackNotebookEntry(spec) {
    const opt = spec || {};
    const loopIndex = Number(opt.loopIndex);
    const tone = opt.tonePreset || {};
    return {
      loopIndex: Number.isFinite(loopIndex) ? loopIndex : 1,
      headerLabel: typeof opt.headerLabel === "string" && opt.headerLabel
        ? opt.headerLabel
        : (tone.headerLabel || ""),
      body: "",
      tonePreset: {
        emotion: tone.emotion || "",
        memoryLevel: tone.memoryLevel || "",
        infoSnippet: tone.infoSnippet || "",
        headerLabel: tone.headerLabel || "",
      },
      generatedAt: new Date().toISOString(),
      source: "fallback",
      error: typeof opt.error === "string" ? opt.error : "not_yet_generated",
    };
  }

  /* 在终局触发后立即把当前周目的 fallback entry append 到 LoopState；
     F-004c 启用 AI 时改为「先 fallback、AI 成功后用真实 entry 重写最后一条」或
     「等待 AI 完成再 append」二选一。F-004a 先采用 fallback 永远存在的保守策略。 */
  function appendCurrentLoopFallbackEntry() {
    if (!window.LoopState || typeof window.LoopState.appendNotebookEntry !== "function") return;
    if (!window.NotebookConfig || typeof window.NotebookConfig.getTonePresetFor !== "function") return;
    const loopIndex = (typeof window.LoopState.getLoopIndex === "function")
      ? window.LoopState.getLoopIndex()
      : 1;
    const tone = resolveNotebookTonePreset(loopIndex) || {};
    const entry = buildFallbackNotebookEntry({
      loopIndex,
      headerLabel: tone.headerLabel || buildNotebookHeaderLabel(loopIndex),
      tonePreset: tone,
      error: "not_yet_generated",
    });
    window.LoopState.appendNotebookEntry(entry);
  }

  /* ② 保存轮回记忆（JSON，供下次手动导入） */
  function doExportJson() {
    // Phase 2：buildArchiveObject 已内部计算 resume-state，不再需要传 loopIndex
    const archive = buildArchiveObject();

    const isoTs  = archive.ran_at.replace(/[:.]/g, "-").replace("Z", "");
    const blob   = new Blob([JSON.stringify(archive, null, 2)], { type: "application/json;charset=utf-8" });
    const url    = URL.createObjectURL(blob);
    const a      = document.createElement("a");
    a.href       = url;
    a.download   = `loop_archive_${isoTs}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function persistApiConfigBeforeReload() {
    try {
      if (
        window.NPCDialogue &&
        window.NPCDialogue.settings &&
        typeof window.NPCDialogue.settings.persistApiConfigCache === "function"
      ) {
        window.NPCDialogue.settings.persistApiConfigCache();
      }
    } catch (_) {}
  }

  /* ③ 直接开启下一轮次（sessionStorage + reload） */
  async function doStartNextLoop() {
    const currentIndex = getCurrentLoopIndex();
    if (currentIndex >= getFinalLoopIndex()) {
      return;
    }
    abortEndingRequests("next-loop");

    // 9→10：优先读 release gate 缓存 verdict；无缓存时与 demo 一致（放行）
    if (
      currentIndex === 9
      && window.LoopState
      && typeof window.LoopState.setReadyForLoop10 === "function"
    ) {
      let ready10 = true;
      if (window.LoopReleaseGate && typeof window.LoopReleaseGate.getCachedVerdict === "function") {
        const v10 = window.LoopReleaseGate.getCachedVerdict("truth_to_farewell_10");
        if (v10) ready10 = !!v10.allowed || window.Investigation?.resolveAdvance(9) === 10;
      }
      window.LoopState.setReadyForLoop10(ready10);
    }

    const resumeLoopIndex = resolveResumeLoopIndex();

    // 仅在实际推进到下一周目时标记当前 stage 已完成
    if (
      resumeLoopIndex > currentIndex
      && window.LoopState
      && typeof window.LoopState.appendCompletedStage === "function"
    ) {
      window.LoopState.appendCompletedStage();
    }

    const archive = buildArchiveObject(resumeLoopIndex);
    window.Investigation?.checkpoint('transition', {
      resume_loop_index: resumeLoopIndex,
      is_replay: archive.repeat_stage,
    });
    if (archive.repeat_stage) setLoopTransitionStatus("回到第 " + currentIndex + " 周目，继续核对线索……");

    try {
      sessionStorage.setItem("npc_pending_loop", JSON.stringify(archive));
    } catch (err) {
      console.error("[ending.js] sessionStorage write failed:", err);
    }

    // Phase 3：await SaveAdapter.save() 后才 reload（§2.5 强制约束）
    if (window.SaveAdapter && typeof window.SaveAdapter.save === "function") {
      try {
        await window.SaveAdapter.save(archive);
      } catch (saveErr) {
        // SaveAdapter 内部已处理重试对话框；此处兜底静默继续
        console.error("[ending.js] SaveAdapter.save error:", saveErr);
      }
    }

    persistApiConfigBeforeReload();
    location.reload();
  }

  /* 第十周目未全员送别：反杀轮回后重载，仍停留在周目 10 */
  async function doRestartLoop10Cycle() {
    abortEndingRequests("loop10-cycle-restart");
    const finalLoop = getFinalLoopIndex();
    const archive = buildArchiveObject(finalLoop);
    window.Investigation?.checkpoint('transition', { resume_loop_index: finalLoop, is_replay: true });
    try {
      sessionStorage.setItem("npc_pending_loop", JSON.stringify(archive));
    } catch (err) {
      console.error("[ending.js] sessionStorage write failed:", err);
    }
    if (window.SaveAdapter && typeof window.SaveAdapter.save === "function") {
      try {
        await window.SaveAdapter.save(archive);
      } catch (saveErr) {
        console.error("[ending.js] SaveAdapter.save error:", saveErr);
      }
    }
    persistApiConfigBeforeReload();
    location.reload();
  }

  /* ═══════════════════════════════════════════════════════════
     HELPERS
  ═══════════════════════════════════════════════════════════ */

  function sleep(ms)      { return new Promise((r) => setTimeout(r, ms)); }
  function getColor(c)    { return c.currentColor || c.targetColor || "#000000"; }

  function histText(map, id) {
    return (map[id] || [])
      .map((m) => (m.role === "user" ? `玩家：${m.content}` : `路人：${m.content}`))
      .join("\n");
  }

  const MEMORY_NOISE_RE = /请求失败|Failed to fetch|获取失败|TypeError|Error:|响应缺少|无法解析为预期 JSON|请求超时/;

  function isMemoryNoiseMessage(msg) {
    if (!msg || typeof msg.content !== "string") return true;
    if (msg.role === "error" || msg.role === "system") return true;
    return MEMORY_NOISE_RE.test(msg.content);
  }

  /** 轮回记忆整理用：去掉 error/system 与 API 故障行，避免污染 summary / 日记 */
  function memoryHistText(map, id, npcName = "路人") {
    return (map[id] || [])
      .filter((m) => !isMemoryNoiseMessage(m))
      .map((m) => `${m.role === "user" ? "主角" : npcName}：${m.content}`)
      .join("\n");
  }

  function sanitizeMemoryStage3Field(value) {
    const text = typeof value === "string" ? value.trim() : "";
    if (!text || MEMORY_NOISE_RE.test(text)) return "（未能记录）";
    return text;
  }

  function colorMood(hex) {
    if (!hex || hex === "#000000") return "陌生而冷淡";
    const { r, g, b } = window.NPCConfig.hexToRgb(hex);
    const br = (r + g + b) / 3;
    if (br < 40)  return "陌生而冷淡";
    if (br < 100) return "略有波动";
    return "带着某种温度";
  }

  const SCHEMA = {
    type: "object",
    properties: {
      action: { type: "string" },
      line:   { type: "string" },
      reason: { type: "string" },
    },
    required: ["action", "line", "reason"],
  };

  /* title 供测试模式 mock；字段名 summary 与 archive.summary 兼容 */
  const LOOP_MEMORY_SCHEMA = {
    type: "object",
    title: "loop_memory",
    properties: {
      summary: { type: "string" },
    },
    required: ["summary"],
  };

  const SUBCONSCIOUS_SCHEMA = {
    type: "object",
    properties: {
      deja_vu_level:           { type: "integer" },
      subconscious_impression: { type: "string"  },
      threshold_adjustment:    { type: "string"  },
      next_loop_prompt_patch:  { type: "string"  },
    },
    required: ["deja_vu_level", "subconscious_impression", "threshold_adjustment", "next_loop_prompt_patch"],
  };

  /* F-004c：notebook schema —— title 字段供 dialogue.js mockResponse 识别。
     真实 API 也接受此 schema；body 是主角第一人称碎碎念正文。            */
  const NOTEBOOK_SCHEMA = {
    type: "object",
    title: "notebook",
    properties: {
      body: { type: "string" },
    },
    required: ["body"],
  };

  function getEndingPhaseTable() {
    if (window.LoopEndingCopy && window.LoopEndingCopy.ENDING_PHASE_BY_LOOP) {
      return window.LoopEndingCopy.ENDING_PHASE_BY_LOOP;
    }
    return { 1: { phase1: "", phase2: "", phase3: "", epilogue: "" } };
  }

  function getDefaultEpilogueLabel() {
    if (window.LoopEndingCopy && typeof window.LoopEndingCopy.getDefaultEpilogueLabel === "function") {
      return window.LoopEndingCopy.getDefaultEpilogueLabel();
    }
    return "她闭上眼，然后又睁开";
  }

  const STAGE3_NPC_EVENT_BRIEF_VICTIM =
    "你方才与街头一位陌生人（玩家）交谈过。此刻你得知：刚才还在附近、与你们说过话或刚离开的那个人，被人用刀捅了——局面万分危急。" +
    "你不知道在此之前街上还发生了什么（口角、追逐、恳求、反击等细节只是主角的经历，不是你目击到的信息）。" +
    "请仅根据你与这位陌生人的对话历史，判断你在得知有人被捅的这一刻会做什么、会说什么。";

  const STAGE3_NPC_EVENT_BRIEF_COUNTERATTACK =
    "你方才与街头一位陌生人（玩家）交谈过。此刻你得知：街头发生了伤人事件，但那位被害者进行了反击，伤人者被反制倒地。" +
    "你不知道在此之前街上还发生了什么（长期纠缠、追逐、心理变化等细节只是主角的经历，不是你目击到的信息）。" +
    "请仅根据你与这位陌生人的对话历史，判断你在得知这起「被害者反击」事件时会做什么、会说什么。";

  function getStage3NpcEventBrief(loopIndex) {
    if (COUNTERATTACK_FEEDBACK_LOOPS.has(loopIndex)) return STAGE3_NPC_EVENT_BRIEF_COUNTERATTACK;
    return STAGE3_NPC_EVENT_BRIEF_VICTIM;
  }

  function getFinalLoopIndex() {
    try {
      if (window.EndingParticipation && typeof window.EndingParticipation.getFinalLoopIndex === "function") {
        return window.EndingParticipation.getFinalLoopIndex();
      }
      if (window.NotebookConfig && typeof window.NotebookConfig.getFinalLoopIndex === "function") {
        const n = Number(window.NotebookConfig.getFinalLoopIndex());
        if (Number.isFinite(n) && n >= 1) return Math.floor(n);
      }
    } catch (_) { /* ignore */ }
    return 10;
  }

  function getEndingParticipationMap(characters) {
    // Phase 2：改为传 stageId（ending-participation.js 已迁移到 stageId 查表）
    const stageId = (window.LoopState && typeof window.LoopState.getStageId === "function")
      ? window.LoopState.getStageId()
      : null;
    try {
      if (window.EndingParticipation && typeof window.EndingParticipation.getMapForCharacters === "function") {
        return window.EndingParticipation.getMapForCharacters(stageId, characters);
      }
    } catch (_) { /* ignore */ }
    const map = Object.create(null);
    (characters || []).forEach((c) => {
      if (!c || !c.id) return;
      map[c.id] = {
        callStage3Judgment: true,
        showStage3Slot: true,
        callSubconsciousSettlement: true,
      };
    });
    return map;
  }

  function resolveCharParticipation(participationMap, charId) {
    const p = participationMap && participationMap[charId];
    if (p) return p;
    return {
      callStage3Judgment: true,
      showStage3Slot: true,
      callSubconsciousSettlement: true,
    };
  }

  function getCurrentLoopIndex() {
    try {
      if (window.LoopState && typeof window.LoopState.getLoopIndex === "function") {
        const v = window.LoopState.getLoopIndex();
        if (Number.isFinite(v) && v >= 1) return Math.floor(v);
      }
    } catch (_) { /* ignore */ }
    return 1;
  }

  function isOnFinalLoop() {
    return getCurrentLoopIndex() >= getFinalLoopIndex();
  }

  function shouldShowFinalLoopEndingActions() {
    return isOnFinalLoop() && endingRunMode !== "loop10_cycle";
  }

  function shouldOfferNextLoopAfterEpilogue() {
    if (endingRunMode === "loop10_cycle") return true;
    return !isOnFinalLoop();
  }

  function getFarewellCharIdSet() {
    try {
      if (window.LoopState && typeof window.LoopState.getFarewellCharIds === "function") {
        const ids = window.LoopState.getFarewellCharIds();
        if (Array.isArray(ids) && ids.length > 0) {
          return new Set(ids.map((id) => String(id)));
        }
      }
    } catch (_) { /* ignore */ }
    return new Set();
  }

  function openNotebookFromEnding() {
    try {
      if (window.NPCNotebookUi && typeof window.NPCNotebookUi.open === "function") {
        window.NPCNotebookUi.open({ page: "last" });
        return;
      }
    } catch (_) { /* ignore */ }
    console.warn("[ending.js] NPCNotebookUi.open unavailable");
  }

  async function saveFinalArchiveOnce() {
    if (finalArchiveSavePromise) return finalArchiveSavePromise;
    const task = (async function () {
      if (
        window.LoopState
        && typeof window.LoopState.appendCompletedStage === "function"
      ) {
        window.LoopState.appendCompletedStage();
      }
      const archive = buildArchiveObject(getFinalLoopIndex());
      persistFinalArchiveBackup(archive);
      if (window.SaveAdapter && typeof window.SaveAdapter.save === "function") {
        await window.SaveAdapter.save(archive);
      }
      return archive;
    })();
    finalArchiveSavePromise = task.catch(function (err) {
      finalArchiveSavePromise = null;
      throw err;
    });
    return finalArchiveSavePromise;
  }

  function persistFinalArchiveBackup(archive) {
    const raw = JSON.stringify(archive);
    let ok = false;
    try {
      localStorage.setItem(FINAL_ARCHIVE_BACKUP_KEY, raw);
      ok = true;
    } catch (err) {
      console.error("[ending.js] localStorage final archive backup failed:", err);
    }
    try {
      sessionStorage.setItem(FINAL_ARCHIVE_BACKUP_KEY, raw);
      ok = true;
    } catch (err) {
      console.error("[ending.js] sessionStorage final archive backup failed:", err);
    }
    if (!ok) {
      throw new Error("final_archive_backup_failed");
    }
  }

  async function waitForFinalArchiveBeforeReset(statusEl, opts) {
    const skipNotebookWait = !!(opts && opts.skipNotebookWait);
    if (!skipNotebookWait) {
      if (statusEl) {
        showHourglassInStatus(statusEl, "正在保存最后一页日记，请不要离开……");
      }
      try {
        if (endingPostStagePromise) {
          await endingPostStagePromise;
        }
        while (!isCurrentLoopNotebookReady()) {
          await sleep(300);
        }
      } catch (err) {
        console.error("[ending.js] final notebook wait failed:", err);
        if (statusEl) {
          statusEl.innerHTML = "";
          statusEl.textContent = "最后一页日记还没有写完，请先不要重开。";
        }
        return false;
      }
    }

    if (statusEl) {
      showHourglassInStatus(statusEl, "正在同步最终记忆……");
    }
    try {
      await saveFinalArchiveOnce();
      if (statusEl) {
        statusEl.innerHTML = "";
        statusEl.textContent = isCurrentLoopNotebookReady()
          ? "最终记忆已保存。"
          : "最终记忆已保存；这一页日记仍有些模糊。";
      }
    } catch (err) {
      console.error("[ending.js] final archive save failed:", err);
      if (statusEl) {
        statusEl.innerHTML = "";
        statusEl.textContent = "最终记忆保存失败，请先不要重开。";
      }
      return false;
    }
    return true;
  }

  async function waitForFinalArchiveThenEnable(openNotebookBtn, playAgainBtn, statusEl, messages) {
    const msgs = Object.assign({}, messages || {}, {
      onReady: async function () {
        if (playAgainBtn) playAgainBtn.disabled = true;
        const canResetAfterRetry = await waitForFinalArchiveBeforeReset(statusEl, { skipNotebookWait: true });
        if (playAgainBtn && canResetAfterRetry) {
          playAgainBtn.disabled = false;
          playAgainBtn.title = "";
        }
      },
    });
    const notebookReady = await waitForFinalNotebookThenEnable(openNotebookBtn, statusEl, msgs);
    if (!notebookReady) return;
    if (playAgainBtn) playAgainBtn.disabled = true;
    if (statusEl) {
      showHourglassInStatus(statusEl, "正在同步最终记忆……");
    }
    const canReset = await waitForFinalArchiveBeforeReset(statusEl, { skipNotebookWait: true });
    if (playAgainBtn && canReset) {
      playAgainBtn.disabled = false;
      playAgainBtn.title = "";
    }
  }

  async function doPlayAgain(btn, statusEl) {
    if (playAgainStarted) return;
    playAgainStarted = true;
    if (btn) btn.disabled = true;
    const canReset = await waitForFinalArchiveBeforeReset(statusEl);
    if (!canReset) {
      playAgainStarted = false;
      if (btn) btn.disabled = false;
      return;
    }
    abortEndingRequests("play-again");
    try {
      sessionStorage.removeItem("npc_pending_loop");
    } catch (_) { /* ignore */ }
    try {
      sessionStorage.setItem("npc_fresh_journey", "1");
    } catch (err) {
      console.error("[ending.js] sessionStorage write failed:", err);
    }
    if (window.AuditLog && typeof window.AuditLog.resetSessionForNewGame === 'function') {
      window.AuditLog.resetSessionForNewGame();
    }
    if (window.CandorMetrics && typeof window.CandorMetrics.reset === 'function') {
      window.CandorMetrics.reset();
    }
    if (window.CandorHeartFx && typeof window.CandorHeartFx.reset === 'function') {
      window.CandorHeartFx.reset();
    }
    persistApiConfigBeforeReload();
    location.reload();
  }

  function getEndingCopyForLoop(loopIndex) {
    if (window.LoopEndingCopy && typeof window.LoopEndingCopy.getEndingCopyForLoop === "function") {
      return window.LoopEndingCopy.getEndingCopyForLoop(loopIndex);
    }
    const table = getEndingPhaseTable();
    const idx = Math.max(1, Math.min(10, loopIndex));
    return table[idx] || table[1];
  }

  // Phase 1 追加——by-stageId wrapper，内部转回 legacyLoopIndex
  function getEndingCopyByStageId(stageId) {
    var idx = window.StageCatalog ? window.StageCatalog.toLoopIndex(stageId) : null;
    if (idx === null) idx = 1;
    return getEndingCopyForLoop(idx);
  }

  function getEpilogueLabel() {
    const loopIdx = endingRunMode === "loop10_cycle" ? 9 : getCurrentLoopIndex();
    const copy = getEndingCopyForLoop(loopIdx);
    return copy.epilogue || getDefaultEpilogueLabel();
  }

  /* ═══════════════════════════════════════════════════════════
     LOOP MEMORY  —  轮回记忆整理（原 summary），供尾声展示与日记输入
  ═══════════════════════════════════════════════════════════ */

  function truncateChineseText(text, maxLen, minCutoff) {
    if (!text || text.length <= maxLen) return text;
    const slice = text.slice(0, maxLen);
    const lastIdx = Math.max(
      slice.lastIndexOf("。"),
      slice.lastIndexOf("！"),
      slice.lastIndexOf("？"),
      slice.lastIndexOf("……"),
      slice.lastIndexOf("\n"),
    );
    const floor = typeof minCutoff === "number" ? minCutoff : 80;
    return lastIdx > floor ? slice.slice(0, lastIdx + 1) : slice;
  }

  const META_EXPOSE_PATTERNS = [
    /作为(?:一个)?(?:AI|人工智能|语言模型)/i,
    /^好的[，,]?\s*以下/,
    /^这里是/,
    /\bschema\b/i,
    /\bprompt\b/i,
  ];

  function hasMetaExposure(text) {
    return META_EXPOSE_PATTERNS.some((re) => re.test(text));
  }

  function normalizeLoopMemory(value) {
    if (typeof value !== "string") return null;
    let text = value.trim();
    if (text.length === 0) return null;
    if (hasMetaExposure(text)) return null;
    if (text.length > 900) {
      text = truncateChineseText(text, 900, 120);
    }
    if (text.length < 8) return null;
    return text;
  }

  function buildReleaseGateDialogueDigests(characters, histories) {
    const digests = {};
    (characters || []).forEach((c) => {
      if (!c || !c.id) return;
      let text = memoryHistText(histories, c.id) || "";
      if (text.length > 400) {
        text = truncateChineseText(text, 400, 80);
      }
      digests[c.id] = text || "（无有效对话）";
    });
    return digests;
  }

  async function runReleaseGateAssessments(characters, histories, callGemini, signal) {
    if (!window.LoopReleaseGate || typeof window.LoopReleaseGate.assess !== "function") {
      return;
    }
    const loopIdx = getCurrentLoopIndex();
    const loopMemory = endingState.loopSummary;
    if (!loopMemory || typeof loopMemory !== "string" || !loopMemory.trim()) {
      return;
    }
    let metrics = null;
    try {
      if (window.ConditionEvaluator && typeof window.ConditionEvaluator.getMetrics === "function") {
        metrics = window.ConditionEvaluator.getMetrics({});
      }
    } catch (_) {}

    if (loopIdx === 7 || loopIdx === 8) {
      try {
        await window.LoopReleaseGate.assess({
          gateId: "dissolution_to_truth_9",
          fromLoop: loopIdx,
          toLoop: 9,
          loopMemory,
          dialogueDigests: buildReleaseGateDialogueDigests(characters, histories),
          metrics,
          callGemini,
          signal,
        });
      } catch (err) {
        if (!isAbortError(err)) {
          console.error("[ending.js] dissolution_to_truth_9 gate failed", err);
        }
      }
    }

    if (loopIdx === 9) {
      try {
        const verdict = await window.LoopReleaseGate.assess({
          gateId: "truth_to_farewell_10",
          fromLoop: 9,
          toLoop: 10,
          loopMemory,
          dialogueDigests: buildReleaseGateDialogueDigests(characters, histories),
          metrics,
          callGemini,
          signal,
        });
        if (
          window.LoopState
          && typeof window.LoopState.setReadyForLoop10 === "function"
          && verdict
        ) {
          window.LoopState.setReadyForLoop10(!!verdict.allowed);
        }
      } catch (err) {
        if (!isAbortError(err)) {
          console.error("[ending.js] truth_to_farewell_10 gate failed", err);
        }
      }
    }
  }

  async function runLoopMemory(characters, histories, p3Results, participationMap, callGemini, signal) {
    const loopIdx = getCurrentLoopIndex();
    const charLines = characters.map((c) => {
      const part = resolveCharParticipation(participationMap, c.id);
      const p3 = p3Results[c.id] || {};
      const dialogue = memoryHistText(histories, c.id, c.name || c.id) || "（无有效对话）";
      const lines = [
        `【${c.name || c.id}】`,
        "",
        "【完整对话记录】",
        dialogue,
      ];
      if (part.callStage3Judgment && loopIdx > 2) {
        lines.push(
          "",
          "【终局阶段行为】",
          `行动：${sanitizeMemoryStage3Field(p3.action)}`,
          `台词：${sanitizeMemoryStage3Field(p3.line)}`,
          `内心/理由摘要：${sanitizeMemoryStage3Field(p3.reason)}`,
        );
      } else {
        lines.push(
          "",
          "【终局阶段行为】",
          `第${loopIdx}周目中，本周目无NPC终局反馈记录。`,
        );
      }
      return lines.join("\n");
    }).join("\n\n");

    const loopMemoryLead =
      loopIdx === 3
        ? [
            "【本周目边界】当前为第 3 周目：主角此前仅有莫名重开/下坠；本轮是**第一次**遭遇袭击/被杀的确认。整理时勿写成「又一次被杀」「第 N 次死亡」。",
            "",
          ].join("\n")
        : "";

    const sp = [
      "你是「轮回记忆整理者」。你的任务不是写剧情点评或煽情总结，而是整理「这一轮结束后，主角与下一轮都值得记住的事实」。",
      "人物姓名以各段标题为准。整理话语时保留说话人和主动方。称呼、疑问、比喻、假设和提议只记录为当时说过的话。没有明确自我介绍、约定或实际行动时，省去据此猜出的姓名、关系和事件。",
      "",
      loopMemoryLead,
      "请根据输入，写出结构清晰的记忆正文，必须覆盖：",
      "1. **和谁说过话**：三位路人分别聊了多少、关系大致如何——**只从对话内容与语气推断**（冷淡/试探/冲突/信任/敞开等）；不要使用任何未提供的数值刻度；",
      "2. **值得记住的具体事**：对话里真实出现的话题、物件、场景、情绪转折、承诺或回避（禁止编造输入里没有的内容）；",
      "3. **终局发生了什么**：若标注「本周目无NPC终局反馈记录」，如实写该周目没有路人终局反应，不要编造旁观或救助；若有终局阶段行为字段则据实整理。",
      "",
      "写作要求：",
      "- 用客观、可复述的叙述或短清单，具体、有名词，少用空泛形容词。",
      "- 可分 2–4 个自然段，总长度建议 150–500 字；不必刻意压成一句话。",
      "- 不要写成诗、口号或「本轮核心是……」式评论。",
      "- 省去对话里的模型名和程序用语。有人用这些词称呼对方时，也别把它记成人物身份。",
      "- 禁止提到 AI、玩家、prompt、schema、系统、代码、API 错误或请求失败。",
    ].join("\n");

    const uc = [
      "以下是本轮完整对话与终局行为记录：",
      "",
      charLines,
      "",
      "请输出 JSON：{ \"summary\": \"<本轮记忆整理正文>\" }。不要 Markdown，不要额外字段。",
    ].join("\n");

    const r = await callGemini({
      label: "轮回记忆整理",
      systemPrompt: sp,
      messages: [{ role: "user", content: uc }],
      responseSchema: LOOP_MEMORY_SCHEMA,
      isEndingPhase: true,
      signal,
    });

    if (!r || typeof r.summary !== "string") return "";
    const normalized = normalizeLoopMemory(r.summary);
    /* ─── AuditLog: loop_memory ──────────────────────────────── */
    if (window.AuditLog) {
      try {
        const _lmSrcIds = window.AuditLog.getAllCharDialogueLogIds()
          .concat(window.AuditLog.getAllStage3LogIds());
        const _lmLoopIdx = getCurrentLoopIndex();
        const _lmIncludeStage3 = characters.some(function (ch) {
          return resolveCharParticipation(participationMap, ch.id).callStage3Judgment;
        });
        const _lmLogId = await window.AuditLog.write('loop_memory', {
          system_prompt_full: sp,
          user_content:       uc,
          raw_ai_output:      JSON.stringify(r),
          raw_summary:        r.summary,
          normalized_summary: normalized || null,
          included_stage3:    _lmIncludeStage3,
        }, {
          label:     '\u8F6E\u56DE\u8BB0\u5FC6\u6574\u7406',
          loopPhase: 'loop_' + _lmLoopIdx + '_memory',
          sourceIds: _lmSrcIds,
        });
        if (_lmLogId) window.AuditLog.setLoopMemoryLogId(_lmLogId);
        if (window.CandorMetrics && typeof window.CandorMetrics.getSnapshot === 'function') {
          var _cmSnap = window.CandorMetrics.getSnapshot();
          var _cmCross = (_cmSnap && _cmSnap.crossReincarnation) ? _cmSnap.crossReincarnation : null;
          var _gameplay = {};
          if (window.LoopState && typeof window.LoopState.exportGameplayFields === 'function') {
            try { _gameplay = window.LoopState.exportGameplayFields() || {}; } catch (_) { _gameplay = {}; }
          }
          await window.AuditLog.write('candor_metrics_snapshot', {
            loop: {
              totalGained: _cmSnap && _cmSnap.loop ? _cmSnap.loop.totalGained : 0,
              totalLost: _cmSnap && _cmSnap.loop ? _cmSnap.loop.totalLost : 0,
              fullyLitCharIds: _cmSnap && _cmSnap.loop && Array.isArray(_cmSnap.loop.fullyLitCharIds)
                ? _cmSnap.loop.fullyLitCharIds.slice()
                : [],
            },
            cross_reincarnation: {
              totalGained: _cmCross ? _cmCross.totalGained : 0,
              totalLost: _cmCross ? _cmCross.totalLost : 0,
              fullyLitCharIds: _cmCross && Array.isArray(_cmCross.fullyLitCharIds)
                ? _cmCross.fullyLitCharIds.slice()
                : [],
            },
            flower_inventory: typeof _gameplay.flowerInventory === 'number' ? _gameplay.flowerInventory : 0,
            liberation_count: typeof _gameplay.liberationCount === 'number' ? _gameplay.liberationCount : 0,
          }, {
            label: '\u8DE8\u8F6E\u56DE\u5149\u503C\u5FEB\u7167',
            loopPhase: 'loop_' + _lmLoopIdx + '_candor_metrics',
            sourceIds: _lmLogId ? [_lmLogId] : [],
          });
        }
      } catch (_lmErr) {
        console.warn('[AuditLog] loop_memory log failed', _lmErr);
      }
    }
    /* ─────────────────────────────────────────────────────────── */
    return normalized || "";
  }

  /* ═══════════════════════════════════════════════════════════
     SUBCONSCIOUS SETTLEMENT  —  高维命运观测者，stage 3 后逐角色结算
     为每个 NPC 生成下一轮潜意识残留，写入 dialogueSnapshot。
  ═══════════════════════════════════════════════════════════ */

  async function runSubconsciousSettlement(character, histories, callGemini, signal) {
    const charName = character.name || character.id;
    const candor = Number.isFinite(character.currentCandor) ? character.currentCandor : 0;

    const sp = [
      "<Role>",
      `你是一个「高维命运观测者」。NPC ${charName} 刚刚与一个陌生人（玩家）在街头交谈过，时空循环即将重启。`,
      "你的工作只有一件事：从这段对话里，为该 NPC 提取「TA 对刚才那个陌生人的印象碎片」，写成一段下一轮投到 TA 脑海里的潜意识余韵。",
      "</Role>",
      "",
      "<Hard Rules>",
      "1. **视角约束**：补丁文本的主语必须是 NPC（用「你」开头或隐含 NPC 视角），宾语必须是「那个人 / TA / 刚才那个陌生人」。补丁是 NPC 对玩家这个对象的印象，不是 NPC 对自己身体/情绪反应的描写。",
      "2. **禁止 NPC 自我特征混入**：以下是 NPC 自己的人设特征，绝对不能写成玩家的特征——背着相机、背着书包、是摄影师、是店家、刚从图书馆出来、站在自家店门口……这些是 NPC 自己，不是「那个人」。",
      "3. **关键词锚点（核心）**：必须从下文「对话历史」里挑出 1–3 个**真实出现过**的话题、物件或场景作为印象的核心（例：图书馆、一起看书、花店、加缪、命运、说自己会死……）。禁止编造对话里从未出现的话题。",
      "4. **印象深浅（仅从对话推断）**：根据对话里实际发生了什么——聊了多少、有没有触动、NPC 结尾是亲近还是疏远——自行判断印象该多清晰。几乎没有实质交流则写陌生与模糊；有过真实来回则允许更具体的关键词与情绪余韵。不要假设任何未出现在对话里的「连结数值」。",
      "5. **禁止终局污染**：禁止出现「死、刀、血、袭击、危险、救、逃、刺、捅、躲」等任何与暴力或危机相关的词。当前轮发生过什么严重事件，潜意识不应保留。",
      "8. **禁止跨周目具体引用**：`next_loop_prompt_patch` 中只能表达模糊的似曾相识感（如「好像见过」「有种熟悉感」），严禁直接引用或复述上一周目具体发生过的台词、事件、场景细节；那些只能以「说不清的感觉」形式影响 NPC 的态度，不能被明确复述。",
      "6. **长度**：`next_loop_prompt_patch` 必须 ≤ 50 个中文字符。",
      "7. **风格**：不要写成诗或抒情段落，写成一种自言自语式的内心碎片，像「你好像在哪里听过这个人聊起 X」「TA 提过 Y，那种感觉你记得」这样具体而克制。",
      "</Hard Rules>",
    ].join("\n");

    const uc = [
      "<Input>",
      `- NPC 基础设定（仅供你理解 TA 在意什么，不可写进补丁）：${character.systemPrompt || "（无）"}`,
      "",
      "- 本轮对话历史（你抽取关键词与判断印象深浅的唯一来源）：",
      histText(histories, character.id) || "（几乎没有实质对话——这种情况下补丁必须如实写陌生与模糊，禁止编造话题。）",
      "</Input>",
      "",
      "<OutputFormat>",
      "请严格输出以下 JSON 格式，不要包含任何其他文字，所有字段都围绕「NPC 对那个陌生人的印象」这一主题：",
      "{",
      '  "deja_vu_level": "[0-5的整数，代表 TA 对那个陌生人的模糊熟悉/警惕感（从对话推断，不是敞开心扉程度 currentCandor)]",',
      '  "subconscious_impression": "[一句话：下一轮 TA 见到那个陌生人时，第一眼浮起的关于对方的印象（不写自己反应）]",',
      '  "threshold_adjustment": "[一句话：见到这种类型的人时，TA 下一轮会更愿意/更不愿意停下来说话]",',
      '  "next_loop_prompt_patch": "[≤50字。第二人称写给 NPC 的潜意识余韵，必须含 1–3 个对话里出现过的关键词，描述 TA 记得的关于「那个人」的什么。禁止写 NPC 自己的身体反应。]"',
      "}",
      "</OutputFormat>",
    ].join("\n");

    const r = await callGemini({
      label: `${charName} · 潜意识结算`,
      systemPrompt: sp,
      messages: [{ role: "user", content: uc }],
      responseSchema: SUBCONSCIOUS_SCHEMA,
      isEndingPhase: true,
      signal,
    });

    /* ─── AuditLog: subconscious_settlement ──────────────────── */
    if (window.AuditLog && r) {
      (async function () {
        try {
          const _ssSrcIds = window.AuditLog.getAllDialogueLogIds(character.id);
          _ssSrcIds.push(window.AuditLog.getBaselineId(character.id + '_systemPrompt'));
          const _ssLoopIdx = getCurrentLoopIndex();
          const _ssMutableOut = {
            subconsciousImpression: r.subconscious_impression || '',
            thresholdAdjustment:    r.threshold_adjustment    || '',
            nextLoopPromptPatch:    r.next_loop_prompt_patch   || '',
          };
          const _ssLogId = await window.AuditLog.write('subconscious_settlement', {
            character_id:          character.id,
            current_candor:        candor,
            system_prompt_full:    sp,
            user_content:          uc,
            raw_ai_output:         JSON.stringify(r),
            raw_parsed:            r,
            mutable_subconscious_out: _ssMutableOut,
          }, {
            label:     charName + '\u00B7\u6F5C\u610F\u8BC6\u7ED3\u7B97',
            loopPhase: 'loop_' + _ssLoopIdx + '_settle',
            sourceIds: _ssSrcIds,
          });
          /* 额外注册 subconscious_patch artifact，供下周目 dialogue_npc source_ids 引用 */
          if (r.next_loop_prompt_patch) {
            await window.AuditLog.registerArtifact('subconscious_patch', {
              character_id:           character.id,
              loop_index:             _ssLoopIdx,
              subconscious_impression: r.subconscious_impression || '',
              threshold_adjustment:   r.threshold_adjustment    || '',
              next_loop_prompt_patch: r.next_loop_prompt_patch   || '',
              source_settlement_log_id: _ssLogId || null,
            }, { loopPhase: 'between_loops' });
          }
        } catch (_ssErr) {
          console.warn('[AuditLog] subconscious_settlement log failed', _ssErr);
        }
      })();
    }
    /* ─────────────────────────────────────────────────────────── */
    return r || null;
  }

  async function runAllSubconsciousSettlements(characters, histories, participationMap, callGemini, signal) {
    const eligible = characters.filter((c) => {
      if (!c || !c.id) return false;
      return resolveCharParticipation(participationMap, c.id).callSubconsciousSettlement;
    });
    await Promise.all(eligible.map(async (c) => {
      try {
        const result = await runSubconsciousSettlement(c, histories, callGemini, signal);
        if (signal && signal.aborted) return;
        if (result && endingState.dialogueSnapshot) {
          const snap = endingState.dialogueSnapshot;
          const idx = snap.characters.findIndex((sc) => sc.id === c.id);
          if (idx >= 0) {
            snap.characters[idx].mutableSubconscious = {
              // dejaVuLevel 由 buildArchiveObject 从 currentCandor 计算覆盖，此处占位
              dejaVuLevel:            snap.characters[idx].mutableSubconscious
                                        ? snap.characters[idx].mutableSubconscious.dejaVuLevel
                                        : 0,
              subconsciousImpression: result.subconscious_impression || "",
              thresholdAdjustment:    result.threshold_adjustment    || "",
              nextLoopPromptPatch:    result.next_loop_prompt_patch   || "",
            };
          }
        }
      } catch (err) {
        if (isAbortError(err)) {
          console.log(`[abort] ending subconscious settlement cancelled for ${c.id}`);
          return;
        }
        console.error("[ending.js] subconscious settlement failed for", c.id, err);
      }
    }));
  }

  /* ═══════════════════════════════════════════════════════════
     NOTEBOOK GENERATION (F-004c)  —  主角第一人称碎碎念日记
     在轮回记忆整理完成后触发；输入为记忆层正文，不再截断对话摘要。
     成功 → LoopState.replaceLastNotebookEntry 覆盖 F-004a 占位；
     失败 → 保留 F-004a 占位（body=""），UI 显示「这一轮的记忆模糊了……」。
  ═══════════════════════════════════════════════════════════ */

  const NOTEBOOK_MODEL_NAME = /\b(?:gemini|siliconflow|chatgpt)\b/i;

  function notebookStoryContext(value) {
    if (typeof value !== "string") return "";
    return value.split(/(?<=[。！？；\n])/u)
      .filter((sentence) => !NOTEBOOK_MODEL_NAME.test(sentence))
      .join("").trim();
  }

  function extractPreviousNoteTail(previousNotebook) {
    if (!Array.isArray(previousNotebook) || previousNotebook.length === 0) return "";
    const last = previousNotebook[previousNotebook.length - 1];
    if (!last || typeof last.body !== "string" || last.body.trim().length === 0) return "";
    const body = notebookStoryContext(last.body)
      .replace(/<\/?del>/g, "")
      .replace(/<br\s*\/?>/g, "")
      .trim();
    if (!body) return "";
    return body.slice(-60);
  }

  function isFirstVisitForNotebook(loopIndex) {
    try {
      if (window.LoopVisitTracker && typeof window.LoopVisitTracker.isFirstVisit === "function") {
        return window.LoopVisitTracker.isFirstVisit(loopIndex);
      }
    } catch (_) {}
    return true;
  }

  function buildNotebookHeaderLabel(loopIndex) {
    const li = Number(loopIndex);
    const pageOrdinal = (function () {
      try {
        if (window.LoopState && typeof window.LoopState.getNotebookEntries === "function") {
          const entries = window.LoopState.getNotebookEntries() || [];
          const hasSame = entries.some(function (e) {
            return e && Number(e.loopIndex) === li;
          });
          return hasSame ? entries.length : entries.length + 1;
        }
      } catch (_) {}
      return 1;
    })();
    try {
      if (window.LoopState && typeof window.LoopState.formatNotebookHeaderLabel === "function") {
        return window.LoopState.formatNotebookHeaderLabel(li, pageOrdinal);
      }
    } catch (_) {}
    if (window.NotebookConfig && typeof window.NotebookConfig.isObfuscatedLoop === "function" && window.NotebookConfig.isObfuscatedLoop(li)) {
      return "轮回了不知道多少次……";
    }
    return "轮回 " + Math.max(1, pageOrdinal);
  }

  function resolveNotebookTonePreset(loopIndex) {
    if (!window.NotebookConfig || typeof window.NotebookConfig.getTonePresetFor !== "function") {
      return null;
    }
    const isFirst = isFirstVisitForNotebook(loopIndex);
    const tone = window.NotebookConfig.getTonePresetFor(loopIndex, { isFirstVisit: isFirst });
    if (!tone) return null;
    return Object.assign({}, tone, { headerLabel: buildNotebookHeaderLabel(loopIndex) });
  }

  function markNotebookVisitComplete(loopIndex) {
    try {
      if (window.LoopVisitTracker && typeof window.LoopVisitTracker.markLoopVisited === "function") {
        window.LoopVisitTracker.markLoopVisited(loopIndex);
        return;
      }
    } catch (_) {}
    try {
      if (window.LoopState && typeof window.LoopState.markLoopVisited === "function") {
        window.LoopState.markLoopVisited(loopIndex);
      }
    } catch (_) {}
  }

  function getNotebookPerspectiveBlock(loopIndex) {
    const idx = Number(loopIndex);
    if (!Number.isFinite(idx) || idx <= 2) {
      return [
        "**视角核心约束（极重要）**：主角「我」陷入了某种轮回——同一天会重置，街景相似，有时经历莫名其妙的下坠或过场后又回到街口。",
        "本轮和不同路人分别交谈仍是同一段经历。可以写这次收束时回到了原处，别在两场对话之间另外补一次重来。",
        "本周目（第 1–2 周目）她**尚未**把「被人杀死」当作已确认的事实来写；可写困惑、违和、想探索，不要写刀、血、凶手、明确死亡。",
        "她不是旁观者；所有日记从第一人称「我」书写，不要写成「我只是看着别人遭遇」。",
      ].join("\n");
    }
    if (idx === 3) {
      return [
        "**视角核心约束（极重要）**：主角「我」此前只经历过第 1–2 周目的莫名重开/下坠，**从未**在日记里确认过「被人用刀杀死」。",
        "第 3 周目是**第一次**把「袭击/冷锋/被杀」当作真实经历写进日记：震惊、不信、恐惧、想弄清是谁，而不是「又死了」「第几次」的疲惫口吻。",
        "页眉「轮回 N」= 本局写下的第 N 页日记，**不是**被杀次数；禁止用页眉数字去数「第三四次被杀」。",
        "花：至多写「忽然想买一朵花」的闪念；不要写窗台常开花、每次都在的那束花（那是更后周目）。",
        "她不是旁观者；从第一人称「我」书写。",
      ].join("\n");
    }
    if (idx === 9) {
      return [
        "**视角核心约束（极重要）**：主角「我」已融入这条街的轮回结构——对她来说，每天仍可能出现要杀她的陌生人，她不想死，且已能熟练反杀以自保；这与她对三位路人的态度**可以并存**。",
        "写「反杀」时针对的是杀手/袭击者；写「释然、疲惫、日常」时针对的是小一、小二、三三——像在同一天里正常生活、交谈，只是她始终活在这重复的一天里。",
        "不要把反杀与对路人的平静记录写成互相矛盾；两者可同时成立。",
      ].join("\n");
    }
    if (idx === 10) {
      return [
        "**视角核心约束（极重要）**：主角「我」迎来收束——街景与熟悉的人逐一淡去，她准备合上笔记本、离开这条轮回。",
        "语气走向道别与消散；不要制造新悬念。",
      ].join("\n");
    }
    return [
      "**视角核心约束（极重要）**：主角「我」身处轮回，会一次次醒来；从第 3 周目起，「被人杀死/刀/危险」已是她能够写进日记的事实（须符合本周目预设边界）。",
      "她不是旁观者；从第一人称「我」书写，不要写成旁观他人的危机。",
    ].join("\n");
  }

  function buildNotebookSystemPrompt(loopIndex, options) {
    const opt = options || {};
    const isFirstVisit = opt.isFirstVisit !== false;
    const baseLines = [
      "你要为一个轮回叙事游戏生成「主角第一人称日记」。",
      "",
      getNotebookPerspectiveBlock(loopIndex),
      "",
      "你不是全知旁白，也不知道完整剧本。你只能根据当前周目预设、已整理好的「本轮记忆」和上一页日记末尾的余韵，写下主角此刻可能会写在笔记本上的内容。",
      "守住记忆里的说话人、主动方和事件顺序。别人说过的话不能改成我做过的事，我的提议也不能写成对方主动提出。职业、关系、名字和事件次数需要有事实依据。拿不准就沿用已经知道的称呼，例如‘那个守店的人’。",
      "想象只用于主角的体感、情绪和疑惑。把猜想留在猜想里，不用它填补人物身份或发生过什么。",
      "",
      "写作要求：",
      "1. 使用第一人称「我」，始终是轮回中的主角本人（具体世界认知见上方视角约束）。",
      "2. 150-300 个中文字符。",
      "3. **碎碎念、偏意识流的内心独白**：允许重复、停顿、自我打断、思绪跳跃，像私人笔记中的喃喃自语。不要写成系统总结、剧情大纲、任务日志或诗。",
      "4. 不使用复杂排版，不分点，不用 Markdown。",
      "5. 不要透露当前周目预设以外的真相，不要提前写出未来周目的信息。",
      "6. 不要提到 AI、玩家、prompt、schema、系统、代码。",
      "7. 不允许写错别字，不允许标点错位；所有「模糊」必须通过下文允许的标签呈现。",
    ];
    if (opt.notebookPromptAddendum) {
      baseLines.push("", "【本周目写作附加约束】", opt.notebookPromptAddendum);
    }
    if (loopIndex === 3 && isFirstVisit) {
      baseLines.push(
        "",
        "【第 3 周目首次日记 · 硬性禁止】",
        "禁止：又死了、再一次、第几次、第三四次、轮回嚼口香糖式疲惫熟稔、窗台/每次都在的花、把页眉「轮回 N」当成被杀次数。",
        "必须：第一次意识到不是梦/不是单纯重开，而是被人杀死；可写刀/冷/窒息与震惊；花仅允许「忽然想买一朵」级别的模糊念头。",
      );
    }
    if (!isFirstVisit && loopIndex >= 2 && loopIndex <= 8) {
      baseLines.push(
        "",
        "【重复停留】玩家在本局旅程中已写过该周目日记：语气更短、更疲惫，不要重复首次揭秘的关键词与长段展开。",
      );
    }
    if (loopIndex === 7 || loopIndex === 8) {
      baseLines.push(
        "8. **本周目（第 7 或第 8 次轮回）必须模糊化**：",
        "   - 在文本中使用 `<del>...</del>` 标签划掉 2–6 处文字（每处 1–6 个汉字），表达「写下又划掉」的反复。",
        "   - 末尾必须使用未写完的截断句：以「……」收尾、或在半句中断（如「我又…」「她那时是不是」）。",
        "   - **严禁错别字与标点错位**：所有「模糊感」只能通过 `<del>` 与截断句呈现，不许把字写错。",
        "   - 仅允许 `<del>` 标签，不要用其他 HTML 标签或 Markdown。",
      );
    } else if (loopIndex === 9) {
      baseLines.push(
        "8. **本周目（第 9 次轮回）**：",
        "   - 本轮终局：主角已能看清袭击者的动作并成功反杀自保（可简要提及，勿长篇打斗）。",
        "   - 对三位路人：语气可疲惫、释然，像记录普通一天的交谈与情绪余韵；可暗示花、告别、还想把什么还回去。",
        "   - 反杀杀手与对路人的日常化记录**不矛盾**；勿写成只能二选一。",
        "9. 不要写成顿悟金句；也不要写「一切消失、自己离开」（那是第 10 周目）。",
      );
    } else if (loopIndex === 10) {
      baseLines.push(
        "8. **本周目（第 10 次轮回）是真正的终局，核心是「看见一切消失，然后自己也离开」**：",
        "   - 主角环顾这条街：花店、路人、熟悉的声音与角落……像被收走一样逐一淡去、消失，世界变得空。",
        "   - 她知道（或感到）轮回到此为止；不是怒吼着告别，而是轻轻承认：我也该走了。",
        "   - 可以写到合上笔记本、放下笔，或转身走向空处；重点是「景物先没，我再没」。",
        "9. 语气走向释然、道别。不要再制造新的悬念，不要再追问真相；这一页的功能是收束。",
        "10. 不要把「本轮记忆」未提及的情节硬编进来（例如反杀、留花、买到花等）；若记忆里没有，就只写消散与离去。",
      );
    } else {
      baseLines.push(
        "8. 不使用 HTML 标签，不使用 Markdown，不使用删除线。",
      );
    }
    baseLines.push(
      "",
      "只输出 JSON：{ \"body\": \"<这一页日记正文>\" }。不要 Markdown，不要解释，不要额外字段。",
    );
    return baseLines.join("\n");
  }

  function buildNotebookUserContent(spec) {
    const opt = spec || {};
    const tone = opt.tonePreset || {};
    const lines = [
      `当前周目：${opt.loopIndex}`,
      `页眉：${tone.headerLabel || ""}`,
    ];
    if (opt.loopIndex === 3) {
      lines.push(
        "页眉说明：「轮回 N」是本局第 N 页日记编号，不是被杀次数；此前周目 1–2 仅有莫名重开/下坠，本周目 3 才是首次在日记中确认被人杀死。",
      );
    }
    lines.push(
      `情绪方向：${tone.emotion || ""}`,
      `记忆量：${tone.memoryLevel || ""}`,
      `本轮可知道的信息边界：${tone.infoSnippet || ""}`,
      "",
      "本轮记忆整理（系统已从完整对话与终局提炼；请据此写日记，勿编造其中未列出的事实）：",
      opt.loopMemory || "（本轮几乎无可记录之事）",
    );
    if (opt.previousNoteTail) {
      lines.push("", `上一页结尾（仅供语气连续）：${opt.previousNoteTail}`);
    }
    lines.push("", "请写出这一页日记。");
    return lines.join("\n");
  }

  /* 严格校验 + 失败转 fallback。返回字符串或 null。 */
  function normalizeNotebookBody(value) {
    if (typeof value !== "string") return null;
    let body = value.trim();
    if (body.length === 0) return null;
    if (hasMetaExposure(body) || NOTEBOOK_MODEL_NAME.test(body)) return null;
    if (body.length > 800) {
      body = truncateChineseText(body, 800, 80);
    }
    if (body.length < 8) return null;
    return body;
  }

  async function runNotebookGeneration(spec) {
    const opt = spec || {};
    const loopIndex    = Number(opt.loopIndex);
    const tone         = opt.tonePreset || {};
    const previousNotebook = opt.previousNotebook || [];
    const loopMemory = notebookStoryContext(opt.loopMemory);
    const previousNoteTail = extractPreviousNoteTail(previousNotebook);
    const callGemini   = opt.callGemini;
    const signal       = opt.signal;
    const retryAttempt = Number(opt.retryAttempt) || 0;

    if (!Number.isFinite(loopIndex) || typeof callGemini !== "function") {
      return { body: null, error: "invalid_args", logId: null };
    }

    const sp = buildNotebookSystemPrompt(loopIndex, {
      isFirstVisit: tone.isFirstVisit !== false,
      notebookPromptAddendum: tone.notebookPromptAddendum || "",
    });
    const uc = buildNotebookUserContent({
      loopIndex,
      tonePreset: tone,
      loopMemory,
      previousNoteTail,
    });

    /* 注册 tone preset artifact（去重） */
    let _tonePresetLogId = null;
    if (window.AuditLog) {
      try {
        _tonePresetLogId = await window.AuditLog.registerArtifact('notebook_tone_preset', {
          loop_index: loopIndex,
          tone_preset: tone,
        }, { loopPhase: 'loop_' + loopIndex + '_notebook' });
      } catch (_) {}
    }

    const _nbT0 = Date.now();
    let raw = null;
    try {
      raw = await callGemini({
        label: `轮回 ${loopIndex} · 日记生成`,
        systemPrompt: sp,
        messages: [{ role: "user", content: uc }],
        responseSchema: NOTEBOOK_SCHEMA,
        isEndingPhase: true,
        signal,
      });
    } catch (err) {
      if (isAbortError(err)) {
        return { body: null, error: "aborted", logId: null };
      }
      console.error("[ending.js] notebook generation failed", err);
      const errType = (err && err.name) ? err.name : "Error";
      /* ─── AuditLog: diary_generation 失败（API错误）──────────── */
      let _nbErrLogId = null;
      if (window.AuditLog) {
        try {
          const _nbSrcIds = [
            window.AuditLog.getLoopMemoryLogId(),
            _tonePresetLogId,
            window.AuditLog.getDiaryLogId(),
            opt.prevFailedLogId || null,
          ].filter(Boolean);
          _nbErrLogId = await window.AuditLog.write('diary_generation', {
            loop_index:        loopIndex,
            tone_preset_log_id: _tonePresetLogId,
            loop_memory_input: loopMemory,
            previous_note_tail: previousNoteTail,
            system_prompt_full: sp,
            raw_ai_output:     null,
            raw_body:          null,
            normalized_body:   null,
            source_out:        'fallback',
            retry_attempt:     retryAttempt,
          }, {
            label:     '\u8F6E\u56DE' + loopIndex + '\u00B7\u65E5\u8BB0\u751F\u6210',
            status:    'error',
            error:     err && err.message ? String(err.message) : String(err),
            durationMs: Date.now() - _nbT0,
            loopPhase: 'loop_' + loopIndex + '_notebook',
            sourceIds: _nbSrcIds,
          });
        } catch (_) {}
      }
      /* ─────────────────────────────────────────────────────────── */
      return { body: null, error: `api_${errType}`, logId: _nbErrLogId };
    }

    if (!raw || typeof raw !== "object") {
      let _nbEmptyLogId = null;
      if (window.AuditLog) {
        try {
          const _nbSrcIds = [
            window.AuditLog.getLoopMemoryLogId(),
            _tonePresetLogId,
            window.AuditLog.getDiaryLogId(),
          ].filter(Boolean);
          _nbEmptyLogId = await window.AuditLog.write('diary_generation', {
            loop_index: loopIndex, tone_preset_log_id: _tonePresetLogId,
            loop_memory_input: loopMemory, previous_note_tail: previousNoteTail,
            system_prompt_full: sp, raw_ai_output: null, raw_body: null,
            normalized_body: null, source_out: 'fallback', retry_attempt: retryAttempt,
          }, {
            label: '\u8F6E\u56DE' + loopIndex + '\u00B7\u65E5\u8BB0\u751F\u6210',
            status: 'error', error: 'empty_response',
            durationMs: Date.now() - _nbT0,
            loopPhase: 'loop_' + loopIndex + '_notebook',
            sourceIds: [window.AuditLog.getLoopMemoryLogId(), _tonePresetLogId].filter(Boolean),
          });
        } catch (_) {}
      }
      return { body: null, error: "empty_response", logId: _nbEmptyLogId };
    }
    const normalized = normalizeNotebookBody(raw.body);
    if (!normalized) {
      let _nbInvalidLogId = null;
      if (window.AuditLog) {
        try {
          _nbInvalidLogId = await window.AuditLog.write('diary_generation', {
            loop_index: loopIndex, tone_preset_log_id: _tonePresetLogId,
            loop_memory_input: loopMemory, previous_note_tail: previousNoteTail,
            system_prompt_full: sp, raw_ai_output: JSON.stringify(raw), raw_body: raw.body || null,
            normalized_body: null, source_out: 'fallback', retry_attempt: retryAttempt,
          }, {
            label: '\u8F6E\u56DE' + loopIndex + '\u00B7\u65E5\u8BB0\u751F\u6210',
            status: 'error', error: 'invalid_body',
            durationMs: Date.now() - _nbT0,
            loopPhase: 'loop_' + loopIndex + '_notebook',
            sourceIds: [window.AuditLog.getLoopMemoryLogId(), _tonePresetLogId].filter(Boolean),
          });
        } catch (_) {}
      }
      return { body: null, error: "invalid_body", logId: _nbInvalidLogId };
    }
    /* 成功 */
    let _nbOkLogId = null;
    if (window.AuditLog) {
      try {
        const _nbOkSrcIds = [
          window.AuditLog.getLoopMemoryLogId(),
          _tonePresetLogId,
          window.AuditLog.getDiaryLogId(),
          opt.prevFailedLogId || null,
        ].filter(Boolean);
        _nbOkLogId = await window.AuditLog.write('diary_generation', {
          loop_index:        loopIndex,
          tone_preset_log_id: _tonePresetLogId,
          loop_memory_input: loopMemory,
          previous_note_tail: previousNoteTail,
          system_prompt_full: sp,
          raw_ai_output:     JSON.stringify(raw),
          raw_body:          raw.body,
          normalized_body:   normalized,
          source_out:        'ai',
          retry_attempt:     retryAttempt,
        }, {
          label:     '\u8F6E\u56DE' + loopIndex + '\u00B7\u65E5\u8BB0\u751F\u6210',
          status:    'ok',
          durationMs: Date.now() - _nbT0,
          loopPhase: 'loop_' + loopIndex + '_notebook',
          sourceIds: _nbOkSrcIds,
        });
        if (_nbOkLogId) window.AuditLog.setDiaryLogId(_nbOkLogId);
      } catch (_nbOkErr) {
        console.warn('[AuditLog] diary_generation log failed', _nbOkErr);
      }
    }
    /* ─────────────────────────────────────────────────────────── */
    return { body: normalized, error: null, logId: _nbOkLogId };
  }

  async function runEndingPostStage(characters, histories, p3Results, participationMap, callGemini, signal) {
    endingState.loopSummary = null;

    const memoryTask = (async () => {
      try {
        const s = await runLoopMemory(characters, histories, p3Results, participationMap, callGemini, signal);
        if (signal && signal.aborted) return;
        endingState.loopSummary = s;
        if (s && typeof s === "string" && s.trim()) {
          await runReleaseGateAssessments(characters, histories, callGemini, signal);
        }
      } catch (err) {
        if (!isAbortError(err)) {
          console.error("[ending.js] loop memory failed", err);
        }
      }
    })();

    const subconsciousTask = (async () => {
      try {
        await runAllSubconsciousSettlements(characters, histories, participationMap, callGemini, signal);
      } catch (err) {
        if (!isAbortError(err)) {
          console.error("[ending.js] subconscious settlements failed", err);
        }
      }
    })();

    /* F-004c：notebook 在 memoryTask 完成后生成（输入为记忆层，不再截断对话）。 */
    const notebookTask = (async () => {
      if (!window.LoopState || !window.NotebookConfig) return;
      if (typeof window.LoopState.replaceLastNotebookEntry !== "function") return;

      const loopIndex = (typeof window.LoopState.getLoopIndex === "function")
        ? window.LoopState.getLoopIndex()
        : 1;
      const tone = resolveNotebookTonePreset(loopIndex);
      if (!tone) return;

      if (shouldUseDefaultNotebookText()) {
        if (signal && signal.aborted) return;
        applyDefaultNotebookEntry(loopIndex, tone, null);
        return;
      }

      try {
        await memoryTask;
      } catch (_) {}

      if (signal && signal.aborted) return;

      const loopMemory = endingState.loopSummary || "（本轮记忆整理未完成或为空）";
      // 取除最后一条 fallback 之外的历史（runEnding 已 append 占位）
      const allEntries = (typeof window.LoopState.getNotebookEntries === "function")
        ? window.LoopState.getNotebookEntries()
        : [];
      const previousNotebook = allEntries.slice(0, Math.max(0, allEntries.length - 1));

      try {
        const result = await runNotebookGeneration({
          loopIndex,
          tonePreset: tone,
          loopMemory,
          previousNotebook,
          callGemini,
          signal,
        });
        if (signal && signal.aborted) return;
        if (result.body) {
          markNotebookVisitComplete(loopIndex);
          window.LoopState.replaceLastNotebookEntry({
            loopIndex,
            headerLabel: tone.headerLabel,
            body: result.body,
            tonePreset: tone,
            generatedAt: new Date().toISOString(),
            source: "ai",
            error: null,
          });
        } else if (result.error && result.error !== "aborted") {
          // 失败：保留 fallback，但更新 error 字段以便排查
          window.LoopState.replaceLastNotebookEntry({
            loopIndex,
            headerLabel: tone.headerLabel,
            body: "",
            tonePreset: tone,
            generatedAt: new Date().toISOString(),
            source: "fallback",
            error: result.error,
          });
        }
      } catch (err) {
        if (!isAbortError(err)) {
          console.error("[ending.js] notebook task failed", err);
        }
      }
    })();

    await Promise.all([memoryTask, subconsciousTask, notebookTask]);
  }

  async function retryCurrentLoopNotebookGeneration() {
    if (!window.LoopState || !window.NotebookConfig || !DialogueState) {
      return { ok: false, error: "missing_dependencies" };
    }
    if (typeof DialogueState.callGemini !== "function") {
      return { ok: false, error: "missing_call_gemini" };
    }
    if (typeof window.LoopState.getNotebookEntries !== "function" ||
        typeof window.LoopState.getLoopIndex !== "function" ||
        typeof window.LoopState.replaceLastNotebookEntry !== "function") {
      return { ok: false, error: "missing_loop_api" };
    }

    const allEntries = window.LoopState.getNotebookEntries() || [];
    const lastIndex = allEntries.length - 1;
    if (lastIndex < 0) return { ok: false, error: "no_entry" };

    const targetEntry = allEntries[lastIndex] || {};
    const loopIndex = Number(targetEntry.loopIndex);
    if (!Number.isFinite(loopIndex)) {
      return { ok: false, error: "invalid_loop_index" };
    }

    const tone = resolveNotebookTonePreset(loopIndex);
    if (!tone) return { ok: false, error: "missing_tone_preset" };

    if (shouldUseDefaultNotebookText()) {
      const applied = applyDefaultNotebookEntry(loopIndex, tone, null);
      if (applied) {
        const body = getDefaultNotebookBodyForLoop(loopIndex);
        return { ok: true, body, error: null };
      }
      return { ok: false, error: "default_notebook_failed" };
    }

    const previousNotebook = allEntries.slice(0, lastIndex);
    let loopMemory = endingState.loopSummary || "";
    if (!loopMemory && typeof window.LoopState.getLastLoopSummary === "function") {
      loopMemory = window.LoopState.getLastLoopSummary() || "";
    }
    if (!loopMemory) {
      loopMemory = "（本轮记忆整理未完成或为空）";
    }
    const signal = endingAbortController ? endingAbortController.signal : undefined;

    try {
      const result = await runNotebookGeneration({
        loopIndex,
        tonePreset: tone,
        loopMemory,
        previousNotebook,
        callGemini: DialogueState.callGemini,
        signal,
        retryAttempt: 1,
      });
      if (result && result.body) {
        window.LoopState.replaceLastNotebookEntry({
          loopIndex,
          headerLabel: tone.headerLabel,
          body: result.body,
          tonePreset: tone,
          generatedAt: new Date().toISOString(),
          source: "ai",
          error: null,
        });
        return { ok: true, body: result.body, error: null };
      }

      const errCode = (result && result.error) ? result.error : "retry_failed";
      window.LoopState.replaceLastNotebookEntry({
        loopIndex,
        headerLabel: tone.headerLabel,
        body: "",
        tonePreset: tone,
        generatedAt: new Date().toISOString(),
        source: "fallback",
        error: errCode,
      });
      return { ok: false, error: errCode };
    } catch (err) {
      if (!isAbortError(err)) {
        console.error("[ending.js] retry current loop notebook failed", err);
      }
      return { ok: false, error: isAbortError(err) ? "aborted" : "retry_exception" };
    }
  }

  /* ═══════════════════════════════════════════════════════════
     PRODUCER  —  sequential API calls, fills slots reactively
  ═══════════════════════════════════════════════════════════ */

  async function runProducer(characters, histories, callGemini, signal) {
    const currentLoopIndex = getCurrentLoopIndex();
    const effectiveLoopIndex = endingRunMode === "loop10_cycle" ? 9 : currentLoopIndex;
    const loopCopy = getEndingCopyForLoop(effectiveLoopIndex);
    const farewellIds = getFarewellCharIdSet();
    const activeCharacters = (characters || []).filter((c) => c && c.id && !farewellIds.has(c.id));
    const participationMap = getEndingParticipationMap(activeCharacters);
    const shouldShowStage3Feedback = effectiveLoopIndex > 2;
    const stage3NpcEventBrief = getStage3NpcEventBrief(effectiveLoopIndex);
    const stage3NpcEventLine = COUNTERATTACK_FEEDBACK_LOOPS.has(effectiveLoopIndex)
      ? "你得知：街头发生伤人事件，但那位被害者完成了反击，伤人者已被反制。"
      : "你得知：方才在附近说话的那个人，被人用刀捅了。";

    const stage3Entries = activeCharacters
      .filter((c) => c && c.id && resolveCharParticipation(participationMap, c.id).showStage3Slot)
      .filter(() => shouldShowStage3Feedback)
      .map((c) => ({
        character: c,
        participation: resolveCharParticipation(participationMap, c.id),
        slot: makeSlot(c, null, null, false),
      }));

    const p3Slots = stage3Entries.map((e) => e.slot);
    const showStage3NpcSlots = p3Slots.length > 0;

    const endingSeen = window.Investigation?.noteEnding(currentLoopIndex);
    const sameStage = endingRunMode === "loop10_cycle"
      || (endingRunMode === "normal" && resolveResumeLoopIndex() === currentLoopIndex);
    const compact = sameStage && (endingSeen || window.LoopState?.isRepeatedStage?.());
    if (!compact || showStage3NpcSlots) {
      enqueue({
        type: "phase",
        label: compact ? "这一轮再次结束" : "终局",
        descs: compact ? ["熟悉的黑暗再一次落了下来。"] : [loopCopy.phase1, loopCopy.phase2, loopCopy.phase3],
        slots: p3Slots,
        showNpcSlots: showStage3NpcSlots,
      });
    }
    enqueue({
      type: "epilogue",
      label: compact ? "再睁眼，你仍回到这同一天。" : getEpilogueLabel(),
    });

    endingState.stage1Results = {};
    endingState.stage2Results = {};

    advance();

    const p3Results = {};

    for (let i = 0; i < stage3Entries.length; i++) {
      const entry = stage3Entries[i];
      const c = entry.character;
      if (!entry.participation.callStage3Judgment) {
        continue;
      }
      await sleep(0);
      try {
        const sp = [
          c.systemPrompt || "",
          "",
          "【当前事件说明（你作为路人 NPC 所知）】",
          stage3NpcEventBrief,
          "反应必须符合你的身份与性格，不要跳出人设。",
          "",
          "回答时只需要根据给定的 JSON schema 返回数据，不要加入多余解释。",
        ].join("\n");
        const uc = [
          stage3NpcEventLine,
          "在这个瞬间，你会做什么？会说一句什么话？为什么？",
          "",
          "【你和玩家的对话历史】",
          histText(histories, c.id) || "（你与玩家之间几乎没有实质对话。）",
        ].join("\n");

        const r = await callGemini({
          label: `${c.name || c.id} · 终局阶段 3`,
          systemPrompt: sp,
          messages: [{ role: "user", content: uc }],
          responseSchema: SCHEMA,
          isEndingPhase: true,
          signal,
        });

        if (signal && signal.aborted) return;
        p3Results[c.id] = r;
        fillSlot(entry.slot, r.action || "", r.line || "");
        /* ─── AuditLog: ending_stage3 成功 ──────────────────────── */
        if (window.AuditLog) {
          (async function () {
            try {
              const _s3SrcIds = window.AuditLog.getAllDialogueLogIds(c.id);
              const _s3PromptId = await window.AuditLog.registerPromptArtifact(
                c.id, c.systemPrompt || ''
              );
              if (_s3PromptId) _s3SrcIds.push(_s3PromptId);
              const _s3LogId = await window.AuditLog.write('ending_stage3', {
                character_id:       c.id,
                participation_flags: entry.participation,
                system_prompt_full: sp,
                user_content:       uc,
                raw_ai_output:      JSON.stringify(r),
                parsed_action:      r.action || '',
                parsed_line:        r.line   || '',
                parsed_reason:      r.reason || '',
              }, {
                label:     (c.name || c.id) + '\u00B7\u7EC8\u5C40\u9636\u6BB53',
                loopPhase: 'loop_' + getCurrentLoopIndex() + '_stage3',
                sourceIds: _s3SrcIds,
              });
              if (_s3LogId) window.AuditLog.setStage3LogId(c.id, _s3LogId);
            } catch (_s3Err) {
              console.warn('[AuditLog] ending_stage3 log failed', _s3Err);
            }
          })();
        }
        /* ─────────────────────────────────────────────────────── */
      } catch (err) {
        if (isAbortError(err)) {
          console.log(`[abort] ending stage 3 cancelled for ${c.id}`);
          return;
        }
        console.error(`[ending.js] stage 3 ${c.id}`, err);
        const errType = err && err.name ? err.name : "Error";
        const errMsg = err && err.message ? String(err.message) : String(err);
        p3Results[c.id] = { action: `(获取失败 · ${errType})`, line: errMsg.slice(0, 60), reason: errMsg };
        fillSlot(entry.slot, `(获取失败 · ${errType})`, errMsg.slice(0, 60));
        /* ─── AuditLog: ending_stage3 失败 ──────────────────────── */
        if (window.AuditLog) {
          window.AuditLog.write('ending_stage3', {
            character_id:       c.id,
            participation_flags: entry.participation,
            system_prompt_full: null,
            user_content:       null,
            raw_ai_output:      null,
            parsed_action:      null,
            parsed_line:        null,
            parsed_reason:      null,
          }, {
            label:     (c.name || c.id) + '\u00B7\u7EC8\u5C40\u9636\u6BB53',
            status:    'error',
            error:     errMsg,
            loopPhase: 'loop_' + getCurrentLoopIndex() + '_stage3',
            sourceIds: window.AuditLog.getAllDialogueLogIds(c.id),
          }).catch(function (_) {});
        }
        /* ─────────────────────────────────────────────────────── */
      }
    }
    endingState.stage3Results = p3Results;

    endingPostStagePromise = runEndingPostStage(
      characters,
      histories,
      p3Results,
      participationMap,
      callGemini,
      signal,
    );
    void endingPostStagePromise;
  }

  /* ═══════════════════════════════════════════════════════════
     ENTRY POINT
  ═══════════════════════════════════════════════════════════ */

  async function runEnding() {
    if (!DialogueState) return;
    if (typeof DialogueState.abortAllRequests === "function") {
      DialogueState.abortAllRequests("ending-start");
    }
    const controller = createEndingController();

    const btn = document.getElementById("ending-button");
    if (btn) { btn.disabled = true; btn.textContent = "事件进行中…"; }

    const snap           = DialogueState.getSnapshot();
    endingState.dialogueSnapshot = snap;
    const characters     = snap.characters  || [];
    const histories      = snap.dialogueHistories || {};
    const callGemini     = DialogueState.callGemini;

    // F-004a：终局触发的同时 append 当前周目的 fallback 日记 entry。
    // 这样无论用户多快点击「保存轮回记忆」/「直接开启下一轮次」，
    // archive.notebook 都已包含当前轮。F-004c 后由 AI 真生成路径覆盖。
    try {
      appendCurrentLoopFallbackEntry();
    } catch (err) {
      console.error("[ending.js] append fallback notebook entry failed", err);
    }

    createOverlay();
    await runProducer(characters, histories, callGemini, controller.signal);
  }

  function triggerEndingOnce() {
    if (endingState.triggered) return false;
    if (!DialogueState) return false;
    endingState.triggered = true;
    endingRunMode = isOnFinalLoop() ? "loop10_final" : "normal";
    void runEnding();
    return true;
  }

  function triggerLoop10CycleEnding() {
    if (endingState.triggered) return false;
    if (!DialogueState) return false;
    if (getCurrentLoopIndex() !== getFinalLoopIndex()) return false;
    if (getFinalLiberationCount() >= getRequiredFinalLiberationCount()) return false;
    endingState.triggered = true;
    endingRunMode = "loop10_cycle";
    void runEnding();
    return true;
  }

  function getRequiredFinalLiberationCount() {
    try {
      const order = window.NPCDialogue
        && window.NPCDialogue.core
        && window.NPCDialogue.core.PLAYABLE_ORDER;
      if (Array.isArray(order) && order.length > 0) return order.length;
    } catch (_) { /* ignore */ }
    return 3;
  }

  function getFinalLiberationCount() {
    try {
      if (window.LoopState && typeof window.LoopState.getLiberationCount === "function") {
        const n = Math.floor(Number(window.LoopState.getLiberationCount()));
        if (Number.isFinite(n) && n >= 0) return n;
      }
    } catch (_) { /* ignore */ }
    return 0;
  }

  function triggerFinalFarewellEnding() {
    if (!isOnFinalLoop()) return false;
    if (getFinalLiberationCount() < getRequiredFinalLiberationCount()) return false;
    return triggerEndingOnce();
  }

  function setupEndingButton() {
    const btn = document.getElementById("ending-button");
    if (!btn) return;
    const DS = window.DialogueState;
    btn.addEventListener("click", () => {
      if (endingState.triggered) return;
      if (!DS || typeof DS.advanceOrTriggerEnding !== "function") return;
      const action = DS.advanceOrTriggerEnding();
      if (action === "trigger-ending") {
        triggerEndingOnce();
      } else if (action === "trigger-loop10-cycle-ending") {
        triggerLoop10CycleEnding();
      }
    });
    window.addEventListener("beforeunload", () => {
      abortEndingRequests("beforeunload");
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", setupEndingButton);
  } else {
    setupEndingButton();
  }

  endingState.retryCurrentLoopNotebookGeneration = retryCurrentLoopNotebookGeneration;
  endingState.triggerFinalFarewell = triggerFinalFarewellEnding;
  window.EndingState = endingState;
})();
