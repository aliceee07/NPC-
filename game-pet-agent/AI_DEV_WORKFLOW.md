# Game Pet Agent · AI 工作流程说明

> **每次向 AI 提交任务、或每次启动代理跑测试之前，请先读本文档。**  
> 本文档是 [`game-pet-agent`](../game-pet-agent/) 子项目的人类 ↔ AI 协作协议，结构参考父项目 [`AI_DEV_WORKFLOW.md`](../AI_DEV_WORKFLOW.md)。

---

## 0. 与父项目 NPC- 的关系

| 项目 | 路径 | 职责 |
|------|------|------|
| **NPC- 主项目** | `../`（`G:\works\NPC-\`） | 浏览器 RPG Demo：对话、周目、终局、云端存档 |
| **Game Pet Agent** | `./`（本目录） | 本地桌面代理：截图 → 感知/推理 → 键鼠执行，用于**游戏测试辅助** |

**边界：**

- 改 NPC 网页对话、周目、ending → 读父项目 `AI_DEV_WORKFLOW.md`，**不要**在本子项目乱改。
- 改截图代理、硅基流动 VLM、pyautogui → 读本目录本文档 + `docs/` 下说明。
- 本子项目**独立运行**（`python src/main.py`），不依赖 NPC 前端是否启动；测试对象可以是 NPC 网页 Demo，也可以是任意窗口。

---

## 1. 标准启动 Prompt（每次 AI 对话复制使用）

```
你是一名负责维护「Game Pet Agent」子项目的 AI 开发助手。路径：NPC-/game-pet-agent/。
在执行任何代码修改之前，请先完成以下前置阅读：

【必读（无条件）】
1. game-pet-agent/AI_DEV_WORKFLOW.md 全文 —— 本文档
2. game-pet-agent/README.md —— 当前能力与限制
3. 若涉及 Prompt / 输出格式 → docs/system-prompt-standard.md
4. 若涉及架构演进 / Phase 划分 → 阅读 Cursor 计划「GUI Grounding 优先 v3」（或 docs/requirements-phase1-2.md 了解阶段目标）

【按需阅读】
- 主程序 UI / 循环 / API 调用     → src/main.py
- 阶段需求与验收                   → docs/requirements-phase1-2.md
- 父项目 NPC 机制（仅联调测试时）  → ../ARCHITECTURE.md、../AI_DEV_WORKFLOW.md

【当前架构阶段（v3 计划，写代码前对齐）】
Phase A（优先）：Grounding 验证 — Perception(OCR+CV+VLM) → Executor → Verifier → Benchmark
Phase B：单层 Reasoner（规划+编译合并，elements≤20）
Phase C：Episodic Memory、Goal Evaluator、可选 screen_hash 缓存
v1 不做：Legacy 双模式、screen_hash 缓存、Planner/Compiler 四层拆分

【本次任务】
更新类型：[ ] Phase A 基础设施  [ ] Perception  [ ] Executor/Verifier  [ ] Benchmark
          [ ] Bug 修复  [ ] UI/配置  [ ] Prompt  [ ] 文档  [ ] 其它

具体需求：
[在此描述]

不应改变的部分（可选）：
[列出不要动的模块或行为]

【完成后自查】
- 是否违反 Phase A 范围（未擅自加 History / 多 Agent 框架）？
- CaptureMeta 坐标映射是否与 pyautogui 一致？
- Action Budget / Verifier 等待 / weak_success 规则是否与计划一致？
- 日志是否写入 logs/grounding/ 约定路径？
- 是否误改父项目 NPC- 文件？
```

---

## 2. AI 前置动作清单（每次改代码必做）

### 2.1 必读

| 步骤 | 文件 | 原因 |
|------|------|------|
| 1 | `AI_DEV_WORKFLOW.md`（本文） | 阶段边界、必守约定 |
| 2 | `README.md` | 当前 Demo 能力与启动方式 |
| 3 | `src/main.py`（至少浏览模块划分） | 单文件 monolith，改动前确认影响面 |

### 2.2 按需阅读

| 涉及范围 | 文件 |
|----------|------|
| System Prompt / JSON 输出格式 | `docs/system-prompt-standard.md` |
| 阶段 1–2 需求与验收 | `docs/requirements-phase1-2.md` |
| 联调 NPC 网页 Demo | `../index.html`、`../ARCHITECTURE.md` |
| 父项目 AI 协作规范 | `../AI_DEV_WORKFLOW.md` |
| 历史运行日志 | `logs/session_*.log` |

> **原则**：Phase A 未达标前，**不要**先堆 Reasoner / History / 多 Agent 框架。

---

## 3. 架构事实来源与阶段约束（v3）

### 3.1 第一性问题

当前瓶颈是 **Perception Quality（GUI grounding）**，不是 LLM 推理花样。  
**M1/Perception 不稳 → 后面全白搭。** Phase A 必须先证明：截图 → bbox → 点击 → Verifier 判定有效。

### 3.2 v1 目标流水线（Phase A）

```
Capture(CaptureMeta) → Perception(统一 Candidate → 融合 → SOM → stable_id)
  → Executor(+ ActionBudget) → Verifier(语义优先)
```

### 3.3 必须遵守的硬规则（写代码前定稿，不可各模块各玩各的）

| 主题 | 规则 |
|------|------|
| **PerceptionCandidate** | OCR/CV/VLM 统一输出同一 schema，再融合；禁止三套 dict |
| **融合 NMS** | IoU > 0.5 合并；有 OCR 时 **bbox 取 OCR**，label 由 VLM 补 |
| **CV 过滤** | 框内像素 std **< 15** 视为装饰丢弃；面积 0.1%–30% |
| **stable_id** | **proximity 优先**（同 semantic_type + center≤40px 继承）；hash **不含 label**，仅 fallback |
| **Verifier 顺序** | 目标元素状态 > 语义(OCR) > 局部 > 全局 hash（global_only 不算 success） |
| **Verifier 等待** | 点击后 **0.8s** 首次验证；unknown 再 **+0.5s** 第二次 |
| **weak_success** | 算有进展 → **idle_rounds 清零**；Benchmark 门禁只计 success，weak 单列 |
| **Action Budget** | `max_same_action_retry=3`，`max_round_actions=8`，`max_idle_rounds=5` |
| **Reasoner 输入** | Phase B 起，传 Top **20** elements |
| **screen_hash 缓存** | **v1 不做**，每轮全量 Perception |

### 3.4 明确不做（Phase A）

- Legacy 单 Agent / 多 Agent 双模式并存维护
- append-only HistoryStore、Planner/Compiler 四层拆分
- 全框架 RoundTrace replay
- 未验证 grounding 就上 Reasoner 自动循环

---

## 4. 人类操作员：每次运行代理前必读

> 在点击「开始」或跑 Benchmark **之前**过一遍本清单。

### 4.1 环境与安全

- [ ] 已在**测试环境**运行，非生产账号/重要存档
- [ ] 已配置硅基流动 **API Key** 与**视觉模型**（VLM 较慢时循环间隔建议 ≥ 180 秒）
- [ ] 目标窗口标题已填写（若开启「仅目标窗口激活时执行」）
- [ ] 知悉 **Ctrl+Alt+S** 全局急停；Esc 为应用内急停
- [ ] pyautogui 安全角（鼠标移到屏幕左上角可触发 failsafe）

### 4.2 测试准备（Grounding 阶段尤其重要）

- [ ] 浏览器/游戏窗口**大小固定**（如 1280×720），避免每轮布局漂移
- [ ] 确认 Windows **显示缩放**（125%/150%）已知；出问题查 `logs/grounding/round_*/capture_meta.json`
- [ ] 首次 Phase A：优先用 **Human-in-the-loop**（选人看 marked 图 → 选 ID → 点 → 看 Verifier），不要一上来全自动

### 4.3 跑完怎么查

| 现象 | 先看 |
|------|------|
| 完全没点击 | `logs/grounding/round_*/perception.json` 是否 elements 为空 |
| 点了没反应 | `verify.json` 的 `primary_signal`、`status` |
| 反复点同一按钮后停了 | `budget.json` — Action Budget 正常刹车 |
| 点偏 | `marked.jpg` + `capture_meta.json` 的 scale/dpi |

### 4.4 日志位置

```
logs/
  session_*.log              # 当前 Demo 人类可读总览
  grounding/                 # Phase A 起（按计划落地）
    round_NNN/
      marked.jpg
      perception.json
      verify.json
      budget.json
```

---

## 5. 更新请求模板

### 5.1 Bug 修复

```
## Bug 修复（Game Pet Agent）

### 报错信息（原始文本）
[粘贴 traceback / HTTP 响应]

### 触发路径
[例如：多 Agent 模式 Step 3 → ReadTimeout]

### 期望行为
[描述]

### 相关日志
[logs/session_xxx.log 或 round_NNN 路径]
```

### 5.2 Phase A / 功能实现

```
## 功能实现

### 所属 Phase
[ ] Phase A  [ ] Phase B  [ ] Phase C

### 具体需求
[描述]

### 必守规则（勾选已对齐 v3）
[ ] PerceptionCandidate 统一 schema
[ ] stable_id proximity 优先
[ ] Verifier 等待 0.8s/0.5s
[ ] Action Budget 三计数器
[ ] 不引入 screen_hash 缓存（若仍为 Phase A）

### 不应改变
[列出]
```

---

## 6. 代码与项目约定

| 约定 | 内容 |
|------|------|
| 语言 | Python 3.10+ |
| 入口 | `src/main.py`（逐步拆到 `src/pipeline/`、`src/modules/`、`src/services/`） |
| API | 硅基流动 `https://api.siliconflow.cn/v1/chat/completions` |
| 执行 | pyautogui + pynput；目标窗口焦点检查 |
| 动作白名单 | `wait` / `click` / `key` / `type` / `stop`；Phase A+ 点击用 **stable_id** 非裸坐标 |
| 命名 | 函数/变量 `snake_case`；常量 `UPPER_SNAKE_CASE`；模块文件 `snake_case.py` |
| 日志 | 关键路径必须写日志；Phase A 用 `[CAP][PER][EXE][VER][BUDGET]` 标签 |
| 依赖 | 新增依赖写入 `requirements.txt` 并在 README 说明 |
| 提交 | **不要**提交 API Key、`.env`、含 Key 的日志 |

---

## 7. 文档同步规则

| 变更类型 | 需更新 |
|----------|--------|
| 启动方式、配置项、模式切换 | `README.md` |
| System Prompt / JSON 动作格式 | `docs/system-prompt-standard.md` |
| 阶段范围、验收标准 | `docs/requirements-phase1-2.md` |
| AI 协作流程、运行前清单 | 本文 `AI_DEV_WORKFLOW.md` |
| 架构阶段、模块边界 | Cursor 计划文档 + 本文 §3 |

---

## 8. AI 完成后自查清单

### 8.1 代码

- [ ] 未引入 API Key 或敏感信息到仓库
- [ ] 坐标映射：analysis 坐标 → CaptureMeta → screen 坐标，单测或手动验证过
- [ ] 异常路径有日志，不静默吞掉（尤其 Perception 空、Verifier failed、Budget 触发）
- [ ] 改动范围符合用户任务；未擅自扩大 Phase B/C 功能

### 8.2 Phase A 专项

- [ ] 三个识别源经 **PerceptionCandidate** 再融合
- [ ] Verifier 不用 global_hash 单独判 success
- [ ] weak_success 时 idle_rounds 不清零以外的逻辑正确
- [ ] Action Budget 在 Executor 前检查

### 8.3 文档

- [ ] README 或本文已更新（若行为/配置有变）
- [ ] 未误改 `../` 父项目文件

---

## 9. 父项目三 Agent 流（可选）

父目录 `NPC-` 提供 `.cursor/skills/{review,implement,deploy-check}/`。  
**仅当任务同时涉及父项目前端时**参考 `../AI_DEV_WORKFLOW.md §8`。  
本子项目 Python 任务以本文 §2–§8 为准；review skill 中的 IIFE / script 顺序规则**不适用**于本目录。

---

## 10. 快速链接

| 文档 | 路径 |
|------|------|
| 本文 | `game-pet-agent/AI_DEV_WORKFLOW.md` |
| 子项目 README | `game-pet-agent/README.md` |
| 父项目 AI 工作流 | `NPC-/AI_DEV_WORKFLOW.md` |
| 父项目架构 | `NPC-/ARCHITECTURE.md` |
| 阶段需求 | `game-pet-agent/docs/requirements-phase1-2.md` |
| 标准 System Prompt | `game-pet-agent/docs/system-prompt-standard.md` |

---

*文档随 Phase A/B/C 落地而更新。Phase 切换时务必同步修订 §3 与 §4。*
