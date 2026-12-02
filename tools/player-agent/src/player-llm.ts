import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { formatHistoryForPrompt, normalizeHistoryAppend } from "./player-history.js";
import type { Observation, PlayerDecision, PlayerHistoryLine } from "./types.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadSystemPrompt(): string {
  const p = path.join(__dirname, "..", "prompts", "player-system.md");
  return fs.readFileSync(p, "utf8");
}

function extractJson(text: string): string {
  const trimmed = text.trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (fence) return fence[1].trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start >= 0 && end > start) return trimmed.slice(start, end + 1);
  return trimmed;
}

function buildDecision(
  thinking: string,
  actionId: string,
  payload: Record<string, unknown> | undefined,
  historyAppend: string
): PlayerDecision {
  return {
    thinking,
    action: { id: actionId, payload: payload || {} },
    history_append: normalizeHistoryAppend(historyAppend),
  };
}

export function heuristicDecision(
  obs: Observation,
  _historyLines: PlayerHistoryLine[]
): PlayerDecision {
  if (obs.blocking.thinking) {
    return buildDecision("等待 NPC", "noop", {}, "");
  }

  const enabled = obs.affordances.filter((a) => a.enabled);
  const pick =
    enabled.find((a) => a.id === "loop_select_new") ||
    enabled.find((a) => a.id === "intro_continue") ||
    enabled.find((a) => a.id === "ending_advance") ||
    enabled.find((a) => a.id === "quick_reply") ||
    enabled.find((a) => a.id === "send_message") ||
    enabled[0];

  if (!pick) {
    return buildDecision("无可操作项", "noop", {}, "");
  }

  if (pick.id === "send_message") {
    return buildDecision(
      "启发式：打个招呼",
      "send_message",
      { text: "你好，请问这条路怎么走？" },
      `阶段=${obs.phase}；向当前角色打招呼`
    );
  }

  const hist = `阶段=${obs.phase}；执行 ${pick.id}`;
  return buildDecision(
    "启发式：" + pick.label,
    pick.id,
    pick.payload ? { ...pick.payload } : {},
    hist
  );
}

function buildUserMessage(obs: Observation, historyLines: PlayerHistoryLine[]): string {
  const historyBlock = formatHistoryForPrompt(historyLines);
  const snapshot = JSON.stringify(obs, null, 2);
  return [
    "## 当前观察快照",
    snapshot,
    "",
    "## 你的增量摘要记忆（history）",
    "以下条目均为你在过往步骤末尾通过 history_append 自行追加；本轮你写的 history_append 会接在最后一行之后。",
    "",
    historyBlock,
    "",
    "请输出本步 JSON（含 thinking、action、history_append）。",
  ].join("\n");
}

export async function decidePlayerAction(
  obs: Observation,
  historyLines: PlayerHistoryLine[]
): Promise<PlayerDecision> {
  const key = process.env.PLAYER_LLM_API_KEY?.trim();
  if (!key) {
    console.warn("[player-agent] 未设置 PLAYER_LLM_API_KEY，使用启发式决策");
    return heuristicDecision(obs, historyLines);
  }

  const base = (process.env.PLAYER_LLM_BASE_URL || "https://api.siliconflow.cn/v1").replace(
    /\/$/,
    ""
  );
  const model = process.env.PLAYER_LLM_MODEL || "Qwen/Qwen2.5-72B-Instruct";
  const system = loadSystemPrompt();
  const userContent = buildUserMessage(obs, historyLines);

  const res = await fetch(`${base}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${key}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.7,
      messages: [
        { role: "system", content: system },
        { role: "user", content: userContent },
      ],
    }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Player LLM HTTP ${res.status}: ${body.slice(0, 500)}`);
  }

  const data = (await res.json()) as {
    choices?: { message?: { content?: string } }[];
  };
  const raw = data.choices?.[0]?.message?.content || "";
  let parsed: PlayerDecision & { history_append?: unknown };
  try {
    const obj = JSON.parse(extractJson(raw)) as PlayerDecision & { history_append?: unknown };
    parsed = obj;
  } catch {
    console.warn("[player-agent] LLM JSON 解析失败，回退启发式");
    return heuristicDecision(obs, historyLines);
  }

  if (!parsed.action?.id) {
    return heuristicDecision(obs, historyLines);
  }

  return buildDecision(
    String(parsed.thinking || ""),
    parsed.action.id,
    parsed.action.payload,
    parsed.history_append ?? ""
  );
}
