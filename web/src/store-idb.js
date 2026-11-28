/* web/src/store-idb.js — 解题记录的浏览器存储（IndexedDB）
 *
 * 在线版没有磁盘，记录放在浏览器本地：换设备看不到、清缓存即丢，
 * 但每个访客天然隔离，也不会有一份陌生人的题目留在你的服务器上。
 *
 * 契约与 mobile/src/bridge/store.js 的 adapter 一致（只暴露字符串读写）：
 *   readText(p) / writeText(p,text) / remove(p) / list(dir) / exists(p) / mkdir(dir) / info()
 * store.js 负责两行 JSONL 打包、index.json 派生、meta 裁剪，这里只管存。
 *
 * 兼容性：极老的浏览器 / 隐私模式没有 IndexedDB 时退回 localStorage（容量小，但不会白屏）。
 */
(function (root) {
  function makeIdb() {
    var DB = "hegy-web", STORE = "files", VERSION = 1;
    var opening = null;
    function open() {
      if (opening) return opening;
      opening = new Promise(function (res, rej) {
        if (!root.indexedDB) { rej(new Error("NO_IDB")); return; }
        var req = root.indexedDB.open(DB, VERSION);
        req.onupgradeneeded = function () {
          var db = req.result;
          if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
        };
        req.onsuccess = function () { res(req.result); };
        req.onerror = function () { rej(req.error || new Error("IDB_OPEN_FAIL")); };
      });
      return opening;
    }
    function run(mode, fn) {
      return open().then(function (db) {
        return new Promise(function (res, rej) {
          var t, req;
          try { t = db.transaction(STORE, mode); req = fn(t.objectStore(STORE)); }
          catch (e) { rej(e); return; }
          t.oncomplete = function () { res(req ? req.result : undefined); };
          t.onerror = function () { rej(t.error || new Error("IDB_TX_FAIL")); };
          t.onabort = function () { rej(t.error || new Error("IDB_ABORT")); };
        });
      });
    }
    var api = {
      readText: function (p) {
        return run("readonly", function (s) { return s.get(String(p)); }).then(function (v) {
          return v == null ? null : String(v);
        }).catch(function () { return null; });
      },
      writeText: function (p, text) {
        return run("readwrite", function (s) { return s.put(String(text), String(p)); });
      },
      remove: function (p) {
        return run("readwrite", function (s) { return s.delete(String(p)); }).catch(function () {});
      },
      exists: function (p) {
        return run("readonly", function (s) { return s.getKey(String(p)); }).then(function (k) { return k != null; }).catch(function () { return false; });
      },
      list: function (dir) {
        var pre = String(dir).replace(/\/+$/, "") + "/";
        return run("readonly", function (s) { return s.getAllKeys(); }).then(function (keys) {
          var seen = Object.create(null), out = [];
          (keys || []).forEach(function (k) {
            if (typeof k !== "string" || k.indexOf(pre) !== 0) return;
            var rest = k.slice(pre.length);
            if (!rest) return;
            var seg = rest.split("/")[0];
            if (!seg || seen[seg]) return;
            seen[seg] = 1; out.push(seg);
          });
          return out;
        }).catch(function () { return []; });
      },
      mkdir: function () { return Promise.resolve(); },
      info: function () { return { dir: "浏览器本地", recordsDir: "浏览器本地 / 记录", defaultDir: "浏览器本地", settingsFile: "localStorage" }; }
    };
    return api;
  }

  function makeLS() {
    var PRE = "hegy.file.";
    function k(p) { return PRE + p; }
    return {
      readText: function (p) { try { return Promise.resolve(root.localStorage.getItem(k(p))); } catch (e) { return Promise.resolve(null); } },
      writeText: function (p, text) { try { root.localStorage.setItem(k(p), String(text)); } catch (e) {} return Promise.resolve(); },
      remove: function (p) { try { root.localStorage.removeItem(k(p)); } catch (e) {} return Promise.resolve(); },
      exists: function (p) { try { return Promise.resolve(root.localStorage.getItem(k(p)) != null); } catch (e) { return Promise.resolve(false); } },
      list: function (dir) {
        var pre = k(String(dir).replace(/\/+$/, "") + "/"), seen = Object.create(null), out = [];
        try {
          for (var i = 0; i < root.localStorage.length; i++) {
            var key = root.localStorage.key(i) || "";
            if (key.indexOf(pre) !== 0) continue;
            var seg = key.slice(pre.length).split("/")[0];
            if (seg && !seen[seg]) { seen[seg] = 1; out.push(seg); }
          }
        } catch (e) {}
        return Promise.resolve(out);
      },
      mkdir: function () { return Promise.resolve(); },
      info: function () { return { dir: "浏览器本地", recordsDir: "浏览器本地 / 记录", defaultDir: "浏览器本地", settingsFile: "localStorage" }; }
    };
  }

  root.HXStoreAdapter = root.indexedDB ? makeIdb() : makeLS();

/* store.js 把「手机本地（App 私有目录）」写死在自己的返回里；
 * 浏览器上要换成适配器给的说法，否则设置面板会显示成手机路径。
 * 这里包一层只改文字，打包 / index.json 逻辑不动。 */
(function wrapFactory() {
  var orig = root.HXStoreFactory;
  if (typeof orig !== "function") return;
  root.HXStoreFactory = function (adapter) {
    var store = orig(adapter || root.HXStoreAdapter);
    var info = (adapter && adapter.info && adapter.info()) || {};
    var label = info.dir || "浏览器本地";
    function patch(fn) {
      return function () {
        return fn.apply(store, arguments).then(function (r) {
          if (r && typeof r === "object" && typeof r.dir === "string") r.dir = label;
          return r;
        });
      };
    }
    store.index = patch(store.index);
    store.save = patch(store.save);
    return store;
  };
})();
})(typeof globalThis !== "undefined" ? globalThis : this);