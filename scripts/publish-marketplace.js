import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "fflate";

const root = fileURLToPath(new URL("../", import.meta.url));
const ref = "refs/heads/marketplace";
const git = (args, options) => (execFileSync("git", args, { cwd: root, encoding: "utf8", ...options }) ?? "").trim();
const read = (path) => readFile(join(root, path));
const { version } = JSON.parse(await read("package.json"));
const tag = `v${version}`;
if (process.argv[2] !== tag || !/^v\d+\.\d+\.\d+$/.test(tag)) {
  throw new Error(`Expected the stable release tag ${tag} as the only argument.`);
}

const source = git(["rev-parse", "HEAD"]);
if (git(["rev-parse", `refs/tags/${tag}^{commit}`]) !== source) {
  throw new Error(`${tag} must point to the current checkout.`);
}

let parent;
if (git(["ls-remote", "--heads", "origin", ref])) {
  git(["fetch", "--no-tags", "origin", ref]);
  parent = git(["rev-parse", "FETCH_HEAD"]);
  const previous = JSON.parse(git(["show", `${parent}:.aigc-marketplace.json`]));
  const compareTags = (left, right) => {
    const current = left.slice(1).split(".").map(Number);
    const older = right.slice(1).split(".").map(Number);
    return current[0] - older[0] || current[1] - older[1] || current[2] - older[2];
  };
  if (compareTags(tag, previous.tag) <= 0) {
    if (previous.tag === tag && previous.source !== source) {
      throw new Error(`${tag} is already published from a different source commit.`);
    }
    console.log(`Marketplace already tracks ${previous.tag}.`);
    process.exit(0);
  }
}

const temp = await mkdtemp(join(tmpdir(), "aigc-marketplace-"));
try {
  const checkout = join(temp, "tree");
  const archive = unzipSync(await read("dist/aigc-media-marketplace.zip"));
  // Build a release-only tree without checking out or staging files in the source repository.
  for (const [path, bytes] of Object.entries(archive)) {
    if (path.split("/").some((part) => !part || part === "." || part === ".." || part === ".git") ||
        /[\\:]/.test(path)) throw new Error(`Unexpected marketplace archive path: ${path}`);
    const output = join(checkout, path);
    await mkdir(dirname(output), { recursive: true });
    await writeFile(output, bytes);
  }
  await writeFile(join(checkout, ".aigc-marketplace.json"), JSON.stringify({ tag, source }, null, 2) + "\n");
  await writeFile(join(checkout, "README.md"),
    `# AIGC Media marketplace\n\nThis branch contains the installable marketplace for ${tag}.\n\n` +
    "[Installation guide and source](https://github.com/lashixianren/aigc-mcp) · " +
    "[Release assets](https://github.com/lashixianren/aigc-mcp/releases)\n");

  const index = {
    cwd: checkout,
    env: { ...process.env, GIT_DIR: git(["rev-parse", "--absolute-git-dir"]), GIT_INDEX_FILE: join(temp, "index") },
  };
  git(["add", "--force", "--all"], index);
  const tree = git(["write-tree"], index);
  const commit = git([
    "-c", "user.name=github-actions[bot]", "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
    "commit-tree", tree, ...(parent ? ["-p", parent] : []), "-m", `Publish marketplace for ${tag}`,
  ]);
  // A normal fast-forward push fails safely if another release updated the branch first.
  git(["push", "origin", `${commit}:${ref}`], { stdio: "inherit" });
} finally {
  await rm(temp, { recursive: true, force: true });
}
