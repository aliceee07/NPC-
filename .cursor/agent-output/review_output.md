# Review Output

## 任务理解
实现第十周目分轨终局（逻辑修改 / 对话层 + 终局层 + 周目状态）：未全员送花时，在末位未送别 NPC 点「继续走」播放第九周目反杀终局并重载回第十周目；已送别角色跨轮次不再出现；全员送别后进入第十周目真终局（游戏结束）。

## 计划风险
- 风险1：需持久化 `farewellCharIds`，与 `liberationCount` 同步维护 → `see_off` 时 `addFarewellChar`；存档 `exportGameplayFields` / `buildArchiveObject` / `injectArchive` 贯通
- 风险2：终局层 `isOnFinalLoop()` 会屏蔽 epilogue 点击进下一轮 → 引入 `endingRunMode === 'loop10_cycle'`，复用 loop9 文案与反击 NPC 反馈，epilogue 点击走 `doRestartLoop10Cycle`（stay loop 10）
- 风险3：重载后 `resetForNewLoop` 会清空 `passedChars` → `injectArchive` 后调用 `applyFarewellCharacters` 恢复；场景圆点与角色按钮对 `passed` 隐藏

## 文件影响范围
### 将被修改
- `loop.js`：`farewellCharIds` 状态与 API；inject/导出/新旅程重置
- `loop-flower-actions.js`：`see_off` 写入 `farewellCharIds`
- `dialogue/public-api.js`：末位未送别 NPC 触发 cycle ending；`applyFarewellCharacters`
- `dialogue/render.js`：已送别角色 UI 隐藏
- `ending.js`：loop10 分轨终局、loop9 文案复用、`doRestartLoop10Cycle`、stage3 过滤已送别 NPC

### 不会修改
- `index.html` script 顺序
- `loop-ending-copy.js`（直接复用 loop 9 表项）

## 架构合规性逐项结果
- 模块封装（IIFE + window.XXX）：合规
- script 加载顺序：不受影响
- 单向依赖：合规（对话层读 LoopState，终局层读 DialogueState）
- 命名约定：合规
- 错误处理：不涉及新 async 链（沿用 ending 既有模式）
- mutableSubconscious 安全：不涉及
- ARCHITECTURE.md 同步需求：不需要（玩法字段扩展，非新模块）

## 放行结论
PASS

**原因**：需求清晰，分轨点明确（末位未送别 char 继续走 → 9 式循环；liberation 满 → 10 式终局），影响文件边界可控。

**若 PASS**：下一步由 implement skill 读取本文件并开始实现。
