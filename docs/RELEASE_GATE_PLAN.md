# AI Release Gate — 实现规划（Post-Demo）

> **状态**：已实现（2026-06-03）。`loop-release-gate.js` + `meta.releaseGateVerdicts` + `release_gate_assessment` 审计。  
> **目的**：用可审计的 AI 结构化判定，替代或增强纯数值周目门控（尤其 7/8→9、9→10），并与现有 `runLoopMemory`、静默门控、`AuditLog` 对齐。

---

## 1. 范围与原则

| 原则 | 说明 |
|------|------|
| 独立模块 | 新增 `loop-release-gate.js`（IIFE + `window.LoopReleaseGate`），**不**把判定逻辑塞进 `dialogue.js` / `ending.js` 主流程 |
| 数值 fallback | AI 超时、解析失败、无 API Key、测试模式等路径必须可回落到现有确定性规则 |
| 全量审计 | 每次 gate 调用写入 `AuditLog`（新 feature），含输入摘要、原始 JSON、归一化 verdict、fallback 原因 |
| 测试可重复 | `npc_test_mode=1` 使用 **deterministic mock**（按 `loopIndex` + `fromLoop` + 指标快照 hash 固定输出） |
| 静默门控 | 与现有一致：未放行仍 **停留当前周目**，不向玩家弹「未达标」 |

**本阶段不做的**：第四角色 / 杀手 UI；改写 `LoopUnlockCatalog` 其余 1→8 数值行（除非后续单独立项）。

---

## 2. 模块边界

```
ending.js (runLoopMemory 完成后)
    → LoopReleaseGate.assess({ gateId, loopIndex, loopMemory, dialogueDigests, metrics, signal })
         ├─ 构建 prompt + responseSchema
         ├─ callGemini（或测试 mock）
         ├─ AuditLog.write('release_gate_assessment', …)
         └─ 返回 ReleaseGateVerdict

loop-unlock-gate.js / loop-branch-router.js
    → resolveNextLoopIndex 前查询缓存 verdict（见 §4）
```

### 2.1 建议文件

| 文件 | 职责 |
|------|------|
| `loop-release-gate.js` | 评估入口、schema 校验、fallback 链、mock |
| `loop-release-gate-copy.js`（可选） | Prompt 文案、判定 rubric（释然/放下/愿意告别） |
| `ending.js`（小改） | 终局后触发 `assess`；`TODO(release-gate)` 处 9→10 改读 verdict |
| `loop-branch-router.js`（小改） | `canEnterLoop9`：数值通过后再问 AI verdict |
| `audit-log.js`（小改） | `ALLOWED_FEATURES` 增加 `release_gate_assessment` |
| `loop.js`（小改） | `meta.releaseGateVerdicts` 或按 gateId 缓存（可进 archive） |

### 2.2 对外 API（草案）

```javascript
window.LoopReleaseGate = {
  /** @param {{ gateId: string, fromLoop: number, toLoop: number, loopMemory: string, dialogueDigests: object, metrics: object, signal?: AbortSignal }} spec */
  assess: async function (spec) { /* → ReleaseGateVerdict */ },

  /** 读缓存 / 存档中的最近一次 verdict（无则 null） */
  getCachedVerdict: function (gateId) { /* … */ },

  /** 测试模式固定 mock */
  getDeterministicMockVerdict: function (spec) { /* … */ },
};
```

### 2.3 `ReleaseGateVerdict`（结构化输出）

```json
{
  "allowed": true,
  "confidence": "high",
  "signals": {
    "relief": true,
    "letting_go": true,
    "willing_to_farewell": false
  },
  "rationale_short": "≤80 字，不含剧透未来周目",
  "source": "ai | mock | numeric_fallback",
  "gate_id": "dissolution_to_truth_9",
  "evaluated_at": "ISO-8601"
}
```

- **`signals`**：模型必须对三个布尔字段作答（prompt 中定义 rubric，与「释然 / 放下 / 愿意告别」对齐）。
- **`allowed`**：由 gate 规则组合（见 §3.2），非模型单独字段，避免单点幻觉直接开门。

---

## 3. Gate 定义

### 3.1 `dissolution_to_truth_9`（7 或 8 → 9）

**现状**（demo）：`LoopBranchRouter.canEnterLoop9` → `cross_gained_gt: 50`（catalog `8→9`）。

**目标链**（已实现：**AI 为主，数值兜底**）：

1. **AI assessment**（有 summary 即尝试；测试模式走 mock，不调真实 API）：
   - **输入**：`loopMemory`、`dialogueDigests`（每角色 ≤400 字，不传 candor 数值）。
   - **主判定**：`aiPass = signals.relief && signals.letting_go`。
2. **数值兜底**：`crossReincarnation.totalGained > 50` → 即使 AI 判未释然、或 AI 失败/无 Key，仍可 `allowed: true`（避免长期卡在 7/8）。
3. **组合**：`allowed = aiPass || numericMet`；`source` 为 `ai`（仅 aiPass）或 `numeric_fallback`（靠兜底进门）。
4. **Router**：优先读缓存 `verdict.allowed`；无缓存时仅 `canEnterLoop9Numeric`。

**调用时机**：`runLoopMemory` 成功写入 `endingState.loopSummary` 之后、玩家点「开启下一轮」之前（或 `doStartNextLoop` 内若 summary 已存在则读缓存）。避免无 summary 时评估。

### 3.2 `truth_to_farewell_10`（9 → 10）

**现状**（demo）：`meta.readyForLoop10`，在 `ending.js` `doStartNextLoop` 周目 9 终局时置 true（`TODO(release-gate)` 锚点）。

**目标**：周目 9 终局完成、写 archive 前：

1. 可选数值/玩法 precondition（如三位均已对话关闭、或保留 demo 的「完成终局即放行」）。
2. AI 评估是否具备「走向告别周」的心理结构（可与 9 周目日记 tone 一致）。
3. 通过 → `setReadyForLoop10(true)`；否则保持 false（停留 9）。

实现时替换 `ending.js` 中直接 `setReadyForLoop10(true)` 为 `LoopReleaseGate` 调用 + fallback（demo 行为：fallback 仍为 true，直至 rubric 调优）。

### 3.3 其它 gate（ backlog ）

- `loop_6_branch`：6→7/8 目前纯得失，可后续 AI 辅助，**非**本批必需。
- catalog 1→8 数值行：保持不动，除非产品单独改表。

---

## 4. 与 `LoopUnlockGate` 集成

```text
resolveNextLoopIndex(current):
  1. LoopBranchRouter.resolve(current, ctx)     // 含 7/8↔9、9→10
  2. LoopUnlockCatalog 数值链（若 router 未覆盖）
```

**Router 改造（`canEnterLoop9`）**：

```javascript
function canEnterLoop9(ctx) {
  if (!numericPrecondition8to9(ctx)) return false;
  var verdict = LoopReleaseGate.getCachedVerdict('dissolution_to_truth_9');
  if (verdict) return !!verdict.allowed;
  // 同步路径：无缓存则仅数值（demo 兼容）或触发 assess（若 summary 已就绪）
  return true; // 仅当 numeric 通过且尚无 AI 时 — 实现阶段二选一，文档倾向「无 verdict 则 fallback 数值=通过」
}
```

**缓存**：`LoopState.meta.releaseGateVerdicts[gateId] = verdict`；`buildArchiveObject` / `upgradeRestoredArchive` 需读写，避免 reload 后重复调 AI。

---

## 5. AuditLog

### 5.1 新 feature

| feature | 时机 | 关键字段 |
|---------|------|----------|
| `release_gate_assessment` | 每次 `assess`（含 mock / fallback） | `gate_id`, `from_loop`, `to_loop`, `system_prompt_full`, `user_content`, `raw_ai_output`, `verdict`, `source`, `numeric_precondition_met`, `loop_memory_log_id`（sourceIds） |

- `sourceIds`：链接 `loop_memory` logId + 各角色 `dialogue_npc` 最近 N 条（与 `runLoopMemory` 一致）。
- `loopPhase`：如 `loop_8_release_gate`。

### 5.2 `audit-log.js` 变更清单

- `ALLOWED_FEATURES.release_gate_assessment = 1`
- 可选：`setReleaseGateLogId(gateId, logId)` 对称于 `setLoopMemoryLogId`

---

## 6. 测试模式 Mock

**触发**：`localStorage npc_test_mode === '1'`（与 `ending.js` `isNpcTestMode` 一致）。

**规则**：

| gateId | mock `allowed` | 说明 |
|--------|----------------|------|
| `dissolution_to_truth_9` | `crossGained > 50` 时 true，否则 false | 与数值 fallback 一致，保证 smoke 稳定 |
| `truth_to_farewell_10` | loop 9 终局后为 true | 保持 demo 9→10 可达 |

- `source: "mock"`，`signals` 固定为 `{ relief: true, letting_go: true, willing_to_farewell: true }`（或按 gate 表）。
- **禁止**在 mock 路径调真实 API。
- 仍写 `AuditLog`（`mock_source: true` 字段若项目已有则沿用 `dialogue/audit.js` 惯例）。

**新增 smoke**：`scripts/release-gate-smoke.js` — VM 加载 gate + catalog + router，覆盖 numeric 失败不调 AI、mock 放行、verdict 缓存、AuditLog feature 注册。

---

## 7. 实现顺序（建议）

1. `audit-log.js` 注册 feature + `loop-release-gate.js` 骨架（mock-only，`assess` 返回固定 verdict）。
2. 接入 `runLoopMemory` 完成回调 → `assess('dissolution_to_truth_9')` + 写 AuditLog。
3. `loop-branch-router.canEnterLoop9` 读 verdict + 数值 fallback。
4. `truth_to_farewell_10` 替换 `ending.js` `TODO(release-gate)` 直设 flag。
5. archive `meta.releaseGateVerdicts` 持久化 + smoke。
6. 对照页 / LOOP_CANON 更新 8→9 描述（「数值 + AI 释然」）。

---

## 8. 现有代码锚点

| 位置 | 说明 |
|------|------|
| `ending.js` `doStartNextLoop` | `TODO(release-gate)` — 9→10 |
| `ending.js` `runLoopMemory` | 输入源 + `AuditLog loop_memory` |
| `loop-branch-router.js` `canEnterLoop9` | 8→9 数值 |
| `loop-unlock-catalog.js` `8→9` | `cross_gained_gt: 50` |
| `loop-visit-tracker.js` | 与 gate 无关；日记 first/repeat 已独立 |

---

## 9. 验收标准（实现批次）

- [ ] 7/8 数值未达标：不进入 9，无 AI 调用，AuditLog 可选只记 `numeric_fallback` 短日志。
- [ ] 数值达标 + AI 判定释然不足：停留 7/8 交替。
- [ ] 数值达标 + AI 判定通过：进入 9。
- [ ] AI 失败：行为与「仅数值达标」一致（不劣于 demo）。
- [ ] 测试模式：确定性 mock，三条 smoke + `loop-unlock-smoke` 扩展用例通过。
- [ ] 所有 `assess` 均有 `release_gate_assessment` NDJSON（含 mock）。

---

*文档版本：2026-06-03 · Post-demo 规划，待 demo APPROVED 后开工。*
