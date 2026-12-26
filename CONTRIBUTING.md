# Contributing

Read the [code of conduct](CODE_OF_CONDUCT.md) before participating. Report vulnerabilities through the channel in [SECURITY.md](SECURITY.md).

## Development

Install Node.js 22 or newer, then run these commands in the repository root.

```bash
npm ci
npm run verify
```

The integration test launches the bundled MCP server and a local mock gateway. It needs no API keys or paid API calls. If your change depends on a provider's response shape, add a redacted fixture to cover that behavior. Keep real credentials, private URLs, and generated media out of commits and issue attachments.

| Path | Responsibility |
| --- | --- |
| `src/server.js` | MCP tool schemas and server entry point |
| `src/config.js` | Connection storage, validation, and legacy configuration support |
| `src/setup.js`, `src/setup-page.js` | Local settings server and dashboard |
| `src/relay.js` | Gateway requests and media responses |
| `scripts/` | Bundling and release archive verification |
| `test/` | MCP integration checks using a mock gateway |

Keep comments in English. Use comments to explain compatibility requirements, security boundaries, and decisions a reader cannot infer from the code. Update both the English and Chinese READMEs when changing setup or usage instructions.

## Pull requests

Describe the change, the client or gateway versions involved, and the verification you ran. For provider compatibility, include a sanitized request or response example with a reference to the provider's public API documentation when available.

## Maintainer release checklist

1. Update the version in `package.json`, the lockfile, the Codex and Claude Code plugin manifests, and `scripts/desktop-manifest.json`. Use `npm version <version> --no-git-tag-version` to keep the package and lockfile in sync.
2. Update [CHANGELOG.md](CHANGELOG.md), run `npm run verify`, and merge the changes.
3. Tag the merged commit as `v<version>` and push the tag. The release workflow checks the tag and publishes the MCPB, marketplace ZIP, and SHA-256 checksums, then updates the `marketplace` branch.
4. Confirm that Codex and Claude Code can install from the remote marketplace and that Claude Desktop recognizes the published MCPB.

When setting up the GitHub repository, enable private vulnerability reporting and require the CI checks on the default branch. Source checkouts build the installers locally. Published ZIP files include the generated server, source license, and third-party notices.
