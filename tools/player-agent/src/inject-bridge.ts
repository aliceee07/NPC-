import fs from "fs";
import type { BrowserContext, Page } from "playwright";
import { getBridgeScriptPath, getSkipLoginInitScript } from "./mount.js";

export function readBridgeSource(): string {
  return fs.readFileSync(getBridgeScriptPath(), "utf8");
}

export async function applyBridgeInitScripts(context: BrowserContext): Promise<void> {
  await context.addInitScript(getSkipLoginInitScript());
  await context.addInitScript({ content: readBridgeSource() });
}

export async function waitForBridge(page: Page, timeoutMs = 30_000): Promise<void> {
  await page.waitForFunction(
    () =>
      typeof (window as unknown as { NPCPlayerBridge?: { getVersion: () => string } })
        .NPCPlayerBridge !== "undefined",
    { timeout: timeoutMs }
  );
}
