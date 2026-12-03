# V3 技术结构

V3 在独立分支以 `/v3/` 启动。浏览器收到已公开的故事和可执行选项。隐藏事实、解锁规则、角色提示词和审计数据存在服务端。V2 的入口、轮回门控、历史存档及模型配置沿用其原路径。V3 从 [`characters.js`](../characters.js) 读取三人的原始伤口、压力反应、阈值和言语习惯，阶段来源为原设定的六幕。 [原作设计](../PORTFOLIO.md#完整故事)

## 模块接口

| 模块 | 输入与输出 |
| --- | --- |
| `story-content.mjs` | 固定阶段、规范记忆和六个可玩的参考谜题 |
| `prompts.mjs` | Story DM、Action Interpreter、三个角色的上下文构建基础及当幕演绎提示词 |
| `model-provider.mjs` | 使用同一 `ask({mode,role,sessionId,attempt,turn,input})` 接口转交文件或正式模型，记录来源、请求 ID、错误 |
| `game-controller.mjs` | 开局计划、输入解析、NPC 表态、调用规则、展示及审计；`getPublicView` 只投影当前可知状态 |
| `rule-engine.mjs` | `validateStory`、`startLoop`、`availableActions`、`resolveTurn`、`raiseAttribute`。骰子、成本、后果、优质结果、成长和阶段推进都由程序执行 |
| `session-store.mjs` | 保存、读取、回退上一版及密封存档导入导出 |
| `server.mjs` | 本地 HTTP、版本检查、请求去重及单进程会话队列 |
| `index.html`、`app.mjs`、`game.css` | 游戏页面、笔记本、错误恢复和键盘操作 |

## 故事 Schema

故事在开局提交，之后由规则从当前状态筛选可行动作。玩家公开目标达成后仍可行动。每份固定或生成谜题都会用程序验算三种完成等级，并检查是否有可见、免骰、无需 NPC 同意的独立解法，以及三人能否在结算前按顺序出场。矛盾状态、悬空引用、直接暴露完整事实的公开文本会被拒绝。

```text
Stage { index, id, title, priorMemories[], memory:{id,title,text}, fixture:Story }
Story { title, premise, objective, budget, appearances[], fact, goal, actions[] }
Appearance { npc, requires?:Condition, leavesWhen?:Condition, observation?:string }
Fact { flag, title, text }
Goal { ordinary:Condition, quality:Condition, perfect:Condition }
Condition { all?:flag[], any?:flag[], none?:flag[] }
Action { id, label, hint, aliases[], intentCues?[][], cost, suggested?,
         npc?, interaction?, requires?:Condition, requiresFact?, memory?:memoryId[],
         check?:{attribute,dc,modifier}, success:Effect, failure?:Effect }
Effect { flags[], text, death? }
```

隐藏结果要求本轮真实取得事实标记，再成功执行一条使用该事实、能产生通关标记的行动。`suggested:false` 的动作仍在当前规则允许的候选集中。固定故事通过别名或要同时出现的线索词识别自由输入。Codex 和 Gemini 可以解析自然说法成候选 ID。程序始终再次核查场景、资源、前置条件与所选证据。

## 独立角色对话

普通对白直接调用指定的在场角色。每次只发该角色的人设、本人当下所见、眼前的言行、熟悉度和本轮自己的近期对话。主目标、行动提示、隐藏判定条件及其他人的对话属于主持和规则。角色回复分别记录是否回答 `answers`、是否愿意帮忙 `helps`、实际台词和可选提议。普通对白进入现场记录和本人的当轮对话。需要协作的故事行动在角色同意帮忙后才执行。Codex 文件请求以 `characterId` 区分角色，正式模型也逐角色发起调用。旧中继格式的 `accepted` 仍可读取。

## 存档 Schema 与行为

| 层 | 核心字段 |
| --- | --- |
| 会话 | `version:1`、`id`、`mode`、`rev`、`createdAt`、`updatedAt`、`profile`、`loop`、`story`、`events`、`notices`、`audit`、`receipts` |
| 旅程 `profile` | 随机种子、阶段、尝试编号、玩家属性与经验、每阶段最佳评级、NPC 熟悉度和成长、笔记、通关标记 |
| 当幕 `loop` | 阶段和尝试编号、余下时间、效果标记、已做动作、依序出场、临时同伴、事实和记忆的实际使用、有效协助、随机状态、评级 |
| 审计 `audit` | 每轮完整故事配置、行动原文、解析动作和记忆、鉴定和骰点、角色答复、效果、评级、演绎、每个模型回复的来源及采用结果 |
| 公共 `events` | 当前轮的可见行动、文字反馈、角色台词和公开骰子结果 |

每个行动带 `rev` 和 `requestId`。同一会话中，队列串行处理提交。相同请求的重试返回当前视图，已执行的行动、成长和骰点只记一次。不同请求若仍引用旧版本，先刷新视图。会话文件原子替换，保存前留上一版并校验内容摘要。正式存档从同一数据目录恢复。导出对象包含 `format`、`version` 和密封 `token`，在同一目录重新导入会生成一个独立会话。日志内的 ISO 时间用于实际运行取证。

## HTTP 入口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/v3/api/options` | 启用的模型模式 |
| `POST` | `/v3/api/sessions` | `{mode,seed?}` 开局，返回玩家视图 |
| `GET` | `/v3/api/sessions/:id` | 读取公开视图 |
| `POST` | `/v3/api/sessions/:id/actions` | `{requestId,rev,kind,actionId?,text?,attribute?,memoryIds?,npcId?}` |
| `GET` | `/v3/api/sessions/:id/export` | 导出该会话的密封备份 |
| `POST` | `/v3/api/import` | 导入备份并返回新会话的公开视图 |

行动种类为 `quick`、`free`、`talk`、`settle`、`next`、`grow`。普通对白用 `talk`，提交 `npcId` 和 `text`。等待走 `quick` 且 `actionId` 为 `wait`。失败响应是 `{error:{code,message}}`。浏览器和 CLI 使用同一入口。
