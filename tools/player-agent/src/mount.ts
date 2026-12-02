import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = path.resolve(__dirname, "..");

export function getGameBaseUrl(): string {
  const raw = process.env.GAME_BASE_URL || "http://127.0.0.1:8765";
  return raw.replace(/\/$/, "");
}

export function getGameEntryUrl(): string {
  return `${getGameBaseUrl()}/index.html`;
}

export function getBridgeScriptPath(): string {
  return path.join(PKG_ROOT, "player-bridge.js");
}

export function getSkipLoginInitScript(): string {
  return "window.NPC_SKIP_LOGIN = true;";
}

export function parseRunnerArgs(argv: string[]) {
  const out: {
    maxSteps: number;
    checkpointLoad?: string;
    checkpointSave?: string;
    headless: boolean;
  } = {
    maxSteps: Number(process.env.PLAYER_MAX_STEPS) || 80,
    headless: process.env.PLAYER_HEADLESS !== "0",
  };

  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--max-steps" && argv[i + 1]) {
      out.maxSteps = Number(argv[++i]) || out.maxSteps;
    } else if (a === "--checkpoint" && argv[i + 1]) {
      out.checkpointLoad = argv[++i];
    } else if (a === "--save-checkpoint" && argv[i + 1]) {
      out.checkpointSave = argv[++i];
    } else if (a === "--headed") {
      out.headless = false;
    }
  }
  return out;
}

export function getThinkTimeoutMs(): number {
  const n = Number(process.env.PLAYER_THINK_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 120_000;
}

export function getPkgRoot(): string {
  return PKG_ROOT;
}
