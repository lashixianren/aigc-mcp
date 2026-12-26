import { createWriteStream } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";

const MAX_JSON = 48 * 1024 * 1024;
const MAX_VIDEO = 250 * 1024 * 1024;
const INLINE_IMAGE_LIMIT = 512 * 1024;

function limitBytes(limit) {
  let size = 0;
  return new Transform({
    transform(chunk, encoding, callback) {
      size += chunk.length;
      callback(size > limit ? new Error("中转站返回的内容超出大小限制。") : null, chunk);
    },
  });
}

// Bound JSON reads because image responses may carry an entire image as Base64.
async function readJson(response) {
  if (!response.body) throw new Error("中转站返回空响应。");
  const chunks = [];
  const stream = Readable.fromWeb(response.body);
  const limited = limitBytes(MAX_JSON);
  const transfers = pipeline(stream, limited);
  try {
    for await (const chunk of limited) chunks.push(chunk);
  } finally {
    await transfers;
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error("中转站返回了无法解析的 JSON。");
  }
}

function redact(message, key) {
  return String(message).replaceAll(key, "[REDACTED]").slice(0, 400);
}

async function request(config, route, { method = "GET", payload, multipart, signal, allowMediaRedirect } = {}) {
  const headers = { Authorization: `Bearer ${config.apiKey}` };
  let body;
  if (payload && multipart) {
    body = new FormData();
    for (const [name, value] of Object.entries(payload)) {
      body.set(name, typeof value === "string" ? value : JSON.stringify(value));
    }
  } else if (payload) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(payload);
  }

  const timeout = AbortSignal.timeout(config.timeoutMs);
  let response;
  try {
    // A gateway redirect must never forward its bearer key to a media host.
    response = await fetch(config.baseUrl + route, {
      method, headers, body, redirect: "manual",
      signal: signal ? AbortSignal.any([timeout, signal]) : timeout,
    });
  } catch {
    if (signal?.aborted) throw new Error("调用已取消。");
    if (timeout.aborted) throw new Error("等待中转站响应超时，生成请求可能已被受理。");
    throw new Error("无法连接中转站，请检查 API 根地址和网络。");
  }
  if (allowMediaRedirect && [301, 302, 303, 307, 308].includes(response.status)) {
    const location = mediaUrl(response.headers.get("location"));
    await response.body?.cancel();
    if (location?.startsWith("https://")) return { location };
    throw new Error("视频下载重定向未提供可用的 HTTPS 链接。");
  }
  if (!response.ok) {
    const details = await readJson(response).catch(() => null);
    const message = details?.error?.message ?? details?.message;
    const hint = typeof message === "string" ? `：${redact(message, config.apiKey)}` : "";
    throw Object.assign(new Error(`中转站 ${method} ${route} 返回 HTTP ${response.status}${hint}`), {
      statusCode: response.status,
    });
  }
  return response;
}

async function jsonRequest(config, route, options) {
  const data = await readJson(await request(config, route, options));
  if (data?.error) {
    const message = data.error.message ?? data.error;
    throw new Error(typeof message === "string" ? redact(message, config.apiKey) : "中转站报告操作失败。");
  }
  return data;
}

function mediaUrl(value) {
  if (typeof value !== "string") return;
  try {
    const url = new URL(value);
    if (["https:", "http:"].includes(url.protocol) && !url.username && !url.password) return url.href;
  } catch {
    return;
  }
}

function modelCapability(model, config) {
  const configured = config.modelCapabilities[model.id];
  if (Array.isArray(configured)) return { capabilities: configured, source: "config" };

  // Prefer declared output modalities. Input modalities do not imply generation support.
  const output = model.output_modalities ?? model.architecture?.output_modalities ?? model.outputModalities;
  const explicit = Array.isArray(output) ? output.filter((item) => typeof item === "string") : [];
  if (explicit.length) return { capabilities: explicit, source: "metadata" };

  if (/sora|(?:^|[^a-z])veo|kling|seedance|wan[-_.]?\d|video|hailuo|vidu|runway/i.test(model.id)) {
    return { capabilities: ["video"], source: "model_id" };
  }
  if (/gpt[-_.]?image|dall[-_.]?e|midjourney|imagen|flux|image|seedream|stable[-_.]?diffusion/i.test(model.id)) {
    return { capabilities: ["image"], source: "model_id" };
  }
  return { capabilities: [], source: "unknown" };
}

export async function listModels(config, { modality = "all" }, signal) {
  const response = await jsonRequest(config, config.routes.models, { signal });
  const models = Array.isArray(response) ? response : response?.data ?? response?.models;
  if (!Array.isArray(models)) throw new Error("模型接口未返回模型列表。");
  const mapped = models
    .map((item) => typeof item === "string" ? { id: item } : item)
    .filter((item) => typeof item?.id === "string")
    .map((item) => ({ id: item.id, ...modelCapability(item, config) }))
    .filter((item) => modality === "all" || item.capabilities.includes(modality));
  return { models: mapped, total: mapped.length };
}

// Check the decoded file signature before assigning an extension or sending an MCP preview.
function imageType(bytes) {
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return ["png", "image/png"];
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return ["jpg", "image/jpeg"];
  if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") return ["webp", "image/webp"];
  if (["GIF87a", "GIF89a"].includes(bytes.toString("ascii", 0, 6))) return ["gif", "image/gif"];
  return [];
}

async function saveImage(config, entry) {
  const url = mediaUrl(entry?.url ?? entry);
  if (url) return { asset: { url } };
  const raw = entry?.b64_json ?? entry?.base64 ?? entry?.url ?? entry;
  if (typeof raw !== "string") return {};
  const data = raw.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, "");
  if (!/^[a-z0-9+/]+={0,2}$/i.test(data) || data.length % 4 === 1) return {};
  const bytes = Buffer.from(data, "base64");
  const [extension, mimeType] = imageType(bytes);
  if (!extension) return {};

  await mkdir(config.outputDir, { recursive: true, mode: 0o700 });
  const path = join(config.outputDir, `image-${randomUUID()}.${extension}`);
  await pipeline(Readable.from([bytes]), createWriteStream(path, { flags: "wx", mode: 0o600 }));
  const asset = { path, mimeType };
  const preview = bytes.length <= INLINE_IMAGE_LIMIT ? { type: "image", data: bytes.toString("base64"), mimeType } : undefined;
  return { asset, preview };
}

export async function generateImage(config, { model, prompt, size, count, options }, signal) {
  const response = await jsonRequest(config, config.routes.images, {
    method: "POST", payload: { ...options, model, prompt, ...(size && { size }), ...(count && { n: count }) }, signal,
  });
  const items = response?.data ?? response?.images;
  if (!Array.isArray(items)) throw new Error("图片接口未返回图片列表。");
  const images = [];
  const previews = [];
  for (const item of items) {
    const { asset, preview } = await saveImage(config, item);
    if (asset) images.push(asset);
    if (preview && previews.length === 0) previews.push(preview);
  }
  if (!images.length) throw new Error("图片接口未返回可用的图片链接或 Base64 图片。");
  return { data: { model, images }, previews };
}

// Gateways use different response envelopes and status names for asynchronous jobs.
function normalizeVideo(response, priorId, apiKey) {
  const video = response?.data && !Array.isArray(response.data) ? response.data : response;
  const id = video?.id ?? video?.task_id ?? video?.taskId ?? priorId;
  const url = mediaUrl(video?.video_url ?? video?.url ?? video?.output?.video_url ?? video?.output?.url ??
    video?.output?.[0]?.url ?? video?.data?.url ?? response?.data?.[0]?.url);
  const rawStatus = String(video?.status ?? video?.state ?? "").toLowerCase();
  let status = "unknown";
  if (["failed", "error", "cancelled", "canceled", "expired", "failure"].includes(rawStatus)) status = "failed";
  else if (url || ["completed", "complete", "success", "succeeded", "done", "finished"].includes(rawStatus)) status = "completed";
  else if (["queued", "pending", "submitted", "accepted", "waiting", "not_start"].includes(rawStatus)) status = "queued";
  else if (["running", "processing", "in_progress", "generating"].includes(rawStatus)) status = "in_progress";

  if (!id && !url) throw new Error("视频接口未返回任务 ID 或视频链接。");
  const issue = video?.error?.message ?? video?.error ?? video?.message ?? video?.fail_reason;
  return {
    ...(id && { id: String(id) }), status, ...(rawStatus && { providerStatus: rawStatus }),
    ...(url && { url }),
    ...(status === "failed" && typeof issue === "string" && { error: redact(issue, apiKey) }),
    ...(video?.progress !== undefined && { progress: video.progress }),
  };
}

export async function generateVideo(config, { model, prompt, size, seconds, options }, signal) {
  const payload = { ...options, model, prompt, ...(size && { size }), ...(seconds && { seconds: String(seconds) }) };
  const response = await jsonRequest(config, config.routes.videoCreate, {
    method: "POST", payload, multipart: config.videoBody === "multipart", signal,
  });
  return normalizeVideo(response, undefined, config.apiKey);
}

// Keep upstream task IDs within a single path segment, including IDs that contain slashes.
function withTaskId(route, id) {
  if (id === "." || id === "..") throw new Error("无效的视频任务 ID。");
  return route.replaceAll("{id}", encodeURIComponent(id));
}

export async function getVideoStatus(config, { id }, signal) {
  const response = await jsonRequest(config, withTaskId(config.routes.videoStatus, id), { signal });
  return normalizeVideo(response, id, config.apiKey);
}

export async function downloadVideo(config, { id }, signal) {
  if (!config.routes.videoContent) throw new Error("该中转站未配置视频下载接口，请使用任务返回的 URL。");
  const response = await request(config, withTaskId(config.routes.videoContent, id), {
    signal, allowMediaRedirect: true,
  });
  if (response.location) return { id, url: response.location };
  const contentType = response.headers.get("content-type")?.split(";")[0].toLowerCase();
  const extensions = { "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov", "application/octet-stream": "mp4" };
  const extension = Object.hasOwn(extensions, contentType) ? extensions[contentType] : undefined;
  if (!response.body || !extension || Number(response.headers.get("content-length")) > MAX_VIDEO) {
    await response.body?.cancel();
    throw new Error("下载接口未返回支持的视频格式，或文件超过 250 MiB。");
  }
  await mkdir(config.outputDir, { recursive: true, mode: 0o700 });
  const path = join(config.outputDir, `video-${randomUUID()}.${extension}`);
  try {
    await pipeline(Readable.fromWeb(response.body), limitBytes(MAX_VIDEO),
      createWriteStream(path, { flags: "wx", mode: 0o600 }), { signal });
  } catch (error) {
    // An interrupted or oversized download must not leave a partial file behind.
    await rm(path, { force: true });
    throw error;
  }
  return { id, path, mimeType: contentType };
}
