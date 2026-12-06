/* mobile/src/bridge/http.js — LLM 网络桥（MVP 非流式）
 *
 * 为什么单独一层：
 *   桌面 serve.js 用 Node 的 fetch + SSE 流式；手机端按 PoC 结论先做**非流式**
 *   （stream:false，一次拿整段 JSON），走 CapacitorHttp 原生通道（PoC-1 已验证）。
 *   把「怎么发请求」收在这一个文件里，将来换流式插件只改这里。
 *
 * 契约：window.HXHttp.create({ post }) → { chat(cfg, payload, o), models(cfg) }
 *   post 可注入（自检脚本用假实现）；缺省用 Capacitor.Plugins.CapacitorHttp。
 *   post({url, headers, data, readTimeout, connectTimeout, signal}) →
 *        Promise<{status, data}>   // 非 2xx **不抛**，与 CapacitorHttp 语义一致
 *
 * 两个 PoC 坑（必须保留）：
 *   1) readTimeout 放到 600000：切后台约 70s 进程被冻结，OkHttp 仍按墙钟计时，120s 必超。
 *      推理模型单次解题实测可到 8 分钟，超时必须留足；这里只是兜底，不当作总时长上限。
 *   2) 推理模型的 max_tokens 同时限制 reasoning_content：给太少会得到空 content 且
 *      finish_reason=length。额度由 payload builder 统一给（解题/微调 64K），宿主在
 *      「空正文」时升到 128K 再重试一次；这里只负责发请求，不再自加一层重试，
 *      否则两层重试叠加会连发 3~4 次几分钟的长请求。
 */
(function (root, factory) {
  if (typeof module === "object" && module && module.exports) module.exports = factory;
  else root.HXHttp = { create: factory };
})(typeof globalThis !== "undefined" ? globalThis : this, function createHttp(opts) {
  opts = opts || {};
  var readTimeout = opts.readTimeout || 600000;
  var connectTimeout = opts.connectTimeout || 20000;
  var MAX_TOKENS = 8192;

  // CapacitorHttp 缺省实现；没有原生壳时退回 WebView fetch（PoC-2：国内厂商都放行 CORS，
  // 浏览器里带 ?localapi=1 调试时也能用）。
  function capPost(o) {
    var cap = (typeof window !== "undefined" && window.Capacitor) || null;
    var P = cap && cap.Plugins && cap.Plugins.CapacitorHttp;
    if (P && typeof P.post === "function") {
      return P.post({
        url: o.url,
        headers: o.headers,
        data: o.data,
        readTimeout: o.readTimeout || readTimeout,
        connectTimeout: o.connectTimeout || connectTimeout
      });
    }
    return fetch(o.url, {
      method: "POST",
      headers: o.headers,
      body: JSON.stringify(o.data),
      signal: o.signal
    }).then(function (r) {
      return r.text().then(function (t) { return { status: r.status, data: t }; });
    });
  }
  var post = typeof opts.post === "function" ? opts.post : capPost;

  function httpErr(status, body) {
    var e = new Error("HTTP_" + status);
    e.httpStatus = status;
    e.body = body;
    return e;
  }
  // CapacitorHttp 的 data 可能是已解析对象，也可能是字符串；统一成 {status, json, text}。
  function norm(r) {
    var status = r && r.status != null ? Number(r.status) : 0;
    var data = r ? r.data : null;
    if (typeof data === "string") {
      try { return { status: status, json: JSON.parse(data), text: data }; } catch (e) { return { status: status, json: null, text: data }; }
    }
    if (data && typeof data === "object") {
      var tx = "";
      try { tx = JSON.stringify(data); } catch (e) { tx = ""; }
      return { status: status, json: data, text: tx };
    }
    return { status: status, json: null, text: data == null ? "" : String(data) };
  }
  function call(url, headers, data, signal) {
    return Promise.resolve().then(function () {
      return post({ url: url, headers: headers, data: data, readTimeout: readTimeout, connectTimeout: connectTimeout, signal: signal });
    });
  }

  function parseChat(j) {
    var ch = (j && j.choices && j.choices[0]) || {};
    var msg = ch.message || {};
    return {
      content: msg.content || "",
      reasoning: msg.reasoning_content || "",
      usage: (j && j.usage) || null,
      finishReason: ch.finish_reason || ""
    };
  }

  // 流式失败时给调用方一个稳定的 code（TIMEOUT / ABORT），其余原样交给错误归类。
  function streamFailure(code) {
    var e = new Error(code);
    e.code = code;
    return e;
  }
  // SSE 增量解析：所有状态收在 acc 里，方便「有 reader」和「一次返回整段文本」共用。
  function makeAcc(o) {
    var acc = { buf: "", raw: "", content: "", reasoning: "", usage: null, finishReason: "", done: false };
    acc.line = function (line) {
      line = line.replace(/\r$/, "");
      if (!line || line.indexOf("data:") !== 0) return;
      var data = line.slice(5).trim();
      if (!data) return;
      if (data === "[DONE]") { acc.done = true; return; }
      var j; try { j = JSON.parse(data); } catch (e) { return; }
      var ch = (j.choices && j.choices[0]) || {};
      var dd = ch.delta || {};
      var rc = dd.reasoning_content || "";
      var d = dd.content || "";
      if (ch.finish_reason) acc.finishReason = ch.finish_reason;
      if (rc) acc.reasoning += rc;
      if (d) acc.content += d;
      if (j.usage) acc.usage = j.usage;
      // 推理增量也算「有进展」，否则长推理看起来像卡死
      if ((d || rc) && o.onDelta) o.onDelta(acc.content.length, acc.content, acc.reasoning.length);
    };
    acc.feed = function (text) {
      acc.raw += text; acc.buf += text;
      var nl;
      while ((nl = acc.buf.indexOf("\n")) >= 0) {
        var line = acc.buf.slice(0, nl);
        acc.buf = acc.buf.slice(nl + 1);
        acc.line(line);
      }
    };
    acc.flushLine = function () {
      if (acc.buf) { acc.line(acc.buf); acc.buf = ""; }
    };
    acc.result = function () {
      var out = { content: acc.content, reasoning: acc.reasoning, usage: acc.usage, finishReason: acc.finishReason, streamed: true };
      if (!out.content) {
        // 有的服务商忽略 stream=true，直接回一个普通 JSON；别把它当空正文。
        try {
          var j = JSON.parse(acc.raw);
          if (j && j.choices) return parseChat(j);
        } catch (e) {}
      }
      return out;
    };
    return acc;
  }
  // 前台流式：WebView fetch + SSE。CapacitorHttp 没有流式能力，后台/不支持时调用方回退 chat()。
  // 超时只做兜底：idleTimeout 看「两段数据之间」，totalTimeout 看整次请求。
  function streamChat(cfg, payload, o) {
    o = o || {};
    var base = String((cfg && cfg.baseUrl) || "").replace(/\/$/, "");
    if (!base) return Promise.reject(httpErr(0, "缺少 baseUrl"));
    if (typeof fetch !== "function" || typeof TextDecoder === "undefined" || typeof AbortController === "undefined") {
      return chat(cfg, payload, o);
    }
    var body = {};
    Object.keys(payload || {}).forEach(function (k) { body[k] = payload[k]; });
    body.stream = true;
    if (body.max_tokens == null) body.max_tokens = MAX_TOKENS;
    var headers = { "content-type": "application/json", authorization: "Bearer " + cfg.apiKey };
    var idleTimeout = o.idleTimeout || 120000;
    var totalTimeout = o.totalTimeout || readTimeout;
    var ctrl = new AbortController();
    var reason = "";
    var idleTimer = 0, totalTimer = 0, onAbort = null;
    function fire(code) {
      if (reason) return;
      reason = code;
      try { ctrl.abort(); } catch (e) {}
    }
    function cleanup() {
      if (idleTimer) { clearTimeout(idleTimer); idleTimer = 0; }
      if (totalTimer) { clearTimeout(totalTimer); totalTimer = 0; }
      if (onAbort && o.signal && o.signal.removeEventListener) {
        try { o.signal.removeEventListener("abort", onAbort); } catch (e) {}
      }
    }
    function touch() {
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(function () { fire("TIMEOUT"); }, idleTimeout);
    }
    if (o.signal) {
      if (o.signal.aborted) fire("ABORT");
      else {
        onAbort = function () { fire("ABORT"); };
        try { o.signal.addEventListener("abort", onAbort); } catch (e) {}
      }
    }
    touch();
    totalTimer = setTimeout(function () { fire("TIMEOUT"); }, totalTimeout);
    return fetch(base + "/chat/completions", {
      method: "POST",
      headers: headers,
      body: JSON.stringify(body),
      signal: ctrl.signal
    }).then(function (r) {
      if (!r.ok) {
        return r.text().then(function (tx) { throw httpErr(r.status, String(tx).slice(0, 800)); });
      }
      var acc = makeAcc(o);
      var reader = r.body && typeof r.body.getReader === "function" ? r.body.getReader() : null;
      if (!reader) {
        return r.text().then(function (tx) { acc.feed(tx); acc.flushLine(); return acc.result(); });
      }
      var dec = new TextDecoder("utf-8");
      function pump() {
        return reader.read().then(function (res) {
          if (res.done) {
            acc.feed(dec.decode());
            acc.flushLine();
            return acc.result();
          }
          if (res.value) acc.feed(dec.decode(res.value, { stream: true }));
          touch();
          return pump();
        });
      }
      return pump();
    }).then(function (out) {
      cleanup();
      return out;
    }, function (e) {
      cleanup();
      if (reason) throw streamFailure(reason);
      if (e && e.httpStatus) throw e;
      var msg = String((e && e.message) || e || "");
      if (/abort/i.test(msg)) throw streamFailure("ABORT");
      var ne = new Error("NETWORK: " + (msg || "流式请求失败"));
      ne.cause = e;
      throw ne;
    });
  }

  // 非流式一次取回。o.onDelta 只是给将来流式留的钩子（非流式不会调用）。
  function chat(cfg, payload, o) {
    o = o || {};
    var base = String((cfg && cfg.baseUrl) || "").replace(/\/$/, "");
    if (!base) return Promise.reject(httpErr(0, "缺少 baseUrl"));
    var body = {};
    Object.keys(payload || {}).forEach(function (k) { body[k] = payload[k]; });
    body.stream = false;                       // MVP 明确非流式
    if (body.max_tokens == null) body.max_tokens = MAX_TOKENS;
    var headers = { "content-type": "application/json", authorization: "Bearer " + cfg.apiKey };
    function once(tokens) {
      body.max_tokens = tokens;
      return call(base + "/chat/completions", headers, body, o.signal).then(function (r) {
        var res = norm(r);
        if (res.status < 200 || res.status >= 300) throw httpErr(res.status, String(res.text || "").slice(0, 800));
        if (!res.json) throw httpErr(200, "返回不是 JSON：" + String(res.text || "").slice(0, 400));
        return parseChat(res.json);
      });
    }
    return once(body.max_tokens);
  }

  // 测试连接 / 拉模型列表：非 2xx 不抛，交给调用方按状态码说人话。
  function models(cfg) {
    var base = String((cfg && cfg.baseUrl) || "").replace(/\/$/, "");
    if (!base) return Promise.resolve({ status: 0, json: null, text: "缺少 baseUrl" });
    var cap = (typeof window !== "undefined" && window.Capacitor) || null;
    var P = cap && cap.Plugins && cap.Plugins.CapacitorHttp;
    var headers = { authorization: "Bearer " + cfg.apiKey };
    var p;
    if (P && typeof P.get === "function") {
      p = P.get({ url: base + "/models", headers: headers, readTimeout: readTimeout, connectTimeout: connectTimeout });
    } else {
      p = fetch(base + "/models", { headers: headers }).then(function (r) {
        return r.text().then(function (t) { return { status: r.status, data: t }; });
      });
    }
    return Promise.resolve(p).then(norm);
  }

  return {
    chat: chat,
    streamChat: streamChat,
    models: models,
    call: call,
    MAX_TOKENS: MAX_TOKENS,
    readTimeout: readTimeout,
    connectTimeout: connectTimeout
  };
});
