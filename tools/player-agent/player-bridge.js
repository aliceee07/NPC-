(function () {
  "use strict";

  var BRIDGE_VERSION = "1.0.0";

  function isVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.hidden) return false;
    var st = window.getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden") return false;
    var op = parseFloat(st.opacity);
    if (!isNaN(op) && op < 0.05) return false;
    var r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  }

  function byId(id) {
    return document.getElementById(id);
  }

  function detectPhase() {
    if (isVisible(byId("login-overlay"))) return "login";
    if (isVisible(byId("loop-select-overlay"))) return "loop_select";
    if (isVisible(byId("intro-overlay"))) return "intro";
    if (isVisible(byId("ending-overlay"))) return "ending";
    var nb = byId("notebook-overlay");
    if (nb && !nb.hidden && isVisible(nb)) return "notebook";
    return "main";
  }

  function readDialogue() {
    var container = byId("dialogue-history");
    if (!container) return [];
    var rows = container.querySelectorAll(".message-row");
    var out = [];
    rows.forEach(function (row) {
      var bubble = row.querySelector(".message-bubble");
      if (!bubble) return;
      var textEl = bubble.querySelector("div:last-child") || bubble;
      var text = (textEl.textContent || "").trim();
      if (!text) return;
      var role = "npc";
      if (row.classList.contains("player")) role = "player";
      else if (row.classList.contains("system")) role = "system";
      out.push({ role: role, text: text });
    });
    return out;
  }

  function readBlocking() {
    var thinking = false;
    var reason = "";
    var ta = byId("player-input");
    var sendBtn = byId("send-button");
    if (sendBtn && (sendBtn.disabled || (sendBtn.textContent || "").indexOf("思考") >= 0)) {
      thinking = true;
      reason = sendBtn.textContent || "send disabled";
    }
    if (ta && ta.disabled && (ta.placeholder || "").indexOf("思考") >= 0) {
      thinking = true;
      reason = ta.placeholder;
    }
    return { thinking: thinking, reason: reason || undefined };
  }

  function readHints(phase) {
    var hints = {};
    var closing = byId("closing-hint");
    if (closing && closing.textContent) hints.closing = closing.textContent.trim();
    var ta = byId("player-input");
    if (ta && ta.placeholder) hints.inputPlaceholder = ta.placeholder;
    if (phase === "ending") {
      var eo = byId("eo-hint");
      if (eo && eo.textContent) hints.endingHint = eo.textContent.trim();
    }
    if (phase === "notebook") {
      var hdr = byId("notebook-page-header");
      if (hdr && hdr.textContent) hints.notebookHeader = hdr.textContent.trim();
      var body = byId("notebook-page-body");
      if (body && body.textContent) {
        hints.notebookBodyPreview = body.textContent.trim().slice(0, 400);
      }
    }
    return hints;
  }

  function readActiveCharacterLabel() {
    var active = document.querySelector(".character-button.active");
    if (active) return (active.textContent || "").trim();
    return undefined;
  }

  function affordance(id, kind, label, enabled, payload) {
    return {
      id: id,
      kind: kind,
      label: label,
      enabled: !!enabled,
      payload: payload || undefined,
    };
  }

  function findButtonByText(root, text, partial) {
    if (!root) return null;
    var buttons = root.querySelectorAll("button");
    for (var i = 0; i < buttons.length; i++) {
      var t = (buttons[i].textContent || "").trim();
      if (partial ? t.indexOf(text) >= 0 : t === text) return buttons[i];
    }
    return null;
  }

  function collectAffordances(phase) {
    var list = [];

    if (phase === "login") {
      var lov = byId("login-overlay");
      var cont = findButtonByText(lov, "继续上一段记忆", false);
      var neu = findButtonByText(lov, "开启新的记忆", false);
      if (cont) list.push(affordance("login_continue", "button", cont.textContent.trim(), !cont.disabled));
      if (neu) list.push(affordance("login_new", "button", neu.textContent.trim(), !neu.disabled));
      return list;
    }

    if (phase === "loop_select") {
      var ov = byId("loop-select-overlay");
      if (!ov) return list;
      ov.querySelectorAll(".ls-option").forEach(function (btn) {
        var label = (btn.textContent || "").trim();
        if (!label) return;
        var id = "loop_select_option";
        if (label.indexOf("开启新的旅程") >= 0) id = "loop_select_new";
        else if (label.indexOf("继续上一段记忆") >= 0) id = "loop_select_continue";
        else if (label.indexOf("测试") >= 0) id = "loop_select_test_menu";
        list.push(affordance(id, "button", label, !btn.disabled));
      });
      var confirm = ov.querySelector(".ls-confirm-btn");
      if (confirm && isVisible(confirm)) {
        list.push(affordance("loop_select_test_confirm", "button", confirm.textContent.trim(), !confirm.disabled));
      }
      return list;
    }

    if (phase === "intro") {
      list.push(affordance("intro_continue", "overlay", "点击继续 intro", true));
      return list;
    }

    if (phase === "ending") {
      var hint = byId("eo-hint");
      if (hint) {
        list.push(
          affordance("ending_advance", "overlay", hint.textContent.trim() || "终局翻页", true)
        );
      }
      var eo = byId("ending-overlay");
      if (eo) {
        eo.querySelectorAll(".eo-actions .eo-btn").forEach(function (btn) {
          var label = (btn.textContent || "").trim();
          if (!label) return;
          var id = "ending_action";
          if (label.indexOf("笔记本") >= 0) id = "ending_open_notebook";
          else if (label.indexOf("再玩") >= 0) id = "ending_play_again";
          list.push(affordance(id, "button", label, !btn.disabled));
        });
      }
      return list;
    }

    if (phase === "notebook") {
      var ob = byId("notebook-open-btn");
      var cb = byId("notebook-close-btn");
      var prev = byId("notebook-prev");
      var next = byId("notebook-next");
      if (cb && isVisible(cb)) list.push(affordance("notebook_close", "button", "关闭笔记本", !cb.disabled));
      if (prev && isVisible(prev)) list.push(affordance("notebook_prev", "button", "上一页", !prev.disabled));
      if (next && isVisible(next)) list.push(affordance("notebook_next", "button", "下一页", !next.disabled));
      if (ob && isVisible(ob)) list.push(affordance("notebook_open", "button", "打开笔记本", !ob.disabled));
      return list;
    }

    /* main */
    document.querySelectorAll(".character-button").forEach(function (btn) {
      var cid = btn.getAttribute("data-character-id");
      if (!cid) return;
      list.push(
        affordance("switch_character", "button", (btn.textContent || "").trim(), !btn.disabled, {
          characterId: cid,
        })
      );
    });

    var qr = byId("quick-replies");
    if (qr && !qr.hidden) {
      qr.querySelectorAll(".quick-reply-button").forEach(function (btn, idx) {
        var line = (btn.dataset.quickText || btn.textContent || "").trim();
        list.push(
          affordance("quick_reply", "button", line || "快捷回复 " + idx, !btn.disabled, { slot: idx })
        );
      });
    }

    var ta = byId("player-input");
    var sendBtn = byId("send-button");
    var canSend =
      ta && sendBtn && !ta.disabled && !sendBtn.disabled && detectPhase() === "main";
    if (canSend) {
      list.push(affordance("send_message", "input", "说出这句（需 payload.text）", true));
    }

    var endBtn = byId("ending-button");
    if (endBtn && isVisible(endBtn)) {
      list.push(
        affordance("ending_timeline", "button", (endBtn.textContent || "").trim(), !endBtn.disabled)
      );
    }

    var nbPanel = byId("notebook-panel");
    var nbOpen = byId("notebook-open-btn");
    if (nbPanel && !nbPanel.hidden && nbOpen && isVisible(nbOpen)) {
      list.push(affordance("notebook_open", "button", "打开笔记本", !nbOpen.disabled));
    }

    return list;
  }

  function getObservation(opts) {
    opts = opts || {};
    var phase = detectPhase();
    var blocking = readBlocking();
    var visible = {
      dialogue: readDialogue(),
      hints: readHints(phase),
      scene: { activeCharacterButton: readActiveCharacterLabel() },
    };

    if (opts.includeAiSidebar) {
      var side = byId("ai-output-list");
      if (side) {
        visible.aiSidebarPreview = (side.textContent || "").trim().slice(0, 800);
      }
    }

    return {
      version: BRIDGE_VERSION,
      phase: phase,
      blocking: blocking,
      visible: visible,
      affordances: collectAffordances(phase),
    };
  }

  function clickEl(el) {
    if (!el) return { ok: false, error: "element not found" };
    el.click();
    return { ok: true, phase: detectPhase() };
  }

  function execute(actionId, payload) {
    payload = payload || {};
    var phase = detectPhase();

    try {
      switch (actionId) {
        case "noop":
          return { ok: true, phase: phase };

        case "login_continue": {
          var lov = byId("login-overlay");
          return clickEl(findButtonByText(lov, "继续上一段记忆", false));
        }
        case "login_new": {
          var lov2 = byId("login-overlay");
          return clickEl(findButtonByText(lov2, "开启新的记忆", false));
        }

        case "loop_select_new": {
          var ov = byId("loop-select-overlay");
          return clickEl(findButtonByText(ov, "开启新的旅程", true));
        }
        case "loop_select_continue": {
          var ov2 = byId("loop-select-overlay");
          return clickEl(findButtonByText(ov2, "继续上一段记忆", true));
        }
        case "loop_select_test_menu": {
          var ov3 = byId("loop-select-overlay");
          return clickEl(findButtonByText(ov3, "测试", true));
        }
        case "loop_select_test_confirm": {
          var ov4 = byId("loop-select-overlay");
          var c = ov4 && ov4.querySelector(".ls-confirm-btn");
          return clickEl(c);
        }

        case "intro_continue": {
          var intro = byId("intro-overlay");
          if (!intro) return { ok: false, error: "no intro overlay" };
          intro.click();
          return { ok: true, phase: detectPhase() };
        }

        case "switch_character": {
          var cid = payload.characterId;
          if (!cid) return { ok: false, error: "missing characterId" };
          var btn = document.querySelector(
            '.character-button[data-character-id="' + String(cid).replace(/"/g, "") + '"]'
          );
          return clickEl(btn);
        }

        case "send_message": {
          var text = String(payload.text || "").trim();
          if (!text) return { ok: false, error: "empty text" };
          var ta = byId("player-input");
          var send = byId("send-button");
          if (!ta || !send) return { ok: false, error: "input not found" };
          ta.focus();
          ta.value = text;
          ta.dispatchEvent(new Event("input", { bubbles: true }));
          return clickEl(send);
        }

        case "quick_reply": {
          var slot = Number(payload.slot);
          if (!Number.isFinite(slot)) slot = 0;
          var wrap = byId("quick-replies");
          if (!wrap) return { ok: false, error: "no quick replies" };
          var buttons = wrap.querySelectorAll(".quick-reply-button");
          var target = buttons[slot];
          return clickEl(target);
        }

        case "ending_timeline":
          return clickEl(byId("ending-button"));

        case "ending_advance": {
          var eo = byId("ending-overlay");
          if (!eo) return { ok: false, error: "no ending overlay" };
          var footer = eo.querySelector(".eo-footer") || eo.querySelector(".eo-body") || eo;
          footer.click();
          return { ok: true, phase: detectPhase() };
        }

        case "ending_open_notebook": {
          var nb = document.querySelector("#ending-overlay .eo-actions .eo-btn");
          var buttons = document.querySelectorAll("#ending-overlay .eo-actions .eo-btn");
          for (var i = 0; i < buttons.length; i++) {
            if ((buttons[i].textContent || "").indexOf("笔记本") >= 0) {
              return clickEl(buttons[i]);
            }
          }
          return { ok: false, error: "ending notebook button not found" };
        }

        case "ending_play_again": {
          var btns = document.querySelectorAll("#ending-overlay .eo-actions .eo-btn");
          for (var j = 0; j < btns.length; j++) {
            if ((btns[j].textContent || "").indexOf("再玩") >= 0) {
              return clickEl(btns[j]);
            }
          }
          return { ok: false, error: "play again not found" };
        }

        case "notebook_open":
          return clickEl(byId("notebook-open-btn"));
        case "notebook_close":
          return clickEl(byId("notebook-close-btn"));
        case "notebook_prev":
          return clickEl(byId("notebook-prev"));
        case "notebook_next":
          return clickEl(byId("notebook-next"));

        default:
          return { ok: false, error: "unknown actionId: " + actionId };
      }
    } catch (err) {
      return { ok: false, error: String(err && err.message ? err.message : err) };
    }
  }

  function waitForStable(opts) {
    opts = opts || {};
    var timeoutMs = Number(opts.timeoutMs);
    if (!Number.isFinite(timeoutMs) || timeoutMs < 1000) timeoutMs = 120000;
    var intervalMs = Number(opts.intervalMs);
    if (!Number.isFinite(intervalMs) || intervalMs < 50) intervalMs = 200;
    var startPhase = detectPhase();
    var started = Date.now();

    return new Promise(function (resolve) {
      function tick() {
        var obs = getObservation();
        if (!obs.blocking.thinking && detectPhase() === startPhase) {
          resolve({ ok: true, waitedMs: Date.now() - started, phase: obs.phase });
          return;
        }
        if (Date.now() - started >= timeoutMs) {
          resolve({
            ok: false,
            timeout: true,
            waitedMs: Date.now() - started,
            phase: detectPhase(),
          });
          return;
        }
        setTimeout(tick, intervalMs);
      }
      tick();
    });
  }

  window.NPCPlayerBridge = {
    getVersion: function () {
      return BRIDGE_VERSION;
    },
    getObservation: getObservation,
    execute: execute,
    waitForStable: waitForStable,
  };
})();
