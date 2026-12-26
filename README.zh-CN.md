# AIGC Media

[English](README.md)

AIGC Media 是一个本地 MCP 服务，可以让 Codex、Claude 和 Google Antigravity 通过你配置的 OpenAI 兼容中转站查询模型、生成图片和提交异步视频任务。

- 在本机浏览器里管理多条连接和 API Key。
- 查看每条连接可用的模型，并选择默认连接。
- 同一台电脑上的多个客户端可以共用一份本地配置。

## 快速开始

| 客户端 | 安装方法 |
| --- | --- |
| **Codex** | 打开 **Plugins → 添加插件市场**，输入 `lashixianren/aigc-mcp@marketplace`。安装 **AIGC Media**，如果看到 **设置**，直接点击。 |
| **Claude Code** | 在 Claude Code 对话中运行 `/plugin install aigc-media --marketplace lashixianren/aigc-mcp#marketplace`。 |
| **Claude Desktop** | 打开 [aigc-media.mcpb](https://github.com/lashixianren/aigc-mcp/releases/latest/download/aigc-media.mcpb)，确认安装扩展。可以直接在扩展设置填地址和 Key，也可以留空，使用下面的公共配置。 |
| **Google Antigravity** | 下载并解压[市场 ZIP](https://github.com/lashixianren/aigc-mcp/releases/latest/download/aigc-media-marketplace.zip)，然后[添加内置的 MCP 服务](#google-antigravity)。 |

市场已包含服务端程序。Codex、Claude Code 和直连 MCP 的客户端需要能找到 Node.js 22 或以上版本。Claude Desktop 使用扩展运行时。如果之前添加过同名的本地市场，先移除原来的市场条目，再添加远程市场。

### 连接中转站

1. 如果安装后没有打开设置引导，在新的 Agent 对话里说 **“打开 AIGC Media 设置”**。
2. 打开本机链接，填写 **API Base URL** 和 **API Key**，点 **保存并验证**。页面会检查凭据并显示可用模型。第一条连接可以使用默认名称。
3. 回到对话，让 Agent 生成图片或列出模型。

如果模型列表接口是 `https://relay.example/v1/models`，Base URL 填 `https://relay.example/v1`。设置链接 30 分钟后过期，使用期间请保持 Agent 会话打开。

第一条保存的连接会成为默认连接。可以在页面编辑连接、更换 Key 或选择其他默认连接。原先的单条配置会显示为 **默认连接**。如果删除默认连接，列表中下一条连接会成为默认。

在本机设置页输入 Key。同一台电脑上的客户端默认共用 `~/.aigc-mcp/config.json`，在 POSIX 系统上，该文件仅文件所有者可读写。Claude Desktop 也可以在扩展设置里填写凭据。`AIGC_CONFIG` 可指定其他配置文件。`AIGC_BASE_URL` 和 `AIGC_API_KEY` 可在当前进程覆盖默认连接的对应字段。中转站使用 HTTPS，本机回环地址可用 HTTP。

### 对话示例

- “用 AIGC Media 列出默认连接的图片模型和视频模型。”
- “用 AIGC Media 的工作连接和 `MODEL_ID` 生成一张 1024×1024 的纸雕森林图片。”
- “用 AIGC Media 的 `MODEL_ID` 生成一段四秒的云海延时视频。查一下进度，完成后给我链接或文件。”

| MCP 工具 | 结果 |
| --- | --- |
| `open_setup` | 本机设置页的临时链接 |
| `list_models` | 模型 ID、生成能力及能力标签的判断依据 |
| `generate_image` | 图片 URL 或本地文件，较小的受支持图片还带内嵌预览 |
| `generate_video` | 视频 URL 或异步任务 ID |
| `get_video_status` | 任务状态、进度和可用的视频 URL |
| `download_video` | 本地视频文件，或中转站返回的 HTTPS 下载链接 |

本地生成文件默认保存到 `~/.aigc-mcp/output`，可通过连接配置中的 `outputDir` 修改。生成操作可能产生中转站费用。查询视频进度时，请沿用原任务 ID 和对应连接。对话模型和客户端需要支持 MCP 工具调用。

## 中转站接口兼容性

服务使用 Bearer 鉴权。下表路径均相对于配置的 Base URL。

| 操作 | 默认请求 |
| --- | --- |
| 列出模型 | `GET /models` |
| 生成图片 | `POST /images/generations`，JSON |
| 提交视频任务 | `POST /videos`，multipart 表单 |
| 查询视频状态 | `GET /videos/{id}` |
| 下载视频 | `GET /videos/{id}/content` |

图片适配层支持 OpenAI 风格的 URL 和 Base64 数据。视频适配层支持常见的任务 ID、状态和 URL 响应格式。要覆盖路由或手动声明模型能力，可修改本地 JSON 中相应连接的设置。默认连接的设置在文件根节点，其他连接的设置在 `profiles[].settings` 中。请保留已有的 `baseUrl` 和 `apiKey` 字段。

```json
{
  "videoBody": "json",
  "routes": {
    "videoCreate": "/video/generations",
    "videoStatus": "/video/generations/{id}",
    "videoContent": null
  },
  "modelCapabilities": {
    "custom-image-model": ["image"],
    "custom-video-model": ["video"]
  }
}
```

`routes.models` 和 `routes.images` 也可以覆盖。若中转站直接返回下载地址，可以用 `videoContent: null`。生成工具通过 `options` 接收供应商的额外字段。如果供应商使用不同的鉴权或响应格式，可能需要扩展[中转站适配层](src/relay.js)。

## 其他安装方式

### Google Antigravity

打开 **MCP Store → Manage MCP Servers → View raw config**。把下面的条目合并到已有的 `mcpServers` 对象，再刷新服务。两个路径都需要换成你电脑上的绝对路径，服务脚本位于解压后的市场 ZIP 中。

```json
{
  "mcpServers": {
    "aigc-media": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/plugins/aigc-media/server.cjs"]
    }
  }
}
```

### Codex 和 Claude Code 命令行

```bash
codex plugin marketplace add lashixianren/aigc-mcp@marketplace
codex plugin add aigc-media@aigc-mcp

claude plugin install aigc-media --marketplace 'lashixianren/aigc-mcp#marketplace'
```

离线或本地安装时，可以解压[市场 ZIP](https://github.com/lashixianren/aigc-mcp/releases/latest/download/aigc-media-marketplace.zip)，把解压目录添加为市场。目录应包含 `.agents`、`.claude-plugin` 和 `plugins`。

如果 Codex 桌面端找不到 `node`，可以使用 Node 的绝对路径直接注册 MCP。每个客户端选择一种安装方式即可。

```bash
codex mcp add aigc-media -- "/absolute/path/to/node" "/absolute/path/to/plugins/aigc-media/server.cjs"
```

## 从源码构建

安装 Node.js 22 或以上版本，在项目目录运行：

```bash
npm ci
npm run verify
```

该命令会运行集成测试、构建独立服务端和两种安装包，并检查安装包内容。产物位于 `dist/`。只构建时可运行 `npm run build`。`npm --silent run client-config` 可以输出填好本机路径的 MCP 配置。

如需从终端配置默认连接，运行 `npm run configure -- https://your-relay.example/v1`。输入 Key 时终端不会回显。

## 参与贡献和许可证

请阅读[贡献指南](CONTRIBUTING.md)、[变更记录](CHANGELOG.md)和[安全报告说明](SECURITY.md)。

本项目采用 [MIT 许可证](LICENSE)。发布包包含随包分发的第三方依赖许可声明。
