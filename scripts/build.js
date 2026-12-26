import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { zipSync } from "fflate";

const root = fileURLToPath(new URL("../", import.meta.url));
const plugin = "plugins/aigc-media";
const desktopManifest = "scripts/desktop-manifest.json";
const pluginManifests = [`${plugin}/.codex-plugin/plugin.json`, `${plugin}/.claude-plugin/plugin.json`];
const read = (path) => readFile(join(root, path));
const parse = async (path) => JSON.parse(await read(path));
const { version } = await parse("package.json");

for (const manifest of [desktopManifest, ...pluginManifests]) {
  const actual = (await parse(manifest)).version;
  if (actual !== version) throw new Error(`${manifest} has version ${actual}; expected ${version}.`);
}

const bundleName = `${plugin}/server.cjs`;
const { metafile } = await build({
  absWorkingDir: root,
  entryPoints: ["src/server.js"],
  outfile: bundleName,
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node20",
  legalComments: "inline",
  metafile: true,
});

// Use esbuild's output metadata so notices cover shipped code, including transitive dependencies.
async function bundledNotices() {
  const packages = new Set();
  for (const file of Object.keys(metafile.outputs[bundleName].inputs)) {
    const parts = file.split("/");
    const modulesIndex = parts.lastIndexOf("node_modules");
    if (modulesIndex === -1) continue;
    const nameLength = parts[modulesIndex + 1].startsWith("@") ? 2 : 1;
    packages.add(parts.slice(0, modulesIndex + 1 + nameLength).join("/"));
  }
  const notices = [];
  for (const path of [...packages].sort()) {
    const metadata = await parse(`${path}/package.json`);
    const files = (await readdir(join(root, path))).filter((file) => /^(licen[cs]e|copying|notice)([._-]|$)/i.test(file)).sort();
    if (!files.length) throw new Error(`No license notice found for bundled package ${metadata.name}.`);
    const sections = await Promise.all(files.map(async (file) => `${file}\n${(await read(`${path}/${file}`)).toString().trim()}`));
    notices.push(`## ${metadata.name}@${metadata.version} (${metadata.license})\n\n${sections.join("\n\n")}`);
  }
  return Buffer.from(`Third-party notices for the AIGC Media server bundle\n\n${notices.join("\n\n")}\n`);
}

const shared = { LICENSE: await read("LICENSE"), "THIRD_PARTY_NOTICES.txt": await bundledNotices() };
const marketplaceFiles = [
  ".agents/plugins/marketplace.json",
  ".claude-plugin/marketplace.json",
  ...pluginManifests,
  `${plugin}/skills/setup/SKILL.md`,
  `${plugin}/codex.mcp.json`,
  `${plugin}/.mcp.json`,
  bundleName,
];

// Both installers carry the same standalone server, so end users do not need npm install.
const desktop = { ...shared, "manifest.json": await read(desktopManifest), "server.cjs": await read(bundleName) };
const marketplace = { ...shared, ...Object.fromEntries(await Promise.all(
  marketplaceFiles.map(async (path) => [path, await read(path)]),
)) };
const dist = join(root, "dist");
await mkdir(dist, { recursive: true });
const checksums = [];
for (const [file, contents] of [["aigc-media.mcpb", desktop], ["aigc-media-marketplace.zip", marketplace]]) {
  // A fixed ZIP timestamp avoids embedding the build time in otherwise identical archives.
  const archive = zipSync(contents, { mtime: new Date(2020, 0, 1) });
  const output = join(dist, file);
  await writeFile(output, archive);
  checksums.push(`${createHash("sha256").update(archive).digest("hex")}  ${basename(output)}`);
  console.log(`Built ${relative(root, output)}`);
}
await writeFile(join(dist, "SHA256SUMS"), checksums.join("\n") + "\n");
