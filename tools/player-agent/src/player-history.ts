/** 玩家 LLM 自维护的增量摘要记忆（runner 侧拼接，按步追加） */

export type PlayerHistoryLine = {
  step: number;
  text: string;
};

const DEFAULT_MAX_LINES = Number(process.env.PLAYER_HISTORY_MAX_LINES) || 40;
const DEFAULT_MAX_LINE_CHARS = Number(process.env.PLAYER_HISTORY_MAX_LINE_CHARS) || 200;
const DEFAULT_MAX_TOTAL_CHARS = Number(process.env.PLAYER_HISTORY_MAX_CHARS) || 2400;

export function normalizeHistoryAppend(raw: unknown): string {
  if (raw == null) return "";
  const s = String(raw).trim().replace(/\s+/g, " ");
  if (!s) return "";
  if (s.length > DEFAULT_MAX_LINE_CHARS) {
    return s.slice(0, DEFAULT_MAX_LINE_CHARS) + "…";
  }
  return s;
}

export function appendHistoryLine(
  lines: PlayerHistoryLine[],
  step: number,
  append: string
): PlayerHistoryLine[] {
  const text = normalizeHistoryAppend(append);
  if (!text) return lines.slice();
  const next = lines.concat([{ step, text }]);
  return pruneHistory(next);
}

function pruneHistory(lines: PlayerHistoryLine[]): PlayerHistoryLine[] {
  let out = lines.slice();
  while (out.length > DEFAULT_MAX_LINES) {
    out.shift();
  }
  while (out.length > 0 && formatHistoryForPrompt(out).length > DEFAULT_MAX_TOTAL_CHARS) {
    out.shift();
  }
  return out;
}

export function formatHistoryForPrompt(lines: PlayerHistoryLine[]): string {
  if (!lines.length) {
    return "（尚无记录——这是你第一次需要写 history_append）";
  }
  return lines.map((l) => `[step ${l.step}] ${l.text}`).join("\n");
}

export function historyLinesToText(lines: PlayerHistoryLine[]): string {
  return formatHistoryForPrompt(lines);
}
