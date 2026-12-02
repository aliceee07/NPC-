import fs from "fs";
import path from "path";
import { chromium } from "playwright";
import { applyBridgeInitScripts, waitForBridge } from "./inject-bridge.js";
import {
  getGameEntryUrl,
  getPkgRoot,
  getThinkTimeoutMs,
  parseRunnerArgs,
} from "./mount.js";
import {
  appendHistoryLine,
  historyLinesToText,
  type PlayerHistoryLine,
} from "./player-history.js";
import { decidePlayerAction } from "./player-llm.js";
import type { ExecuteResult, Observation, PlayerDecision, StepLog } from "./types.js";

function uuid(): string {
  return "pa-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 9);
}

async function getObservation(page: import("playwright").Page): Promise<Observation> {
  return page.evaluate(() => {
    const b = (
      window as unknown as {
        NPCPlayerBridge: { getObservation: (o?: object) => Observation };
      }
    ).NPCPlayerBridge;
    return b.getObservation();
  });
}

async function executeAction(
  page: import("playwright").Page,
  id: string,
  payload?: Record<string, unknown>
): Promise<ExecuteResult> {
  return page.evaluate(
    ({ actionId, pl }) => {
      const b = (
        window as unknown as {
          NPCPlayerBridge: {
            execute: (a: string, p?: object) => ExecuteResult;
          };
        }
      ).NPCPlayerBridge;
      return b.execute(actionId, pl || {});
    },
    { actionId: id, pl: payload || {} }
  );
}

async function waitStable(page: import("playwright").Page, timeoutMs: number) {
  return page.evaluate((t) => {
    const b = (
      window as unknown as {
        NPCPlayerBridge: {
          waitForStable: (o: { timeoutMs: number }) => Promise<{
            ok: boolean;
            waitedMs?: number;
            timeout?: boolean;
          }>;
        };
      }
    ).NPCPlayerBridge;
    return b.waitForStable({ timeoutMs: t });
  }, timeoutMs);
}

function writeStep(runDir: string, log: StepLog): void {
  const name = `step_${String(log.step).padStart(3, "0")}.json`;
  fs.writeFileSync(path.join(runDir, name), JSON.stringify(log, null, 2), "utf8");
}

const SEND_ACTIONS = new Set(["send_message", "quick_reply"]);

async function main(): Promise<void> {
  const args = parseRunnerArgs(process.argv);
  const sessionId = uuid();
  const runDir = path.join(getPkgRoot(), "runs", sessionId);
  fs.mkdirSync(runDir, { recursive: true });

  const meta = {
    sessionId,
    startedAt: new Date().toISOString(),
    gameUrl: getGameEntryUrl(),
    maxSteps: args.maxSteps,
  };
  fs.writeFileSync(path.join(runDir, "meta.json"), JSON.stringify(meta, null, 2), "utf8");

  console.log("[player-agent] session", sessionId);
  console.log("[player-agent] url", meta.gameUrl);

  const browser = await chromium.launch({ headless: args.headless });
  const contextOptions: { storageState?: string } = {};
  if (args.checkpointLoad && fs.existsSync(args.checkpointLoad)) {
    contextOptions.storageState = args.checkpointLoad;
    console.log("[player-agent] loaded checkpoint", args.checkpointLoad);
  }

  const context = await browser.newContext(contextOptions);
  await applyBridgeInitScripts(context);

  const page = await context.newPage();
  await page.goto(getGameEntryUrl(), { waitUntil: "domcontentloaded", timeout: 60_000 });
  await waitForBridge(page);

  const thinkTimeout = getThinkTimeoutMs();
  let lastPhase = "";
  let playerHistoryLines: PlayerHistoryLine[] = [];

  function writeHistoryFile(): void {
    fs.writeFileSync(
      path.join(runDir, "player-history.txt"),
      historyLinesToText(playerHistoryLines) + "\n",
      "utf8"
    );
  }

  for (let step = 1; step <= args.maxSteps; step++) {
    const observation = await getObservation(page);
    const historyBefore = historyLinesToText(playerHistoryLines);

    if (observation.blocking.thinking) {
      const waitResult = await waitStable(page, thinkTimeout);
      const waitDecision: PlayerDecision = {
        thinking: "等待思考结束",
        action: { id: "noop" },
        history_append: "",
      };
      const log: StepLog = {
        step,
        timestamp: new Date().toISOString(),
        observation,
        playerHistoryBefore: historyBefore,
        decision: waitDecision,
        playerHistoryAfter: historyBefore,
        execute: { ok: true },
        waitForStable: waitResult,
      };
      writeStep(runDir, log);
      console.log(`[step ${step}] waiting thinking ${waitResult.waitedMs ?? 0}ms`);
      if (waitResult.timeout) {
        console.error("[player-agent] think timeout, stopping");
        break;
      }
      continue;
    }

    const decision = await decidePlayerAction(observation, playerHistoryLines);
    playerHistoryLines = appendHistoryLine(
      playerHistoryLines,
      step,
      decision.history_append
    );
    const historyAfter = historyLinesToText(playerHistoryLines);
    writeHistoryFile();

    let execute: ExecuteResult = { ok: true };

    if (decision.action.id !== "noop") {
      const allowed = observation.affordances.some(
        (a) => a.id === decision.action.id && a.enabled
      );
      if (
        !allowed &&
        decision.action.id !== "send_message" &&
        decision.action.id !== "switch_character"
      ) {
        execute = { ok: false, error: "affordance not enabled: " + decision.action.id };
      } else {
        execute = await executeAction(
          page,
          decision.action.id,
          decision.action.payload
        );
      }
    }

    let waitForStableResult: StepLog["waitForStable"];
    if (execute.ok && SEND_ACTIONS.has(decision.action.id)) {
      waitForStableResult = await waitStable(page, thinkTimeout);
    }

    if (
      execute.ok &&
      ["loop_select_new", "loop_select_continue", "intro_continue"].includes(
        decision.action.id
      )
    ) {
      try {
        await page.waitForFunction(
          () => {
            const b = (
              window as unknown as {
                NPCPlayerBridge: { getObservation: () => { phase: string } };
              }
            ).NPCPlayerBridge;
            return b.getObservation().phase !== "loop_select";
          },
          { timeout: 20_000 }
        );
      } catch {
        /* overlay animation may still be fading */
      }
      await page.waitForTimeout(500);
    }

    const log: StepLog = {
      step,
      timestamp: new Date().toISOString(),
      observation,
      playerHistoryBefore: historyBefore,
      decision,
      playerHistoryAfter: historyAfter,
      execute,
      waitForStable: waitForStableResult,
    };
    writeStep(runDir, log);

    const histNote = decision.history_append
      ? ` hist+=${decision.history_append.slice(0, 40)}${decision.history_append.length > 40 ? "…" : ""}`
      : "";
    console.log(
      `[step ${step}] phase=${observation.phase} action=${decision.action.id} ok=${execute.ok}${histNote}`
    );

    if (observation.phase === "ending" && decision.action.id === "ending_play_again") {
      console.log("[player-agent] play again — stopping");
      break;
    }

    if (lastPhase === "main" && observation.phase === "loop_select") {
      console.log("[player-agent] reload / new loop detected");
    }
    lastPhase = observation.phase;

    if (!execute.ok) {
      console.warn("[player-agent] execute failed:", execute.error);
    }

    await page.waitForTimeout(400);
  }

  if (args.checkpointSave) {
    fs.mkdirSync(path.dirname(args.checkpointSave), { recursive: true });
    await context.storageState({ path: args.checkpointSave });
    console.log("[player-agent] saved checkpoint", args.checkpointSave);
  }

  writeHistoryFile();
  fs.writeFileSync(
    path.join(runDir, "player-history.json"),
    JSON.stringify(playerHistoryLines, null, 2),
    "utf8"
  );

  await browser.close();
  console.log("[player-agent] done. logs:", runDir);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
