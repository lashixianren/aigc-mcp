import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import metadata from "../package.json" with { type: "json" };
import { loadConfig } from "./config.js";
import { openSetupPage } from "./setup.js";
import { downloadVideo, generateImage, generateVideo, getVideoStatus, listModels } from "./relay.js";

const server = new McpServer({ name: "aigc-media", version: metadata.version }, {
  instructions: "Generate images or videos using the user's configured media gateway. " +
    "If the user asks to set up or update the gateway, or the configuration is missing, call open_setup and present its local link. " +
    "The user enters the API key in the browser form. Never ask for the API key in chat. " +
    "If the user has not named a model, call list_models to find a model for the requested modality. " +
    "Capability labels with source model_id are inferred. Unknown models can still be used by ID. " +
    "Video generation can return a task ID. Use get_video_status for that ID until completed or failed. " +
    "When it completes, share the returned URL, or call download_video when only an ID is available. " +
    "Use the existing task ID and the returned profile for status checks. Submitting another generation can incur another charge.",
});

const model = z.string().trim().min(1).max(300).describe("模型列表中的完整模型 ID");
const prompt = z.string().trim().min(1).max(32000).describe("用户提供或明确要求生成的画面描述");
const size = z.string().trim().min(1).max(40).optional().describe("仅在模型支持时指定，例如 1024x1024");
const options = z.record(z.string(), z.json()).optional().describe("中转站文档明确支持的额外参数");
const profile = z.string().trim().min(1).max(80).optional().describe("使用的连接名称或 ID。省略时使用当前默认连接。");
const id = z.string().trim().min(1).max(512).describe("生成或状态查询返回的视频任务 ID");

function register(name, description, inputSchema, operation, {
  readOnly = true, idempotent = true, hasPreviews = false,
} = {}) {
  server.registerTool(name, {
    description,
    inputSchema: { ...inputSchema, profile },
    annotations: { readOnlyHint: readOnly, destructiveHint: false, idempotentHint: idempotent, openWorldHint: true },
  }, async (args, context) => {
    try {
      // Read settings at call time so dashboard changes apply without restarting the client.
      const config = await loadConfig(args.profile);
      const result = await operation(config, args, context.signal);
      const data = hasPreviews ? result.data : result;
      // Track jobs using the connection that submitted them, even if the user changes defaults.
      if (name === "generate_video" && config.profileId) data.profile = config.profileId;
      const previews = hasPreviews ? result.previews : [];
      return {
        // Keep a text form for MCP clients that only display content blocks.
        content: [{ type: "text", text: JSON.stringify(data) }, ...previews],
        structuredContent: data,
      };
    } catch (error) {
      return { isError: true, content: [{ type: "text", text: error instanceof Error ? error.message : "工具调用失败。" }] };
    }
  });
}

server.registerTool("open_setup", {
  description: "打开 AIGC Media 的本机设置入口。返回一个临时浏览器链接，用户可以在页面填写 API Base URL 和 API Key。请直接把链接交给用户，无需在对话里获取 API Key。",
  inputSchema: {},
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
}, async () => {
  try {
    const setup = await openSetupPage();
    return {
      content: [{ type: "text", text: `[打开 AIGC Media 设置](${setup.url})。可以在浏览器里管理连接和查看模型。链接最多有效 ${setup.expiresInMinutes} 分钟。` }],
      structuredContent: setup,
    };
  } catch (error) {
    return { isError: true, content: [{ type: "text", text: error.message }] };
  }
});

register("list_models", "列出中转站可用模型，支持筛选图片或视频生成模型。模型 ID 推断的能力仅供参考。",
  { modality: z.enum(["all", "image", "video"]).default("all") }, listModels);
register("generate_image", "使用指定模型生成图片，返回图片 URL 或本地文件路径。每次提交可能产生费用。",
  { model, prompt, size, count: z.number().int().min(1).max(10).optional(), options }, generateImage,
  { readOnly: false, idempotent: false, hasPreviews: true });
register("generate_video", "使用指定模型提交视频生成。返回视频 URL 或异步任务 ID。每次提交可能产生费用。",
  { model, prompt, size, seconds: z.number().int().positive().optional(), options }, generateVideo,
  { readOnly: false, idempotent: false });
register("get_video_status", "查询已提交的视频任务状态、进度和可用的视频 URL。",
  { id }, getVideoStatus);
register("download_video", "下载完成的视频任务，返回本地文件路径或中转站提供的 HTTPS 下载链接。",
  { id }, downloadVideo, { readOnly: false, idempotent: false });

// Reserve stdout for MCP frames. Startup diagnostics go to stderr.
server.connect(new StdioServerTransport()).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
