#!/usr/bin/env node
/* web/dev/serve-dev.js — 本地验收用的静态站 + 假函数
 *
 * 只给本机用，不进 dist、不部署：
 *   - 静态文件直接从 web/dist 取（等同 Qoder Sites 的纯静态托管）
 *   - /functions/v1/app/chat 用 SSE 回包，内部转发到 solver/mock.js（http://127.0.0.1:8098），
 *     这样不花 token 也能走完「提交 → 进度 → 渲染 → 解析 → 保存」整条链路
 *
 * 用法：
 *   node solver/mock.js 8098
 *   node web/dev/serve-dev.js 8099
 */
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = Number(process.argv[2]) || 8099;
const MOCK = process.env.HEGY_MOCK || "http://127.0.0.1:8098/v1/chat/completions";
const DIST = path.join(__dirname, "..", "dist");

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".ico": "image/x-icon",
  ".bmp": "image/bmp",
  ".map": "application/json; charset=utf-8",
};

function sendJson(res, status, obj) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(obj));
}

/* ---- 本地额度：口径照抄 functions/app/index.ts，只为把 /quota 与 429 走通 ---- */
const LIMIT = { perHour: 10, perDay: 20, globalPerHour: 60, globalPerDay: 150, tokensPerDay: 2000000 };
const used = { hour: 0, day: 0, tokens: 0, globalHour: 0, globalDay: 0 };
let hourReset = Date.now() + 3600000;
let dayReset = Date.now() + 86400000;
function tick() {
  const now = Date.now();
  if (hourReset <= now) { used.hour = 0; used.globalHour = 0; hourReset = now + 3600000; }
  if (dayReset <= now) { used.day = 0; used.globalDay = 0; used.tokens = 0; dayReset = now + 86400000; }
}
function takeQuota() {
  tick();
  if (used.hour >= LIMIT.perHour) {
    return { error: { code: "site_quota_caller", message: `这一小时的次数用完了（每人每小时 ${LIMIT.perHour} 次），约 30 分钟后再试` } };
  }
  if (used.day >= LIMIT.perDay) {
    return { error: { code: "site_quota_caller", message: `今天的次数用完了（每人每天 ${LIMIT.perDay} 次），明天再来` } };
  }
  if (used.globalHour >= LIMIT.globalPerHour || used.globalDay >= LIMIT.globalPerDay) {
    return { error: { code: "site_quota_global", message: "站点今天的调用量到上限了，明天再来" } };
  }
  if (used.tokens >= LIMIT.tokensPerDay) {
    return { error: { code: "site_quota_tokens", message: "站点今天的调用量到上限了（token 预算），明天再来" } };
  }
  used.hour++; used.day++; used.globalHour++; used.globalDay++;
  return {};
}
function quotaInfo() {
  tick();
  return {
    ok: true,
    service: "hegy-online-dev",
    model: "deepseek-chat",
    limit: LIMIT,
    used,
    remaining: {
      hour: Math.max(0, LIMIT.perHour - used.hour),
      day: Math.max(0, LIMIT.perDay - used.day),
      globalDay: Math.max(0, LIMIT.globalPerDay - used.globalDay),
      tokens: Math.max(0, LIMIT.tokensPerDay - used.tokens),
    },
    resetAt: { hour: hourReset, day: dayReset },
  };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function serveStatic(req, res, pathname) {
  let rel = decodeURIComponent(pathname);
  if (rel === "/" || rel === "") rel = "/index.html";
  const full = path.join(DIST, rel);
  if (!full.startsWith(DIST)) return sendJson(res, 403, { error: "forbidden" });
  fs.readFile(full, (err, buf) => {
    if (err) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      res.end("not found: " + rel);
      return;
    }
    res.writeHead(200, {
      "content-type": MIME[path.extname(full).toLowerCase()] || "application/octet-stream",
      "cache-control": "no-store",
    });
    res.end(buf);
  });
}

async function chat(req, res) {
  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch (e) {
    return sendJson(res, 400, { error: { code: "bad_request", message: "请求不是 JSON" } });
  }
  const payload = body && body.payload;
  if (!payload || !Array.isArray(payload.messages)) {
    return sendJson(res, 400, { error: { code: "bad_request", message: "缺少 messages" } });
  }
  const gate = takeQuota();
  if (gate.error) return sendJson(res, 429, { error: gate.error });
  const fwd = Object.assign({}, payload, { stream: false });
  delete fwd.stream_options;

  let upstream;
  try {
    const r = await fetch(MOCK, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer mock" },
      body: JSON.stringify(fwd),
    });
    const text = await r.text();
    if (!r.ok) {
      res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" });
      res.write("data: " + JSON.stringify({ error: { status: r.status, body: text.slice(0, 1200) } }) + "\n\n");
      return res.end();
    }
    upstream = JSON.parse(text);
  } catch (e) {
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store" });
    res.write("data: " + JSON.stringify({ error: { status: 0, body: "连不上 mock：" + e.message } }) + "\n\n");
    return res.end();
  }

  const ch = (upstream.choices && upstream.choices[0]) || {};
  const msg = ch.message || {};
  const content = String(msg.content || "");
  const reasoning = String(msg.reasoning_content || "");
  const us = upstream.usage || {};
  used.tokens += Number(us.total_tokens) || Math.ceil((content.length + reasoning.length) / 3);

  res.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-store, no-transform",
    "x-accel-buffering": "no",
  });
  const ping = setInterval(() => { try { res.write(": ping\n\n"); } catch (e) {} }, 5000);
  let i = 0;
  const step = Math.max(1, Math.ceil(content.length / 40));
  const timer = setInterval(() => {
    if (i >= content.length) {
      clearInterval(timer);
      clearInterval(ping);
      res.write("data: " + JSON.stringify({
        done: true,
        content,
        reasoning,
        usage: upstream.usage || null,
        finishReason: ch.finish_reason || "",
      }) + "\n\n");
      res.end();
      return;
    }
    const piece = content.slice(i, i + step);
    i += step;
    try {
      res.write("data: " + JSON.stringify({ d: piece, n: i, r: reasoning.length }) + "\n\n");
    } catch (e) {}
  }, 20);
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  const p = url.pathname;
  if (p === "/functions/v1/app/chat") {
    if (req.method !== "POST") return sendJson(res, 405, { error: { code: "method_not_allowed", message: "只接受 POST" } });
    return chat(req, res);
  }
  if (p === "/functions/v1/app/models") {
    return sendJson(res, 200, { object: "list", data: [{ id: "deepseek-chat", object: "model", owned_by: "hegy" }] });
  }
  if (p === "/functions/v1/app/quota") {
    return sendJson(res, 200, quotaInfo());
  }
  if (p === "/functions/v1/app" || p === "/functions/v1/app/") {
    return sendJson(res, 200, { ok: true, service: "hegy-online-dev" });
  }
  if (p.startsWith("/functions/")) return sendJson(res, 404, { error: { code: "no_route", message: "本地假函数没有这个路由" } });
  return serveStatic(req, res, p);
});

server.listen(PORT, "127.0.0.1", () => {
  console.log("[dev] http://127.0.0.1:" + PORT + "/  (mock -> " + MOCK + ")");
});