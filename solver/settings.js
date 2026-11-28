/* solver/settings.js — 新版设置页（桌面 / 在线共用；原 web/src/settings-online.js 下沉）
 *
 * 为什么不用 solver/index.html 里的老手风琴：那份「服务商 / Key / 模型 / 记录目录」
 * 折叠列表是历史形态。这里按常见设置页规范重做：
 *   左侧分类（模型 / 外观 / 数据 / 关于）+ 右侧分组卡片；外观与数据即时生效。
 *
 * 什么时候生效：
 *   - 在线版（HX_ONLINE）：全宽生效，窄屏走底部抽屉形态（≤640px 媒体查询）；
 *   - 桌面 / 浏览器宽屏：生效，顶栏「设置」与左上角模型 chip 都改走这里，
 *     solver.js openCfgUi() 检测到 window.HXSettings 也会改道这里；
 *   - 手机 App 窄屏：不生效（不注册 HXSettings），设置仍由 pages.js 的
 *     「列表 → 子页」接管，#cfgModal 里的字段节点原样留给它搬。
 *
 * 模型区字段不是重建，是把 #cfgModal 的「模型配置」条目整体搬进来（id 与事件都
 * 不变），solver.js 里预设 / 显示 Key / 拉模型列表 / 测试连接的逻辑照旧；
 * 「测试连接 + 提示」也从老底栏搬进来。桌面宽屏额外把「解题记录」条目（记录目录）
 * 搬进数据页；在线版没有记录目录，数据页只留记录条数与清空。
 *
 * 「关于」分类不再是弹窗：about.js 的 embed() 把 aboutModal 正文（版本 / 更新记录 /
 * 版权）整体搬进设置页，红点与旧入口都改道这里；手机 App 不嵌，仍走全屏关于页。
 *
 * 其余数据来源（与桌面同一套 localStorage 键）：
 *   - 模型：HJ._cfgFill / _cfgSaveQuiet / _cfgClear / _cfgModel；
 *   - 主题 / 皮肤：HJ._themeSetMode、HJSkin；
 *   - 记录数：HJ._histCount；记录目录：HJ._histDirLoad；关于：HJAbout.embed。
 */
(function () {
  "use strict";
  if (window.HXSettings) return;

  var MQ = window.matchMedia("(max-width: 760px)");
  var IS_ONLINE = !!window.HX_ONLINE;
  // 手机 App 窄屏直接退出：不建面板、不抢 #cfgModal 的字段节点、不注册 HXSettings
  if (!IS_ONLINE && MQ.matches) return;

  var PANES = ["model", "appearance", "data", "about"];
  var built = false;
  var pane = "model";
  var lastTrigger = null;

  function $(id) { return document.getElementById(id); }
  function esc(t) {
    return String(t == null ? "" : t).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function ico(id, cls) {
    return '<svg class="' + (cls || "ico") + '" aria-hidden="true"><use href="#' + id + '"/></svg>';
  }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  /* ---------------- 骨架 ---------------- */
  function build() {
    if (built) return;
    built = true;

    var wrap = el("div", "overlay hxset");
    wrap.id = "hxSetModal";
    wrap.innerHTML =
      '<div class="hxset-dialog" role="dialog" aria-modal="true" aria-labelledby="hxSetTitle">' +
        '<header class="hxset-hd">' +
          '<span class="mhead-ico">' + ico("i-settings") + "</span>" +
          '<h2 id="hxSetTitle">设置</h2>' +
          '<button class="dlg-close" id="hxSetX" type="button" title="关闭">' + ico("i-x") + "</button>" +
        "</header>" +
        '<div class="hxset-body">' +
          '<nav class="hxset-nav" role="tablist" aria-label="设置分类">' +
            '<button class="hxset-tab" type="button" role="tab" data-pane="model">' + ico("i-bot") + "<span>模型</span></button>" +
            '<button class="hxset-tab" type="button" role="tab" data-pane="appearance">' + ico("i-palette") + "<span>外观</span></button>" +
            '<button class="hxset-tab" type="button" role="tab" data-pane="data">' + ico("i-history") + "<span>数据</span></button>" +
            '<button class="hxset-tab" type="button" role="tab" data-pane="about">' + ico("i-info") + "<span>关于</span></button>" +
          "</nav>" +
          '<div class="hxset-content">' +

            '<section class="hxset-pane" role="tabpanel" data-pane="model">' +
              '<div class="hxset-sec-t">当前模型' +
                '<span class="hxset-chip" id="hxSetModelState">未配置</span>' +
              "</div>" +
              '<div class="hxset-card">' +
                '<div class="hxset-row">' +
                  '<span class="hxset-row-ico">' + ico("i-bot") + "</span>" +
                  '<span class="hxset-row-main">' +
                    '<span class="hxset-row-t" id="hxSetModelName">未配置</span>' +
                    '<span class="hxset-row-d" id="hxSetModelBase">填入服务商地址与 Key 后即可解题</span>' +
                  "</span>" +
                "</div>" +
              "</div>" +
              '<div class="hxset-sec-t">服务商与密钥</div>' +
              '<div class="hxset-card hxset-model-card" id="hxSetModelForm"></div>' +
              '<div class="hxset-model-actions">' +
                '<div class="hxset-model-foot" id="hxSetModelFoot"></div>' +
                '<button class="hxset-btn danger" id="hxSetModelDelete" type="button">' + ico("i-trash-2") + "<span>删除配置</span></button>" +
                '<button class="hxset-btn primary" id="hxSetModelSave" type="button">' + ico("i-check") + "<span>保存配置</span></button>" +
              "</div>" +
              '<p class="hxset-hint">' + (IS_ONLINE
                ? "改完点「保存配置」生效。Key 只保存在这台设备的浏览器里，请求直接发往你填的服务商，不经过本站服务器；换浏览器或清除站点数据后需要重填。"
                : "改完点「保存配置」生效。Key 只保存在这台设备上，请求由本机服务直接发往你填的服务商。") + "</p>" +
            "</section>" +

            '<section class="hxset-pane" role="tabpanel" data-pane="appearance">' +
              '<div class="hxset-sec-t">主题</div>' +
              '<div class="hxset-seg" id="hxSetTheme" role="group" aria-label="主题">' +
                '<button type="button" data-mode="light">日间</button>' +
                '<button type="button" data-mode="dark">夜间</button>' +
                '<button type="button" data-mode="auto">跟随系统</button>' +
              "</div>" +
              '<p class="hxset-hint">画布始终保持白纸，图形颜色不受主题影响。</p>' +
              '<div class="hxset-sec-t">皮肤</div>' +
              '<div class="hxset-card" id="hxSetSkins"></div>' +
            "</section>" +

            '<section class="hxset-pane" role="tabpanel" data-pane="data">' +
              '<div class="hxset-sec-t">本地数据</div>' +
              '<div class="hxset-card">' +
                '<button class="hxset-row hxset-row-btn" id="hxSetHist" type="button">' +
                  '<span class="hxset-row-ico">' + ico("i-history") + "</span>" +
                  '<span class="hxset-row-main">' +
                    '<span class="hxset-row-t">解题记录</span>' +
                    '<span class="hxset-row-d">' + (IS_ONLINE ? "保存在这台设备的浏览器里，不上传服务器。" : "保存在本机记录文件夹，一份一题，可随时备份。") + "</span>" +
                  "</span>" +
                  '<span class="hxset-row-v" id="hxSetCount">0 条</span>' +
                  ico("i-chevron-right", "hxset-chev") +
                "</button>" +
                '<button class="hxset-row hxset-row-btn danger" id="hxSetClear" type="button">' +
                  '<span class="hxset-row-ico">' + ico("i-trash-2") + "</span>" +
                  '<span class="hxset-row-main">' +
                    '<span class="hxset-row-t">清空全部记录</span>' +
                    '<span class="hxset-row-d">删除后无法恢复。</span>' +
                  "</span>" +
                "</button>" +
              "</div>" +
              (IS_ONLINE
                ? '<p class="hxset-hint">换浏览器、清除站点数据或使用无痕模式时，本地记录不会保留。</p>'
                : "") +
              (IS_ONLINE
                ? ""
                : '<div class="hxset-sec-t">记录目录</div>' +
                  '<div class="hxset-card hxset-model-card" id="hxSetDirForm"></div>' +
                  '<p class="hxset-hint">换目录时可以选择把现有记录一起搬过去；「应用」后立即生效。</p>') +
            "</section>" +

            '<section class="hxset-pane" role="tabpanel" data-pane="about">' +
              '<div class="hxset-sec-t">版本与更新</div>' +
              '<div id="hxSetAboutHost"></div>' +
            "</section>" +

          "</div>" +
        "</div>" +
        '<div class="hxset-foot"><button type="button" id="hxSetDone">完成</button></div>' +
      "</div>";
    document.body.appendChild(wrap);

    // 模型字段：把老手风琴里的「模型配置」条目整体搬进来（id 与事件都不变），
    // 再把「测试连接 + 提示」从隐藏的老底栏搬进来。
    var acc = document.querySelector('#cfgModal .acc[data-acc="model"]');
    if (acc) {
      acc.classList.add("hxset-acc");
      var h = acc.querySelector(".acc-h");
      if (h) h.style.display = "none";
      $("hxSetModelForm").appendChild(acc);
    }
    var msg = $("cfgMsg"), test = $("btnTest"), foot = $("hxSetModelFoot");
    if (msg && foot) foot.appendChild(msg);
    if (test && foot) foot.appendChild(test);
    // 桌面宽屏：记录目录条目也搬进来（在线版没有目录概念，不搬）
    if (!IS_ONLINE) {
      var store = document.querySelector('#cfgModal .acc[data-acc="store"]');
      if (store) {
        store.classList.add("hxset-acc");
        var sh = store.querySelector(".acc-h");
        if (sh) sh.style.display = "none";
        $("hxSetDirForm").appendChild(store);
      }
    }
    // 「关于」内容整体搬进来（about.js embed）：版本 / 更新记录 / 版权直接在页面里，
    // 不再有「关于何解」弹窗；手机 App 不走这条路径，弹窗壳留在原处给它用
    var aboutHost = $("hxSetAboutHost");
    if (aboutHost && window.HJAbout && HJAbout.embed) HJAbout.embed(aboutHost);

    wrap.addEventListener("click", function (e) { if (e.target === wrap) close(); });
    $("hxSetX").onclick = close;
    // 底部整行「完成」：只在窄屏抽屉形态出现（见 ui.css 640px 媒体查询），给个大目标
    var doneBtn = $("hxSetDone");
    if (doneBtn) doneBtn.onclick = close;

    Array.prototype.forEach.call(wrap.querySelectorAll(".hxset-tab"), function (b) {
      b.onclick = function () { showPane(b.dataset.pane); };
      b.onkeydown = function (e) {
        var i = PANES.indexOf(b.dataset.pane);
        if (e.key === "ArrowRight" || e.key === "ArrowDown") { e.preventDefault(); showPane(PANES[(i + 1) % PANES.length], true); }
        else if (e.key === "ArrowLeft" || e.key === "ArrowUp") { e.preventDefault(); showPane(PANES[(i + PANES.length - 1) % PANES.length], true); }
      };
    });

    $("hxSetTheme").addEventListener("click", function (e) {
      var b = e.target.closest("button[data-mode]");
      if (!b) return;
      if (window.HJ && HJ._themeSetMode) HJ._themeSetMode(b.dataset.mode);
      renderTheme();
    });
    $("hxSetHist").onclick = function () {
      close();
      setTimeout(function () { var b = $("btnHist"); if (b) b.click(); }, 60);
    };
    $("hxSetClear").onclick = function () {
      var b = $("btnHistClear");
      if (!b) return;
      b.click();
      setTimeout(syncData, 260);
    };

    // 模型配置改为显式保存：「保存配置」落盘，「删除配置」清空本机配置
    $("hxSetModelSave").onclick = saveModel;
    $("hxSetModelDelete").onclick = deleteModel;
    var form = $("hxSetModelForm");
    if (form) {
      var markDirty = function () { if ($("cfgMsg")) modelMsg("有未保存的改动", ""); };
      form.addEventListener("input", markDirty);
      form.addEventListener("change", markDirty);
    }

    // 主题切换走 View Transition，下一帧才写 data-theme；监听广播再刷新选中态
    document.addEventListener("hj-themechange", function () { if (built) renderTheme(); });
    document.addEventListener("hj:skin", function () { if (built) renderSkins(); });
    document.addEventListener("hj-history-changed", function () { if (built) syncData(); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && wrap.classList.contains("show")) { e.preventDefault(); close(); }
    });
  }

  /* ---------------- 分类切换 ---------------- */
  function showPane(name, focusTab) {
    if (PANES.indexOf(name) < 0) name = "model";
    pane = name;
    var wrap = $("hxSetModal");
    if (!wrap) return;
    Array.prototype.forEach.call(wrap.querySelectorAll(".hxset-tab"), function (b) {
      var on = b.dataset.pane === name;
      b.classList.toggle("on", on);
      b.setAttribute("aria-selected", on ? "true" : "false");
      b.tabIndex = on ? 0 : -1;
      if (on && focusTab) b.focus();
    });
    Array.prototype.forEach.call(wrap.querySelectorAll(".hxset-pane"), function (p) {
      p.classList.toggle("on", p.dataset.pane === name);
    });
    if (name === "model") renderModelState();
    if (name === "appearance") { renderTheme(); renderSkins(); }
    if (name === "data") syncData();
    if (name === "about") {
      // 刷新版本 pill / 更新记录（embed 幂等：节点已在时只重渲染），并消掉顶栏红点
      if (window.HJAbout && HJAbout.embed) HJAbout.embed($("hxSetAboutHost"));
      if (window.HJAbout && HJAbout.clearNewDot) HJAbout.clearNewDot();
    }
    var c = wrap.querySelector(".hxset-content");
    if (c) c.scrollTop = 0;
  }

  /* ---------------- 模型（显式保存） ---------------- */
  function currentCfg() {
    return (window.HJ && HJ._cfgModel && HJ._cfgModel()) || {};
  }
  function safeHost(u) {
    try { var x = new URL(String(u || "")); return x.origin; } catch (e) { return ""; }
  }
  function renderModelState() {
    var c = currentCfg();
    var done = !!(c.baseUrl && c.apiKey && c.model);
    var partial = !done && !!(c.baseUrl || c.apiKey || c.model);
    var st = $("hxSetModelState");
    if (st) {
      st.textContent = done ? "已配置" : (partial ? "待补全" : "未配置");
      st.classList.toggle("ok", done);
    }
    var name = $("hxSetModelName");
    if (name) name.textContent = done ? c.model : (partial ? "配置不完整" : "未配置");
    var base = $("hxSetModelBase");
    if (base) base.textContent = c.baseUrl ? (safeHost(c.baseUrl) || c.baseUrl) : "填入服务商地址与 Key 后即可解题";
    var del = $("hxSetModelDelete");
    if (del) del.disabled = !(c.baseUrl || c.apiKey || c.model);
  }
  function modelMsg(text, kind) {
    var m = $("cfgMsg");
    if (!m) return;
    m.className = "msg" + (kind ? " " + kind : "");
    m.textContent = text || "";
  }
  function saveModel() {
    var c = (window.HJ && HJ._cfgSaveQuiet) ? HJ._cfgSaveQuiet() : null;
    if (!c) { modelMsg("先把服务商、Key、模型三项填完整", "bad"); renderModelState(); return; }
    modelMsg("已保存", "ok");
    renderModelState();
  }
  function deleteModel() {
    var c = currentCfg();
    if (!(c.baseUrl || c.apiKey || c.model)) { modelMsg("当前没有可删除的配置", ""); return; }
    var ask = window.HJDialog && window.HJDialog.confirm
      ? window.HJDialog.confirm({
          title: "删除模型配置？",
          message: "本机保存的服务商地址、Key 与模型会被清除。",
          okText: "删除",
          danger: true,
          native: "删除本机保存的模型配置？"
        })
      : Promise.resolve(window.confirm("删除本机保存的模型配置？"));
    Promise.resolve(ask).then(function (yes) {
      if (!yes) return;
      if (window.HJ && HJ._cfgClear) HJ._cfgClear();
      modelMsg("已删除本机配置", "");
      renderModelState();
    });
  }
  function fillModel() {
    if (window.HJ && HJ._cfgFill) HJ._cfgFill();
  }

  /* ---------------- 外观 ---------------- */
  function themeMode() {
    if (window.HJ && HJ._themeMode) return HJ._themeMode();
    try {
      var v = localStorage.getItem("solver_theme_v1");
      return v === "dark" || v === "light" ? v : "auto";
    } catch (e) { return "auto"; }
  }
  function renderTheme() {
    var host = $("hxSetTheme");
    if (!host) return;
    var cur = themeMode();
    Array.prototype.forEach.call(host.querySelectorAll("button[data-mode]"), function (b) {
      var on = b.dataset.mode === cur;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }
  function renderSkins() {
    var host = $("hxSetSkins");
    if (!host || !window.HJSkin || !HJSkin.SKINS) return;
    var cur = HJSkin.current();
    host.innerHTML = "";
    HJSkin.SKINS.forEach(function (s) {
      var b = el("button", "hxset-skin");
      b.type = "button";
      b.dataset.skin = s.key;
      var on = s.key === cur;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
      var sw = s.swatch || {};
      b.innerHTML =
        '<span class="hxset-swatch" style="background:' + esc(sw.bg || "#fff") + '">' +
          '<i style="background:' + esc(sw.panel || "#fff") + '"></i>' +
          '<i style="background:' + esc(sw.line || "#ddd") + '"></i>' +
          '<i style="background:#5b5bd6"></i>' +
        "</span>" +
        '<span class="hxset-row-main">' +
          '<span class="hxset-row-t">' + esc(s.name) + "</span>" +
          '<span class="hxset-row-d">' + esc(s.desc) + "</span>" +
        "</span>" +
        '<span class="hxset-check">' + ico("i-check") + "</span>";
      b.onclick = function () {
        HJSkin.set(s.key);
        renderSkins();
      };
      host.appendChild(b);
    });
  }

  /* ---------------- 数据 ---------------- */
  function syncData() {
    var n = (window.HJ && HJ._histCount) ? HJ._histCount() : 0;
    var node = $("hxSetCount");
    if (node) node.textContent = n + " 条";
  }

  /* ---------------- 开关 ---------------- */
  function open(which, trigger) {
    build();
    lastTrigger = trigger || null;
    fillModel();
    renderModelState();
    syncData();
    if (!IS_ONLINE && window.HJ && HJ._histDirLoad) HJ._histDirLoad();
    showPane(which || "model");
    $("hxSetModal").classList.add("show");
    setTimeout(function () { var t = $("hxSetModal").querySelector(".hxset-tab.on"); if (t) t.focus(); }, 30);
  }
  function close() {
    var m = $("hxSetModal");
    if (!m) return;
    m.classList.remove("show");
    if (lastTrigger && lastTrigger.focus) { try { lastTrigger.focus(); } catch (e) {} }
  }

  function init() {
    build();
    var chip = $("cfg");
    if (chip) chip.onclick = function (e) { e.preventDefault(); open("model", chip); };
    var cfg = $("btnCfg");
    if (cfg) cfg.onclick = function (e) { e.preventDefault(); open("model", cfg); };
    renderModelState();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  window.HXSettings = { open: open, close: close };
})();
