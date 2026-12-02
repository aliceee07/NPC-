# NPC AI 玩家测试工具（Playwright）

模拟「不了解游戏的人类玩家」，根据页面可见信息决策，并自动操作浏览器完成流程。

架构说明见 [ARCHITECTURE.md](./ARCHITECTURE.md)。**不修改**项目根 `index.html` 与 `dialogue/`。

## 前置条件

1. 在项目根启动静态服务（任选其一）：

```bash
python local_server.example.py
# 或
python -m http.server 8765
```

2. 根目录存在 [`config.local.js`](../../config.local.js) 且含有效 **NPC** API Key（真实体验模式不要开启测试模式）。

3. 本目录安装依赖：

```bash
cd tools/player-agent
npm install
npx playwright install chromium
```

## 环境变量

| 变量 | 说明 | 默认 |
|------|------|------|
| `GAME_BASE_URL` | 游戏根 URL | `http://127.0.0.1:8765` |
| `PLAYER_LLM_API_KEY` | 玩家 LLM Key | 空则启发式 |
| `PLAYER_LLM_BASE_URL` | OpenAI 兼容端点 | `https://api.siliconflow.cn/v1` |
| `PLAYER_LLM_MODEL` | 模型名 | `Qwen/Qwen2.5-72B-Instruct` |
| `PLAYER_MAX_STEPS` | 最大步数 | `80` |
| `PLAYER_THINK_TIMEOUT_MS` | 等待 NPC 回复超时 | `120000` |
| `PLAYER_HISTORY_MAX_LINES` | 摘要最多保留行数（超出删最旧） | `40` |
| `PLAYER_HISTORY_MAX_LINE_CHARS` | 单步 `history_append` 最大字数 | `200` |
| `PLAYER_HISTORY_MAX_CHARS` | 注入 prompt 的 history 总字数上限 | `2400` |

可复制 `.env.example` 为 `.env`（需自行加载；runner 使用 `process.env`）。

## 运行

```bash
npm run test:player
```

可选参数（见 `src/runner.ts`）：

```bash
npx tsx src/runner.ts --max-steps 40
npx tsx src/runner.ts --checkpoint runs/last/storage.json --save-checkpoint runs/last/storage.json
```

日志：`runs/<sessionId>/step_NNN.json`（含每步 `playerHistoryBefore` / `playerHistoryAfter`）

玩家自写增量摘要：`runs/<sessionId>/player-history.txt`（每步由 LLM 的 `history_append` 追加，下步会读入 prompt 末尾）

## 测试 HTML（可选）

```bash
npm run sync:harness
# 浏览器打开 http://127.0.0.1:8765/tools/player-agent/harness/index.test.html
# 控制台：NPCPlayerBridge.getObservation()
```

## 注意

- 全周目真实 LLM 耗时长、费用高；建议先用较小 `PLAYER_MAX_STEPS` 做单周目冒烟。
- 玩家 LLM 与 NPC LLM 使用不同 Key，避免混淆。
