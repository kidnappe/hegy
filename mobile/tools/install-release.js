#!/usr/bin/env node
/* =========================================================
   install-release.js —— 把正式包刷到真机（覆盖安装，数据保留）
   ---------------------------------------------------------
   为什么单独一个脚本：build-release.js 会把产物改名成「何解-<版本>.apk」，
   npm script 里没法拼出这个名字（cmd.exe 不会做变量替换），所以统一由这里找文件。
   用法：npm run install:release [-- -s <serial>]
   ========================================================= */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const RELEASE_DIR = path.join(__dirname, "..", "android", "app", "build", "outputs", "apk", "release");

function findAdb() {
  const cands = [
    process.env.ADB,
    "adb",
    "E:/code/code tools/android-sdk/platform-tools/adb.exe",
    path.join(process.env.LOCALAPPDATA || "", "Android", "Sdk", "platform-tools", "adb.exe"),
  ].filter(Boolean);
  for (const c of cands) {
    const r = spawnSync(c, ["version"], { encoding: "utf8" });
    if (!r.error && r.status === 0) return c;
  }
  return null;
}

const ver = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")).version;
const apk = path.join(RELEASE_DIR, "何解-" + ver + ".apk");
if (!fs.existsSync(apk)) {
  console.error("[install-release] 找不到 " + apk + "，先跑 npm run build:release");
  process.exit(1);
}

const adb = findAdb();
if (!adb) {
  console.error("[install-release] 找不到 adb（设 ADB 环境变量，或装 platform-tools）");
  process.exit(1);
}

const rest = process.argv.slice(2);
const args = rest.concat(["install", "-r", apk]);   // adb <全局参数> install -r <apk>
console.log("[install-release] " + adb + " " + args.join(" "));
const r = spawnSync(adb, args, { stdio: "inherit" });
process.exit(r.status || 0);
