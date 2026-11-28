#!/usr/bin/env node
/* web/tools/prepare.js — 组装在线版静态站：web/dist
 *
 * 源：solver/（界面与渲染，原样） + mobile/src/（localapi 与 store 契约，原样）
 *     + web/src/（在线专用：boot / http / cfg / IndexedDB）
 * 产物：web/dist/index.html + 全部静态资源，可直接作为 Qoder Sites 的 webDirectory。
 *
 * 为什么复用 mobile：手机端已经把 serve.js 的 /api/* 抽成「可替换插座」
 * （boot.js 接管 fetch/EventSource → localapi.js）。在线版只换插座另一头，
 * solver.js / ui.js / geometry.js 一行不用改。
 *
 * dist 是生成物，不要手改；改 solver/ 或 web/src/ 后重跑本脚本。
 */
const fs = require("fs");
const path = require("path");

const WEB = path.join(__dirname, "..");
const ROOT = path.join(WEB, "..");
const SOLVER = path.join(ROOT, "solver");
const MOBILE = path.join(ROOT, "mobile");
const SRC = path.join(WEB, "src");
const DIST = path.join(WEB, "dist");
const STAMP = String(Date.now());

// solver/ 白名单：config.json / mock.js / shot_*.js / *.md / serve.js 一律不进
// settings.js：新版设置页（solver 内共享，桌面宽屏与在线版都用；手机端 www 同样带上）
const FILES = [
  "index.html", "ui.css", "ui.js", "solver.js", "geometry.js", "shim.js",
  "skins.css", "skins.js", "about.js", "settings.js",
  "mobile.css", "layers.js", "mobile-ui.js", "mobile-sheet.js", "pages.js",
  "prompt.txt", "chat-prompt.txt", "example_main.js",
];
const DIRS = ["vendor", "vendor3d", "assets", "fonts"];

// 在线专用脚本：按顺序注入到 ui.js 之前
const ONLINE_JS = [
  "core.js",            // 契约：提示词 / payload / 校验 / 错误分类（来自 solver/，不改）
  "cfg-online.js",      // HXCfg：模型配置存 localStorage（访客自行填写）
  "store.js",           // 契约：记录打包 / index.json（来自 mobile/src/bridge，不改）
  "store-idb.js",       // HXStoreAdapter：IndexedDB 实现（覆盖 store.js 自带的 Capacitor 适配器）
  "http-online.js",     // HXHttp：用访客自己的 Key 直连服务商
  "localapi.js",        // 契约原样：任务 / 进度 / 校验 / 归一化
  "boot-online.js",     // 接管 fetch / EventSource
];

// 必须排在 solver.js 之后（欢迎页按钮与演示弹窗都依赖已渲染的界面）
const TAIL_JS = ["demo-online.js"];

const MANIFEST = path.join(DIST, ".manifest.json");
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
  try { old = JSON.parse(fs.readFileSync(MANIFEST, "utf8")) || []; } catch { old = []; }
  let n = 0;
  for (const rel of old) {
    if (written.has(rel)) continue;
    const p = path.join(DIST, rel);
    try { if (fs.existsSync(p)) { fs.unlinkSync(p); n++; } } catch {}
  }
  fs.writeFileSync(MANIFEST, JSON.stringify(Array.from(written).sort(), null, 0), "utf8");
  return n;
}

// ---------- 1. solver 本体 ----------
fs.mkdirSync(DIST, { recursive: true });
for (const f of FILES) {
  const s = path.join(SOLVER, f);
  if (!fs.existsSync(s)) throw new Error("缺少 solver/" + f);
  fs.copyFileSync(s, path.join(DIST, f));
  note(f);
}
for (const d of DIRS) {
  const s = path.join(SOLVER, d);
  if (!fs.existsSync(s)) throw new Error("缺少 solver/" + d + "/");
  cp(s, path.join(DIST, d), d);
}

// ---------- 2. 契约代码：core.js（浏览器里拼提示词）/ localapi / store ----------
const CONTRACT = [
  [path.join(SOLVER, "core.js"), "core.js"],
  [path.join(MOBILE, "src", "localapi.js"), "localapi.js"],
  [path.join(MOBILE, "src", "bridge", "store.js"), "store.js"],
];
for (const [s, rel] of CONTRACT) {
  if (!fs.existsSync(s)) throw new Error("缺少契约文件：" + s);
  fs.copyFileSync(s, path.join(DIST, rel));
  note(rel);
}

// ---------- 3. 在线专用代码 ----------
for (const f of ONLINE_JS) {
  const s = path.join(SRC, f);
  if (fs.existsSync(s)) {
    fs.copyFileSync(s, path.join(DIST, f));
  } else if (!fs.existsSync(path.join(DIST, f))) {
    // localapi.js 来自 mobile/src，已在契约区拷过；这里只按顺序注入
    throw new Error("缺少 web/src/" + f);
  }
  note(f);
}
fs.copyFileSync(path.join(SRC, "online.css"), path.join(DIST, "online.css"));
note("online.css");
// 演示示例数据（make-demo.py 生成，存 solver/ 与手机端共用）：点开「查看演示示例」时才拉取
fs.copyFileSync(path.join(SOLVER, "demo-examples.json"), path.join(DIST, "demo-examples.json"));
note("demo-examples.json");
for (const f of TAIL_JS) {
  fs.copyFileSync(path.join(SRC, f), path.join(DIST, f));
  note(f);
}

// ---------- 4. index.html：只加样式与脚本两处 ----------
const idxPath = path.join(DIST, "index.html");
let html = fs.readFileSync(idxPath, "utf8");

const CSS_ANCHOR = /(<link rel="stylesheet" href="skins\.css[^"]*"\s*\/>)/;
if (!CSS_ANCHOR.test(html)) throw new Error("index.html 里找不到 skins.css 引用");
html = html.replace(CSS_ANCHOR, '$1\n<link rel="stylesheet" href="online.css?v=' + STAMP + '" />');

const JS_ANCHOR = '<script src="ui.js';
if (html.indexOf(JS_ANCHOR) < 0) throw new Error("index.html 里找不到 ui.js 引用");
const pre = ONLINE_JS
  .map((f) => '<script src="' + f + "?v=" + STAMP + '"></script>')
  .join("\n");
html = html.replace(JS_ANCHOR, pre + "\n" + JS_ANCHOR);

// 演示示例按钮要排在 solver.js 之后：它要改欢迎页按钮并创建弹窗
const SOLVER_TAG = /<script src="solver\.js[^"]*"><\/script>\n?/;
if (!SOLVER_TAG.test(html)) throw new Error("index.html 里找不到 solver.js 引用");
html = html.replace(SOLVER_TAG, (m) =>
  m + TAIL_JS.map((f) => '<script src="' + f + "?v=" + STAMP + '"></script>\n').join("")
);

// 在线版标记：localapi / about 用它切换文案；版本号给「设置 → 关于」显示
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
html = html.replace("<head>", '<head>\n<script>window.HX_ONLINE=true;window.HEGY_STAMP=' + JSON.stringify(STAMP) + ';window.HEGY_ONLINE_VERSION=' + JSON.stringify(PKG.version || "") + ';</script>');
// 窄屏浮层按构建戳加载，避免手机 WebView 继续用旧脚本
html = html.replace(/(<link rel="stylesheet" href="mobile\.css)\?v=[^"]*(")/, '$1?v=' + STAMP + '$2');

fs.writeFileSync(idxPath, html, "utf8");
note("index.html");

// ---------- 5. 清掉上一轮遗留 ----------
const stale = cleanStale();
if (stale) console.log("[prepare] 清掉 " + stale + " 个过期文件");

// ---------- 6. 自检：引用的每个本地文件都必须真实存在 ----------
const must = ["index.html", "ui.css", "online.css", "core.js", "localapi.js", "store.js", "store-idb.js", "http-online.js", "cfg-online.js", "boot-online.js", "demo-online.js", "settings.js", "demo-examples.json", "prompt.txt", "chat-prompt.txt", "mobile.css", "layers.js", "mobile-ui.js", "mobile-sheet.js", "pages.js"];
const missing = must.filter((f) => !fs.existsSync(path.join(DIST, f)));
if (missing.length) {
  console.error("[prepare] 缺文件：" + missing.join(", "));
  process.exit(1);
}
const refs = Array.from(html.matchAll(/(?:src|href)="([^":]+?)(?:\?[^"]*)?"/g))
  .map((m) => m[1])
  .filter((r) => r.charAt(0) !== "#");
const broken = refs.filter((r) => !/^https?:/.test(r) && !fs.existsSync(path.join(DIST, r)));
if (broken.length) {
  console.error("[prepare] index.html 引用了不存在的文件：" + broken.join(", "));
  process.exit(1);
}
let bytes = 0;
(function walk(d) {
  for (const n of fs.readdirSync(d)) {
    const p = path.join(d, n);
    const st = fs.statSync(p);
    if (st.isDirectory()) walk(p); else bytes += st.size;
  }
})(DIST);
console.log("[prepare] dist 就绪：" + (bytes / 1048576).toFixed(2) + " MB, stamp=" + STAMP);