const API = "/v3/api";
const SAVE_KEY = "npc-v3.session.v1";
const ATTRIBUTES = { insight: "洞察", rapport: "交涉", adapt: "应变" };
const GRADES = {
  ordinary: "普通完成",
  excellent: "优秀完成",
  perfect: "完美完成",
  failure: "失败",
  death: "死亡",
};

const ui = Object.fromEntries([
  "play-main", "welcome", "welcome-title", "game", "request-status", "game-error",
  "error-message", "retry-request", "dismiss-error", "import-save", "export-save",
  "save-file", "start-form", "model-mode", "seed", "start-game", "stage-label",
  "stage-progress", "remaining", "action-points", "story-title", "story-premise",
  "objective", "objective-complete", "discovered-fact", "fact-title", "fact-text",
  "transcript-panel", "transcript", "turn-announcement", "actions", "choices",
  "wait-action", "settle-prompt", "settle-round", "free-form", "free-text",
  "talk-mode", "talk-target", "free-text-label", "send-action", "memory-link", "settlement", "settlement-grade", "settlement-title", "settlement-text",
  "next-round", "new-journey", "player-xp", "player-stats", "growth", "growth-label",
  "growth-buttons", "people", "journal", "journal-count", "journal-empty", "journal-help",
  "memories", "mode-notices",
].map((id) => [id, document.getElementById(id)]));

const modes = new Map();
const selectedMemories = new Set();
let view = null;
let busy = false;
let retry = null;
let storageNotice = "";

class RequestError extends Error {
  constructor(message, status = 0, code = "") {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function request(url, body) {
  const options = { headers: { Accept: "application/json" }, cache: "no-store" };
  if (body !== undefined) {
    options.method = "POST";
    options.headers["Content-Type"] = "application/json";
    options.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(url, options);
  } catch {
    throw new RequestError("暂时连不上本地游戏。请重试。");
  }

  let result;
  try {
    result = await response.json();
  } catch {
    throw new RequestError("本地游戏没有返回可用的回应。", response.ok ? 502 : response.status);
  }

  if (!response.ok) {
    throw new RequestError(
      result?.error?.message || "本地游戏回应失败（" + response.status + "）。",
      response.status,
      result?.error?.code,
    );
  }
  return result;
}

function block(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function renderList(element, entries, create) {
  element.replaceChildren(...entries.map(create));
}

function setText(id, value) {
  ui[id].textContent = value;
}

function readSession() {
  try {
    return localStorage.getItem(SAVE_KEY);
  } catch {
    storageNotice = "浏览器无法记住当前存档。请导出存档以便续玩。";
    return null;
  }
}

function rememberSession(id) {
  try {
    if (id) localStorage.setItem(SAVE_KEY, id);
    else localStorage.removeItem(SAVE_KEY);
    storageNotice = "";
  } catch {
    storageNotice = "浏览器无法记住当前存档。请导出存档以便续玩。";
  }
}

function sessionUrl(id) {
  return API + "/sessions/" + encodeURIComponent(id);
}

function syncControls() {
  ui["play-main"].setAttribute("aria-busy", String(busy));
  ui["model-mode"].disabled = busy || !modes.size;
  ui["seed"].disabled = busy;
  ui["start-game"].disabled = busy || !modes.get(ui["model-mode"].value)?.available;
  ui["import-save"].disabled = busy;
  ui["export-save"].disabled = busy || !view;
  for (const control of ui.game.querySelectorAll("button, input, textarea, select")) {
    control.disabled = busy || control.dataset.maxed === "true";
  }
}

function clearError() {
  ui["game-error"].hidden = true;
  ui["retry-request"].hidden = true;
  setText("error-message", "");
  retry = null;
}

function showError(message, retryAction) {
  retry = retryAction;
  ui["game-error"].hidden = false;
  ui["retry-request"].hidden = !retry;
  setText("error-message", message);
}

async function perform(operation, status, { retryable = false, origin = document.activeElement } = {}) {
  if (busy) return;
  clearError();
  busy = true;
  ui["request-status"].hidden = false;
  setText("request-status", status);
  syncControls();

  let focus;
  try {
    focus = await operation();
  } catch (error) {
    const temporary = error instanceof RequestError && (error.status === 0 || error.status >= 500);
    const retryAction = retryable && temporary
      ? () => perform(operation, status, { retryable, origin })
      : null;
    showError(error.message || "操作未完成。", retryAction);
    focus = origin;
  } finally {
    busy = false;
    ui["request-status"].hidden = true;
    setText("request-status", "");
    syncControls();
  }

  if (focus?.isConnected && !focus.disabled) focus.focus({ preventScroll: true });
}

function renderOptions(options) {
  modes.clear();
  for (const mode of options.modes) modes.set(mode.id, mode);
  renderList(ui["model-mode"], [...modes.values()], (mode) => {
    const option = block("option", "", mode.label + (mode.available ? "" : "（未配置）"));
    option.value = mode.id;
    option.disabled = !mode.available;
    return option;
  });

  const defaultMode = modes.get(options.defaultMode);
  if (defaultMode?.available) ui["model-mode"].value = defaultMode.id;
}

function renderScene() {
  const { stage, story, remaining, objectiveMet, fact } = view;
  setText("stage-label", "阶段 " + (stage.index + 1) + " / " + stage.total + " · " + stage.title);
  renderList(ui["stage-progress"], Array.from({ length: stage.total }, (_, index) => index), (index) => {
    const marker = block("span", "stage-step");
    if (index === stage.index) marker.classList.add("is-current");
    if (index < stage.index) marker.classList.add("is-past");
    return marker;
  });
  ui.remaining.dataset.low = String(remaining <= 2);
  setText("action-points", remaining + " / " + story.budget);
  setText("story-title", story.title);
  setText("story-premise", story.premise);
  setText("objective", story.objective);
  const alternative = view.grade === "perfect" && !objectiveMet;
  ui["objective-complete"].hidden = !objectiveMet && !alternative;
  setText("objective-complete", alternative ? "另一种解法" : "已达成");
  ui["discovered-fact"].hidden = !fact;
  setText("fact-title", fact?.title || "");
  setText("fact-text", fact?.text || "");
}

function actorName(roll) {
  return view.people.find((person) => person.id === roll.actor)?.name || "你";
}

function renderRoll(resolution) {
  const { roll, success } = resolution;
  const modifier = roll.modifier ? (roll.modifier > 0 ? " + " : " − ") + Math.abs(roll.modifier) : "";
  const equation = roll.dice.join(" + ") + " + " + roll.attributeValue + modifier + " = " + roll.total;
  const label = actorName(roll) + " · " + ATTRIBUTES[roll.attribute] + "，" + equation +
    " / 难度 " + roll.dc + (success ? " · 成功" : " · 失败");
  return block("p", success ? "roll" : "roll is-failure", label);
}

function renderEvent(event) {
  const item = block("li", "event");
  if (event.action) item.append(block("p", "event-action", event.action));
  if (event.text) item.append(block("p", "event-text", event.text));
  if (event.npc) {
    const quote = block("div", "npc-line");
    quote.append(block("strong", "npc-name", event.npc.name));
    if (event.npc.text) quote.append(block("p", "npc-quote", event.npc.text));
    if (event.npc.offer) quote.append(block("p", "npc-offer", "提议 · " + event.npc.offer));
    item.append(quote);
  }
  if (event.resolution?.roll) item.append(renderRoll(event.resolution));
  return item;
}

function renderEvents(announce) {
  const entries = view.events.filter((event) => event.type !== "opening" || event.text !== view.story.premise);
  ui["transcript-panel"].hidden = entries.length === 0;
  renderList(ui.transcript, entries, renderEvent);
  ui.transcript.scrollTop = ui.transcript.scrollHeight;

  if (announce) {
    const last = entries.at(-1);
    if (last) {
      setText("turn-announcement", [last.action, last.text, last.npc?.text].filter(Boolean).join("。"));
    }
  }
}

function choiceTag(content, className = "") {
  return block("span", ("choice-tag " + className).trim(), content);
}

function renderChoice(choice) {
  const card = block("li");
  const option = block("button", "choice");
  option.type = "button";
  option.dataset.actionId = choice.id;
  const tags = block("span", "choice-tags");
  tags.append(choiceTag(choice.cost ? choice.cost + " 点" : "免费"));
  if (choice.check) {
    const { attribute, dc, modifier } = choice.check;
    const acting = choice.interaction === "assist" ? view.people.find(person => person.id === choice.npc) : null;
    const points = (acting?.attributes ?? view.player.attributes)[attribute];
    const bonus = points + modifier;
    let successes = 0;
    for (let first = 1; first <= 6; first += 1) {
      for (let second = 1; second <= 6; second += 1) {
        if (first + second + bonus >= dc) successes += 1;
      }
    }
    const bonusLabel = bonus < 0 ? " − " + Math.abs(bonus) : " + " + bonus;
    const name = acting ? acting.name + "的" + ATTRIBUTES[attribute] : ATTRIBUTES[attribute];
    tags.append(choiceTag(name + " · 2d6" + bonusLabel + " ≥ " + dc, "is-risk"));
    tags.append(choiceTag("掷骰成功约 " + Math.round(successes / 36 * 100) + "%", "is-risk"));
  } else {
    tags.append(choiceTag("免检定", "is-safe"));
  }
  if (choice.memoryCount) tags.append(choiceTag("需引用 " + choice.memoryCount + " 条记忆"));
  option.append(block("span", "choice-title", choice.label));
  if (choice.hint) option.append(block("span", "choice-hint", choice.hint));
  option.append(tags);
  option.addEventListener("click", () => act("quick", { actionId: choice.id }));
  card.append(option);
  return card;
}

function syncInputMode() {
  const talking = Boolean(ui["talk-target"].value);
  setText("free-text-label", talking ? "你要说什么" : "你要做什么");
  ui["free-text"].placeholder = talking ? "写下你想对这个人说的话。" : "写下你要做的事。你也可以直接写「小一，你好」。";
  setText("send-action", talking ? "说话" : "执行行动");
  ui["memory-link"].hidden = talking || !view.choices.some((choice) => choice.memoryCount > 0);
}

function renderTalkTargets() {
  const target = ui["talk-target"];
  const selected = target.value;
  const present = view.people.filter((person) => person.here);
  ui["talk-mode"].hidden = !present.length;
  renderList(target, [{ id: "", name: "" }, ...present], ({ id, name }) => {
    const option = block("option", "", id ? "和" + name + "说话" : "自由行动");
    option.value = id;
    return option;
  });
  if (present.some((person) => person.id === selected)) target.value = selected;
  syncInputMode();
}

function renderActions() {
  ui.actions.hidden = Boolean(view.grade);
  ui["wait-action"].hidden = view.remaining < 1;
  const choices = view.choices.filter((choice) => choice.id !== "wait");
  renderList(ui.choices, choices, renderChoice);
  ui["settle-prompt"].hidden = !view.canSettle;
  ui["settle-round"].hidden = !view.canSettle;
  renderTalkTargets();
  ui.settlement.hidden = !view.grade;
  if (!view.grade) return;

  const grade = GRADES[view.grade];
  const title = view.settlement?.title || grade;
  setText("settlement-grade", grade);
  ui["settlement-grade"].hidden = title.includes(grade);
  setText("settlement-title", title);
  setText("settlement-text", view.settlement?.text || "");
  ui["next-round"].hidden = view.won;
  ui["new-journey"].hidden = !view.won;
  setText("next-round", view.settlement?.stageAdvanced ? "进入下一阶段" : "同一阶段再试一轮");
}

function renderPlayer() {
  setText("player-xp", "经验 " + view.player.xp + " / 3");
  renderList(ui["player-stats"], Object.entries(ATTRIBUTES), ([attribute, label]) => {
    const item = block("div", "attribute");
    item.append(block("dt", "", label), block("dd", "", view.player.attributes[attribute]));
    return item;
  });
  ui.growth.hidden = !view.player.unspent;
  setText("growth-label", "可分配 " + view.player.unspent + " 点");
  renderList(ui["growth-buttons"], view.player.unspent ? Object.entries(ATTRIBUTES) : [], ([attribute, label]) => {
    const control = block("button", "button button-quiet", label + " +1");
    control.type = "button";
    control.dataset.attribute = attribute;
    if (view.player.attributes[attribute] >= 4) {
      control.dataset.maxed = "true";
      control.textContent = label + " 已满";
    }
    control.addEventListener("click", () => act("grow", { attribute }));
    return control;
  });
}

function renderPerson(person) {
  const item = block("li", "person");
  const topline = block("div", "person-topline");
  const state = person.ally ? "同伴" : person.here ? "在场" : "未遇见";
  const stateLabel = block("span", "person-state", state);
  if (person.here) stateLabel.classList.add("is-here");
  if (person.ally) stateLabel.classList.add("is-ally");
  topline.append(block("strong", "", person.name), stateLabel);

  const details = block("div", "person-details");
  details.append(block("span", "", "熟悉度 " + person.familiarity));
  if (person.here && person.attributes) {
    const stats = Object.entries(ATTRIBUTES)
      .map(([attribute, label]) => label + " " + person.attributes[attribute])
      .join(" · ");
    details.append(block("span", "", stats));
  }
  item.append(topline, details);
  return item;
}

function renderMemory(memory) {
  const item = block("li");
  const label = block("label", "memory-label");
  const input = block("input");
  input.type = "checkbox";
  input.name = "memory";
  input.value = memory.id;
  input.dataset.memoryId = memory.id;
  input.checked = selectedMemories.has(memory.id);
  input.addEventListener("change", () => {
    if (input.checked) selectedMemories.add(memory.id);
    else selectedMemories.delete(memory.id);
  });
  label.append(input, block("strong", "", memory.title), block("span", "memory-text", memory.text));
  item.append(label);
  return item;
}

function renderNotebook() {
  renderPlayer();
  renderList(ui.people, view.people, renderPerson);
  const count = view.journal.length;
  setText("journal-count", count ? count + " 条" : "");
  ui["journal-empty"].hidden = count > 0;
  ui["journal-help"].hidden = count === 0 || Boolean(view.grade);
  renderList(ui.memories, view.journal, renderMemory);
}

function renderNotices() {
  const notices = [storageNotice, ...view.notices].filter(Boolean);
  ui["mode-notices"].hidden = notices.length === 0;
  renderList(ui["mode-notices"], notices, (notice) => block("li", "", notice));
}

function showView(next, { newRound = false, announce = false } = {}) {
  if (!view || view.id !== next.id || newRound) {
    selectedMemories.clear();
    ui["free-text"].value = "";
    ui["talk-target"].value = "";
    setText("turn-announcement", "");
  }

  view = next;
  rememberSession(view.id);
  ui.welcome.hidden = true;
  ui.game.hidden = false;
  ui["export-save"].hidden = false;
  renderScene();
  renderEvents(announce);
  renderActions();
  renderNotebook();
  renderNotices();
  syncControls();
}

function statusFor(action, mode) {
  if (action === "grow") return "正在分配属性点……";
  if (action === "talk") return "正在等对方回应……";
  return mode === "codex" ? "正在等待 Codex 演绎……" : "正在推进故事……";
}

function focusForAction(kind, values) {
  if (kind === "next") return ui["story-title"];
  if (kind === "grow") {
    return [...ui["growth-buttons"].children].find((button) => button.dataset.attribute === values.attribute)
      || (view.grade ? ui["next-round"] : ui["free-text"]);
  }
  if (view.grade) return ui["settlement-title"];
  if (kind === "free" || kind === "talk") return ui["free-text"];
  if (kind === "quick") {
    const option = [...ui.actions.querySelectorAll("[data-action-id]")]
      .find((button) => button.dataset.actionId === values.actionId);
    return option || (ui["transcript-panel"].hidden ? ui["free-text"] : ui.transcript);
  }
  return null;
}

function act(kind, values = {}) {
  if (busy || !view) return;
  const url = sessionUrl(view.id);
  const payload = { requestId: crypto.randomUUID(), rev: view.rev, kind, ...values };
  if (kind === "quick" || kind === "free") payload.memoryIds = [...selectedMemories];
  void perform(async () => {
    try {
      const next = await request(url + "/actions", payload);
      if (kind === "free" || kind === "talk") ui["free-text"].value = "";
      showView(next, { newRound: kind === "next", announce: ["quick", "free", "talk"].includes(kind) });
      const last = next.events.at(-1);
      if (kind === "free" && last?.type === "dialogue") {
        ui["talk-target"].value = last.npc.id;
        syncInputMode();
      }
      return focusForAction(kind, values);
    } catch (error) {
      if (error instanceof RequestError && error.code === "STALE_REVISION") {
        showView(await request(url));
        throw new RequestError("同一存档在别处更新了。已同步进度，请重新选择行动。", 409);
      }
      throw error;
    }
  }, statusFor(kind, view.mode), { retryable: true });
}

async function initialize() {
  const saved = readSession();
  renderOptions(await request(API + "/options"));
  if (!saved) return ui["start-game"];
  try {
    showView(await request(sessionUrl(saved)));
    return ui["story-title"];
  } catch (error) {
    if (error instanceof RequestError && error.status === 404) {
      rememberSession(null);
      throw new RequestError("上次的存档未找到。你可以导入同一试玩服务的备份，或开启新旅程。", 404);
    }
    throw error;
  }
}

ui["start-form"].addEventListener("submit", (event) => {
  event.preventDefault();
  if (busy) return;
  const body = { mode: ui["model-mode"].value };
  if (ui.seed.value !== "") body.seed = Number(ui.seed.value);
  void perform(async () => {
    showView(await request(API + "/sessions", body), { newRound: true });
    return ui["story-title"];
  }, statusFor("start", body.mode));
});

ui["model-mode"].addEventListener("change", syncControls);
ui["talk-target"].addEventListener("change", syncInputMode);
ui["free-form"].addEventListener("submit", (event) => {
  event.preventDefault();
  const input = ui["free-text"];
  const command = input.value.trim();
  const npcId = ui["talk-target"].value;
  if (!command) {
    input.focus();
    return;
  }
  if (npcId) act("talk", { npcId, text: command });
  else act("free", { text: command });
});

ui["wait-action"].addEventListener("click", () => act("quick", { actionId: "wait" }));
ui["settle-round"].addEventListener("click", () => act("settle"));
ui["next-round"].addEventListener("click", () => act("next"));
ui["new-journey"].addEventListener("click", () => {
  ui.game.hidden = true;
  ui.welcome.hidden = false;
  ui["export-save"].hidden = true;
  ui["start-game"].focus();
});

ui["import-save"].addEventListener("click", () => ui["save-file"].click());
ui["save-file"].addEventListener("change", () => {
  const input = ui["save-file"];
  const file = input.files[0];
  input.value = "";
  if (!file) return;
  void perform(async () => {
    let save;
    try {
      save = JSON.parse(await file.text());
    } catch {
      throw new RequestError("所选文件无法读取为 JSON 存档。", 400);
    }
    showView(await request(API + "/import", save), { newRound: true });
    return ui["story-title"];
  }, "正在导入存档……", { origin: ui["import-save"] });
});

ui["export-save"].addEventListener("click", () => {
  if (!view) return;
  const id = view.id;
  void perform(async () => {
    const save = await request(sessionUrl(id) + "/export");
    const file = new Blob([JSON.stringify(save, null, 2)], { type: "application/json" });
    const link = block("a");
    const url = URL.createObjectURL(file);
    link.href = url;
    link.download = "流浪者与三个路人-V3-" + id.slice(0, 8) + ".json";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return ui["export-save"];
  }, "正在准备存档……", { retryable: true });
});

ui["retry-request"].addEventListener("click", () => retry?.());
ui["dismiss-error"].addEventListener("click", clearError);
void perform(initialize, "正在读取本地游戏……", { retryable: true });
