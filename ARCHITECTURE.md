# ARCHITECTURE.md

> **人类读这份**（约 5 分钟）。AI 改代码前也先读本文 + 按需翻 [docs/ARCHITECTURE_REFERENCE.md](docs/ARCHITECTURE_REFERENCE.md)。

| 文档 | 给谁 | 内容 |
|------|------|------|
| **本文** | 人 + AI 入口 | 分层、文件地图、周目叙事入口、关键约束 |
| [ARCHITECTURE_REFERENCE.md](docs/ARCHITECTURE_REFERENCE.md) | AI / 深挖 | 完整目录树、数据流、存档 JSON、审计 API、陷阱清单 |
| [LOOP_CANON.md](docs/LOOP_CANON.md) | 改周目文案 | 叙事配置源文件 + 对照页 |
| [PORTFOLIO.md](PORTFOLIO.md) | 人 | 玩法与机制叙述 |
| [AI_DEV_WORKFLOW.md](AI_DEV_WORKFLOW.md) | 人 + AI | 提需求模板、验收清单 |
| [README.md](README.md) | 人 | 安装、启动、测试模式 |

---

## 1. 项目是什么

纯前端单页 Demo：玩家与三个 NPC 对话（Gemini / 硅基流动），建立连结后触发危机，观察 NPC 终局反应。多周目轮回 + 笔记本 + 存档续档。

**技术**：HTML + CSS + 原生 JS（IIFE），无 npm / 无构建。模块靠 `window.XXX` 通信。

---

## 2. 我想做什么 → 读什么

| 目标 | 先看 | 工具 |
|------|------|------|
| 玩 / 验收 | [README.md](README.md) | 可选 `一键启动.bat`（本机） |
| 改某周目台词、对齐叙事 | [LOOP_CANON.md](docs/LOOP_CANON.md) | 双击 **`一键测试.bat`** → 周目对照页 |
| 改对话 / AI / 颜色 | `dialogue/`、`characters.js` | `npc_test_mode=1` 跳周目 |
| 改终局 / 日记流程 | `ending.js`、`notebook-config.js` | 同上 |
| 改调查线索和地点 | `investigation-catalog.js`、`investigation.js` | `node scripts/investigation-smoke.js` |
| 改进门条件 / 分支周目 | `loop-unlock-catalog.js`、`loop-branch-router.js` | 对照页「通关条件」 |
| AI 周目放行 | `loop-release-gate.js`、[docs/RELEASE_GATE_PLAN.md](docs/RELEASE_GATE_PLAN.md) | 7/8→9、9→10；数值 fallback + AuditLog |
| 架构级大改 | 本文 + [REFERENCE](docs/ARCHITECTURE_REFERENCE.md) | `node scripts/architecture-smoke.js` |

---

## 3. 怎么跑

```bash
cp config.example.js config.local.js   # 填 API Key
cp local_server.example.py local_server.py
python local_server.py                 # http://127.0.0.1:8765
```

浏览器打开 `http://127.0.0.1:8765/index.html`。测试模式：`localStorage.setItem('npc_test_mode','1')` 后刷新。

**周目对照页**：`一键测试.bat` 或 `http://127.0.0.1:8765/tools/loop-canon-viewer/`

---

## 4. 分层（从上到下）

```
loop.js（选周目 / 续档）
  → intro（index.html 内联）
  → 主界面：dialogue/*（对外只有 DialogueState）
  → ending.js（终局）
```

**配置层**（按周目查表、不入对话状态机）：`stage-catalog`、`npc-loop-memory`、`player-mastered-info`、`notebook-config`、`loop-script`、`loop-ending-copy`、门控相关 `loop-unlock-*` 等。详见 [REFERENCE §3](docs/ARCHITECTURE_REFERENCE.md#3-核心模块与架构设计-core-modules--architecture)。

**原则**：数据层 → 对话层 → 终局层，单向依赖；外部模块**只调** `window.DialogueState`，**不要**读 `window.NPCDialogue`。

---

## 5. 文件地图（按职责）

| 层 | 主要文件 | 一句话 |
|----|----------|--------|
| 入口 | `index.html` | 唯一页面；`<script>` 顺序 = 依赖 |
| 周目 | `loop.js` | `LoopState`、存档注入、选周目 UI |
| 角色 | `characters.js` | `NPCConfig`、颜色、candor、`injectSubconscious` |
| 对话 | `dialogue/*.js` + `dialogue.js` | `DialogueState`、`callGemini`、DOM |
| 终局 | `ending.js` | 分屏叙事、结算、日记生成 |
| 终局文案 | `loop-ending-copy.js` | phase1–3 / epilogue 按周目 |
| 周目叙事 | `player-mastered-info.js`、`npc-loop-memory.js`、`notebook-config.js`、`loop-script.js` | 见 [LOOP_CANON](docs/LOOP_CANON.md) |
| 调查 | `investigation-catalog.js`、`investigation.js`、`investigation-ui.js` | 按阶段的证词、地点、调查进度和推进入口 |
| 门控 | `loop-unlock-catalog.js`、`loop-branch-router.js`、`loop-unlock-gate.js`、`loop-release-gate.js` | 调查解锁、6→7/8 分支和原有光值 / AI 判定 |
| 审计 | `audit-log.js`、`log-restore.js` | NDJSON；续接存档；端口/API 对齐见 [REFERENCE §9.8](docs/ARCHITECTURE_REFERENCE.md#98-auditlog-与-logrestore-端口--api-对齐说明) |
| 云端（可选） | `cloud-sync.js`、`save-adapter.js`、`backend/` | 登录与云存档 |

完整文件名列表见 [REFERENCE §2 目录树](docs/ARCHITECTURE_REFERENCE.md#2-核心目录结构完整树)。

---

## 6. 周目叙事（LOOP CANON）

叙事分布在多个 `*.js`，**八月十五**为公历锚点。不要在对照页或本文里复制第二份正文。

| 资源 | 路径 |
|------|------|
| 索引 | [docs/LOOP_CANON.md](docs/LOOP_CANON.md) |
| 对照页 | [tools/loop-canon-viewer/](tools/loop-canon-viewer/index.html) |
| 一键打开 | 根目录 `一键测试.bat` |

**改文案只改这些**：`player-mastered-info.js`（掌握的信息双轨）、`npc-loop-memory.js`（潜意识感受）、`characters.js`、`notebook-config.js`、`loop-script.js`、`loop-ending-copy.js`、门控表、`index.html` intro；`ending.js` 只写流程。

**改完必做**：刷新对照页 → 看周目 1/3/6/9 × 三角色 → `node scripts/architecture-smoke.js`。

---

## 7. 关键约束（踩坑摘要）

1. **`<script>` 顺序不可乱** — `log-restore.js` 必须在 `dialogue/core.js` 之前；`loop-ending-copy.js` 在 `ending.js` 之前；`loop.js` 在内联 intro 之前。完整列表见 [REFERENCE §3.2](docs/ARCHITECTURE_REFERENCE.md#32-模块依赖关系)。

2. **`injectSubconscious` 必须幂等** — 以 `_originalSystemPrompt` 为基准**赋值覆盖**，禁止 `+=`（多次导入会叠补丁）。

3. **`closingStreaks` 单局不可逆** — 跨周目由 `resetForNewLoop` 清零。

4. **`window.NPCDialogue` 是对话层内部** — `ending.js` / `loop.js` 只用 `DialogueState`。

5. **笔记本图标** — 须在 `LoopState.start()` / `finishLoopSelect()` 后再 `syncPanelVisibility()`（勿在首屏 IIFE 定死隐藏）。

6. **审计日志双服务** — 本地页在 `:8765`（`local_server.py`）；云端 API 在 `:8090`（`backend/server.py`，可选）。默认本地下二者对齐；配 `NPC_CLOUD_BASE_URL` 时 `AuditLog` 与 `LogRestore` 都优先走云端基址，未配置时回退 8765，见 [REFERENCE §9.8](docs/ARCHITECTURE_REFERENCE.md#98-auditlog-与-logrestore-端口--api-对齐说明)。

更多陷阱、存档字段、审计 API：[REFERENCE §5–§10](docs/ARCHITECTURE_REFERENCE.md)。

---

## 8. 开发协作

- 向 AI 提需求：按 [AI_DEV_WORKFLOW.md](AI_DEV_WORKFLOW.md) 标准 Prompt。
- 架构变更：更新本文或 REFERENCE 对应节，勿留「文档漂移」。
- 验收：`dev-notes/00_acceptance-checklist.md`

---

*最后更新：2026-06-03（文档拆分为人类入口 + REFERENCE 深度卷）。*
