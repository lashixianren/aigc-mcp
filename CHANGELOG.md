# Changelog

## 0.4.1

- Fixed Codex marketplace metadata so the installed setup skill appears as the plugin onboarding action.

## 0.4.0

- Added direct marketplace installation for Codex and Claude Code through a release-managed Git branch.
- Added a setup skill that reuses working gateway credentials or opens the local connection form.
- Verify gateway credentials and show available models in the same step that saves a connection.

- Added English and Simplified Chinese documentation, contributor guidance, and an MIT license.
- Added verified release archives for Codex, Claude Code, Antigravity, and Claude Desktop. Releases include SHA-256 checksums and bundled dependency notices.

## 0.3.0

- Added named gateway connections with individual API keys, default selection, and per-connection model discovery in the local dashboard.
- Preserved compatibility with the original single-connection configuration.
- Added optional connection selection to MCP tool calls and connection tracking for asynchronous video jobs.

## 0.2.0

- Added a local browser setup page for the gateway URL and API key.

## 0.1.0

- Added model discovery, image generation, and asynchronous video generation through an OpenAI-compatible gateway.
- Added local Codex and Claude Code marketplaces, a Claude Desktop extension, and stdio setup for Google Antigravity.
