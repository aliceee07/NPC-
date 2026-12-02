# Phase A 验收清单（对照 GUI Grounding 优先 v3）

> 人工勾选 + `python tools/eval_phase_a.py` 自动门禁。实现 Agent 与 Benchmark 并行落地时逐项对齐。

## 0. 范围与边界

- [ ] 未引入 Legacy 双模式 / HistoryStore / Planner-Compiler 四层拆分
- [ ] 未在未验证 grounding 前上全自动 Reasoner 循环
- [ ] v1 **不做** screen_hash 缓存（每轮全量 Perception）
- [ ] 未误改父项目 `NPC-/` 前端与存档逻辑

## 1. Capture（截图与坐标）

- [ ] `CaptureMeta` 记录 screen / grab / analysis 尺寸与 `scale_x` / `scale_y`
- [ ] `analysis_point_to_screen` / `analysis_center_to_screen` 与 pyautogui 一致（见 `tests/test_capture_mapping.py`）
- [ ] 日志：`logs/grounding/round_NNN/capture_meta.json` 可复盘 DPI/缩放问题

## 2. Perception（OCR + CV + VLM → 融合 → SOM）

- [ ] 三源统一 **PerceptionCandidate** schema（禁止三套 dict）
- [ ] 融合 NMS：**IoU > 0.5** 合并（`tests/test_perception_fusion.py`）
- [ ] 有 OCR 时 **bbox 取 OCR**，label 由 VLM 补（OCR+VLM 重叠用例）
- [ ] CV：框内 std **< 15** 丢弃；面积 **0.1%–30%**
- [ ] CV 与 OCR/VLM IoU>0.5 时被抑制
- [ ] **stable_id**：proximity 优先（同 semantic_type + center≤40px 继承）；hash **不含 label**
- [ ] SOM marked 图 + `perception.json` 含 elements（display_id / stable_id / bbox）
- [ ] Reasoner 输入仅 Top **20**（Phase B 前可只验证格式化）

## 3. Executor

- [ ] 动作白名单：`wait` / `click` / `key` / `type` / `stop`
- [ ] Phase A 点击使用 **stable_id**（非裸坐标优先）
- [ ] 执行前通过 **Action Budget** 检查（见 §5）
- [ ] 日志标签 `[EXE]`，写入 `budget.json` 关联字段

## 4. Verifier（语义优先）

- [ ] 判定顺序：**target_gone > semantic_change > local_change**（`tests/test_verifier_priority.py`）
- [ ] **global_only** 不算 success → status **failed**
- [ ] 点击后首次等待 **0.8s**；unknown 再 **+0.5s** 第二次
- [ ] `verify.json` 含 `status`、`primary_signal`、`signals`
- [ ] Benchmark 门禁只计 **success**，**weak_success** 单列统计

## 5. Action Budget

- [ ] 默认：`max_same_action_retry=3`，`max_round_actions=8`，`max_idle_rounds=5`
- [ ] **weak_success** → `idle_rounds` **清零**（`tests/test_action_budget.py`）
- [ ] **failed** / **unknown** → `idle_rounds` **+1**（failed 用例必测）
- [ ] **success** → `idle_rounds` 清零
- [ ] 达 `max_idle_rounds` 时阻止继续执行
- [ ] 日志 `[BUDGET]` + `logs/grounding/round_NNN/budget.json`

## 6. 日志与可观测性

- [ ] 关键路径标签：`[CAP][PER][EXE][VER][BUDGET]`
- [ ] Perception 空、Verifier failed、Budget 触发均有日志（不静默吞掉）
- [ ] 仓库内无 API Key / `.env` 泄露

## 7. 自动验收（本仓库）

- [ ] `python tools/eval_phase_a.py` → `.cursor/agent-output/phase_a_eval.md` 为 **PASS**
- [ ] `pytest tests/test_perception_fusion.py` 全绿
- [ ] `pytest tests/test_verifier_priority.py` 全绿（模块落地后）
- [ ] `pytest tests/test_action_budget.py` 全绿（模块落地后）
- [ ] `py_compile` 通过 `src/` 下全部 `.py`

## 8. 人工冒烟（建议首次 Phase A）

- [ ] 测试环境 + 固定窗口尺寸（如 1280×720）
- [ ] Human-in-the-loop：marked 图 → 选 ID → 点击 → 看 Verifier
- [ ] 完全没点击 → 查 `perception.json` elements
- [ ] 点了没反应 → 查 `verify.json` 的 `primary_signal`
- [ ] 反复点同一处后停 → 查 `budget.json`

---

*清单版本：Phase A 测试骨架（与 `AI_DEV_WORKFLOW.md` §3 v3 对齐）。*
