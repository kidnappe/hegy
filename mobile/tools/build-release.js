#!/usr/bin/env node
/* =========================================================
   release 构建入口（build-release.js）
   ---------------------------------------------------------
   为什么不直接在 npm script 里写 `gradlew.bat assembleRelease`：
   npm 在 Windows 上走 cmd.exe，**没有 JAVA_HOME**，Gradle 会报
   "Cannot find a Java installation ... languageVersion=21"。而手动跑
   gradlew 时我们是在 bash 里 export 过 JAVA_HOME 的，所以一直看不出问题。

   用法：node tools/build-release.js [--debuggable]
        --debuggable  出「正式签名但可调试」的包，只用于把旧数据搬回来
   ========================================================= */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const ANDROID = path.join(__dirname, "..", "android");
const debugabble = process.argv.includes("--debuggable");

// 候选 JDK：环境变量优先，其次本机已知路径
const candidates = [
  process.env.JAVA_HOME,
  "E:/code/code tools/jdk-21.0.12.1+1",
  "C:/Program Files/Android/Android Studio/jbr",
  "C:/Program Files/Java/jdk-21",
];

function isJdk(dir) {
  if (!dir) return false;
  const java = path.join(dir, "bin", process.platform === "win32" ? "java.exe" : "java");
  return fs.existsSync(java);
}

const javaHome = candidates.find(isJdk);
if (!javaHome) {
  console.error("[build-release] 找不到 JDK。请设置 JAVA_HOME 指向 JDK 21（本机在 E:\\code\\code tools\\jdk-21.0.12.1+1）");
  process.exit(1);
}
console.log("[build-release] JAVA_HOME = " + javaHome);

const args = ["assembleRelease"];
if (debugabble) args.push("-PhejieDebuggable");

const r = spawnSync(process.platform === "win32" ? "gradlew.bat" : "./gradlew", args, {
  cwd: ANDROID,
  stdio: "inherit",
  env: Object.assign({}, process.env, { JAVA_HOME: javaHome }),
  shell: process.platform === "win32",
});

if (r.status !== 0) {
  console.error("[build-release] 构建失败（exit " + r.status + "）");
  process.exit(r.status || 1);
}
const apk = path.join(ANDROID, "app/build/outputs/apk/release/app-release.apk");
if (!fs.existsSync(apk)) {
  console.error("[build-release] 没找到产物：" + apk);
  process.exit(1);
}

/* 产物改名：app-release.apk → 何解-<versionName>.apk（同目录）。
   versionName 与 gradle 同源（mobile/package.json），所以文件名一定跟包里一致。
   --debuggable 的过渡包另起名，避免盖掉正式包。 */
const ver = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8")).version;
const named = path.join(path.dirname(apk), (debugabble ? "何解-" + ver + "-可调试.apk" : "何解-" + ver + ".apk"));
try { if (fs.existsSync(named)) fs.unlinkSync(named); } catch (e) {}
fs.renameSync(apk, named);
console.log("[build-release] " + named + "  " + (fs.statSync(named).size / 1048576).toFixed(2) + " MB" + (debugabble ? "（可调试，仅迁移用）" : ""));

