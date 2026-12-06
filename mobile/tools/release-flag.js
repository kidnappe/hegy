#!/usr/bin/env node
/* =========================================================
   release 包的 WebView 调试开关（release-flag.js）
   ---------------------------------------------------------
   capacitor.config.json 里 android.webContentsDebuggingEnabled 是写死的 true，
   cap copy 会原样复制进 assets —— release 包里也开着，插根 USB 就能 chrome://inspect
   连上 WebView 看到 API Key。正式包必须在 cap copy 之后、gradle 之前把它关掉。

   用法：node tools/release-flag.js        # 关（release 构建）
         node tools/release-flag.js --on   # 开（切回调试时手动跑一次）
   ========================================================= */
const fs = require("fs");
const path = require("path");

const target = path.join(__dirname, "..", "android/app/src/main/assets/capacitor.config.json");
const on = process.argv.includes("--on");

if (!fs.existsSync(target)) {
  console.error("[release-flag] 找不到 " + target + "，先跑 npx cap copy android");
  process.exit(1);
}

const cfg = JSON.parse(fs.readFileSync(target, "utf8"));
cfg.android = cfg.android || {};
cfg.android.webContentsDebuggingEnabled = on;
fs.writeFileSync(target, JSON.stringify(cfg, null, 2) + "\n", "utf8");
console.log("[release-flag] webContentsDebuggingEnabled = " + on);
