# Implement Output

## 交付结论
READY

## 实现摘要
第十周目分轨终局：未全员送别时，在**当前仍在场的最后一位 NPC** 点「继续走」→ 播放第九周目反杀终局 → 重载回第十周目；`farewellCharIds` 跨轮持久化，已送别角色不再出现在场景与按钮中；全员送别后进入第十周目真终局。

## 变更文件
| 文件 | 变更 |
|------|------|
| `loop.js` | `farewellCharIds` 存档字段；`getFarewellCharIds` / `addFarewellChar`；inject 后恢复送别状态 |
| `loop-flower-actions.js` | `see_off` 写入 `addFarewellChar` |
| `dialogue/public-api.js` | 末位未送别 NPC 触发 `trigger-loop10-cycle-ending`；`applyFarewellCharacters` |
| `dialogue/render.js` | 已送别角色圆点与按钮隐藏 |
| `ending.js` | `endingRunMode=loop10_cycle` 复用 loop9 文案/反击反馈；`doRestartLoop10Cycle`；epilogue 可重回街道 |
| `scripts/architecture-smoke.js` | 登记 `applyFarewellCharacters` API |

## 自审
- `node scripts/demo-flow-smoke.js`：12/12 PASS
- `node scripts/architecture-smoke.js`：5/5 PASS（更新 API 列表后）

## 玩家可见流程
1. 第十周目可与剩余 NPC 对话；可选送花送别。
2. 送别后该 NPC 从街道消失，状态写入存档。
3. 未全员送别时，对**最后一位仍在场的 NPC** 点「继续走」→ 反杀演出 → 点击尾声重回街道（仍第十周目）。
4. 三人全部送别 → 真终局 → 游戏结束。
