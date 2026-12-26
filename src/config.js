import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { z } from "zod";
import lockfile from "proper-lockfile";

export const configPath = resolve(process.env.AIGC_CONFIG ?? join(homedir(), ".aigc-mcp", "config.json"));

// Limit overrides to path segments under the configured gateway base URL.
const route = z.string().refine((value) =>
  /^\/[a-zA-Z0-9_./{}-]+$/.test(value) &&
  !value.startsWith("//") &&
  !value.split("/").some((part) => part === "." || part === ".."),
"必须是以 / 开头的 API 相对路径");
const taskRoute = route.refine((value) => value.split("/").includes("{id}"), "必须包含 /{id} 路径段");

const settings = z.object({
  baseUrl: z.string().min(1).max(2048),
  apiKey: z.string().trim().min(1).max(4096).regex(/^[!-~]+$/),
  outputDir: z.string().min(1).optional(),
  timeoutMs: z.number().int().min(1000).max(600000).default(90000),
  videoBody: z.enum(["multipart", "json"]).default("multipart"),
  routes: z.object({
    models: route.default("/models"),
    images: route.default("/images/generations"),
    videoCreate: route.default("/videos"),
    videoStatus: taskRoute.default("/videos/{id}"),
    videoContent: taskRoute.nullable().default("/videos/{id}/content"),
  }).default(() => ({
    models: "/models",
    images: "/images/generations",
    videoCreate: "/videos",
    videoStatus: "/videos/{id}",
    videoContent: "/videos/{id}/content",
  })),
  modelCapabilities: z.record(z.string(), z.array(z.enum(["image", "video", "text", "audio"]))).default({}),
});

export async function readSavedConfig() {
  try {
    return JSON.parse(await readFile(configPath, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    if (error instanceof SyntaxError) throw new Error("AIGC 配置文件不是有效的 JSON。");
    throw error;
  }
}

export function validateConfig(values) {
  const result = settings.safeParse(values);
  if (!result.success) {
    const fields = result.error.issues.map((issue) => issue.path.join(".")).join(", ");
    throw new Error(`AIGC 配置缺失或无效（${fields}）。请打开 AIGC Media 设置页，或运行 npm run configure -- https://your-relay.example/v1。`);
  }
  const config = result.data;
  let url;
  try {
    url = new URL(config.baseUrl);
  } catch {
    throw new Error("baseUrl 必须是有效的 HTTP(S) API 根地址。");
  }
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if ((url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
      url.username || url.password || url.search || url.hash) {
    throw new Error("baseUrl 必须使用 HTTPS（本机回环可用 HTTP），且不能包含凭据、查询参数或锚点。");
  }
  config.baseUrl = url.href.replace(/\/+$/, "");
  config.outputDir = resolve(config.outputDir ?? join(dirname(configPath), "output"));
  return config;
}

// Read a legacy flat configuration as one profile without migrating the file on a read.
function unpack(saved) {
  const { activeProfileId, activeProfileName, profiles = [], ...activeSettings } = saved;
  const active = activeSettings.baseUrl || activeSettings.apiKey
    ? { id: activeProfileId ?? "default", name: activeProfileName ?? "默认连接", settings: activeSettings }
    : undefined;
  return {
    activeId: active?.id, profiles: active ? [active, ...profiles] : profiles,
    pendingSettings: active ? {} : activeSettings,
  };
}

export async function readProfiles() {
  return unpack(await readSavedConfig());
}

function findProfile(state, id) {
  const profile = state.profiles.find((entry) => entry.id === id)
    ?? state.profiles.find((entry) => entry.name === id);
  if (!profile) throw new Error("找不到此连接，请重新选择。");
  return profile;
}

export async function loadConfig(profileId) {
  const state = await readProfiles();
  // Explicit profiles always use their own URL and key. Environment overrides affect the default only.
  if (profileId) {
    const profile = findProfile(state, profileId);
    return { ...validateConfig(profile.settings), profileId: profile.id };
  }
  const profile = state.profiles.find((entry) => entry.id === state.activeId);
  const baseUrl = process.env.AIGC_BASE_URL;
  const apiKey = process.env.AIGC_API_KEY;
  return {
    ...validateConfig({
      ...(profile?.settings ?? state.pendingSettings),
      baseUrl: baseUrl || profile?.settings.baseUrl,
      apiKey: apiKey || profile?.settings.apiKey,
    }),
    profileId: baseUrl || apiKey ? undefined : profile?.id,
  };
}

async function updateProfiles(update) {
  await mkdir(dirname(configPath), { recursive: true, mode: 0o700 });
  // Several agent processes can share this file. Hold the lock across the read, edit, and rename.
  const release = await lockfile.lock(configPath, { realpath: false, retries: { retries: 10, minTimeout: 20, maxTimeout: 100 } });
  try {
    const state = await readProfiles();
    const result = update(state);
    const active = state.profiles.find((entry) => entry.id === state.activeId);
    // Keep the active connection at the root so installed older clients can still read it.
    const saved = {
      ...(active?.settings ?? state.pendingSettings),
      activeProfileId: active?.id,
      activeProfileName: active?.name,
      profiles: state.profiles.filter((entry) => entry.id !== active?.id),
    };
    // Write a private sibling file so readers see either the complete old version or the complete new one.
    const temporary = `${configPath}.${randomUUID()}.tmp`;
    try {
      await writeFile(temporary, JSON.stringify(saved, null, 2) + "\n", { mode: 0o600, flag: "wx" });
      await rename(temporary, configPath);
    } finally {
      await rm(temporary, { force: true });
    }
    return result;
  } finally {
    await release();
  }
}

function prepareProfile(state, { id, name, baseUrl, apiKey }) {
  // The settings form sends an empty ID for a new connection. The CLI omits the ID to edit the default.
  const target = id ?? state.activeId;
  const profile = target ? findProfile(state, target) : undefined;
  const label = name ?? profile?.name ?? "默认连接";
  if (!label || label.length > 80) throw new Error("请输入 1 至 80 个字符的连接名称。");
  if (state.profiles.some((entry) => entry.id !== profile?.id && entry.name === label)) {
    throw new Error("已有同名连接，请换一个名称。");
  }
  if (apiKey === undefined && !profile?.settings.apiKey) throw new Error("请输入 API Key。");
  const values = { ...(profile?.settings ?? state.pendingSettings), baseUrl, apiKey: apiKey ?? profile.settings.apiKey };
  const validated = validateConfig(values);
  // A key can be reused on edits only when the destination stays the same.
  if (apiKey === undefined && validated.baseUrl !== validateConfig(profile.settings).baseUrl) {
    throw new Error("更换 API Base URL 时，请输入该地址对应的 API Key。");
  }
  return { profile, label, values, validated };
}

export async function saveProfile(input, verify) {
  // Verify outside the disk lock, then ensure the connection didn't change while the request ran.
  const checked = verify ? prepareProfile(await readProfiles(), input) : undefined;
  if (checked) await verify(checked.validated);
  return updateProfiles((state) => {
    const { profile, label, values } = prepareProfile(state, input);
    if (checked && (checked.profile?.id !== profile?.id ||
        JSON.stringify(checked.values) !== JSON.stringify(values))) {
      throw new Error("验证期间连接配置发生了变化，请重新打开页面后再保存。");
    }
    if (profile) {
      Object.assign(profile, { name: label, settings: values });
      return profile.id;
    }
    const next = { id: randomUUID(), name: label, settings: values };
    state.profiles.push(next);
    state.activeId ??= next.id;
    return next.id;
  });
}

export function saveConfig(baseUrl, apiKey) {
  return saveProfile({ baseUrl, apiKey });
}

export function activateProfile(id) {
  return updateProfiles((state) => {
    state.activeId = findProfile(state, id).id;
    return state.activeId;
  });
}

export function removeProfile(id) {
  return updateProfiles((state) => {
    const profile = findProfile(state, id);
    state.profiles = state.profiles.filter((entry) => entry !== profile);
    if (state.activeId === profile.id) state.activeId = state.profiles[0]?.id;
    return state.activeId;
  });
}
