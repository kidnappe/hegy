/* web/src/http-online.js — 在线版直连访客自己的模型服务
 *
 * 在线版不代持 Key：配置由访客自己填（cfg-online.js），这里用浏览器 fetch
 * 直连 cfg.baseUrl，鉴权头就是访客自己的 Key。请求不经过本站服务器，
 * 因此 Key 不会出现在任何站点日志里；代价是服务商必须允许浏览器跨域（CORS）。
 *
 * 契约与 mobile/src/bridge/http.js 一致，localapi.js 可直接复用：
 *   window.HXHttp.create() → { chat(cfg, payload, o), models(cfg), call, MAX_TOKENS, ... }
 *   chat 成功返回 { content, reasoning, usage, finishReason }
 *   失败抛 Error，带 httpStatus 与 body 原文——localapi 的 failTask 依赖这两个字段做错误分类。
 *
 * 与手机端的差异：浏览器可以流式，优先 stream:true 走 SSE，界面能显示「模型输出中…」；
 * 服务商忽略 stream 时退回一次性 JSON，对调用方语义不变。
 */
(function (root, factory) {
  if (typeof module === "object" && module && module.exports) module.exports = factory;
  else root.HXHttp = { create: factory };
})(typeof globalThis !== "undefined" ? globalThis : this, function createHttp(opts) {
  opts = opts || {};
  var IDLE = opts.idleTimeout || 120000;    // 块间隔兜底：推理模型可能先想很久
  var TOTAL = opts.totalTimeout || 900000;  // 单次请求总时长兜底
  var MAX_TOKENS = 65536;

  function httpErr(status, body) {
    var e = new Error("HTTP_" + status);
    e.httpStatus = status;
    e.body = body;
    return e;
  }

  function endpoint(cfg, tail) {
    var base = String((cfg && cfg.baseUrl) || "").trim().replace(/\/+$/, "");
    return base ? base + tail : "";
  }
  function authHeaders(cfg) {
    return { "content-type": "application/json", authorization: "Bearer " + String((cfg && cfg.apiKey) || "") };
  }
  function pickChat(j) {
    var ch = (j && j.choices && j.choices[0]) || {};
    var msg = ch.message || {};
    return {
      content: msg.content || "",
      reasoning: msg.reasoning_content || msg.reasoning || "",
      usage: (j && j.usage) || null,
      finishReason: ch.finish_reason || ""
    };
  }

  /* OpenAI 兼容的 SSE：每行 data: {choices:[{delta:{content,reasoning_content},finish_reason}]}，
   * 末尾 data: [DONE]。少数服务商会先发注释行（: ping）或者直接断流，两种都按「已有的收下」处理。 */
  function readSSE(reader, onDelta, bump) {
    var dec = new TextDecoder();
    var buf = "";
    var content = "", reasoning = "", finishReason = "", usage = null;
    var sawAny = false;

    function line(raw) {
      var s = raw.trim();
      if (!s || s.charAt(0) === ":") return;
      if (s.indexOf("data:") !== 0) return;
      var data = s.slice(5).trim();
      if (!data || data === "[DONE]") return;
      var j = null;
      try { j = JSON.parse(data); } catch (e) { return; }
      if (j.error) throw httpErr(200, (j.error && (j.error.message || j.error)) || "模型服务出错");
      if (j.usage) usage = j.usage;
      var ch = (j.choices && j.choices[0]) || null;
      if (!ch) return;
      var d = ch.delta || ch.message || {};
      var c = typeof d.content === "string" ? d.content : "";
      var rc = typeof d.reasoning_content === "string" ? d.reasoning_content
        : (typeof d.reasoning === "string" ? d.reasoning : "");
      if (c) content += c;
      if (rc) reasoning += rc;
      if (ch.finish_reason) finishReason = ch.finish_reason;
      sawAny = true;
      if (onDelta) onDelta(content.length, content, reasoning.length);
    }

    function pump() {
      return reader.read().then(function (res) {
        if (res.done) {
          if (buf.trim()) line(buf);
          if (!sawAny && !finishReason && !content && !reasoning) throw httpErr(0, "连接被中断：没有收到完整结果");
          return { content: content, reasoning: reasoning, usage: usage, finishReason: finishReason };
        }
        bump();
        buf += dec.decode(res.value, { stream: true });
        var i;
        while ((i = buf.indexOf("\n")) >= 0) {
          line(buf.slice(0, i).replace(/\r$/, ""));
          buf = buf.slice(i + 1);
        }
        return pump();
      });
    }
    return pump();
  }

  function chat(cfg, payload, o) {
    o = o || {};
    var onDelta = typeof o.onDelta === "function" ? o.onDelta : null;
    var url = endpoint(cfg, "/chat/completions");
    if (!url) return Promise.reject(httpErr(0, "缺少 baseUrl"));

    var ctrl = typeof AbortController === "function" ? new AbortController() : null;
    var idleTimer = null, totalTimer = null, onAbort = null;
    function cleanup() {
      if (idleTimer) clearTimeout(idleTimer);
      if (totalTimer) clearTimeout(totalTimer);
      idleTimer = totalTimer = null;
      if (o.signal && onAbort && o.signal.removeEventListener) o.signal.removeEventListener("abort", onAbort);
    }
    function bump() {
      if (!ctrl) return;
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, IDLE);
    }
    if (ctrl) {
      bump();
      totalTimer = setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, TOTAL);
      if (o.signal) {
        onAbort = function () { try { ctrl.abort(); } catch (e) {} };
        if (o.signal.aborted) onAbort();
        else if (o.signal.addEventListener) o.signal.addEventListener("abort", onAbort);
      }
    }

    var body = {};
    Object.keys(payload || {}).forEach(function (k) { body[k] = payload[k]; });
    body.stream = true;
    if (body.max_tokens == null) body.max_tokens = MAX_TOKENS;

    var init = { method: "POST", headers: authHeaders(cfg), body: JSON.stringify(body) };
    if (ctrl) init.signal = ctrl.signal;

    return fetch(url, init).then(function (r) {
      if (!r.ok) {
        return r.text().then(function (t) {
          cleanup();
          throw httpErr(r.status, String(t || "").slice(0, 800));
        });
      }
      var ctype = String(r.headers.get("content-type") || "").toLowerCase();
      if (ctype.indexOf("text/event-stream") < 0) {
        return r.text().then(function (t) {
          cleanup();
          var j = null;
          try { j = JSON.parse(t); } catch (e) { j = null; }
          if (!j) throw httpErr(200, "返回不是 JSON：" + String(t || "").slice(0, 400));
          if (j.error) throw httpErr(200, (j.error && j.error.message) || String(t || "").slice(0, 400));
          var one = pickChat(j);
          if (onDelta && one.content) onDelta(one.content.length, one.content, one.reasoning.length);
          return one;
        });
      }
      if (!r.body || typeof r.body.getReader !== "function") {
        cleanup();
        return Promise.reject(httpErr(0, "当前浏览器不支持流式读取"));
      }
      return readSSE(r.body.getReader(), onDelta, bump).then(function (fin) {
        cleanup();
        return fin;
      }, function (e) {
        cleanup();
        throw e;
      });
    }, function (e) {
      cleanup();
      var aborted = ctrl && ctrl.signal && ctrl.signal.aborted;
      if (aborted) throw httpErr(0, "请求超时或已中断");
      throw e;
    });
  }

  /* 设置页「测试连接 / 获取列表」：直连服务商的 /models。非 2xx 不抛，
   * 交给 localapi 按状态码说人话；网络层失败也折成 status:0。 */
  function models(cfg) {
    var url = endpoint(cfg, "/models");
    if (!url) return Promise.resolve({ status: 0, json: null, text: "缺少 baseUrl" });
    return fetch(url, {
      method: "GET",
      headers: { authorization: "Bearer " + String((cfg && cfg.apiKey) || "") }
    }).then(function (r) {
      return r.text().then(function (t) {
        var j = null;
        try { j = JSON.parse(t); } catch (e) { j = null; }
        return { status: r.status, json: j, text: t };
      });
    }, function (e) {
      return { status: 0, json: null, text: (e && e.message) || "网络错误" };
    });
  }

  function call(url, headers, data, signal) {
    return fetch(url, { method: "POST", headers: headers, body: JSON.stringify(data), signal: signal });
  }

  return {
    chat: chat,
    models: models,
    call: call,
    MAX_TOKENS: MAX_TOKENS,
    readTimeout: TOTAL,
    connectTimeout: 20000
  };
});