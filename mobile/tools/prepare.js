#!/usr/bin/env node
// 组装 mobile/www：solver/（原样）+ src/（移动端专有）→ 单份可被 Capacitor 托管的静态站点。
// 规则：www/ 是生成物，任何人不要手改；改 solver/ 或 src/ 后重跑本脚本。
const fs = require("fs");
const path = require("path");

const MOBILE = path.join(__dirname, "..");
const ROOT = path.join(MOBILE, "..");
const SOLVER = path.join(ROOT, "solver");
const WWW = path.join(MOBILE, "www");
const STAMP = String(Date.now());

// 允许进包的 solver 文件（白名单：config.json / mock.js / shot_*.js / *.md 一律不进）
// skins.css / skins.js：皮肤 token 层（SKIN-SYSTEM.md）。
// mobile.css / layers / mobile-ui / mobile-sheet / pages：窄屏浮层，2026-11-28 起并入 solver/，
// web 窄屏与手机端共用同一份文件（index.html 自带引用与条件加载 loader）。
const FILES = [
  "index.html", "ui.css", "ui.js", "solver.js", "geometry.js", "shim.js",
  "skins.css", "skins.js", "about.js", "settings.js",
  "mobile.css", "layers.js", "mobile-ui.js", "mobile-sheet.js", "pages.js",
  "prompt.txt", "chat-prompt.txt",
  // 演示示例数据：喂首页「试试这些」的示例卡（与在线版同一份，make-demo.py 生成）
  "demo-examples.json",
];
const DIRS = ["vendor", "vendor3d", "assets", "fonts"];

// 增量覆盖，不整目录删除：本机有「批量删除保护」，rmSync 整个 www 会被拦下来。
// 用 manifest 记录上一轮写了哪些文件，只清掉「这轮不再产出」的那几个（通常是 0~2 个）。
const MANIFEST = path.join(WWW, ".manifest.json");
const written = new Set();
function note(rel) { written.add(rel.replace(/\\/g, "/")); }
function cp(src, dst, relBase) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.cpSync(src, dst, { recursive: true });
  const st = fs.statSync(dst);
  if (st.isDirectory()) {
    (function walk(d, base) {
      for (const n of fs.readdirSync(d)) {
        const p = path.join(d, n);
        if (fs.statSync(p).isDirectory()) walk(p, base + "/" + n);
        else note(base + "/" + n);
      }
    })(dst, relBase);
  } else note(relBase);
}
function cleanStale() {
  let old = [];
  try { old = JSON.parse(fs.readFileSync(MANIFEST, "utf8")) || []; } catch (e) { old = []; }
  let n = 0;
  old.forEach((rel) => {
    if (written.has(rel)) return;
    const p = path.join(WWW, rel);
    try { if (fs.existsSync(p)) { fs.unlinkSync(p); n++; } } catch (e) {}
  });
  fs.writeFileSync(MANIFEST, JSON.stringify(Array.from(written).sort(), null, 0), "utf8");
  return n;
}

// ---------- 1. 复制 solver ----------
fs.mkdirSync(WWW, { recursive: true });
// 历史遗留：bridge 曾经被拍平到根目录，留着会被 index.html 之外的东西误加载
["cfg.js", "http.js", "store.js"].forEach((f) => {
  const p = path.join(WWW, f);
  try { if (fs.existsSync(p)) fs.unlinkSync(p); } catch (e) {}
});
for (const f of FILES) {
  const s = path.join(SOLVER, f);
  if (!fs.existsSync(s)) throw new Error("缺少 solver/" + f);
  fs.copyFileSync(s, path.join(WWW, f));
  note(f);
}
for (const d of DIRS) cp(path.join(SOLVER, d), path.join(WWW, d), d);
// few-shot 示例：排除 example_mock*（与桌面 serve.js 同口径）
fs.readdirSync(SOLVER)
  .filter((n) => /^example_.*\.js$/.test(n) && !/^example_mock/i.test(n))
  .forEach((n) => { fs.copyFileSync(path.join(SOLVER, n), path.join(WWW, n)); note(n); });

// ---------- 2. 复制移动端专有代码 ----------
// core.js 只有一份：solver/core.js（桌面 serve.js 与手机 localapi.js 共用）
// 窄屏浮层五件套已并入 solver/（见 FILES），随第 1 步复制，不再单独拷贝。
const SRC = path.join(MOBILE, "src");
const CORE = path.join(SOLVER, "core.js");
if (fs.existsSync(CORE)) { fs.copyFileSync(CORE, path.join(WWW, "core.js")); note("core.js"); }
for (const f of ["localapi.js"]) {
  const s = path.join(SRC, f);
  if (fs.existsSync(s)) { fs.copyFileSync(s, path.join(WWW, f)); note(f); }
}
// boot.js 是浮层五件套之外唯一留在 mobile/src/overlay/ 的文件（手机专属 fetch 接管）
const BOOT = path.join(SRC, "overlay", "boot.js");
if (fs.existsSync(BOOT)) { fs.copyFileSync(BOOT, path.join(WWW, "boot.js")); note("boot.js"); }
const BRIDGE = path.join(SRC, "bridge");
if (fs.existsSync(BRIDGE)) {
  // bridge 保持子目录（index.html 里引用 bridge/xxx.js）
  const out = path.join(WWW, "bridge");
  fs.mkdirSync(out, { recursive: true });
  for (const f of fs.readdirSync(BRIDGE)) {
    if (!/\.(js|css)$/.test(f)) continue;
    fs.copyFileSync(path.join(BRIDGE, f), path.join(out, f));
    note("bridge/" + f);
  }
}

// ---------- 3. 改 index.html：只注入手机端运行时（boot 栈 + 版本戳），其余原样 ----------
// 2026-11-28：窄屏浮层（mobile.css / layers / mobile-ui / mobile-sheet / pages）已并入 solver/，
// index.html 自带样式引用与条件加载 loader，这里不再注入这两块；
// 只负责：① 校验样式顺序契约；② 按包次序换缓存戳；③ 在 ui.js 前注入 boot 栈。
const idxPath = path.join(WWW, "index.html");
let html = fs.readFileSync(idxPath, "utf8");

// 2026-10-25：原先的第二层样式 pages.css（设置 / 历史 / 关于）已并进 mobile.css 末尾，
// 优先级只由 mobile.css 内的书写顺序决定。
(function assertCssOrder() {
  const at = (name) => html.indexOf('href="' + name + '.css');
  const missing = ["ui", "mobile", "skins"].filter((n) => at(n) < 0);
  if (missing.length) throw new Error("[prepare] 样式表没全部挂上：" + missing.join(", "));
  if (at("mobile") < at("ui")) throw new Error("[prepare] mobile.css 必须排在 ui.css 之后");
})();

// mobile.css 的 ?v= 每次打包换 STAMP，防 WebView 缓存旧浮层
// （脚本侧的 4 个浮层由 index.html 的 loader 读 window.HEGY_STAMP，无需在这里替换）
html = html.replace(/mobile\.css\?v=[^"]+/g, "mobile.css?v=" + STAMP);

const JS_ANCHOR = '<script src="ui.js';
if (html.indexOf(JS_ANCHOR) < 0) throw new Error("index.html 里找不到 ui.js 引用");
// 手机端版本号：从 mobile/package.json 读出注入，「关于页」用它显示当前版本；
// HEGY_STAMP 同一批次注入，浮层 loader 拿它当脚本缓存戳。
const mobileVer = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")).version;
const verTag = '<script>window.HEGY_MOBILE_VERSION=' + JSON.stringify(mobileVer)
  + ';window.HEGY_STAMP=' + JSON.stringify(STAMP) + '</script>';
const pre = [
  "core.js",
  "bridge/cfg.js",
  "bridge/store.js",
  "bridge/http.js",
  "localapi.js",
  "boot.js",
].map((f) => '<script src="' + f + "?v=" + STAMP + '"></script>').join("\n");
html = html.replace(JS_ANCHOR, verTag + "\n" + pre + "\n" + JS_ANCHOR);
fs.writeFileSync(idxPath, html, "utf8");
note("index.html");

// ---------- 4. 清掉上一轮遗留、这轮不再产出的文件 ----------
const stale = cleanStale();
if (stale) console.log("[prepare] 清掉 " + stale + " 个过期文件");

// ---------- 5. 自检 ----------
// 必须真的出现在 www 里，而不是"应该出现了"：之前 bridge/ 拍平到根目录，
// index.html 引 bridge/cfg.js 直接 404，App 里所有 /api 全挂，只有断言能拦住。
const must = [
  "index.html", "ui.css", "ui.js", "solver.js", "core.js", "localapi.js", "boot.js",
  "mobile.css", "layers.js", "mobile-ui.js", "mobile-sheet.js", "pages.js",
  "settings.js", "demo-examples.json",
  "bridge/cfg.js", "bridge/store.js", "bridge/http.js",
];
const missing = must.filter((f) => !fs.existsSync(path.join(WWW, f)));
if (missing.length) {
  console.error("[prepare] ❌ 缺文件：missing.join() => " + missing.join(", "));
  process.exit(1);
}
// index.html 里引用的每个本地脚本/样式都必须存在（防止再出现 404 静默失败）
const refs = Array.from(html.matchAll(/(?:src|href)="([^":]+?)(?:\?[^"]*)?"/g))
  .map((m) => m[1])
  .filter((r) => r.charAt(0) !== "#");   // #i-xxx 是 SVG sprite 引用，不是文件
const broken = refs.filter((r) => !/^https?:/.test(r) && !fs.existsSync(path.join(WWW, r)));
if (broken.length) {
  console.error("[prepare] ❌ index.html 引用了不存在的文件：" + broken.join(", "));
  process.exit(1);
}
let bytes = 0;
(function walk(d) {
  for (const n of fs.readdirSync(d)) {
    const p = path.join(d, n);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p); else bytes += st.size;
  }
})(WWW);
console.log("[prepare] www 就绪：" + (bytes / 1048576).toFixed(2) + " MB, stamp=" + STAMP);
