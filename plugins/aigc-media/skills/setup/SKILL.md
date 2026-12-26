---
name: setup
description: Connect a media gateway to AIGC Media, test an existing connection, or change which connection the agent uses.
---

Use the AIGC Media MCP tools for setup.

1. If the user is setting up the plugin for the first time, call its `list_models` tool to check for a working connection. If it succeeds, tell the user how many models are available and that the existing settings are ready to use.
2. If the connection check fails, or the user explicitly wants to add, edit, or manage connections, call `open_setup` and present the returned local link. Tell the user to enter the API Base URL and API Key in the browser and select **Save and verify (保存并验证)**. Ask them to keep the agent session open until they finish.
3. API keys belong in the local form. Do not ask the user to paste keys into chat. Setting up the plugin only requires the model list and settings tools. Generate media when the user requests it.
