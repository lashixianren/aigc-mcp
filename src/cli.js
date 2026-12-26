import { stat } from "node:fs/promises";
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { fileURLToPath } from "node:url";
import { configPath, saveConfig } from "./config.js";

const server = fileURLToPath(new URL("../plugins/aigc-media/server.cjs", import.meta.url));

async function readSecret() {
  if (process.env.AIGC_API_KEY) return process.env.AIGC_API_KEY.trim();
  if (!process.stdin.isTTY) throw new Error("请在交互终端输入 API Key，或通过 AIGC_API_KEY 提供。");

  // Keep the terminal line editor active while suppressing echo of the key.
  const muted = new Writable({ write(chunk, encoding, callback) { callback(); } });
  const terminal = createInterface({ input: process.stdin, output: muted, terminal: true });
  try {
    process.stderr.write("API Key（输入时隐藏）: ");
    return (await terminal.question("")).trim();
  } finally {
    terminal.close();
    process.stderr.write("\n");
  }
}

try {
  const [, , command, baseUrl] = process.argv;
  if (command === "configure") {
    if (!baseUrl) throw new Error("用法: npm run configure -- https://your-relay.example/v1");
    await saveConfig(baseUrl, await readSecret());
    console.log(`配置已保存到 ${configPath}`);
  } else if (command === "client-config") {
    await stat(server).catch(() => { throw new Error("请先运行 npm run build。"); });
    // GUI hosts may not inherit the interactive shell PATH, especially with version managers.
    const mcpServers = { "aigc-media": { command: process.execPath, args: [server] } };
    console.log(JSON.stringify({ mcpServers }, null, 2));
  } else {
    throw new Error("可用命令: configure, client-config");
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
