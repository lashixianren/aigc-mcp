import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { unzipSync } from "fflate";

const root = new URL("../", import.meta.url);
const read = (path) => readFile(new URL(path, root));
const marketplaceZip = "aigc-media-marketplace.zip";
const desktopZip = "aigc-media.mcpb";
const server = "plugins/aigc-media/server.cjs";
const files = Object.fromEntries(await Promise.all([desktopZip, marketplaceZip].map(async (name) => {
  const archive = await read(`dist/${name}`);
  return [name, { archive, entries: unzipSync(archive) }];
})));

const desktop = files[desktopZip].entries;
const marketplace = files[marketplaceZip].entries;
const checksums = (await read("dist/SHA256SUMS")).toString().trim().split("\n");
for (const [name, { archive, entries }] of Object.entries(files)) {
  assert.ok(checksums.includes(`${createHash("sha256").update(archive).digest("hex")}  ${name}`));
  assert.match(Buffer.from(entries.LICENSE).toString(), /MIT License/);
  assert.match(Buffer.from(entries["THIRD_PARTY_NOTICES.txt"]).toString(), /@modelcontextprotocol\/sdk@/);
}

// A release checkout only contains these archive entries; verify every host manifest and its server path.
const requiredMarketplace = [
  ".agents/plugins/marketplace.json",
  ".claude-plugin/marketplace.json",
  "plugins/aigc-media/.codex-plugin/plugin.json",
  "plugins/aigc-media/.claude-plugin/plugin.json",
  "plugins/aigc-media/codex.mcp.json",
  "plugins/aigc-media/.mcp.json",
  "plugins/aigc-media/skills/setup/SKILL.md",
  server,
];
for (const path of requiredMarketplace) {
  assert.deepEqual(Buffer.from(marketplace[path]), await read(path), `Missing or stale release entry: ${path}`);
}
const codexPlugin = JSON.parse(Buffer.from(marketplace["plugins/aigc-media/.codex-plugin/plugin.json"]));
const onboardingPath = codexPlugin.extensions["com.openai"].onboardingSkill.slice(2);
assert.ok(marketplace[`plugins/aigc-media/${onboardingPath}`]?.length, "Missing the configured Codex onboarding skill");
assert.deepEqual(Buffer.from(desktop["manifest.json"]), await read("scripts/desktop-manifest.json"));
assert.deepEqual(Buffer.from(desktop["server.cjs"]), Buffer.from(marketplace[server]));
console.log("Verified both release archives and SHA-256 checksums.");
