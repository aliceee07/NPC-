/**
 * 从项目根 index.html 生成 harness/index.test.html（仅测试目录）。
 * 将相对资源路径改为站点根绝对路径，并在 loop.js 后插入 player-bridge。
 */
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..", "..");
const INDEX = path.join(ROOT, "index.html");
const OUT = path.join(__dirname, "..", "harness", "index.test.html");
const BRIDGE_TAG =
  '  <script src="/tools/player-agent/player-bridge.js"></script>\n';

function toRootAbsolute(html) {
  return html
    .replace(/href="(style\.css(?:\?[^"]*)?)"/g, 'href="/$1"')
    .replace(/src="(?!https?:|\/|data:)([^"]+)"/g, 'src="/$1"');
}

function insertBridge(html) {
  const marker = '<script src="/loop.js';
  const idx = html.indexOf(marker);
  if (idx < 0) {
    throw new Error("loop.js script tag not found in index.html");
  }
  const lineEnd = html.indexOf("</script>", idx);
  if (lineEnd < 0) throw new Error("malformed loop.js script tag");
  const insertAt = lineEnd + "</script>".length;
  if (html.slice(insertAt, insertAt + 80).includes("player-bridge")) {
    return html;
  }
  return html.slice(0, insertAt) + "\n" + BRIDGE_TAG + html.slice(insertAt);
}

function main() {
  if (!fs.existsSync(INDEX)) {
    console.error("Missing", INDEX);
    process.exit(1);
  }
  let html = fs.readFileSync(INDEX, "utf8");
  html = toRootAbsolute(html);
  html = insertBridge(html);
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, html, "utf8");
  console.log("Wrote", OUT);
}

main();
