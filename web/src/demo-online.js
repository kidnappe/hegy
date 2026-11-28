/* web/src/demo-online.js — 在线版「查看演示示例」
 *
 * 欢迎页主按钮点开后，用与「历史」同一套弹窗与条目样式展示 9 条固定示例。
 * 数据在 solver/demo-examples.json（由 web/tools/make-demo.py 从真实记录里精选，
 * 以复杂 3D 题为主；手机 App 随包内置同一份，喂窄屏首页「试试这些」），
 * 首次打开时才拉取，不拖慢首页。
 *
 * 条目样式与打开逻辑都在 solver.js（HXDemoItem / HXDemoOpenRecord）：
 * 点条目按正常路径渲染，只进内存，不写历史目录，访客的「历史」里不会多出示例。
 */
(function () {
  var DATA_URL = "demo-examples.json";
  var MODAL_ID = "demoModal";

  function $(id) { return document.getElementById(id); }
  var dataPromise = null;

  function loadData() {
    if (dataPromise) return dataPromise;
    var url;
    try { url = new URL(DATA_URL, document.baseURI).href; } catch (e) { url = DATA_URL; }
    dataPromise = fetch(url, { cache: "force-cache" })
      .then(function (r) {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then(function (list) {
        if (!Array.isArray(list) || !list.length) throw new Error("EMPTY");
        return list;
      })
      .catch(function (e) {
        dataPromise = null;
        throw e;
      });
    return dataPromise;
  }

  /* 条目渲染下沉到了 solver.js（window.HXDemoItem）：演示弹窗与窄屏首页「试试这些」
     （含手机 App）共用同一套样式与打开逻辑，这里不再各写一份。 */
  function buildItem(rec, onOpen) {
    return window.HXDemoItem ? window.HXDemoItem(rec, onOpen) : null;
  }

  function renderList(list) {
    var box = $("demoList");
    if (!box) return;
    box.innerHTML = "";
    list.forEach(function (rec, i) {
      var item = buildItem(rec, function () { closeDemo(); });
      item.style.setProperty("--i", String(Math.min(i, 12)));
      box.appendChild(item);
    });
    var cnt = $("demoCount");
    if (cnt) cnt.textContent = list.length + " 条";
    var sub = $("demoSub");
    if (sub) sub.textContent = "以下 " + list.length + " 道题来自真实解题记录，点任意一条打开完整解答与可拖动图形。";
  }

  function openModal() {
    build();
    var m = $(MODAL_ID);
    if (!m) return;
    m.classList.add("show");
    var box = $("demoList");
    if (box) box.innerHTML = '<div class="hist-empty">正在加载示例…</div>';
    loadData().then(renderList).catch(function () {
      if (box) box.innerHTML = '<div class="hist-empty">示例加载失败，请刷新页面后重试</div>';
    });
  }

  function closeDemo() {
    var m = $(MODAL_ID);
    if (m) m.classList.remove("show");
  }

  function build() {
    if ($(MODAL_ID)) return;
    var wrap = document.createElement("div");
    wrap.className = "overlay";
    wrap.id = MODAL_ID;
    wrap.innerHTML =
      '<div class="modal modal-hist" role="dialog" aria-modal="true" aria-labelledby="demoTitle">' +
        '<div class="mhead">' +
          '<span class="mhead-ico"><svg class="ico"><use href="#i-play"/></svg></span>' +
          '<h2 id="demoTitle">演示示例</h2>' +
          '<span class="mhead-badge" id="demoCount"></span>' +
          '<button class="dlg-close" id="btnDemoX" type="button" title="关闭"><svg class="ico"><use href="#i-x"/></svg></button>' +
        "</div>" +
        '<div class="mbody">' +
          '<div class="sub" id="demoSub">点任意一条打开完整解答与可拖动图形。</div>' +
          '<div class="hist-list" id="demoList"></div>' +
        "</div>" +
        '<div class="actions">' +
          '<span class="grow"></span>' +
          '<button class="primary" id="btnDemoClose" type="button">关闭</button>' +
        "</div>" +
      "</div>";
    document.body.appendChild(wrap);
    $("btnDemoX").onclick = closeDemo;
    $("btnDemoClose").onclick = closeDemo;
    wrap.addEventListener("click", function (e) { if (e.target === wrap) closeDemo(); });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && wrap.classList.contains("show")) closeDemo();
    });
  }

  function addWelcomeButton() {
    var acts = document.querySelector("#welcome .wacts");
    if (!acts || $("wDemo")) return;
    // 欢迎页只留一个主按钮：演示示例。粘贴/输入仍可点题目框或 Ctrl+V。
    acts.innerHTML = "";
    var b = document.createElement("button");
    b.type = "button";
    b.className = "p";
    b.id = "wDemo";
    b.textContent = "查看演示示例";
    b.title = "打开 9 道真实解题示例";
    b.onclick = openModal;
    acts.appendChild(b);
  }

  function addTopbarButton() {
    var bar = document.querySelector(".topbar");
    if (!bar || $("btnDemo")) return;
    var b = document.createElement("button");
    b.type = "button";
    b.className = "tbtn accent";
    b.id = "btnDemo";
    b.title = "打开演示示例，换一道看";
    b.innerHTML = '<svg class="ico"><use href="#i-play"/></svg><span class="lbl">看其他示例</span>';
    b.onclick = openModal;
    bar.insertBefore(b, $("btnTheme") || null);
  }

  function init() {
    addTopbarButton();
    addWelcomeButton();
    // 首页空闲时预取，点开弹窗就能立即出列表
    setTimeout(function () { loadData().catch(function () {}); }, 1500);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  window.HXDemo = { open: openModal, close: closeDemo };
})();