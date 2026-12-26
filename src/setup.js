import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { activateProfile, loadConfig, readProfiles, removeProfile, saveProfile } from "./config.js";
import { listModels } from "./relay.js";
import { dashboard, page, profileLink } from "./setup-page.js";

const lifetimeMs = 30 * 60 * 1000;
const maxFormBytes = 24 * 1024;
const notices = { verified: "连接已保存并通过验证。", active: "已设为默认连接。", removed: "连接已删除。" };
let activeSetup;

async function readForm(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxFormBytes) throw new Error("表单内容太长。");
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}

async function verifyModels(config) {
  try {
    return await listModels({ ...config, timeoutMs: Math.min(config.timeoutMs, 12000) }, { modality: "all" });
  } catch (error) {
    if ([401, 403].includes(error.statusCode)) throw new Error("中转站拒绝访问模型列表。请检查 API Key 和模型权限。");
    if (error.statusCode === 404) throw new Error("找不到模型列表接口。请检查 API Base URL 是否包含正确的版本路径，例如 /v1。");
    if (error.statusCode === 429) throw new Error("中转站限制了请求频率或额度，请稍后重试。");
    throw error;
  }
}

async function startSetupPage() {
  // The random path gives the local browser session access without exposing the dashboard on a fixed URL.
  const path = `/setup/${randomBytes(24).toString("base64url")}`;
  let host;
  let closed = false;
  // Keep model results for this browser session so the save redirect doesn't repeat verification.
  const modelCache = new Map();
  const server = createServer({ headersTimeout: 10000, requestTimeout: 15000, keepAliveTimeout: 1000 }, (request, response) => {
    handle(request, response).catch(() => {
      if (!response.headersSent) page(response, 500, "<h1>暂时无法打开设置</h1><p>请返回 Agent 重新获取链接。</p>");
      else response.end();
    });
  });

  async function handle(request, response) {
    const [pathname, query] = (request.url ?? "").split("?", 2);
    // Require the literal loopback host as well as the session path.
    if (closed || request.headers.host !== host || pathname !== path) {
      response.writeHead(404).end();
      return;
    }
    if (request.method === "GET") {
      const params = new URLSearchParams(query);
      const state = await readProfiles();
      const selected = params.has("new") ? undefined : (params.get("profile") ?? state.activeId);
      const notice = params.get("notice");
      dashboard(response, path, state, {
        selected, confirmRemove: params.has("remove"), models: modelCache.get(selected),
        notice: Object.hasOwn(notices, notice) ? notices[notice] : undefined,
      });
      return;
    }
    if (request.method !== "POST") {
      response.writeHead(405, { Allow: "GET, POST" }).end();
      return;
    }
    // A different page in the browser cannot submit a form that changes or uses stored credentials.
    if (request.headers.origin !== `http://${host}` ||
        request.headers["content-type"]?.split(";")[0] !== "application/x-www-form-urlencoded") {
      response.writeHead(403).end();
      return;
    }

    const form = await readForm(request);
    if (closed) {
      response.writeHead(410).end();
      return;
    }
    const action = form.get("action");
    const id = form.get("id") ?? "";
    const draft = { name: form.get("name")?.trim() ?? "", baseUrl: form.get("baseUrl")?.trim() ?? "" };
    try {
      if (action === "models" && id) {
        const state = await readProfiles();
        const config = await loadConfig(id);
        const models = await verifyModels(config);
        modelCache.set(id, models);
        dashboard(response, path, state, { selected: id, models });
        return;
      }
      let selected;
      let notice;
      if (action === "save") {
        let models;
        selected = await saveProfile({
          id, ...draft, name: draft.name || undefined, apiKey: form.get("apiKey")?.trim() || undefined,
        }, async (config) => { models = await verifyModels(config); });
        modelCache.set(selected, models);
        notice = "verified";
      } else if (action === "activate" && id) {
        selected = await activateProfile(id);
        notice = "active";
      } else if (action === "remove" && id) {
        selected = await removeProfile(id);
        modelCache.delete(id);
        notice = "removed";
      } else {
        response.writeHead(400).end();
        return;
      }
      // Redirect after a write so reloading the dashboard does not replay the operation.
      response.writeHead(303, {
        Location: selected ? `${profileLink(path, selected)}&notice=${notice}` : `${path}?notice=${notice}`,
        "Cache-Control": "no-store",
      }).end();
    } catch (error) {
      dashboard(response, path, await readProfiles(), {
        selected: id, draft: action === "save" ? draft : undefined,
        error: error.code ? "无法访问本机配置，请重试。" : error.message,
        status: action === "models" ? 502 : 400,
      });
    }
  }

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  // The dashboard should not keep an MCP process alive after its stdio transport closes.
  server.unref();
  host = `127.0.0.1:${server.address().port}`;
  const timer = setTimeout(() => {
    closed = true;
    activeSetup = undefined;
    server.close();
  }, lifetimeMs);
  timer.unref();
  return { url: `http://${host}${path}`, expiresInMinutes: lifetimeMs / 60000 };
}

export function openSetupPage() {
  // Reuse the current session, including when callers ask for a link concurrently.
  activeSetup ??= startSetupPage().catch(() => {
    activeSetup = undefined;
    throw new Error("无法启动本地设置页，请确认 Agent 的本地 MCP 服务可以监听回环地址。");
  });
  return activeSetup;
}
