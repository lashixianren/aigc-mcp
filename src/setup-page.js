// Profile names, URLs, model IDs, and gateway errors are untrusted HTML content.
const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => entities[char]);

export const profileLink = (path, id) => `${path}?profile=${encodeURIComponent(id)}`;

export function page(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    "Referrer-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>AIGC Media 设置</title>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; color: #18262a; background: #eef3f2; font: 15px/1.55 "Instrument Sans", system-ui, sans-serif; }
  main { max-width: 1060px; margin: auto; padding: clamp(20px, 5vw, 56px); }
  h1 { margin: 0 0 24px; font-size: clamp(25px, 4vw, 36px); letter-spacing: -.035em; }
  h2 { font-size: 19px; margin: 0; }
  h3 { font-size: 16px; margin: 0; }
  p { margin: 8px 0 0; }
  a { color: #06675a; }
  .layout { display: grid; grid-template-columns: minmax(190px, .85fr) minmax(0, 2fr); gap: 20px; align-items: start; }
  .panel { padding: 22px; border: 1px solid #d5dfdd; border-radius: 14px; background: #fff; }
  .stack { display: grid; gap: 16px; }
  .heading, .actions { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between; }
  .actions { justify-content: flex-start; }
  nav { display: grid; gap: 6px; margin: 14px -8px; }
  .entry { display: grid; gap: 2px; padding: 8px; border-radius: 8px; color: inherit; text-decoration: none; overflow-wrap: anywhere; }
  .entry:hover, .entry[aria-current="page"] { background: #e8f1ed; }
  .muted, small { color: #48615e; }
  .tag { color: #14554a; background: #e8f1ed; border-radius: 30px; padding: 2px 8px; font-size: 12px; }
  label { display: block; margin: 15px 0 4px; font-weight: 600; }
  input { width: 100%; padding: 9px 11px; border: 1px solid #849994; border-radius: 7px; font: inherit; }
  .button { display: inline-block; padding: 8px 12px; border: 1px solid #a9bcb7; border-radius: 7px; color: #163a34;
    background: #fff; text-decoration: none; font: inherit; font-weight: 600; cursor: pointer; }
  .primary { color: #fff; background: #075d50; border-color: #075d50; }
  .danger, [role="alert"] { color: #972e24; }
  .notice { border-radius: 8px; background: #edf4f1; padding: 10px 12px; margin: 0 0 14px; }
  .credentials > .actions { margin-top: 18px; }
  .models { width: 100%; border-collapse: collapse; margin-top: 12px; text-align: left; }
  .models th, .models td { padding: 9px 7px; border-bottom: 1px solid #e2ebe8; vertical-align: top; overflow-wrap: anywhere; }
  code { font: 13px/1.5 "IBM Plex Mono", ui-monospace, monospace; }
  :focus-visible { outline: 3px solid #08796c; outline-offset: 3px; }
  @media (max-width: 640px) { .layout { grid-template-columns: 1fr; } .panel { padding: 16px; } }
</style>
</head>
<body><main>${body}</main></body>
</html>`);
}

function buttonForm(path, id, action, label, style = "") {
  return `<form method="post" action="${path}">
  <input type="hidden" name="id" value="${escape(id)}">
  <button class="button ${style}" name="action" value="${action}">${label}</button>
</form>`;
}

const modalities = { image: "图片", video: "视频", text: "文本", audio: "音频" };
const sources = { metadata: "接口元数据", config: "手动配置", model_id: "名称推断", unknown: "未识别" };

function renderModels(models) {
  if (!models) return '<p class="muted">从该连接的中转站查询模型。</p>';
  if (!models.total) return '<p class="muted">中转站没有返回模型。</p>';
  return `<p class="muted">共 ${models.total} 个模型</p>
  <table class="models"><thead><tr><th scope="col">模型 ID</th><th scope="col">用途</th><th scope="col">依据</th></tr></thead>
  <tbody>${models.models.map(({ id, capabilities, source }) => `<tr>
    <td><code>${escape(id)}</code></td>
    <td>${capabilities.map((value) => escape(Object.hasOwn(modalities, value) ? modalities[value] : value)).join("、") || "未知"}</td>
    <td>${escape(sources[source])}</td>
  </tr>`).join("")}</tbody></table>`;
}

// Render the saved-key state without including the credential in the HTML or form values.
export function dashboard(response, path, state, { selected, draft, models, error, notice, confirmRemove, status } = {}) {
  const profile = state.profiles.find((entry) => entry.id === selected);
  const values = draft ?? profile?.settings ?? {};
  const id = profile?.id ?? "";
  const active = state.activeId === id;
  const profileUrl = profileLink(path, id);
  const overridden = process.env.AIGC_BASE_URL || process.env.AIGC_API_KEY;
  page(response, status ?? (error ? 400 : 200), `
<h1>AIGC Media 设置</h1>
${overridden ? '<p class="notice">此客户端设置了环境变量，默认工具调用优先使用这些值。</p>' : ""}
${error ? `<p class="notice" role="alert">${escape(error)}</p>` : ""}
${notice ? `<p class="notice" role="status">${escape(notice)}</p>` : ""}
<div class="layout">
  <aside class="panel">
    <h2>已保存的连接</h2>
    <nav aria-label="连接">${state.profiles.map((entry) => `<a class="entry" href="${profileLink(path, entry.id)}"${entry.id === id ? ' aria-current="page"' : ""}>
      <span>${escape(entry.name)}${entry.id === state.activeId ? ' <span class="tag">默认</span>' : ""}</span>
      <small>${escape(entry.settings.baseUrl)}</small>
    </a>`).join("")}</nav>
    <a class="button ${profile ? "" : "primary"}" href="${path}?new=1">添加连接</a>
  </aside>
  <div class="stack">
    <section class="panel">
      <div class="heading">
        <h2>${profile ? escape(profile.name) : "添加连接"}</h2>
        ${profile && !active ? buttonForm(path, id, "activate", "设为默认") : ""}
      </div>
      <form class="credentials" action="${path}" method="post">
        <input type="hidden" name="id" value="${escape(id)}">
        <label for="name">连接名称</label>
        <input id="name" name="name" value="${escape(draft?.name ?? profile?.name)}" placeholder="${state.profiles.length ? "例如，工作中转站" : "默认连接"}" maxlength="80" ${!profile && state.profiles.length ? "required" : ""}>
        <label for="base-url">API Base URL</label>
        <input id="base-url" name="baseUrl" type="url" value="${escape(values.baseUrl)}"
          placeholder="https://relay.example/v1" maxlength="2048" required>
        <label for="api-key">API Key</label>
        <input id="api-key" name="apiKey" type="password" autocomplete="off" spellcheck="false"
          maxlength="4096" ${profile?.settings.apiKey ? "" : "required"} aria-describedby="key-help">
        <small id="key-help">${profile?.settings.apiKey ? "已保存。地址未变时，留空可以保留现有 Key。" : "Key 仅保存在本机。"}</small>
        <div class="actions">
          <button class="button primary" name="action" value="save">保存并验证</button>
          ${profile ? `<a class="button danger" href="${profileUrl}&amp;remove=1">删除连接</a>` : ""}
        </div>
      </form>
      ${confirmRemove && profile ? `<div class="notice">
        <p>删除后将移除这条连接在本机保存的 Key。${active && state.profiles.length > 1 ? "另一条连接会成为默认连接。" : ""}</p>
        <div class="actions">${buttonForm(path, id, "remove", "确认删除", "danger")}
        <a class="button" href="${profileUrl}">取消</a></div>
      </div>` : ""}
    </section>
    ${profile ? `<section class="panel">
      <div class="heading"><h2>可用模型</h2>${buttonForm(path, id, "models", models ? "刷新模型" : "查看模型")}</div>
      ${renderModels(models)}
    </section>` : ""}
  </div>
</div>`);
}
