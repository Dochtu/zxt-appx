# -*- coding: utf-8 -*-
"""
工具层平移脚本（老工程 → zxt-appx）
====================================

用途：
    把 utils/ api/ store/ 与少量根文件按「编译风险」分级，A 类直接复制，B/C 类只出报告不动手。
    迁移期可反复执行：已存在的文件不会被覆盖，除非显式 --force。

用法：
    python scripts/sync-utils.py              # 分级 + 复制 A 类
    python scripts/sync-utils.py --dry-run    # 只看分级结果，不复制
    python scripts/sync-utils.py --force      # 覆盖新工程已有同名文件

产物：
    ../campus-safety-app-master/deliverables/uni-app-x-工具层平移清单.csv
    （列：文件 / 行数 / 等级 / 风险项 / 依赖的高风险文件 / 处理建议）

分级口径：
    A 可直接平移   纯 JS 逻辑，无 DOM、无 plus、无 CommonJS require、无浏览器专属 API
    B 需人工核对   命中风险令牌但可能可控（canvas 子集、getCurrentPages、条件编译包裹）
    C 需重写       依赖 plus.* / DOM / FileReader / 三方 require，必须换实现

两个必须注意的判定细节（踩过）：
    1. 注释里的字样不算风险：xlsx-lite.js 的注释写着「不用 TextEncoder，App 端不一定有」
    2. 同名的局部变量不算风险：safety-daily-summary.js 里 `let window = weekWindow()` 是局部对象，
       不是全局 window。遮蔽写法会误报，必须先剔除声明行再判断。
"""

import csv
import os
import re
import shutil
import sys

SRC_ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "campus-safety-app-master"))
DST_ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))

SCAN_SETS = [
    ("utils", ["utils"]),
    ("api", ["api"]),
    ("store", ["store"]),
]
# config.js 需要平移；permission.js **不要**平移：
# 蒸汽模式的守卫是 utils/permission-guard.js（由 App.uvue 安装），
# 老 permission.js 是模块顶层直接 addInterceptor 的写法，且路由名 /pages/login、
# /pages/register 都已不存在，复制过来只会成为"看起来有守卫"的死代码（审计 P1-14）。
EXTRA_FILES = ["config.js"]

HARD_TOKENS = [
    ("plus API", re.compile(r"\bplus\.[a-zA-Z]")),
    ("DOM document", re.compile(r"\bdocument\.")),
    ("DOM window", re.compile(r"(?<![\w.])window\.(?!\s*=)[a-zA-Z]")),
    ("new Image", re.compile(r"\bnew\s+Image\s*\(")),
    ("FileReader", re.compile(r"\bFileReader\b")),
    ("URL.createObjectURL", re.compile(r"createObjectURL")),
    ("localStorage", re.compile(r"\blocalStorage\b")),
    ("CommonJS require", re.compile(r"(?<![\w.])require\s*\(")),
    ("eval / new Function", re.compile(r"\beval\s*\(|new\s+Function\s*\(")),
]

SOFT_TOKENS = [
    ("getCurrentPages", re.compile(r"\bgetCurrentPages\b")),
    ("条件编译 H5", re.compile(r"#ifdef\s+H5")),
]

# 中风险：能跑但需要改写法或逐项验证，命中即降为 B
MEDIUM_TOKENS = [
    ("JSON 导入", re.compile(r"import\s+\w+\s+from\s+['\"][^'\"]+\.json['\"]")),
    ("addInterceptor", re.compile(r"\buni\.addInterceptor\b")),
    ("动态 import", re.compile(r"\bimport\s*\(")),
    ("canvas API", re.compile(r"createCanvasContext|canvasToTempFilePath|getImageData")),
]

# 遮蔽声明：同名局部变量不算风险（一个声明会遮蔽整个文件的同名访问）
SHADOW_PATTERNS = {
    "DOM window": re.compile(r"\b(let|const|var)\s+window\b|\(\s*window\s*[,)]"),
    "DOM document": re.compile(r"\b(let|const|var)\s+document\b|\(\s*document\s*[,)]"),
}


def strip_comments(src):
    """去掉注释，避免注释里的字样被当成风险（xlsx-lite.js 的 TextEncoder 就是注释）。"""
    src = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
    src = re.sub(r"(?m)^\s*//.*$", "", src)
    src = re.sub(r"(?m)//[^\n'\"]*$", "", src)
    return src


def rel_imports(src, cur_rel):
    """提取工程内 import（相对路径与 @/ 别名），用于风险传播。

    只抓 './' 会漏掉 '@/utils/xxx' 这类别名引用——safety-form-page.js 依赖 C 类的
    safety-excel-export 就是通过 @/ 引的，漏掉会导致「A 类文件运行时报缺模块」。
    """
    out = []
    for m in re.finditer(r"""from\s+['"]([^'"]+)['"]""", src):
        p = m.group(1)
        if p.startswith("@/"):
            base = os.path.normpath(p[2:])
        elif p.startswith("."):
            base = os.path.normpath(os.path.join(os.path.dirname(cur_rel), p))
        else:
            continue
        out.append(base.replace("\\", "/"))
    return out


def classify(path, rel):
    raw = open(path, "r", encoding="utf-8", errors="ignore").read()
    code = strip_comments(raw)
    hard, medium = [], []
    for name, pat in HARD_TOKENS:
        if not pat.search(code):
            continue
        # 文件内声明了同名局部变量 → 该文件所有同名访问都指向局部，整条跳过
        shadow = SHADOW_PATTERNS.get(name)
        if shadow and shadow.search(code):
            continue
        hard.append(name)
    for name, pat in MEDIUM_TOKENS:
        if pat.search(code):
            medium.append(name)
    soft = [name for name, pat in SOFT_TOKENS if pat.search(code)]
    return raw, hard, medium, soft, rel_imports(code, rel)


def main():
    dry = "--dry-run" in sys.argv
    force = "--force" in sys.argv

    targets = []
    for folder, dirs in SCAN_SETS:
        base = os.path.join(SRC_ROOT, folder)
        for dirpath, _dn, fns in os.walk(base):
            for fn in fns:
                if fn.endswith(".js"):
                    full = os.path.join(dirpath, fn)
                    targets.append((full, os.path.relpath(full, SRC_ROOT).replace("\\", "/")))
    for fn in EXTRA_FILES:
        full = os.path.join(SRC_ROOT, fn)
        if os.path.isfile(full):
            targets.append((full, fn))

    info = {}
    for full, rel in targets:
        raw, hard, medium, soft, deps = classify(full, rel)
        if not hard and not medium:
            grade = "A"
        elif len(hard) >= 2 or "plus API" in hard or "CommonJS require" in hard:
            grade = "C"
        else:
            grade = "B"
        info[rel] = {
            "abs": full,
            "lines": raw.count("\n") + 1,
            "hard": hard,
            "medium": medium,
            "soft": soft,
            "deps": [d + ".js" if not d.endswith(".js") else d for d in deps],
            "grade": grade,
        }

    # 风险传播：依赖任何非 A 文件 → 自身降为 B（运行时缺模块同样跑不起来）
    changed = True
    while changed:
        changed = False
        for rel, meta in info.items():
            if meta["grade"] != "A":
                continue
            for dep in meta["deps"]:
                d = info.get(dep)
                if d and d["grade"] != "A":
                    meta["grade"] = "B"
                    meta["hard"] = meta["hard"] + ["依赖 %s 类：%s" % (d["grade"], dep)]
                    changed = True
                    break
        # 传播后 B 可能再次影响其他文件，循环直到稳定

    rows = []
    copied = skipped = 0
    only_a = "--only-a" in sys.argv
    copy_grades = {"A"} if only_a else {"A", "B"}
    for rel, meta in sorted(info.items(), key=lambda kv: (kv[1]["grade"], kv[0])):
        if meta["hard"]:
            advice = "重写" if meta["grade"] == "C" else "人工核对：" + "、".join(meta["hard"])
        elif meta["medium"]:
            advice = "平移后改造：" + "、".join(meta["medium"])
        elif meta["soft"]:
            advice = "平移后验证：" + "、".join(meta["soft"])
        else:
            advice = "直接平移"
        rows.append({
            "文件": rel,
            "行数": meta["lines"],
            "等级": meta["grade"],
            "硬风险": "、".join(meta["hard"]),
            "中风险": "、".join(meta["medium"]),
            "软风险": "、".join(meta["soft"]),
            "处理建议": advice,
        })

        # A/B 一起平移：B 类只是「需要在运行时验证」，不复制反而会挡住下游依赖
        if meta["grade"] not in copy_grades:
            continue
        dst = os.path.join(DST_ROOT, rel)
        if os.path.exists(dst) and not force:
            skipped += 1
            continue
        if dry:
            copied += 1
            continue
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(meta["abs"], dst)
        copied += 1

    out_csv = os.path.join(SRC_ROOT, "deliverables", "uni-app-x-工具层平移清单.csv")
    os.makedirs(os.path.dirname(out_csv), exist_ok=True)
    with open(out_csv, "w", encoding="utf-8-sig", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["文件", "行数", "等级", "硬风险", "中风险", "软风险", "处理建议"])
        w.writeheader()
        w.writerows(rows)

    a = [r for r in rows if r["等级"] == "A"]
    b = [r for r in rows if r["等级"] == "B"]
    c = [r for r in rows if r["等级"] == "C"]
    print("扫描 %d 个文件，共 %d 行" % (len(rows), sum(r["行数"] for r in rows)))
    print("A 可直接平移：%d 个 / %d 行" % (len(a), sum(r["行数"] for r in a)))
    print("B 需人工核对：%d 个 / %d 行" % (len(b), sum(r["行数"] for r in b)))
    print("C 需重写　　：%d 个 / %d 行" % (len(c), sum(r["行数"] for r in c)))
    print("")
    if c:
        print("C 类清单：")
        for r in c:
            print("  %-40s %s" % (r["文件"], r["硬风险"]))
        print("")
    if b:
        print("B 类清单：")
        for r in b:
            print("  %-40s %s" % (r["文件"], r["硬风险"] or r["中风险"] or r["软风险"]))
        print("")
    print("复制：%d 个（已存在跳过 %d 个）%s" % (copied, skipped, " [dry-run]" if dry else ""))
    print("清单：" + os.path.relpath(out_csv, SRC_ROOT))


if __name__ == "__main__":
    main()
