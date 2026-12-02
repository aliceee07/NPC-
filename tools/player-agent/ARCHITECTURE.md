# Player Agent 测试架构

> **Source of Truth（测试专用）** — 本目录描述 AI 玩家自动化测试工具，不修改项目根 [`ARCHITECTURE.md`](../../ARCHITECTURE.md)。

生成日期：2026-05-30

---

## 1. 目标

- 由**独立玩家 LLM**扮演「不了解规则的人类」，仅根据**页面上可见**的文字与按钮决策。
- 通过 **Playwright** 打开正式 [`index.html`](../../index.html)，在运行时注入 [`player-bridge.js`](player-bridge.js)，**不**读取 `dialogue_npc.ndjson`、`DialogueState.getSnapshot()`、`window.NPCDialogue`。
- 主游戏目录 **零改动**（无 bridge script 标签、无 `DialogueState` 扩展）。

---

## 2. 目录结构

```
tools/player-agent/
├── ARCHITECTURE.md       # 本文件
├── README.md
├── package.json
├── player-bridge.js      # window.NPCPlayerBridge（浏览器内）
├── .gitignore
├── harness/
│   └── index.test.html   # 由 sync 脚本生成（可选手测入口）
├── scripts/
│   └── sync-harness-html.js
├── src/
│   ├── runner.ts         # 主循环
│   ├── player-llm.ts     # 玩家 LLM API
│   ├── inject-bridge.ts
│   ├── mount.ts
│   └── types.ts
├── prompts/
│   └── player-system.md
└── runs/                 # 步骤日志（gitignore）
```

---

## 3. 桥接挂载

### 3.1 方式 A：Playwright 注入（默认）

1. `addInitScript`：`window.NPC_SKIP_LOGIN = true`（跳过登录遮罩，不改 `config.local.js`）。
2. `addInitScript`：注入 `player-bridge.js` 全文。
3. `page.goto(`${GAME_BASE_URL}/index.html`)`。

实现：[`src/inject-bridge.ts`](src/inject-bridge.ts)、[`src/mount.ts`](src/mount.ts)。

### 3.2 方式 B：测试 HTML

```bash
node scripts/sync-harness-html.js
# 访问 http://127.0.0.1:8765/tools/player-agent/harness/index.test.html
```

在根 `index.html` 的 `loop.js` 之后插入：

```html
<script src="../player-bridge.js"></script>
```

---

## 4. `window.NPCPlayerBridge` API

| 方法 | 说明 |
|------|------|
| `getObservation(opts?)` | 返回玩家可见快照（见 §5） |
| `execute(actionId, payload?)` | 白名单动作；返回 `{ ok, error?, phase? }` |
| `waitForStable(opts?)` | Promise；等待 `blocking.thinking === false` 且 phase 稳定 |
| `getVersion()` | bridge 版本字符串 |

`opts.includeAiSidebar` 默认 `false`。

---

## 5. 观察快照 schema

```typescript
interface Observation {
  version: string;
  phase: "login" | "loop_select" | "intro" | "ending" | "notebook" | "main";
  blocking: { thinking: boolean; reason?: string };
  visible: {
    dialogue: { role: string; text: string }[];
    hints: { closing?: string; inputPlaceholder?: string; endingHint?: string };
    scene?: { activeCharacterButton?: string };
  };
  affordances: Affordance[];
}

interface Affordance {
  id: string;           // 与 execute 白名单一致
  kind: string;
  label: string;
  enabled: boolean;
  payload?: Record<string, unknown>;
}
```

**禁止**出现在快照中的字段：`currentCandor`、`systemPrompt`、`mutableSubconscious`、`loopIndex`（除非 DOM 可见，如笔记本标题）。

---

## 6. Phase 检测

| phase | DOM 条件 |
|-------|----------|
| `login` | `#login-overlay` 可见 |
| `loop_select` | `#loop-select-overlay` 可见 |
| `intro` | `#intro-overlay` 可见 |
| `ending` | `#ending-overlay` 可见 |
| `notebook` | `#notebook-overlay` 非 `hidden` |
| `main` | 以上皆否 |

---

## 7. 动作白名单（`execute`）

| actionId | payload | 行为 |
|----------|---------|------|
| `loop_select_new` | — | 点击「开启新的旅程」 |
| `loop_select_continue` | — | 点击「继续上一段记忆」 |
| `intro_continue` | — | 点击 intro 遮罩推进 |
| `switch_character` | `{ characterId: "char1"\|"char2"\|"char3" }` | 点击对应 `.character-button` |
| `send_message` | `{ text: string }` | 填写 `#player-input` 并点击 `#send-button` |
| `quick_reply` | `{ slot: 0\|1 }` | 点击 `#quick-replies` 对应按钮 |
| `ending_advance` | — | 点击终局遮罩（排除 `.eo-actions` 内控件） |
| `ending_timeline` | — | 点击 `#ending-button` |
| `notebook_open` | — | `#notebook-open-btn` |
| `notebook_close` | — | `#notebook-close-btn` |
| `notebook_prev` / `notebook_next` | — | 翻页 |
| `noop` | — | 仅等待（runner 侧也可 sleep） |

---

## 8. 玩家 LLM 协议

- 配置：环境变量见 [`README.md`](README.md)（`PLAYER_LLM_*`，与游戏 NPC Key 分离）。
- 输入（单条 user 消息，内含两段）：
  1. **当前观察快照**：`getObservation()` JSON
  2. **history**：过往各步由模型自己写的 `history_append` 拼接（`[step N] …` 一行一步）
- 输出 JSON：

```json
{
  "thinking": "简短理由",
  "action": { "id": "send_message", "payload": { "text": "你好" } },
  "history_append": "本步增量摘要，将追加到 history 末尾"
}
```

### 8.1 增量摘要记忆（history）

| 项 | 说明 |
|----|------|
| 谁写 | 玩家 LLM 每步输出 `history_append` |
| 谁存 | runner（[`src/player-history.ts`](src/player-history.ts)）按步追加，**不**写入游戏存档 |
| 谁读 | 下一步 LLM 请求的 user 消息 **history 区块末尾**（已包含此前所有行） |
| 原则 | 增量、简短；不重复整段对话；无新信息可 `""` |
| 裁剪 | 超过 `PLAYER_HISTORY_MAX_LINES` / `PLAYER_HISTORY_MAX_CHARS` 时删**最旧**行 |
| 落盘 | `runs/<id>/player-history.txt`、`player-history.json`；每步 `step_*.json` 含 before/after |

**与页面 `visible.dialogue` 的关系**：对话气泡仍每步全量给出；history 只存玩家**主观**备忘（阶段判断、跨步发现、意图等）。

无 Key 时 runner 使用**启发式**（含简短 `history_append`），仅用于冒烟。

---

## 9. Runner 循环

1. 注入 bridge → 打开游戏 URL。
2. `getObservation` → `decide`（LLM 或启发式）→ `execute`。
3. 若 `send_message` / `quick_reply` → `waitForStable`（默认 120s）。
4. 写入 `runs/<sessionId>/step_NNN.json`。
5. 终止：步数上限、`stop` 动作、或终局且无「下一轮」 affordance。

### 9.1 Checkpoint（Phase B）

- `runner --checkpoint runs/last/storage.json`：Playwright `storageState` 保存/恢复。
- 页面 `reload` 后重新注入 bridge（`addInitScript` 在 navigation 时仍生效）。

---

## 10. 与主项目边界

| 项 | 约定 |
|----|------|
| 主站 `index.html` | 不加载 bridge |
| `dialogue/public-api.js` | MVP 不扩展；DOM 执行失败再评估 |
| `scripts/architecture-smoke.js` | 不修改 |
| AuditLog | 仅事后人工对照，不参与决策 |

---

## 11. 验收

1. 主目录 `git diff` 无 `index.html` / `dialogue/` 变更。
2. `node ../../scripts/architecture-smoke.js` 仍通过。
3. 注入模式下能自动：`loop_select_new` → `intro` → 至少一条 `send_message` 或 `quick_reply`。
4. 快照无内部 candidor / prompt 字段。
