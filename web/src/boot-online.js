/* web/src/boot-online.js — 把 solver.js 的「插座」从 HTTP 换成本地实现
 *
 * 与手机端 mobile/src/overlay/boot.js 同一套做法，只是没有 Capacitor 判断：
 * 在线版恒定生效。solver.js / ui.js 里照旧 fetch("/api/...")、new EventSource(...)，
 * 这里在脚本加载阶段接管两个全局：
 *   - /api/* → window.HXApi（localapi.js：任务、进度、校验、存储）
 *   - 其余请求照常走网络；只把 "/solver/xxx" 前缀剥掉（静态站根目录就是 solver/ 平铺）
 *
 * 为什么必须剥前缀：导出离线 HTML 时 solver.js 会 fetch("/solver/vendor/jsxgraph.js")
 * 把依赖内联进产物；站点的 vendor 在根目录，不剥就 404、导出直接失败。
 */
(function () {
  if (window.HX_ONLINE === false) return;
  if (!window.HXApi) {
    console.error("[boot-online] localapi.js 未加载，/api/* 将走网络");
    return;
  }

  var origFetch = window.fetch ? window.fetch.bind(window) : null;

  function isApi(url) {
    var u = String(url || "");
    if (u.indexOf("/api/") === 0) return true;
    if (u.indexOf(location.origin + "/api/") === 0) return u.slice(location.origin.length);
    return false;
  }
  function pathOf(url) {
    var u = String(url || "");
    if (u.indexOf(location.origin) === 0) u = u.slice(location.origin.length);
    return u;
  }

  window.fetch = function (input, init) {
    var url = typeof input === "string" ? input : (input && input.url) || "";
    if (!isApi(url)) {
      var u2 = String(url || "");
      var abs = u2.indexOf(location.origin) === 0;
      var rel = abs ? u2.slice(location.origin.length) : u2;
      if (rel.indexOf("/solver/") === 0) {
        rel = rel.slice("/solver".length);
        var fixed = abs ? location.origin + rel : rel;
        if (typeof input === "string") return origFetch(fixed, init);
        try { return origFetch(new Request(fixed, input), init); } catch (e) { return origFetch(fixed, init); }
      }
      return origFetch ? origFetch(input, init) : Promise.reject(new Error("no fetch"));
    }
    var method = String((init && init.method) || (input && input.method) || "GET").toUpperCase();
    var body = null;
    if (init && init.body) {
      if (typeof init.body === "string") { try { body = JSON.parse(init.body); } catch (e) { body = init.body; } }
      else body = init.body;
    }
    return window.HXApi.handle(method, pathOf(url), body).then(function (r) {
      return new Response(JSON.stringify(r.json == null ? {} : r.json), {
        status: r.status || 200,
        headers: { "content-type": "application/json; charset=utf-8" }
      });
    });
  };

  /* EventSource：只服务 /api/task/:id/events。用 localapi 的订阅通道推同一份 snapshot，
   * 语义与 serve.js 的 SSE 一致（首帧立刻一次、running 时持续、终态后 end）。
   * 订阅不可用时主动触发 onerror，前端会自动回落到 1.5s 轮询 /api/task/:id。 */
  function LocalES(url) {
    var self = this;
    this.url = String(url || "");
    this.readyState = 0;
    this.onmessage = null;
    this.onerror = null;
    this.onopen = null;
    this._unsub = null;
    this._closed = false;
    var m = this.url.match(/\/api\/task\/([^/]+)\/events/);
    if (!m) { setTimeout(function () { self._fail(); }, 0); return; }
    var id = decodeURIComponent(m[1]);
    Promise.resolve(window.HXApi.subscribe(id, function (snap) {
      if (self._closed) return;
      if (self.readyState === 0) { self.readyState = 1; if (self.onopen) try { self.onopen({}); } catch (e) {} }
      if (self.onmessage) {
        try { self.onmessage({ data: JSON.stringify(snap), type: "message" }); } catch (e) { console.error("[boot-online] onmessage", e); }
      }
      if (snap && snap.status !== "running") self.close();
    })).then(function (unsub) {
      if (self._closed) { try { unsub(); } catch (e) {} return; }
      self._unsub = unsub;
    }).catch(function () { self._fail(); });
  }
  LocalES.prototype._fail = function () {
    if (this._closed) return;
    this.readyState = 2;
    if (this.onerror) try { this.onerror({}); } catch (e) {}
  };
  LocalES.prototype.close = function () {
    this._closed = true;
    this.readyState = 2;
    if (this._unsub) { try { this._unsub(); } catch (e) {} this._unsub = null; }
  };
  LocalES.CONNECTING = 0;
  LocalES.OPEN = 1;
  LocalES.CLOSED = 2;
  window.EventSource = LocalES;
})();