/* web/src/cfg-online.js — 在线版的「模型配置」存储
 *
 * 在线版不代管 Key：访客自己填服务商地址、Key 与模型，只存在这台设备的
 * localStorage 里，请求由浏览器直连服务商（见 http-online.js），不经过本站服务器。
 *
 * 键与 solver.js 的 LS_KEY 保持一致（solver_cfg_v1，扁平结构），
 * 这样设置页、loadCfg()、/api/cfg 读写的是同一份数据，不会两边各存一套。
 *
 * 契约与 mobile/src/bridge/cfg.js 一致，localapi.js 才能原样复用：
 *   window.HXCfg.create(storage) → { getConfig(), save(c), load(), SETTINGS_KEY, APIKEY_KEY }
 */
(function (root, factory) {
  if (typeof module === "object" && module && module.exports) module.exports = factory;
  else root.HXCfg = { create: factory };
})(typeof globalThis !== "undefined" ? globalThis : this, function createCfg(storage) {
  var SETTINGS_KEY = "solver_cfg_v1";
  // 兼容契约里的字段：Key 与其余配置同存一条，不另开副本
  var APIKEY_KEY = SETTINGS_KEY;

  // 上一版「站点统一提供模型」会把占位 Key（不是真凭据）连同平台模型写进这把键；
  // 改回自行填写后必须清掉，否则老访客会显示「已配置」但请求必然 401。
  try {
    var legacy = window.localStorage.getItem(SETTINGS_KEY);
    if (legacy) {
      var lj = JSON.parse(legacy);
      if (lj && lj.apiKey === "qoder-sites") window.localStorage.removeItem(SETTINGS_KEY);
    }
  } catch (e) {}

  function localStore() {
    return {
      get: function (k) { try { return Promise.resolve(window.localStorage.getItem(k)); } catch (e) { return Promise.resolve(null); } },
      set: function (k, v) { try { window.localStorage.setItem(k, String(v)); } catch (e) {} return Promise.resolve(); },
      remove: function (k) { try { window.localStorage.removeItem(k); } catch (e) {} return Promise.resolve(); }
    };
  }
  storage = storage || localStore();
  if (typeof storage.remove !== "function") storage.remove = function (k) { return storage.set(k, ""); };

  function parse(txt) {
    if (!txt) return null;
    try {
      var j = JSON.parse(txt);
      if (!j || typeof j !== "object") return null;
      if (!j.baseUrl && !j.apiKey && !j.model) return null;
      return {
        baseUrl: String(j.baseUrl || ""),
        apiKey: String(j.apiKey || ""),
        model: String(j.model || ""),
        temperature: j.temperature != null ? Number(j.temperature) : 0.2,
        priceIn: j.priceIn != null && j.priceIn !== "" ? Number(j.priceIn) : null,
        priceOut: j.priceOut != null && j.priceOut !== "" ? Number(j.priceOut) : null,
        currency: j.currency || null
      };
    } catch (e) { return null; }
  }

  function load() {
    return Promise.resolve(storage.get(SETTINGS_KEY)).then(parse);
  }
  function getConfig() {
    return load();
  }
  // 与桌面 saveCfg 的字段一致；传 null 等于清空。写回的是扁平对象而不是 {model:{}}，
  // 因为 solver.js 的 loadCfg() 直接读同一把键。
  function save(c) {
    if (!c || typeof c !== "object") {
      return Promise.resolve(storage.remove(SETTINGS_KEY)).then(function () { return true; });
    }
    var m = {
      baseUrl: String(c.baseUrl || ""),
      apiKey: String(c.apiKey || ""),
      model: String(c.model || ""),
      temperature: c.temperature != null ? Number(c.temperature) : 0.2,
      priceIn: c.priceIn != null && c.priceIn !== "" ? Number(c.priceIn) : null,
      priceOut: c.priceOut != null && c.priceOut !== "" ? Number(c.priceOut) : null,
      currency: c.currency || null
    };
    return Promise.resolve(storage.set(SETTINGS_KEY, JSON.stringify(m))).then(function () { return true; });
  }

  return { load: load, getConfig: getConfig, save: save, SETTINGS_KEY: SETTINGS_KEY, APIKEY_KEY: APIKEY_KEY };
});