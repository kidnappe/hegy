/* web/dev/function-node.mjs — 不装 Deno 时，用 Node 直接跑 functions/app/index.ts
 *
 * 只补两个 Deno 全局：env 与 serve。上游指向 solver/mock.js 的 OpenAI 兼容端点，
 * 因此能验证「校验 → 转发 → SSE 增量 / done 帧 / error 帧」整条逻辑，且不花 token。
 *
 * 用法（先跑 node solver/mock.js 8098）：
 *   node web/dev/function-node.mjs
 */
const BASE = process.env.HEGY_BASE_URL || "http://127.0.0.1:8098/v1";

let handler = null;
globalThis.Deno = {
  env: { get: (k) => process.env[k] },
  serve: (h) => { handler = h; },
};

process.env.HEGY_API_KEY = process.env.HEGY_API_KEY || "mock";
process.env.HEGY_BASE_URL = BASE;
process.env.HEGY_MODEL = process.env.HEGY_MODEL || "deepseek-chat";

await import(new URL("../functions/app/index.ts", import.meta.url).href);
if (!handler) throw new Error("函数没有调用 Deno.serve");

async function call(method, path, body, headers) {
  const req = new Request("http://local" + path, {
    method,
    headers: Object.assign({ "content-type": "application/json" }, headers || {}),
    body: body == null ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const res = await handler(req);
  const text = await res.text();
  return { status: res.status, ctype: res.headers.get("content-type") || "", text };
}

function firstLine(text) {
  return text.split("\n").filter(Boolean).slice(0, 2).join(" | ").slice(0, 260);
}

const out = [];
out.push(await call("GET", "/functions/v1/app"));
out.push(await call("GET", "/functions/v1/app/quota"));
out.push(await call("POST", "/functions/v1/app/models", {}));
out.push(await call("POST", "/functions/v1/app/chat", { payload: { messages: "bad" } }));
out.push(await call("POST", "/functions/v1/app/chat", {
  payload: {
    model: "evil-model",
    temperature: 9,
    max_tokens: 999999,
    stream: true,
    messages: [
      { role: "system", content: "sys" },
      { role: "user", content: "2D 等腰三角形" },
    ],
  },
}));

for (const r of out) {
  console.log("\n[" + r.status + " " + r.ctype + "]");
  if (r.ctype.includes("event-stream")) {
    const frames = r.text.split("\n").filter((l) => l.indexOf("data:") === 0);
    console.log("frames=" + frames.length + " first=" + firstLine(frames[0] || ""));
    const last = frames[frames.length - 1] || "";
    console.log("last=" + last.slice(0, 200));
  } else {
    console.log(firstLine(r.text));
  }
}

/* 额度：成功一次后应看到已用 1 次；把每人的小时上限压到 1，再来一次必须 429 */
await call("POST", "/functions/v1/app/chat", { payload: { messages: [{ role: "user", content: "hi" }] } });
console.log("\n[quota-after]", firstLine((await call("GET", "/functions/v1/app/quota")).text));
process.env.HEGY_PER_HOUR = "1";
const limited = await call("POST", "/functions/v1/app/chat", { payload: { messages: [{ role: "user", content: "hi" }] } });
console.log("\n[quota-429 " + limited.status + "]", firstLine(limited.text));
delete process.env.HEGY_PER_HOUR;

/* 图片 + 文本模型 → 400 vision_unsupported（DeepSeek 默认口径） */
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const vision = await call("POST", "/functions/v1/app/chat", {
  payload: { messages: [{ role: "user", content: [{ type: "text", text: "看图" }, { type: "image_url", image_url: { url: PNG } }] }] },
});
console.log("\n[vision " + vision.status + "]", firstLine(vision.text));

/* 缺 Key → 503 */
process.env.HEGY_API_KEY = "";
console.log("\n[no-key]", firstLine((await call("POST", "/functions/v1/app/chat", { payload: { messages: [{ role: "user", content: "hi" }] } })).text));