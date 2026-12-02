#!/usr/bin/env node
"use strict";

const fs = require("fs");
const path = require("path");

const PROJECT_ROOT = path.resolve(__dirname, "..");
const SRC = path.join(PROJECT_ROOT, "logs", "subconscious_settlement.ndjson");
const OUT = path.join(PROJECT_ROOT, "logs", "subconscious_settlement.readable.md");

const CHAR_NAMES = { char1: "小一", char2: "小二", char3: "三三" };
const CHAR_ORDER = ["char1", "char2", "char3"];

function extractDialogue(userContent) {
  if (!userContent) return "（无）";
  const marker = "- 本轮对话历史（你抽取关键词的唯一来源）：";
  const start = userContent.indexOf(marker);
  if (start < 0) return "（未找到对话块）";
  let text = userContent.slice(start + marker.length);
  const end = text.indexOf("</Input>");
  if (end >= 0) text = text.slice(0, end);
  return text.trim() || "（几乎没有实质对话）";
}

function extractPriorPatch(userContent) {
  if (!userContent) return null;
  const marker = "【你刚刚遇到的那个陌生人的印象";
  const start = userContent.indexOf(marker);
  if (start < 0) return null;
  let text = userContent.slice(start);
  const nl = text.indexOf("\n\n- 本轮连结深度");
  if (nl >= 0) text = text.slice(0, nl);
  const lines = text.split("\n");
  if (lines.length <= 1) return null;
  return lines.slice(1).join("\n").trim() || null;
}

function escapeCell(s) {
  return String(s || "（空）").replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function main() {
  if (!fs.existsSync(SRC)) {
    console.error("Missing:", SRC);
    process.exit(1);
  }

  const lines = fs.readFileSync(SRC, "utf8").trim().split(/\n/).filter(Boolean);
  const entries = lines.map((line) => JSON.parse(line));

  const byLoop = new Map();
  entries.forEach((row) => {
    const loop = row.loop_index ?? "?";
    if (!byLoop.has(loop)) byLoop.set(loop, []);
    byLoop.get(loop).push(row);
  });

  const loopKeys = [...byLoop.keys()].sort((a, b) => Number(a) - Number(b));
  const md = [];

  md.push("# 潜意识结算日志（可读版）");
  md.push("");
  md.push("> 源文件：`logs/subconscious_settlement.ndjson`");
  md.push(`> 共 **${entries.length}** 条记录，**${loopKeys.length}** 个周目`);
  md.push(`> 生成命令：\`node scripts/format-subconscious-log.js\``);
  md.push("");
  md.push("---");
  md.push("");
  md.push("## 字段说明");
  md.push("");
  md.push("| 字段 | 含义 | 是否进存档 / 是否影响下轮 |");
  md.push("|---|---|---|");
  md.push("| **current_candor** | 代码记录的本周目敞开心扉程度（0–6）；**不进结算 Prompt**，仅 audit / 写入存档 `dejaVuLevel` | 存档 `dejaVuLevel` → 下轮初始 candor |");
  md.push("| **deja_vu_level** | AI 自评熟悉度（0–5） | 仅本 log，存档忽略 |");
  md.push("| **subconscious_impression** | 第三人称：见到玩家时的第一印象 | 存档有，不进 Prompt |");
  md.push("| **threshold_adjustment** | 见到这类人会愿/不愿搭话 | 存档有，不进 Prompt |");
  md.push("| **next_loop_prompt_patch** | 第二人称潜意识碎片（≤50字） | 存档有，**注入 systemPrompt** |");
  md.push("");
  md.push("---");
  md.push("");

  for (const loop of loopKeys) {
    const rows = byLoop.get(loop);
    md.push(`## 第 ${loop} 周目`);
    md.push("");

    rows.sort((a, b) => {
      const ta = Date.parse(a.timestamp || "") || 0;
      const tb = Date.parse(b.timestamp || "") || 0;
      if (ta !== tb) return ta - tb;
      const ia = CHAR_ORDER.indexOf(a.payload?.character_id);
      const ib = CHAR_ORDER.indexOf(b.payload?.character_id);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
    });

    for (const row of rows) {
      const p = row.payload || {};
      const charId = p.character_id || "?";
      const charName = CHAR_NAMES[charId] || (row.label || "").split("·")[0] || charId;
      const parsed = p.raw_parsed || {};
      const out = p.mutable_subconscious_out || {};
      const ts = row.timestamp
        ? row.timestamp.replace("T", " ").replace(/\.\d+Z$/, " UTC")
        : "—";

      md.push(`### ${charName}（${charId}）`);
      md.push("");
      md.push(`- **时间**：${ts}`);
      if (row.session_id) {
        md.push(`- **Session**：\`${String(row.session_id).slice(0, 8)}…\``);
      }
      md.push(`- **状态**：${row.status || "—"} · ${row.model || "—"}`);
      md.push(`- **敞开心扉 current_candor**（仅 audit，不进结算 Prompt）：**${p.current_candor ?? "—"}** / 6`);
      md.push(`- **AI 自评 deja_vu_level**：**${parsed.deja_vu_level ?? "—"}** / 5（不进存档）`);
      if (
        p.current_candor != null &&
        parsed.deja_vu_level != null &&
        p.current_candor !== parsed.deja_vu_level
      ) {
        md.push(`- **差异**：代码 ${p.current_candor} ≠ AI ${parsed.deja_vu_level}`);
      }
      md.push("");

      const prior = extractPriorPatch(p.user_content);
      if (prior) {
        md.push("**上轮注入的动态补丁（本次结算输入里已有）：**");
        md.push("");
        md.push("> " + prior.replace(/\n/g, "\n> "));
        md.push("");
      }

      md.push("**AI 输出 · 三个叙事字段**");
      md.push("");
      md.push("| 字段 | 内容 |");
      md.push("|---|---|");
      md.push(
        "| 第一印象 | " +
          escapeCell(out.subconsciousImpression || parsed.subconscious_impression) +
          " |"
      );
      md.push(
        "| 阈值倾向 | " +
          escapeCell(out.thresholdAdjustment || parsed.threshold_adjustment) +
          " |"
      );
      md.push(
        "| **注入补丁** | **" +
          escapeCell(out.nextLoopPromptPatch || parsed.next_loop_prompt_patch) +
          "** |"
      );
      md.push("");

      md.push("<details>");
      md.push("<summary>本周目对话摘要（结算输入）</summary>");
      md.push("");
      md.push("```text");
      md.push(extractDialogue(p.user_content));
      md.push("```");
      md.push("");
      md.push("</details>");
      md.push("");
      md.push("---");
      md.push("");
    }
  }

  fs.writeFileSync(OUT, md.join("\n"), "utf8");
  console.log("Wrote", OUT);
  console.log("Lines:", md.length);
}

main();
