// 基础自检：不启动服务、不访问模型，确认这个副本可以开发 / 可以公开。
// 用法: node tools/verify.js  或  npm test
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
let fail = 0;
let warn = 0;
const ok = (m) => console.log("  ok   " + m);
const bad = (m) => { console.log("  FAIL " + m); fail++; };
const wrn = (m) => { console.log("  warn " + m); warn++; };
const rel = (p) => path.relative(ROOT, p).replace(/\\/g, "/");
const exists = (p) => fs.existsSync(path.join(ROOT, p));
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

console.log("== 1. Node 环境 ==");
const major = Number(process.versions.node.split(".")[0]);
if (major >= 18) ok("Node " + process.versions.node);
else bad("Node 版本过低（需 18+）：" + process.versions.node);

console.log("\n== 2. 关键文件 ==");
const need = [
  "package.json",
  "README.md",
  "CONTRIBUTING.md",
  "SECURITY.md",
  "CODE_OF_CONDUCT.md",
  "docs/DEVELOPMENT.md",
  "docs/RELEASING.md",
  "docs/screenshots/2d-solve.png",
  "solver/index.html",
  "solver/ui.js",
  "solver/ui.css",
  "solver/solver.js",
  "solver/serve.js",
  "solver/geometry.js",
  "solver/shim.js",
  "solver/prompt.txt",
  "solver/chat-prompt.txt",
  "solver/prompt-rules.md",
  "solver/mock.js",
  "solver/config.example.json",
  "solver/example_main.js",
  "solver/vendor/jsxgraph.js",
  "solver/vendor/jsxgraph.css",
  "solver/vendor/icons.js",
  "solver/vendor/katex/katex.min.js",
  "solver/vendor/katex/katex.min.css",
  "solver/vendor3d/three.min.js",
  "solver/vendor3d/OrbitControls.js",
  "solver/vendor3d/render3d.js",
  "desktop/main.js",
  "desktop/package.json",
  "desktop/package-lock.json",
  "desktop/build/icon.ico",
  "tools/README.md",
  ".gitignore"
];
need.forEach((f) => (exists(f) ? ok(f) : bad("缺文件 " + f)));
[
  "solver/core.js",
  "solver/skins.css",
  "solver/skins.js",
  "mobile/package.json"
].forEach((f) => {
  if (exists(f)) ok("可选（未纳入公开集）" + f);
});

console.log("\n== 3. KaTeX 字体（导出 HTML 内联用） ==");
const fontsDir = path.join(ROOT, "solver/vendor/katex/fonts");
const woff2 = fs.existsSync(fontsDir) ? fs.readdirSync(fontsDir).filter((f) => f.endsWith(".woff2")).length : 0;
if (woff2 >= 18) ok(woff2 + " 个 woff2");
else bad("woff2 只有 " + woff2 + " 个，导出公式会缺字");

console.log("\n== 4. JS 语法检查 ==");
const targets = [];
for (const f of fs.readdirSync(path.join(ROOT, "solver"))) {
  if (f.endsWith(".js")) targets.push("solver/" + f);
}
targets.push("desktop/main.js");
if (exists("mobile/tools/prepare.js")) targets.push("mobile/tools/prepare.js");
const mobileSrc = path.join(ROOT, "mobile/src");
if (fs.existsSync(mobileSrc)) {
  for (const f of fs.readdirSync(mobileSrc)) {
    if (f.endsWith(".js")) targets.push("mobile/src/" + f);
  }
}
for (const d of ["mobile/src/bridge", "mobile/src/overlay"]) {
  const p = path.join(ROOT, d);
  if (!fs.existsSync(p)) continue;
  for (const f of fs.readdirSync(p)) if (f.endsWith(".js")) targets.push(d + "/" + f);
}
targets.forEach((f) => {
  const p = path.join(ROOT, f);
  if (!fs.existsSync(p)) return bad("缺 " + f);
  try {
    execFileSync(process.execPath, ["--check", p], { stdio: "pipe" });
    ok(f);
  } catch (e) {
    const msg = String(e.stderr || e.message).split("\n").filter(Boolean).slice(0, 3).join(" ");
    bad(f + " 语法错误 → " + msg);
  }
});

console.log("\n== 5. 关键契约 ==");
function has(file, needle, label) {
  if (!exists(file)) return bad("缺 " + file);
  if (read(file).includes(needle)) ok(label);
  else bad(label + "（" + file + " 里找不到 " + JSON.stringify(needle) + "）");
}
has("solver/index.html", "ui.css", "index.html 引用 ui.css");
has("solver/index.html", "solver.js", "index.html 引用 solver.js");
has("solver/index.html", "shim.js", "index.html 引用 shim.js");
if (exists("solver/core.js")) has("solver/serve.js", "core.js", "serve.js 使用共享 core.js");
has("solver/shim.js", "GGBBoard", "shim.js 保留 GGBBoard 契约");
has("solver/shim.js", "GGBMath", "shim.js 保留 GGBMath 契约");
has("solver/shim.js", "HexMath", "shim.js 接到 HexMath");
has("solver/solver.js", "function exportCss", "solver.js 含导出模板 exportCss()");
has("solver/solver.js", "HJ_REC", "导出 HTML 内嵌 HJ_REC");
if (exists("mobile/src/localapi.js")) {
  has("mobile/src/localapi.js", "/api/solve", "localapi.js 实现 /api/solve");
  has("mobile/src/localapi.js", "/api/store/index", "localapi.js 实现 /api/store/index");
}

try {
  const pkg = JSON.parse(read("package.json"));
  if (pkg.scripts && pkg.scripts.test) ok("package.json 有 test 脚本");
  else bad("package.json 缺少 scripts.test");
  if (pkg.private === true) ok("package.json 标记 private（防误发布）");
  else wrn("package.json 没有 private: true");
  if (pkg.license === "UNLICENSED") wrn("许可证尚未选择（package.json: UNLICENSED）");
} catch (e) {
  bad("package.json 解析失败：" + e.message);
}

console.log("\n== 6. 本地配置 / 生成物（不应提交） ==");
[
  ["solver/config.json", "本地模型配置（含 Key）"],
  [".env", "本地环境变量"],
  ["mobile/www", "Android 生成的 www/"],
  ["desktop/dist", "桌面打包产物"],
  ["desktop/node_modules", "Electron 依赖"],
  ["mobile/node_modules", "Android / Capacitor 依赖"]
].forEach(([p, label]) => {
  if (!exists(p)) return;
  if (p === "solver/config.json" || p === ".env") wrn("存在 " + label + "：" + p + "（已被 .gitignore，勿提交）");
  else wrn("存在 " + label + "：" + p + "（已被 .gitignore，勿提交）");
});

const ignored = read(".gitignore");
["solver/config.json", "node_modules/", "desktop/dist/", "mobile/www/", "video-intro/"].forEach((p) => {
  if (ignored.includes(p)) ok(".gitignore 覆盖 " + p);
  else bad(".gitignore 未覆盖 " + p);
});

console.log("\n== 7. 旧文件 / 迁移残留 ==");
[
  "solver/vendor/txzmath.js",
  "solver/example_16391.js",
  "dynagraph-db"
].forEach((p) => {
  if (exists(p)) wrn("发现旧文件 / 目录：" + p + "（确认是否应删除）");
  else ok("没有 " + p);
});

console.log("\n== 8. 解析批注契约 ==");
if (!exists("solver/core.js")) {
  wrn("没有 solver/core.js（公开集不含服务端），跳过批注归一化检查");
} else {
  const ck = (label, cond, detail) => (cond ? ok(label) : bad(label + (detail ? "（" + detail + "）" : "")));
  try {
    const create = require(path.join(ROOT, "solver/core.js"));
    const core = create({});
    const res = core.normalizeResult({
      answer: "x",
      analysis: "",
      renderCode: "const board = GGBBoard.init(1);",
      analysisTitle: "线线垂直",
      analysisBlocks: [
        { type: "paragraph", runs: [{ text: "a", style: "blue" }, { text: "b", style: "oops" }] },
        { type: "mistake", wrong: "错解", correct: "正解" },
        {
          type: "derivation", title: "推导",
          lines: [{ id: "l1", tex: "a" }, { id: "l2", tex: "b" }],
          callouts: [
            { type: "brace", from: "l2", to: "l1", label: "代入" },
            { type: "arrow", to: "nope", label: "坏引用" },
            { type: "flow", from: "l1", label: "标签应被丢掉" },
            { type: "flow", from: "nope" }
          ]
        },
        { type: "keyNote", text: "口诀" },
        { type: "evil", text: "不该出现" }
      ]
    });
    const b = res.analysisBlocks || [];
    ck("白名单：4 个合法块保留、未知块丢弃", b.length === 4, "实际 " + b.length);
    ck("非法行内样式降级为 plain", b[0] && b[0].runs[1] && b[0].runs[1].style === "plain");
    ck("大括号引用自动按行序归一", b[2] && b[2].callouts.length === 2 &&
      b[2].callouts[0].from === "l1" && b[2].callouts[0].to === "l2");
    ck("引用不存在 id 的批注被丢弃", b[2] && b[2].callouts.length === 2);
    ck("flow 只保留 from 且不要求 label", b[2] && b[2].callouts[1] &&
      b[2].callouts[1].type === "flow" && b[2].callouts[1].from === "l1" &&
      b[2].callouts[1].label === undefined);
    ck("keyNote 缺省标题补「关键方法」", b[3] && b[3].title === "关键方法");
    ck("analysis 为空时从 blocks 反推纯文本", /错解：错解/.test(res.analysis) &&
      /正解：正解/.test(res.analysis) && /关键方法：口诀/.test(res.analysis), JSON.stringify(res.analysis).slice(0, 80));

    const alias = core.normalizeResult({
      answer: "x", analysis: "", renderCode: "const board = GGBBoard.init(1);",
      analysisBlocks: [{
        type: "derivation",
        lines: [{ id: "a", tex: "x" }, { id: "b", tex: "y" }],
        callouts: [{ refId: "b", label: "别名一" }, { target: "a", label: "别名二" }]
      }]
    });
    const ac = (alias.analysisBlocks || [])[0] || {};
    ck("callout 别名 refId/target 自动转箭头", ac.callouts && ac.callouts.length === 2 &&
      ac.callouts[0].type === "arrow" && ac.callouts[0].to === "b" && ac.callouts[1].to === "a");

    const grp = core.normalizeResult({
      answer: "x", analysis: "", renderCode: "const board = GGBBoard.init(1);",
      analysisBlocks: [{
        type: "derivation",
        lines: [{ id: "a", tex: "x" }, { id: "b", tex: "y" }, { id: "c", tex: "z" }],
        callouts: [
          { type: "group", from: "c", to: "a", label: "标签应被丢掉" },
          { type: "group", from: "b", to: "b" },
          { type: "group", from: "a", to: "nope" }
        ]
      }]
    });
    const gc = (grp.analysisBlocks || [])[0] || {};
    ck("group 归一为 from/to 且不要求 label", gc.callouts && gc.callouts.length === 1 &&
      gc.callouts[0].type === "group" && gc.callouts[0].from === "a" && gc.callouts[0].to === "c" &&
      gc.callouts[0].label === undefined);
    ck("group 同一行或坏引用被丢弃", gc.callouts && gc.callouts.length === 1);

    const xb = core.normalizeResult({
      answer: "x", analysis: "", renderCode: "const board = GGBBoard.init(1);",
      analysisBlocks: [
        { type: "derivation", lines: [{ id: "a", tex: "x" }, { id: "b", tex: "y" }], callouts: [] },
        { type: "derivation", lines: [{ id: "b", tex: "dup" }, { id: "c", tex: "z" }], callouts: [
          { type: "brace", from: "a", to: "c", label: "跨框" },
          { type: "flow", from: "b" },
          { type: "arrow", to: "nope", label: "坏引用" }
        ] }
      ]
    });
    const xb2 = xb.analysisBlocks || [];
    ck("行 id 在小问内全局唯一（重名自动改名）", xb2.length === 2 &&
      xb2[1].lines[0].id !== "b" && xb2[1].lines[1].id === "c");
    ck("callout 可跨推导框引用", xb2[1].callouts.length === 2 &&
      xb2[1].callouts[0].type === "brace" && xb2[1].callouts[0].from === "a" && xb2[1].callouts[0].to === "c" &&
      xb2[1].callouts[1].type === "flow" && xb2[1].callouts[1].from === "b");

    // 标准体模板：坐标由程序算，模型不必给 points
    const sd = core.expandSolids({ solids: [{ type: "triangularPrism", base: ["A", "B", "C"], edges: { AB: 2, AC: 2, BC: 2 }, height: 1 }] });
    ck("solids 展开出 6 个顶点与棱", sd.points.length === 6 && sd.segments.length === 9);
    ck("正三棱柱自检零违规（侧棱⊥底面）", core.checkGeometry(sd).length === 0);
    const sdc = core.expandSolids({
      points: [{ id: "A", coords: [9, 9, 9], label: "A" }],
      solids: [{ type: "cube", edge: 2, height: 2 }]
    });
    ck("solids 不覆盖模型显式声明的点", sdc.points.length === 8 &&
      sdc.points.filter(function (p) { return p.id === "A"; })[0].coords[0] === 9);
    ck("validateResult 接受只给 solids 的 3D", core.validateResult({ answer: "x", render3d: { solids: [{ type: "cube", edge: 1 }] } }).ok === true);
    const nz = core.normalizeResult({ answer: "x", render3d: { solids: [{ type: "cube", edge: 2, height: 2 }] } });
    ck("normalizeResult 展开 solids 并带 geometryViolations",
      Array.isArray(nz.geometryViolations) && nz.render3d.points.length === 8);

    // 几何约束校验器
    const geoBad = core.checkGeometry({
      points: [
        { id: "A", coords: [0, 0, 0] }, { id: "B", coords: [2, 0, 0] },
        { id: "C", coords: [0, 2, 0] }, { id: "M", coords: [0.4, 0, 0] }
      ],
      constraints: [
        { type: "perp", a: ["A", "B"], b: ["A", "C"] },
        { type: "midpoint", point: "M", of: ["A", "B"] }
      ]
    });
    ck("校验器报出中点偏离", geoBad.length === 1 && geoBad[0].type === "midpoint");
    const geoOk = core.checkGeometry({
      points: [
        { id: "A", coords: [0, 0, 0] }, { id: "B", coords: [2, 0, 0] },
        { id: "C", coords: [0, 2, 0] }, { id: "M", coords: [1, 0, 0] }
      ],
      constraints: [
        { type: "perp", a: ["A", "B"], b: ["A", "C"] },
        { type: "midpoint", point: "M", of: ["A", "B"] },
        { type: "parallel", a: ["A", "B"], b: ["A", "B"] }
      ]
    });
    ck("关系成立时不报违规", geoOk.length === 0);

    const res2 = core.normalizeResult({
      answer: "x",
      analysis: "",
      renderCode: "const board = GGBBoard.init(1);",
      analysisBlocks: [{
        type: "derivation",
        lines: Array.from({ length: 13 }, (_, i) => ({ id: "a", tex: "x" + i })),
        callouts: [{ type: "arrow", to: "l12", label: "保留" }, { type: "arrow", to: "l13", label: "被截断" }]
      }, { type: "paragraph", runs: [{ text: "dup" }] }]
    });
    const d = (res2.analysisBlocks || [])[0] || {};
    ck("推导框行数截断到 12", d.lines && d.lines.length === 12, "实际 " + (d.lines || []).length);
    ck("截断后越界引用被丢弃", d.callouts && d.callouts.length === 1 && d.callouts[0].to === "l12");
    ck("重复 id 自动改名", d.lines && d.lines[1] && d.lines[1].id === "l2", "实际 " + (d.lines && d.lines[1] && d.lines[1].id));

    const res3 = core.normalizeResult({
      answer: "", analysis: "纯文本解析", renderCode: "const board = GGBBoard.init(1);",
      analysisBlocks: [{ type: "evil" }, "junk", null]
    });
    ck("全非法 blocks 回退 null 且保留 analysis", !res3.analysisBlocks && res3.analysis === "纯文本解析");
  } catch (e) {
    bad("core.js 批注归一化调用失败：" + e.message);
  }
  has("solver/solver.js", "analysisPanelHTML", "solver.js 提供 analysisPanelHTML()");
  has("solver/solver.js", "HJAnno", "solver.js 暴露 HJAnno 调试口");
  has("solver/ui.css", ".ana-anno", "ui.css 含 .ana-anno 批注样式");
  has("solver/ui.css", ".ana-derivation", "ui.css 含推导框样式");
  has("solver/ui.css", ".d-label", "ui.css 含大括号标签行样式");
  has("solver/solver.js", "d-label", "solver.js 把大括号标签渲染成行组上方的独立行");
  has("solver/solver.js", "ana-anno-svg", "solver.js 用面板级 SVG 画标注（支持跨推导框）");
  has("solver/ui.css", ".ana-prose-fold", "ui.css 含正文折叠样式");
  has("solver/core.js", "expandSolids", "core.js 含标准体模板展开");
  has("solver/core.js", "checkGeometry", "core.js 含几何约束校验器");
  has("solver/prompt.txt", "R-ANNO-01", "prompt.txt 含 R-ANNO 规则");
  has("solver/prompt-rules.md", "| R-ANNO-01", "prompt-rules.md 已登记 R-ANNO-01");
  has("solver/prompt-rules.md", "| R-ANNO-04", "prompt-rules.md 已登记 R-ANNO-04");
}

console.log("\n----------------------------------------");
if (fail) {
  console.log("结果：有 " + fail + " 项失败，先修再开发。");
  process.exit(1);
}
console.log("结果：通过" + (warn ? "（" + warn + " 条提醒，均不阻塞）" : "") + "。");
console.log("起服务: node solver/serve.js 8099   与   node solver/mock.js");
console.log("打开:   http://127.0.0.1:8099/solver/index.html");
