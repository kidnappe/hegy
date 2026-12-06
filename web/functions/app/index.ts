/* 何解在线版 · Edge Function（app）
 *
 * 只做两件事：把浏览器拼好的 OpenAI 兼容请求转发给模型服务（Key 只在服务端），
 * 以及给这把 Key 记一份「额度」——DeepSeek 等按量计费的服务商没有单 Key 限额，
 * 站点把次数和 token 卡住，避免 Key 被盗刷。
 *
 * 浏览器侧已经用 core.js 拼好 payload、做白名单校验与归一化（和本地版同一条链路），
 * 所以这里**不复制提示词**，也不需要理解几何题——只做校验、限额、转发。
 *
 * 为什么不直接等 JSON：
 *   Qoder Sites 的函数/网关时长没有公开数值，实测又被私有站点的登录门挡住。
 *   这里一进来就把响应头以 SSE 发出，靠 5 秒心跳占住连接，再把上游增量转发给浏览器；
 *   浏览器侧（web/src/http-online.js）按 SSE 解析，调用方仍然是「一次 await 拿到完整结果」。
 *
 * 环境变量（在 Sites 设置里填，不要写进仓库）：
 *   HEGY_API_KEY              必填，模型服务的 Key（只有函数读得到）
 *   HEGY_BASE_URL             默认 DeepSeek；换 DashScope 等兼容端点时填这个
 *   HEGY_MODEL                默认 deepseek-chat
 *   HEGY_VISION               是否支持图片输入，默认按模型名推断（deepseek-* 视为不支持）；填 1/0 可强制
 *   HEGY_MAX_TOKENS           单次输出上限，默认 8192（DeepSeek chat 的上限），允许 256..65536
 *   HEGY_DEADLINE_MS          单次调用截止，默认 90000，允许 10000..240000
 *   HEGY_PER_HOUR             每人每小时次数，默认 10
 *   HEGY_PER_DAY              每人每天次数，默认 20
 *   HEGY_GLOBAL_PER_HOUR      整站每小时次数，默认 60
 *   HEGY_GLOBAL_PER_DAY       整站每天次数，默认 150
 *   HEGY_GLOBAL_TOKENS_PER_DAY 整站每天 token 上限，默认 2000000（输入+输出）
 *   HEGY_MAX_BODY_MB          请求体上限，默认 48
 *
 * 限额口径：计数在函数进程内存里，按「每人」和「整站」各记小时/日两档。
 * 边缘实例可能被换掉或扩容，计数不是跨实例精确的——这是尽力而为的护栏，
 * 目的不是防 DDoS，而是保证站点 Key 不会被单个访客或小圈子一次刷空。
 */

const JSON_HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
};
const SSE_HEADERS = {
  "content-type": "text/event-stream; charset=utf-8",
  "cache-control": "no-store, no-transform",
  "x-accel-buffering": "no",
};

const MAX_MESSAGES = 24;
const MAX_TEXT_CHARS = 400000;
const MAX_IMAGES = 6;
const MAX_IMAGE_CHARS = 16 * 1024 * 1024;
const IMAGE_RE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=\s]+$/;

const HOUR = 3600000;
const DAY = 86400000;

function envStr(name, fallback) {
  const v = Deno.env.get(name);
  return v && v.trim() ? v.trim() : fallback;
}

function envInt(name, fallback, min, max) {
  const n = Number(Deno.env.get(name));
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n)));
}

function appError(status, code, message, extraHeaders) {
  const headers = Object.assign({}, JSON_HEADERS, extraHeaders || {});
  return new Response(JSON.stringify({ error: { code, message } }), { status, headers });
}

function clampNum(v, min, max, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/* ---------------- 请求体 ---------------- */

class BodyTooLarge extends Error {}

async function readBodyText(req, maxBytes) {
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) throw new BodyTooLarge();
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      try {
        await reader.cancel();
      } catch (_) { /* 已经断开就算了 */ }
      throw new BodyTooLarge();
    }
    chunks.push(value);
  }
  const buf = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    buf.set(c, off);
    off += c.byteLength;
  }
  return new TextDecoder().decode(buf);
}

/* ---------------- payload 白名单 ----------------
 * 只保留 model/temperature/messages/max_tokens；其余字段一律丢弃，
 * 既防止额外计费能力被打开，也避免把浏览器传来的任意参数透传给上游。
 */
function sanitizePayload(payload, model, maxTokens) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    return { error: "请求内容不是对象" };
  }
  const messages = payload.messages;
  if (!Array.isArray(messages) || messages.length < 1 || messages.length > MAX_MESSAGES) {
    return { error: "对话消息数量不合法" };
  }
  const out = [];
  let images = 0;
  for (const m of messages) {
    const role = m && m.role;
    if (role !== "system" && role !== "user" && role !== "assistant") {
      return { error: "对话角色不合法" };
    }
    let content = m.content;
    if (typeof content === "string") {
      if (content.length > MAX_TEXT_CHARS) return { error: "题目文本过长" };
    } else if (Array.isArray(content)) {
      const parts = [];
      for (const part of content) {
        if (!part || typeof part !== "object") return { error: "消息内容不合法" };
        if (part.type === "text") {
          if (typeof part.text !== "string" || part.text.length > MAX_TEXT_CHARS) {
            return { error: "题目文本过长" };
          }
          parts.push({ type: "text", text: part.text });
        } else if (part.type === "image_url") {
          const url = part.image_url && part.image_url.url;
          if (typeof url !== "string" || !IMAGE_RE.test(url)) {
            return { error: "图片格式不支持（仅 PNG/JPEG/WebP）" };
          }
          if (url.length > MAX_IMAGE_CHARS) return { error: "单张图片过大" };
          if (++images > MAX_IMAGES) return { error: "图片数量过多" };
          parts.push({ type: "image_url", image_url: { url } });
        } else {
          return { error: "消息内容类型不支持" };
        }
      }
      content = parts;
    } else {
      return { error: "消息内容不合法" };
    }
    out.push({ role, content });
  }
  return {
    payload: {
      model,
      temperature: clampNum(payload.temperature, 0, 1.5, 0.2),
      messages: out,
      max_tokens: clampNum(payload.max_tokens, 256, maxTokens, maxTokens),
    },
    images,
  };
}

/* ---------------- 额度 ----------------
 * 每个 key（每人一个、全站一个）记：本小时次数 / 本日次数 / 本日 token。
 * 窗口到点原地清零；map 超过 4000 条时先清过期项，防止长期跑偏。
 */
const counters = new Map();

function normalize(c, now) {
  if (c.hourReset <= now) {
    c.hour = 0;
    c.hourReset = now + HOUR;
  }
  if (c.dayReset <= now) {
    c.day = 0;
    c.tokens = 0;
    c.dayReset = now + DAY;
  }
}

function getCounter(key, now) {
  if (counters.size > 4000) {
    for (const [k, c] of counters) {
      if (c.dayReset <= now) counters.delete(k);
    }
    if (counters.size > 4000) counters.clear();
  }
  let c = counters.get(key);
  if (!c) {
    c = { hour: 0, hourReset: now + HOUR, day: 0, dayReset: now + DAY, tokens: 0 };
    counters.set(key, c);
  }
  normalize(c, now);
  return c;
}

function takeRequest(key, perHour, perDay) {
  const now = Date.now();
  const c = getCounter(key, now);
  if (c.hour >= perHour) {
    return { ok: false, reason: "hour", retryAfter: Math.max(1, Math.ceil((c.hourReset - now) / 1000)) };
  }
  if (c.day >= perDay) {
    return { ok: false, reason: "day", retryAfter: Math.max(1, Math.ceil((c.dayReset - now) / 1000)) };
  }
  c.hour++;
  c.day++;
  return { ok: true };
}

function addTokens(key, tokens) {
  if (!Number.isFinite(tokens) || tokens <= 0) return;
  const c = getCounter(key, Date.now());
  c.tokens += Math.round(tokens);
}

function visionOk(model) {
  const v = envStr("HEGY_VISION", "");
  if (v) return !/^(0|false|no|off)$/i.test(v);
  // DeepSeek 目前只有文本接口，带图请求会直接被拒；默认按文本模型处理。
  return !/^deepseek-(chat|reasoner|coder|r1)/i.test(model);
}

function callerKey(req) {
  const ctx = req.headers.get("x-qoder-user-context");
  if (ctx) {
    let h = 0;
    for (let i = 0; i < ctx.length; i++) h = (h * 31 + ctx.charCodeAt(i)) | 0;
    return "u" + h;
  }
  const fwd = req.headers.get("x-forwarded-for") || req.headers.get("cf-connecting-ip");
  if (fwd) return "ip" + String(fwd).split(",")[0].trim();
  return "anon";
}

function limits() {
  return {
    base: envStr("HEGY_BASE_URL", "https://api.deepseek.com/v1"),
    model: envStr("HEGY_MODEL", "deepseek-chat"),
    maxTokens: envInt("HEGY_MAX_TOKENS", 8192, 256, 65536),
    deadlineMs: envInt("HEGY_DEADLINE_MS", 90000, 10000, 240000),
    perHour: envInt("HEGY_PER_HOUR", 10, 1, 10000),
    perDay: envInt("HEGY_PER_DAY", 20, 1, 100000),
    globalPerHour: envInt("HEGY_GLOBAL_PER_HOUR", 60, 1, 100000),
    globalPerDay: envInt("HEGY_GLOBAL_PER_DAY", 150, 1, 1000000),
    tokenCap: envInt("HEGY_GLOBAL_TOKENS_PER_DAY", 2000000, 1000, 2000000000),
    maxBody: envInt("HEGY_MAX_BODY_MB", 48, 1, 96) * 1024 * 1024,
  };
}

function quotaSnapshot(req, l) {
  const now = Date.now();
  const c = getCounter(callerKey(req), now);
  const g = getCounter("global", now);
  return {
    ok: true,
    service: "hegy-online",
    model: l.model,
    limit: {
      perHour: l.perHour,
      perDay: l.perDay,
      globalPerHour: l.globalPerHour,
      globalPerDay: l.globalPerDay,
      tokensPerDay: l.tokenCap,
    },
    used: {
      hour: c.hour,
      day: c.day,
      globalHour: g.hour,
      globalDay: g.day,
      tokens: g.tokens,
    },
    remaining: {
      hour: Math.max(0, l.perHour - c.hour),
      day: Math.max(0, l.perDay - c.day),
      globalDay: Math.max(0, l.globalPerDay - g.day),
      tokens: Math.max(0, l.tokenCap - g.tokens),
    },
    resetAt: { hour: c.hourReset, day: c.dayReset },
  };
}

/* ---------------- SSE 骨架 ---------------- */

function sseResponse(deadlineMs, run) {
  const enc = new TextEncoder();
  let aborter = null;
  const body = new ReadableStream({
    start(ctrl) {
      aborter = new AbortController();
      let closed = false;
      const emit = (obj) => {
        if (closed) return;
        try {
          ctrl.enqueue(enc.encode("data: " + JSON.stringify(obj) + "\n\n"));
        } catch (_) { /* 客户端已断开 */ }
      };
      const ping = setInterval(() => {
        if (closed) return;
        try {
          ctrl.enqueue(enc.encode(": ping\n\n"));
        } catch (_) { /* 客户端已断开 */ }
      }, 5000);
      const timer = setTimeout(() => {
        try {
          aborter.abort();
        } catch (_) { /* 已结束 */ }
      }, deadlineMs);
      const finish = () => {
        if (closed) return;
        closed = true;
        clearInterval(ping);
        clearTimeout(timer);
        try {
          ctrl.close();
        } catch (_) { /* 已关闭 */ }
      };
      run(emit, aborter.signal).then(finish, (e) => {
        emit({ error: { status: 0, body: networkText(e) } });
        finish();
      });
    },
    cancel() {
      try {
        aborter && aborter.abort();
      } catch (_) { /* 已结束 */ }
    },
  });
  return new Response(body, { headers: SSE_HEADERS });
}

function networkText(e) {
  const msg = String((e && e.message) || e || "");
  if (/abort/i.test(msg) || (e && e.name === "AbortError")) {
    return "模型响应超时，已中断";
  }
  return "连接模型服务失败：" + msg.slice(0, 200);
}

/* ---------------- 转发 ---------------- */

function parseUpstreamJson(text) {
  let j = null;
  try {
    j = JSON.parse(text);
  } catch (_) {
    return null;
  }
  const ch = (j && j.choices && j.choices[0]) || {};
  const msg = ch.message || {};
  return {
    content: typeof msg.content === "string" ? msg.content : "",
    reasoning: typeof msg.reasoning_content === "string" ? msg.reasoning_content : "",
    usage: j.usage || null,
    finishReason: ch.finish_reason || "",
  };
}

function tokensOf(usage, content, reasoning) {
  const u = usage || {};
  const total = Number(u.total_tokens || (Number(u.prompt_tokens) || 0) + (Number(u.completion_tokens) || 0));
  if (Number.isFinite(total) && total > 0) return total;
  // 上游没回 usage 时按字数粗估，宁可多记一点也不漏记
  return Math.ceil((String(content || "").length + String(reasoning || "").length) / 3);
}

async function relay(opts, emit, signal) {
  const url = opts.base.replace(/\/$/, "") + "/chat/completions";
  const body = JSON.stringify(
    Object.assign({}, opts.payload, { stream: true, stream_options: { include_usage: true } })
  );
  let r;
  try {
    r = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer " + opts.key,
      },
      body,
      signal,
    });
  } catch (e) {
    emit({ error: { status: 0, body: networkText(e) } });
    return 0;
  }
  if (!r.ok) {
    let tx = "";
    try {
      tx = await r.text();
    } catch (_) { /* 上游没给正文 */ }
    emit({ error: { status: r.status, body: String(tx).slice(0, 4000) } });
    return 0;
  }

  const ctype = (r.headers.get("content-type") || "").toLowerCase();
  if (!ctype.includes("text/event-stream")) {
    let tx = "";
    try {
      tx = await r.text();
    } catch (e) {
      emit({ error: { status: 0, body: networkText(e) } });
      return 0;
    }
    const call = parseUpstreamJson(tx);
    if (!call) {
      emit({ error: { status: 0, body: "模型返回不是 JSON：" + String(tx).slice(0, 400) } });
      return 0;
    }
    if (call.content) emit({ d: call.content, n: call.content.length, r: call.reasoning.length });
    emit({ done: true, content: call.content, reasoning: call.reasoning, usage: call.usage, finishReason: call.finishReason });
    return tokensOf(call.usage, call.content, call.reasoning);
  }

  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  let raw = "";
  let content = "";
  let reasoning = "";
  let usage = null;
  let finishReason = "";
  let lastSend = 0;

  const flush = (force) => {
    const now = Date.now();
    if (!force && now - lastSend < 120) return;
    lastSend = now;
    emit({ n: content.length, r: reasoning.length });
  };

  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = dec.decode(value, { stream: true });
    raw += chunk;
    buf += chunk;
    let nl;
    while ((nl = buf.indexOf("\n")) >= 0) {
      let line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      line = line.replace(/\r$/, "").trim();
      if (!line || line.indexOf("data:") !== 0) continue;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") continue;
      let j = null;
      try {
        j = JSON.parse(data);
      } catch (_) {
        continue;
      }
      const ch = (j.choices && j.choices[0]) || {};
      const dd = ch.delta || {};
      const fr = ch.finish_reason || "";
      if (fr) finishReason = fr;
      const rc = typeof dd.reasoning_content === "string" ? dd.reasoning_content : "";
      const d = typeof dd.content === "string" ? dd.content : "";
      if (rc) reasoning += rc;
      if (d) content += d;
      if (d || rc) flush(false);
      if (j.usage) usage = j.usage;
    }
  }

  if (!content) {
    // 有的兼容端点无视 stream=true，直接回整体 JSON；按非流式再解析一次。
    const whole = parseUpstreamJson(raw);
    if (whole && whole.content) {
      content = whole.content;
      reasoning = reasoning || whole.reasoning;
      usage = usage || whole.usage;
      finishReason = finishReason || whole.finishReason;
    }
  }

  emit({ done: true, content, reasoning, usage, finishReason });
  return tokensOf(usage, content, reasoning);
}

/* ---------------- 路由 ---------------- */

async function handleChat(req) {
  const l = limits();
  const key = envStr("HEGY_API_KEY", "");
  if (!key) {
    return appError(503, "service_not_configured", "在线版还没有配置模型密钥，请稍后再试");
  }

  const who = callerKey(req);

  let text;
  try {
    text = await readBodyText(req, l.maxBody);
  } catch (e) {
    if (e instanceof BodyTooLarge) {
      return appError(413, "payload_too_large", "图片或题目太大，请压缩后重试");
    }
    return appError(400, "bad_request", "请求读不出来，请重试");
  }

  let body = null;
  try {
    body = JSON.parse(text);
  } catch (_) {
    return appError(400, "bad_request", "请求不是 JSON");
  }
  const checked = sanitizePayload(body && body.payload, l.model, l.maxTokens);
  if (checked.error) return appError(400, "bad_request", checked.error);
  if (checked.images > 0 && !visionOk(l.model)) {
    return appError(
      400,
      "vision_unsupported",
      `当前在线版用的 ${l.model} 看不了图片：请把题目打成文字，或让站点换一个支持看图的模型`
    );
  }

  // 只在真的要去调模型时才扣次数：参数错的请求不消耗访客额度。
  const mine = takeRequest(who, l.perHour, l.perDay);
  if (!mine.ok) {
    const wait = mine.retryAfter >= 3600
      ? Math.ceil(mine.retryAfter / 3600) + " 小时"
      : Math.ceil(mine.retryAfter / 60) + " 分钟";
    const msg = mine.reason === "hour"
      ? `这一小时的次数用完了（每人每小时 ${l.perHour} 次），约 ${wait}后可再试`
      : `今天的次数用完了（每人每天 ${l.perDay} 次），约 ${wait}后可再试`;
    return appError(429, "site_quota_caller", msg, { "retry-after": String(mine.retryAfter) });
  }
  const all = takeRequest("global", l.globalPerHour, l.globalPerDay);
  if (!all.ok) {
    const wait = Math.ceil(all.retryAfter / 60) + " 分钟";
    return appError(
      429,
      "site_quota_global",
      `站点今天的调用量到上限了，约 ${wait}后再试`,
      { "retry-after": String(all.retryAfter) }
    );
  }
  const g = getCounter("global", Date.now());
  if (g.tokens >= l.tokenCap) {
    return appError(429, "site_quota_tokens", "站点今天的调用量到上限了（token 预算），明天再来");
  }

  return sseResponse(l.deadlineMs, (emit, signal) =>
    relay({ base: l.base, key, model: l.model, payload: checked.payload }, emit, signal).then((tokens) => {
      addTokens(who, tokens);
      addTokens("global", tokens);
    })
  );
}

function handleQuota(req) {
  return new Response(JSON.stringify(quotaSnapshot(req, limits())), { headers: JSON_HEADERS });
}

function handleModels() {
  const model = limits().model;
  const extra = envStr("HEGY_MODELS", "");
  const ids = [model].concat(
    extra ? extra.split(",").map((s) => s.trim()).filter((s) => s && s !== model) : []
  );
  return new Response(
    JSON.stringify({
      object: "list",
      data: ids.map((id) => ({ id, object: "model", owned_by: "hegy" })),
    }),
    { headers: JSON_HEADERS }
  );
}

function routeOf(pathname) {
  if (/\/chat\/?$/.test(pathname)) return "chat";
  if (/\/models\/?$/.test(pathname)) return "models";
  if (/\/quota\/?$/.test(pathname)) return "quota";
  return "info";
}

Deno.serve((req) => {
  const url = new URL(req.url);
  const route = routeOf(url.pathname);
  if (req.method === "OPTIONS") return appError(405, "method_not_allowed", "不支持 OPTIONS");
  if (route === "chat") {
    if (req.method !== "POST") return appError(405, "method_not_allowed", "只接受 POST");
    return handleChat(req);
  }
  if (route === "models") {
    if (req.method !== "POST" && req.method !== "GET") {
      return appError(405, "method_not_allowed", "只接受 GET/POST");
    }
    return handleModels();
  }
  if (route === "quota") {
    if (req.method !== "POST" && req.method !== "GET") {
      return appError(405, "method_not_allowed", "只接受 GET/POST");
    }
    return handleQuota(req);
  }
  if (req.method !== "GET") return appError(405, "method_not_allowed", "只接受 GET");
  return new Response(
    JSON.stringify({
      ok: true,
      service: "hegy-online",
      model: limits().model,
    }),
    { headers: JSON_HEADERS }
  );
});