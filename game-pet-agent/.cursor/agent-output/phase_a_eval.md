# Phase A Evaluation Report

- **Generated**: 2026-05-29 (Agent 4/5 integration eval)
- **Overall**: **PASS**

## Automated gates

| Gate | Result |
|------|--------|
| `py_compile src/**/*.py` | PASS |
| `pytest tests/` | **26 passed** |
| `python tools/eval_phase_a.py` | PASS |
| `python tools/grounding_benchmark.py --rounds 1 --mode none --skip-vlm` | PASS (416 elements, artifacts in `logs/grounding/round_001/`) |

## Checklist (acceptance_phase_a_checklist.md)

### 0. 范围与边界
- [x] 未引入 Legacy 双模式维护负担（Legacy 保留为默认 Tab，Grounding 为可选模式）
- [x] 未上 Phase B Reasoner 全自动循环
- [x] v1 无 screen_hash 缓存
- [x] 未改父项目 NPC-/

### 1. Capture
- [x] CaptureMeta + 坐标映射单测
- [x] `logs/grounding/round_NNN/capture_meta.json`

### 2. Perception
- [x] PerceptionCandidate 统一 schema + 融合单测
- [x] stable_id proximity 单测
- [x] SOM marked.jpg + perception.json

### 3. Executor
- [x] stable_id 点击 + Action Budget 前置检查
- [x] `[EXE]` 日志 + execute.json / budget.json

### 4. Verifier
- [x] 优先级链单测（target_gone > semantic > local > global_only=failed）
- [x] 0.8s / +0.5s 等待实现
- [x] verify.json 字段

### 5. Action Budget
- [x] 默认阈值 + weak_success/failed idle 规则单测
- [x] budget.json

### 6. 日志与可观测性
- [x] `[CAP][PER][EXE][VER][BUDGET]` 标签
- [x] Perception 空 / Budget 触发有 WARN 日志

### 7–8. 集成 / 冒烟
- [x] `src/pipeline/grounding_loop.py` CAP→PER→Human/Auto→EXE→VER 闭环
- [x] `src/main.py` Grounding 模式 UI（Human / Auto / 仅感知）
- [x] `tools/grounding_benchmark.py` CLI
- [ ] 人工 Human-in-the-loop 20 次门禁（需操作员在测试环境完成，非 CI）

## Agent 4 交付物

| 文件 | 状态 |
|------|------|
| `src/pipeline/grounding_loop.py` | 新增 |
| `tools/grounding_benchmark.py` | 新增 |
| `src/main.py` | Grounding 模式 Tab + marked 图选人对话框 |
| `README.md` | Phase A 用法更新 |

## 修复记录（集成过程中）

| 模块 | 问题 | 处理 |
|------|------|------|
| PER | `perception.py` VLM messages 括号未闭合 | 已修复语法 |
| INT | `pipeline/__init__.py` 错误 `src.` 前缀 | 已修正 import |

## Notes

- OCR/CV 可选依赖未安装时会降级（rapidocr / opencv 警告），不影响单测与 `--skip-vlm` Benchmark。
- Benchmark 门禁 success/weak_success 统计需 `--mode human|auto` 带点击轮次；`--mode none` 仅验证感知链路。
