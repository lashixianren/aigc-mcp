# AIGC Media

[简体中文](README.zh-CN.md)

AIGC Media is a local MCP server that brings image and video generation to Codex, Claude, and Google Antigravity. Your agent can list models, generate images, and track asynchronous video jobs through an OpenAI-compatible gateway you configure.

- Manage named connections and API keys in a local browser dashboard.
- Discover the models available to each connection and choose a default.
- Use the same local configuration from multiple desktop clients.

## Quick start

| Client | Install |
| --- | --- |
| **Codex** | Open **Plugins → Add marketplace** and enter `lashixianren/aigc-mcp@marketplace`. Install **AIGC Media**, then choose **Set up** if shown. |
| **Claude Code** | In Claude Code, run `/plugin install aigc-media --marketplace lashixianren/aigc-mcp#marketplace`. |
| **Claude Desktop** | Open [aigc-media.mcpb](https://github.com/lashixianren/aigc-mcp/releases/latest/download/aigc-media.mcpb) and approve the install. You can enter the base URL and key in the extension settings, or leave both blank to use the shared settings below. |
| **Google Antigravity** | Download [the marketplace ZIP](https://github.com/lashixianren/aigc-mcp/releases/latest/download/aigc-media-marketplace.zip), extract it, then [add the bundled MCP server](#google-antigravity). |

The marketplace already contains the server. Codex, Claude Code, and direct MCP installs need Node.js 22 or later available to the client. Claude Desktop uses its extension runtime. If you installed from a local marketplace with the same name, remove that marketplace entry before adding the remote one.

### Connect a gateway

1. In a new agent session, ask **“Open AIGC Media settings”** if the setup flow hasn't already opened it.
2. Open the local link, enter the **API Base URL** and **API Key**, then click **Save and verify (保存并验证)**. The page checks the connection and displays its available models. The first connection can use the default name.
3. Return to the agent and ask it to generate an image or list available models.

If the gateway lists models at `https://relay.example/v1/models`, enter `https://relay.example/v1` as the base URL. The settings link expires after 30 minutes. Keep the agent session open while using it.

The first saved connection becomes the default. You can edit a connection, change its key, or select a different default in the dashboard. Existing single-connection configurations appear as **默认连接**. If you delete the default connection, the next remaining connection becomes the default.

Keys go in the local settings form. Connections are shared by clients on the same machine by default and stored in `~/.aigc-mcp/config.json` with owner-only file permissions on POSIX systems. Claude Desktop can also accept credentials in its extension settings. `AIGC_CONFIG` selects a different config file. `AIGC_BASE_URL` and `AIGC_API_KEY` override the corresponding default connection fields for that process. Use HTTPS for gateways, with HTTP available for loopback addresses.

### Example requests

- “Use AIGC Media to list the image and video models available on my default connection.”
- “Use AIGC Media with the Work connection and model `MODEL_ID` to generate a 1024×1024 paper-cut forest.”
- “Use AIGC Media with model `MODEL_ID` to generate a four-second time-lapse of clouds. Check its progress and give me the video link or file when it finishes.”

| MCP tool | Result |
| --- | --- |
| `open_setup` | An expiring URL for the local settings dashboard |
| `list_models` | Model IDs and generation capabilities, with the source of each capability label |
| `generate_image` | Image URLs or local files, with an inline preview for small supported images |
| `generate_video` | A video URL or an asynchronous job ID |
| `get_video_status` | Job state, progress, and a video URL when available |
| `download_video` | A local video file or an HTTPS download link returned by the gateway |

Generated files saved locally are stored in `~/.aigc-mcp/output` by default. A connection can set `outputDir` to override that location. Generation may incur gateway charges. For video jobs, use the existing job ID and its connection when checking progress. The conversation model and client must support MCP tool calls.

## Gateway API compatibility

The server uses Bearer authentication. All routes below are relative to the configured base URL.

| Operation | Default request |
| --- | --- |
| List models | `GET /models` |
| Generate an image | `POST /images/generations` with JSON |
| Submit a video job | `POST /videos` with multipart form data |
| Check video status | `GET /videos/{id}` |
| Download video | `GET /videos/{id}/content` |

The image adapter handles OpenAI-style URLs and Base64 data. The video adapter handles common job ID, status, and URL response shapes. To override routes or declare a model's capabilities explicitly, edit the settings for the relevant connection in the local JSON file. The active connection's settings are at the root. Other connections have their settings under `profiles[].settings`. Keep the existing `baseUrl` and `apiKey` fields.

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

`routes.models` and `routes.images` can also be overridden. Use `videoContent: null` if the gateway returns a download URL directly. The generation tools accept provider-specific fields through `options`. Providers with different authentication or response formats may need a change in the [gateway adapter](src/relay.js).

## Other installation methods

### Google Antigravity

In **MCP Store → Manage MCP Servers → View raw config**, merge the entry below into your existing `mcpServers` object and refresh the server. Replace both paths with the absolute paths on your machine. The script path points inside the extracted marketplace ZIP.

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

### Codex and Claude Code CLI

```bash
codex plugin marketplace add lashixianren/aigc-mcp@marketplace
codex plugin add aigc-media@aigc-mcp

claude plugin install aigc-media --marketplace 'lashixianren/aigc-mcp#marketplace'
```

For an offline or local install, extract the [marketplace ZIP](https://github.com/lashixianren/aigc-mcp/releases/latest/download/aigc-media-marketplace.zip) and add the extracted folder as the marketplace source. It must contain `.agents`, `.claude-plugin`, and `plugins`.

If Codex cannot locate `node` in its desktop environment, register the MCP server directly with its absolute Node path. Use one installation method per client.

```bash
codex mcp add aigc-media -- "/absolute/path/to/node" "/absolute/path/to/plugins/aigc-media/server.cjs"
```

## Build from source

Install Node.js 22 or later, then run the following in the project directory.

```bash
npm ci
npm run verify
```

This runs the integration tests, builds the standalone server and both installers, and checks their contents. The artifacts are written to `dist/`. To build without running tests, use `npm run build`. `npm --silent run client-config` prints the direct MCP settings with paths filled in.

To configure the default connection from a terminal, run `npm run configure -- https://your-relay.example/v1`. The command prompts for the key without echoing it.

## Contributing and license

See the [contributing guide](CONTRIBUTING.md), [changelog](CHANGELOG.md), and [security policy](SECURITY.md).

The project is licensed under the [MIT License](LICENSE). Release archives include notices for bundled dependencies.
