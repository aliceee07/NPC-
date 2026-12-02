# 参照截图存档（Phase A 重构前）

在改动 `src/main.py` 或接入新 Grounding 流水线之前，请在此目录保存 **3～5 张**典型场景截图，用于肉眼回归对比（v3 计划不要求 Legacy 双模式自动化测试）。

## 建议覆盖的场景

| 文件名示例 | 场景 |
|------------|------|
| `01_main_menu.png` | 主菜单 / 标题界面 |
| `02_dialog.png` | 对话框、选项分支 |
| `03_hud.png` | 游戏内 HUD、血条等动态 UI |
| `04_settings.png` | 设置 / 子菜单 |
| `05_loading.png` | 加载中、过渡画面（可选） |

## 采集约定

- **固定窗口分辨率**（推荐 1280×720 或你实际测试用的尺寸）。
- 记录 **Windows 显示缩放**（100% / 125% / 150%）；若点击偏移，对照 `logs/grounding/round_*/capture_meta.json` 中的 `dpi_scale` 与 `scale_x` / `scale_y`。
- 使用 PNG 无损保存；勿提交含隐私或 API Key 的截图。

## 可选录屏

可另存约 30 秒操作录屏到 `docs/reference/`，用于对比「点偏 / 无响应」类问题；门禁仍以 **20 次真实人机操作** 为准，本目录不参与 Benchmark 计分。

## 相关文档

- [`AI_DEV_WORKFLOW.md`](../../../AI_DEV_WORKFLOW.md) §3、§4
- Cursor 计划 v3：GUI Grounding 优先
