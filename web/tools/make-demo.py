#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""web/tools/make-demo.py — 从本机记录里挑 9 条生成在线版演示示例

用法：python web/tools/make-demo.py [记录目录]
默认读取 C:/Users/20372/Documents/Hegy/records，输出 solver/demo-examples.json
（在线版与手机 App 共用同一份数据：在线按需拉取，App 随包内置）。

筛选口径：
  - 有题干、有答案或解析、有 2D 脚本或 3D 场景；
  - 排除 mock 记录与题干被截断的记录；
  - 按题干去重；
  - 优先用 CURATED_IDS 里的精选题（7 道复杂 3D + 2 道复杂 2D），
    缺号时按复杂度评分补齐，保持总数为 9、2D 不超过 2 道；
  - 记录里的追问和多版本微调记录原样保留，演示时可以展开查看。

图片处理：记录里的原题图是完整 data URL，动辄几 MB。这里统一缩到最长边
1280px 的 JPEG（质量 82），缩略图优先用记录自带的 thumb，避免演示包过大。
输出前会检查 apiKey / sk- 等敏感串，命中直接退出。
"""
import base64
import io
import json
import os
import re
import sys

from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, "solver", "demo-examples.json")
RECORDS = sys.argv[1] if len(sys.argv) > 1 else r"C:/Users/20372/Documents/Hegy/records"
COUNT = 9
MAX_EDGE = 1280
JPEG_Q = 82
MAX_2D = 2

# 精选题：7 道立体 3D + 2 道平面 2D，均取小问多、步骤多、图形元素密的题
CURATED_IDS = [
    "r1792592049158_359",  # 四棱柱 · 面面垂直 / 异面直线 / 二面角（3 小问）
    "r1792399255048_853",  # 三棱锥 · 动点距离与角度（4 小问多选，含追问与微调记录）
    "r1792416369841_417",  # 正方体 · AM=λAB₁ / 线面平行 / 线面角（3 小问，17 分）
    "r1792434056567_286",  # 正方体 · 动点 λ 与二面角（3 小问）
    "r1792493373790_257",  # 正方体 · 四点共面 / 三点共线 / 三线共点（3 小问）
    "r1792469101402_581",  # 三棱柱 · 线面垂直 / 侧面积（2 小问）
    "r1792940590448_550",  # 平面四边形翻折 · 线线垂直 / 距离（2 小问）
    "r1792602442723_376",  # 平面几何 · 问题提出（3 小问，14 分）
    "r1792597062794_999",  # 等边三角形动点 · 角不变（3 小问，12 分）
]


def complexity(rec):
    r3 = rec.get("render3d") or {}
    pts = len(r3.get("points") or [])
    segs = len(r3.get("segments") or [])
    planes = len(r3.get("planes") or [])
    steps = len(r3.get("steps") or [])
    subs = len(rec.get("subQuestions") or [])
    labels = len(r3.get("labels") or []) + len(r3.get("arrows") or [])
    return pts + segs + planes * 2 + steps * 3 + subs * 5 + labels


def question_sig(q):
    """题干指纹：去掉 LaTeX 与标点后取前 90 字，用于识别同一道题的多个版本。"""
    return re.sub(r"[^0-9A-Za-z\u4e00-\u9fff]", "", q or "")[:90]

SECRET_RE = re.compile(r"(api[_-]?key|authorization|bearer\s+[a-z0-9._-]{8,}|sk-[a-z0-9]{16,})", re.I)


def read_record(path):
    with open(path, "r", encoding="utf-8") as f:
        raw = f.read()
    nl = raw.index("\n")
    meta = json.loads(raw[:nl])
    body = json.loads(raw[nl + 1:])
    rec = dict(body)
    for k in ("id", "ts", "question", "grade", "model", "usage", "elapsedMs", "cost", "refined"):
        if rec.get(k) in (None, "") and meta.get(k) not in (None, ""):
            rec[k] = meta[k]
    rec["id"] = meta.get("id") or rec.get("id")
    rec["ts"] = meta.get("ts") or rec.get("ts")
    rec.setdefault("question", "")
    rec.setdefault("images", [])
    rec.setdefault("answer", "")
    rec.setdefault("analysis", "")
    rec.setdefault("grade", "")
    rec.setdefault("model", "")
    return rec, meta


def downscale(src):
    if not isinstance(src, str) or not src.startswith("data:image/"):
        return src
    head, data = src.split(",", 1)
    try:
        blob = base64.b64decode(data)
        im = Image.open(io.BytesIO(blob))
    except Exception:
        return src
    if max(im.size) <= MAX_EDGE and len(blob) <= 220 * 1024:
        return src
    im = im.convert("RGB")
    im.thumbnail((MAX_EDGE, MAX_EDGE), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=JPEG_Q, optimize=True)
    out = base64.b64encode(buf.getvalue()).decode("ascii")
    return "data:image/jpeg;base64," + out


def thumb_of(rec, meta):
    t = meta.get("thumb") or ""
    if isinstance(t, str) and t.startswith("data:image/") and len(t) <= 24 * 1024:
        return t
    if rec.get("images"):
        small = downscale_size(rec["images"][0], 128)
        if small:
            return small
    return ""


def downscale_size(src, edge):
    if not isinstance(src, str) or not src.startswith("data:image/"):
        return ""
    try:
        head, data = src.split(",", 1)
        im = Image.open(io.BytesIO(base64.b64decode(data))).convert("RGB")
        im.thumbnail((edge, edge), Image.LANCZOS)
        buf = io.BytesIO()
        im.save(buf, "JPEG", quality=80, optimize=True)
        return "data:image/jpeg;base64," + base64.b64encode(buf.getvalue()).decode("ascii")
    except Exception:
        return ""


def is_complete_question(q):
    q = (q or "").strip()
    if len(q) < 12:
        return False
    tail = q[-1]
    if tail in "，,、：:":
        return False
    # 明显的截断：题干停在「求 / 的 / 且 / 与」这类连接词上
    if re.search(r"(求|的|且|与|和|则|是)$", q):
        return False
    return True


def main():
    files = [f for f in os.listdir(RECORDS) if f.endswith(".json")]
    pools = {"2d": [], "3d": []}
    by_id = {}
    seen = set()
    for f in files:
        try:
            rec, meta = read_record(os.path.join(RECORDS, f))
        except Exception:
            continue
        # 图片题的题干在 questionText 里（question 只存文字输入框内容）
        q = (rec.get("question") or rec.get("questionText") or "").strip()
        if not is_complete_question(q):
            continue
        if str(rec.get("model") or "").lower() == "mock":
            continue
        if re.search(r"mock", (rec.get("answer") or "") + (rec.get("analysis") or ""), re.I):
            continue
        if not (rec.get("answer") or rec.get("analysis")):
            continue
        if "被截断" in q:
            continue
        kind = "3d" if rec.get("render3d") else ("2d" if rec.get("renderCode") else None)
        if not kind:
            continue
        item = (f, rec, meta)
        by_id[rec.get("id")] = (kind, item)
        key = question_sig(q)
        if key in seen:
            continue
        seen.add(key)
        pools[kind].append(item)

    picked = []
    picked_ids = set()
    for rid in CURATED_IDS:
        hit = by_id.get(rid)
        if not hit or rid in picked_ids:
            continue
        kind, item = hit
        if kind == "2d" and sum(1 for x in picked if x[0] == "2d") >= MAX_2D:
            continue
        picked.append((kind, item))
        picked_ids.add(rid)

    def score(item):
        return (complexity(item[1]), item[1].get("ts") or 0)

    rest_pool = sorted(pools["3d"], key=score, reverse=True) + sorted(pools["2d"], key=score, reverse=True)
    for item in rest_pool:
        if len(picked) >= COUNT:
            break
        if item[1].get("id") in picked_ids:
            continue
        kind = "3d" if item[1].get("render3d") else "2d"
        if kind == "2d" and sum(1 for x in picked if x[0] == "2d") >= MAX_2D:
            continue
        if question_sig(item[1].get("questionText") or item[1].get("question")) in {question_sig(x[1][1].get("questionText") or x[1][1].get("question")) for x in picked}:
            continue
        picked.append((kind, item))
        picked_ids.add(item[1].get("id"))

    out = []
    for kind, (f, rec, meta) in picked:
        images = [downscale(s) for s in (rec.get("images") or [])]
        rec["images"] = images
        rec["imgCount"] = len(images)
        rec["thumb"] = thumb_of(rec, meta)
        # 保留追问与微调版本，演示里能直接看到「追问」卡片和「微调记录」抽屉
        chat = rec.get("chat")
        if isinstance(chat, list) and chat:
            rec["chat"] = [{"role": m.get("role"), "content": m.get("content") or ""}
                           for m in chat if isinstance(m, dict) and m.get("role") in ("user", "assistant")][-12:]
        else:
            rec.pop("chat", None)
        vers = rec.get("versions")
        if isinstance(vers, list) and len(vers) >= 2:
            # 版本只留内容与说明；演示里不暴露记录时间
            rec["versions"] = [dict(v) for v in vers if isinstance(v, dict)]
            for v in rec["versions"]:
                v.pop("ts", None)
            if not rec.get("currentVid"):
                rec["currentVid"] = rec["versions"][-1].get("vid")
        else:
            rec.pop("versions", None)
            rec.pop("currentVid", None)
        rec["demo"] = True
        out.append(rec)

    # 固定顺序：按记录时间从新到旧，列表看起来更像真实历史
    out.sort(key=lambda r: r.get("ts") or 0, reverse=True)

    blob = json.dumps(out, ensure_ascii=False, separators=(",", ":"))
    m = SECRET_RE.search(blob)
    if m:
        print("[make-demo] 发现疑似敏感字段，已停止：" + m.group(0)[:20])
        sys.exit(1)

    with open(OUT, "w", encoding="utf-8") as fh:
        fh.write(blob)
    size = len(blob.encode("utf-8"))
    print("[make-demo] %d 条 -> %s (%.2f MB)" % (len(out), OUT, size / 1048576))
    for r in out:
        print("  -", r["id"], "|", ("3D" if r.get("render3d") else "2D"), "|",
              (r.get("question") or r.get("questionText") or "")[:34].replace("\n", " "))


if __name__ == "__main__":
    main()