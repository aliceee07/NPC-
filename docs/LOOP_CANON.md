# 周目叙事配置索引（LOOP CANON）

全项目**八月十五**为公历锚点。叙事节拍分布在下列配置文件中；不要在对照页或文档里复制第二份正文。

## 对照页（推荐）

### 一键打开（Windows）

双击项目根目录 **`一键测试.bat`**：

- 若本机 `127.0.0.1:8765` 尚无服务，会自动新开「NPC-Demo-服务」窗口运行 `local_server.py`（不存在则用 `local_server.example.py`）。
- 随后用默认浏览器打开对照页。

> `*.bat` 默认在 `.gitignore` 中，仅本机使用；换机器可从同目录复制该文件。

### 手动打开

启动 `local_server.py` 后访问：

**http://127.0.0.1:8765/tools/loop-canon-viewer/**

顶栏切换周目与角色，各区块从下方源文件**实时读取**。

架构说明与 AI 对齐清单见 [ARCHITECTURE.md §6](../ARCHITECTURE.md#6-周目叙事loop-canon)。

## 配置源文件表

| 文件 | 内容 | 周目维度 |
|------|------|----------|
| [player-mastered-info.js](../player-mastered-info.js) | NPC **掌握的信息**（轨1 公共街景 1–10；轨2 自身行程 / 轮回模糊 6–8 / 现实愧疚 9–10） | 按 loop + charId |
| [npc-loop-memory.js](../npc-loop-memory.js) | NPC 潜意识**静态感受**补丁（4–6 / 7–8 / 9；1–3、10 无） | 按 loop + charId |
| [characters.js](../characters.js) | 角色基底人设与「此刻场景背景」 | 全局（含八月十五一句） |
| [notebook-config.js](../notebook-config.js) | 主角日记 AI 语气 / infoSnippet | 1–10，2+ 有 firstVisit/repeatVisit |
| [loop-script.js](../loop-script.js) | Quick reply 与测试 mock | 1–10 × 三角色 |
| [loop-ending-copy.js](../loop-ending-copy.js) | 终局 phase1–3 + epilogue | 1–10 |
| [investigation-catalog.js](../investigation-catalog.js) | 当周问题、三个 NPC 各自能说的证词、地点调查动作和拼合结论 | 按 stageId |
| [loop-unlock-catalog.js](../loop-unlock-catalog.js) + [loop-branch-router.js](../loop-branch-router.js) | 静默进门条件；6→7/8 分支 | 过渡边 |
| [index.html](../index.html) 内联 | intro：周目1 四句 / 2+「又回来了」 | 1 vs 2+ |
| [ending.js](../ending.js) | 终局流程（相位文案读 `LoopEndingCopy`） | — |

## 掌握的信息（双轨）摘要

- **轨 1**：三人对话相同的八月十五街景（酷暑、人少、艺术展氛围）。
- **轨 2a**：各 NPC 遇见玩家前自己在做什么（1–10）。
- **轨 2b**：轮回模糊认知（6–8，像主角周目 5 闪回，不点名刀/凶手）。
- **轨 2c**：明确非现实 + 三人现实中旁观之举 + 愧疚（9–10）。

注入路径：`dialogue/flow.js` → `PlayerMasteredInfo.formatDialogueBlock(loopIndex, charId)` → `dialogue/provider.js`。

## 对齐维护流程

1. 先改上表中的**配置 JS**（单一事实源）。
2. 打开对照页目视 1 / 3 / 6 / 9 等关键周目 × 三角色。
3. 需要玩法验证时再开测试模式跳周目（见 [ARCHITECTURE_REFERENCE.md §8.5](../ARCHITECTURE_REFERENCE.md)）。
4. 同步更新 [PORTFOLIO.md](../PORTFOLIO.md) 叙述摘要（非全文复制）。

## 短测路径（约 10 分钟）

1. `localStorage`: `npc_test_mode=1`
2. 跳周目 6 → 三角色各点第一条（分角色问责/疏远入口）→ mock 应为震惊/冲突，非「不认识你」；周目 7 再点「我恨你们」验证重复发泄 mock
3. 对照页确认掌握的信息含轨 2b、潜意识补丁为冲突向
