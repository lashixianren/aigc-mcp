import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { build } from "esbuild";

const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jTioAAAAASUVORK5CYII=";
const sampleVideo = Buffer.from([0, 0, 0, 16, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 0, 0]);

test("bundled MCP server lists models, generates images, and completes a video job", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "aigc-mcp-test-"));
  const configPath = join(folder, "config.json");
  const bundle = join(folder, "server.cjs");
  const requests = [];
  const relay = createServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    requests.push({ url: request.url, method: request.method, headers: request.headers, body: Buffer.concat(chunks).toString() });
    response.setHeader("Content-Type", "application/json");
    const send = (value) => response.end(JSON.stringify(value));
    if (request.url === "/v1/models" && request.headers.authorization === "Bearer alternate-key") {
      return send({ data: [{ id: "alternate-model" }] });
    }
    if (request.headers.authorization !== "Bearer fixture-key") {
      response.statusCode = 401;
      return send({ error: { message: "Authentication failed for fixture-key" } });
    }

    switch (`${request.method} ${request.url}`) {
      case "GET /v1/models":
        return send({ data: [
          { id: "my-image", output_modalities: ["image"] },
          { id: "aliased-video" },
          { id: "chat-alias" },
        ] });
      case "POST /v1/images/generations":
        return send({ data: [{ b64_json: png }, { url: "https://media.example/image.png" }] });
      case "POST /v1/videos":
        return send({ id: "job-1", status: "queued" });
      case "GET /v1/videos/job-1":
        return send({ id: "job-1", status: "completed" });
      case "GET /v1/videos/job-1/content":
        response.setHeader("Content-Type", "video/mp4");
        return response.end(sampleVideo);
      case "GET /v1/videos/external/content":
        response.writeHead(302, { Location: "https://media.example/signed-video.mp4" });
        return response.end();
      case "POST /v1/custom-video":
        return send({ data: { task_id: "job-2", state: "SUCCESS", video_url: "https://media.example/video.mp4" } });
      case "GET /v1/videos/denied":
        response.statusCode = 429;
        return send({ error: { message: "Rate limit reached for fixture-key" } });
      default:
        response.statusCode = 404;
        return send({ error: { message: "Unknown route" } });
    }
  });
  await new Promise((done) => relay.listen(0, "127.0.0.1", done));
  const settings = {
    baseUrl: `http://127.0.0.1:${relay.address().port}/v1/`,
    apiKey: "fixture-key",
    outputDir: join(folder, "output"),
    modelCapabilities: { "aliased-video": ["video"] },
  };
  const client = new Client({ name: "aigc-test", version: "0.1.0" });
  t.after(async () => {
    await client.close();
    await new Promise((done) => relay.close(done));
    await rm(folder, { recursive: true, force: true });
  });
  // Start with the single-connection file layout used by older releases.
  await writeFile(configPath, JSON.stringify(settings));
  await build({
    entryPoints: [fileURLToPath(new URL("../src/server.js", import.meta.url))],
    outfile: bundle,
    platform: "node", bundle: true, format: "cjs",
  });
  await client.connect(new StdioClientTransport({
    command: process.execPath, args: [bundle],
    env: { AIGC_CONFIG: configPath, AIGC_API_KEY: "", AIGC_BASE_URL: "" },
  }));

  const tools = await client.listTools();
  assert.deepEqual(tools.tools.map(({ name }) => name), [
    "open_setup", "list_models", "generate_image", "generate_video", "get_video_status", "download_video",
  ]);
  const call = async (name, args) => {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, JSON.stringify(result.content));
    return result;
  };

  const openSetup = async () => (await call("open_setup", {})).structuredContent.url;
  const setupUrl = await openSetup();
  assert.equal(await openSetup(), setupUrl);
  const url = new URL(setupUrl);
  assert.equal(url.hostname, "127.0.0.1");
  const submitSetup = (target, values, origin = new URL(target).origin) => fetch(target, {
    method: "POST",
    headers: { Origin: origin },
    body: new URLSearchParams(values),
  });
  assert.equal((await fetch(url.origin)).status, 404);
  const page = await fetch(setupUrl);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("cache-control"), "no-store");
  assert.match(await page.text(), /type="password"/);
  const fields = { action: "save", id: "default", name: "工作", baseUrl: settings.baseUrl };
  const denied = await submitSetup(setupUrl, fields, "https://elsewhere.example");
  assert.equal(denied.status, 403);
  const initial = await (await fetch(setupUrl)).text();
  assert.match(initial, /默认连接/);
  assert.ok(!initial.includes(settings.apiKey));
  const changed = await submitSetup(setupUrl, { ...fields, baseUrl: "https://different.example/v1" });
  assert.equal(changed.status, 400);
  assert.match(await changed.text(), /更换 API Base URL/);
  const saved = await submitSetup(setupUrl, fields);
  assert.equal(saved.status, 200);
  const verifiedPage = await saved.text();
  assert.match(verifiedPage, /连接已保存并通过验证/);
  assert.match(verifiedPage, /共 3 个模型/);
  const failedCheck = await submitSetup(setupUrl, { ...fields, apiKey: "incorrect-key" });
  assert.equal(failedCheck.status, 400);
  assert.match(await failedCheck.text(), /请检查 API Key 和模型权限/);
  const wrongPath = await submitSetup(setupUrl, { ...fields, baseUrl: `${settings.baseUrl}wrong`, apiKey: settings.apiKey });
  assert.equal(wrongPath.status, 400);
  assert.match(await wrongPath.text(), /请检查 API Base URL/);
  const original = JSON.parse(await readFile(configPath, "utf8"));
  assert.equal(original.apiKey, settings.apiKey);
  assert.deepEqual(original.modelCapabilities, settings.modelCapabilities);

  // The same gateway exposes different models depending on the selected key.
  const secondFields = { ...fields, id: "", name: "备用", apiKey: "alternate-key" };
  const invalid = await submitSetup(setupUrl, { ...secondFields, baseUrl: "http://outside.example" });
  assert.equal(invalid.status, 400);
  assert.ok(!(await invalid.text()).includes(secondFields.apiKey));
  const second = await submitSetup(setupUrl, secondFields);
  assert.equal(second.status, 200);
  const pageWithTwo = await second.text();
  assert.match(pageWithTwo, /工作/);
  assert.match(pageWithTwo, /备用/);
  assert.match(pageWithTwo, /alternate-model/);
  assert.ok(!pageWithTwo.includes(secondFields.apiKey));
  const secondId = new URL(second.url).searchParams.get("profile");
  assert.ok(secondId);

  const browsed = await submitSetup(setupUrl, { action: "models", id: secondId });
  assert.equal(browsed.status, 200);
  assert.match(await browsed.text(), /alternate-model/);
  const usingAlternate = await call("list_models", { profile: "备用" });
  assert.equal(usingAlternate.structuredContent.models[0].id, "alternate-model");

  assert.equal((await submitSetup(setupUrl, { action: "activate", id: secondId })).status, 200);
  const defaultNow = await call("list_models", {});
  assert.equal(defaultNow.structuredContent.models[0].id, "alternate-model");
  const mirror = JSON.parse(await readFile(configPath, "utf8"));
  assert.equal(mirror.apiKey, secondFields.apiKey);

  assert.equal((await submitSetup(setupUrl, { action: "remove", id: secondId })).status, 200);
  const removed = JSON.parse(await readFile(configPath, "utf8"));
  assert.equal(removed.apiKey, settings.apiKey);
  assert.deepEqual(removed.profiles, []);
  assert.equal(await openSetup(), setupUrl);

  const all = await call("list_models", {});
  assert.equal(all.structuredContent.total, 3);
  const filtered = await call("list_models", { modality: "video" });
  assert.deepEqual(filtered.structuredContent.models, [{ id: "aliased-video", capabilities: ["video"], source: "config" }]);

  const image = await call("generate_image", {
    model: "my-image", prompt: "A picture", size: "1024x1024", count: 2, options: { quality: "low" },
  });
  const [local, remote] = image.structuredContent.images;
  assert.equal((await readFile(local.path)).toString("base64"), png);
  assert.equal(remote.url, "https://media.example/image.png");
  assert.equal(image.content[1].type, "image");
  assert.deepEqual(JSON.parse(requests.at(-1).body),
    { quality: "low", model: "my-image", prompt: "A picture", size: "1024x1024", n: 2 });

  const video = await call("generate_video", { model: "aliased-video", prompt: "A film", seconds: 4 });
  assert.equal(video.structuredContent.status, "queued");
  assert.match(requests.at(-1).headers["content-type"], /^multipart\/form-data/);
  assert.match(requests.at(-1).body, /name="seconds"\r\n\r\n4/);
  assert.equal(video.structuredContent.profile, "default");
  const status = await call("get_video_status", { id: video.structuredContent.id, profile: video.structuredContent.profile });
  assert.equal(status.structuredContent.status, "completed");
  const download = await call("download_video", { id: status.structuredContent.id });
  assert.deepEqual(await readFile(download.structuredContent.path), sampleVideo);

  const redirect = await call("download_video", { id: "external" });
  assert.equal(redirect.structuredContent.url, "https://media.example/signed-video.mp4");

  await writeFile(configPath, JSON.stringify({
    ...settings, videoBody: "json", routes: { videoCreate: "/custom-video", videoContent: null },
  }));
  const immediate = await call("generate_video", { model: "aliased-video", prompt: "Another film" });
  assert.equal(immediate.structuredContent.url, "https://media.example/video.mp4");
  assert.equal(requests.at(-1).headers["content-type"], "application/json");

  const error = await client.callTool({ name: "get_video_status", arguments: { id: "denied" } });
  assert.equal(error.isError, true);
  assert.match(error.content[0].text, /429.*\[REDACTED\]/);

  // A fresh setup only needs the gateway URL and key.
  await rm(configPath);
  const first = await submitSetup(setupUrl, {
    action: "save", baseUrl: settings.baseUrl, apiKey: settings.apiKey,
  });
  assert.equal(first.status, 200);
  assert.match(await first.text(), /共 3 个模型/);
  assert.equal(JSON.parse(await readFile(configPath, "utf8")).activeProfileName, "默认连接");
  assert.ok(!error.content[0].text.includes("fixture-key"));
});
