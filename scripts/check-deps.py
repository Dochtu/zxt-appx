# -*- coding: utf-8 -*-
"""
依赖与语法自检（新工程）
========================

解决什么问题：
    HBuilderX 编译报错时，最耗时的不是改代码，而是「找不到模块」这类问题散落在
    几十个文件里。批量平移 utils/api 后，先用这个脚本把断链一次性找出来。

为什么不用 grep：
    注释里的 import 字样会被误判（本项目 agreement-data.js 的头部注释就写了
    `import data from './agreement-data.json'`）。必须先剥注释再扫。

用法：
    python scripts/check-deps.py

检查项：
    1. 所有 import 都能解析（相对路径 / @ 别名 / 白名单裸包）
    2. 每个 .js 通过 node --check 语法校验（无 node 则跳过）
    3. 静态资源引用是否存在（@/static/... 与 /static/...）

退出码：0 通过；1 存在问题
"""

import os
import re
import shutil
import subprocess
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
SKIP_DIRS = {"node_modules", ".git", "unpackage", "uni_modules", "scripts", "dist"}
ALLOW_PACKAGES = {"vue", "pinia", "@dcloudio/uni-app"}
ANDROID_UTS_IMPORTS = {"android.net.Uri", "android.os.Bundle", "io.dcloud.uts"}

# UTS 插件：入口在 uni_modules/<id>/utssdk/**，没有 index.js，
# 所以静态检查只验「插件是否已装进工程」，不能按 JS 模块比对导出。
RE_UTS_PLUGIN_SPEC = re.compile(r"""^(?:@/|\.{1,2}/)uni_modules/[^/]+$""")

RE_IMPORT = re.compile(r"""(?:from|import)\s*\(?\s*['"]([^'"]+)['"]""")
RE_IMPORT_NAMED = re.compile(r"""import\s+\{([^}]+)\}\s+from\s+['"]([^'"]+)['"]""")
RE_IMPORT_DEFAULT = re.compile(r"""import\s+([A-Za-z_$][\w$]*)\s*(?:,\s*\{[^}]*\})?\s+from\s+['"]([^'"]+)['"]""")
RE_EXPORT_DECL = re.compile(r"""export\s+(?:const|let|var|function|class|async\s+function)\s+([A-Za-z_$][\w$]*)""")
RE_EXPORT_LIST = re.compile(r"""export\s*\{([^}]+)\}""")
RE_EXPORT_STAR = re.compile(r"""export\s+\*""")
RE_ASSET = re.compile(r"""['"]([^'"]+\.(?:jpg|jpeg|png|gif|webp|ttf|otf|mp3|mp4))['"]""")


def strip_comments(src):
    src = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
    src = re.sub(r"(?m)^\s*//.*$", "", src)
    # 模板注释里会写迁移说明（含 import 字样），不剥掉会误报
    src = re.sub(r"<!--.*?-->", "", src, flags=re.S)
    return src


def iter_js():
    """语法可校验的纯 JS 模块。"""
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for fn in filenames:
            if fn.endswith(".js"):
                yield os.path.join(dirpath, fn)


def iter_modules():
    """参与依赖检查的全部模块：.js / .uvue / .uts

    .uvue 里的 import 与 .js 同样是编译期依赖，漏扫会导致「页面引用了不存在的 api 文件」
    这类问题要到真机白屏才发现。
    """
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in SKIP_DIRS]
        for fn in filenames:
            if fn.endswith((".js", ".uvue", ".uts")):
                yield os.path.join(dirpath, fn)


def resolve(spec, cur_file):
    if spec.startswith("@/"):
        base = os.path.join(ROOT, spec[2:])
    elif spec.startswith("."):
        base = os.path.normpath(os.path.join(os.path.dirname(cur_file), spec))
    else:
        return None
    # UTS 插件的入口由编译器按 utssdk 解析，工程里不需要 index.js。
    # 目录存在 = 已安装；目录缺失仍按「模块无法解析」报错。
    if RE_UTS_PLUGIN_SPEC.match(spec):
        return base if os.path.isdir(base) else False
    for cand in (base, base + ".js", os.path.join(base, "index.js"), base + ".json"):
        if os.path.isfile(cand):
            return cand
    return False


def exports_of(path):
    """收集一个模块具名导出的标识符集合。

    存在 `export *` 时无法静态判定，返回 None 表示「跳过校验」。
    """
    code = strip_comments(open(path, "r", encoding="utf-8", errors="ignore").read())
    if RE_EXPORT_STAR.search(code):
        return None
    names = set(RE_EXPORT_DECL.findall(code))
    for group in RE_EXPORT_LIST.findall(code):
        for part in group.split(","):
            part = part.strip()
            if not part:
                continue
            # `a as b` → 导出名是 b
            if " as " in part:
                names.add(part.split(" as ")[-1].strip())
            else:
                names.add(part.split()[0])
    return names


def check_named_exports():
    """校验具名导入的标识符在目标模块里确实存在。

    背景（真实故障）：重写 utils/app-dialog.js 时删掉了 getActivePageVm，
    但 utils/session.js 仍在 import 它 → 编译报
        "getActivePageVm" is not exported by utils/app-dialog.js
    这类错误只查「文件是否存在」是抓不到的，必须比对导出表。
    """
    problems = []
    for path in iter_modules():
        rel = os.path.relpath(path, ROOT).replace("\\", "/")
        code = strip_comments(open(path, "r", encoding="utf-8", errors="ignore").read())
        for m in RE_IMPORT_NAMED.finditer(code):
            raw_names, spec = m.group(1), m.group(2)
            if spec in ALLOW_PACKAGES:
                continue
            # UTS 插件的导出写在 utssdk/interface.uts，静态解析不了（插件还可能是加密分发的）
            if RE_UTS_PLUGIN_SPEC.match(spec):
                continue
            target = resolve(spec, path)
            if not target:
                continue  # 解析失败已由 import 检查报出，不重复报
            available = exports_of(target)
            if available is None:
                continue
            for part in raw_names.split(","):
                name = part.strip()
                if not name:
                    continue
                if " as " in name:
                    name = name.split(" as ")[0].strip()
                if name and name not in available:
                    problems.append((rel, "导入了 %s 不存在的导出：%s" % (spec, name)))

        # 默认导入：目标模块必须有 export default
        for m in RE_IMPORT_DEFAULT.finditer(code):
            spec = m.group(2)
            if spec in ALLOW_PACKAGES:
                continue
            if RE_UTS_PLUGIN_SPEC.match(spec):
                continue
            target = resolve(spec, path)
            if not target:
                continue
            # .uvue/.vue 是单文件组件，由编译器生成默认导出，不做此校验
            if target.endswith((".uvue", ".vue")):
                continue
            target_code = strip_comments(open(target, "r", encoding="utf-8", errors="ignore").read())
            if "export default" not in target_code:
                problems.append((rel, "默认导入了 %s，但该模块没有 export default" % spec))
    return problems


def check_asset(spec):
    if spec.startswith("@/"):
        p = os.path.join(ROOT, spec[2:])
    elif spec.startswith("/static/"):
        p = os.path.join(ROOT, spec[1:])
    elif spec.startswith("http"):
        return True
    else:
        return True  # 相对/运行时拼接的路径不在此判断
    return os.path.isfile(p)


def main():
    problems = []
    file_count = 0
    import_count = 0

    for path in iter_modules():
        file_count += 1
        rel = os.path.relpath(path, ROOT).replace("\\", "/")
        code = strip_comments(open(path, "r", encoding="utf-8", errors="ignore").read())

        for m in RE_IMPORT.finditer(code):
            spec = m.group(1)
            import_count += 1
            if spec in ALLOW_PACKAGES:
                continue
            if rel.endswith(".uts") and "/utssdk/app-android/" in rel and spec in ANDROID_UTS_IMPORTS:
                continue
            if not spec.startswith((".", "@/")):
                problems.append((rel, "未在白名单的裸包：%s" % spec))
                continue
            if resolve(spec, path) is False:
                problems.append((rel, "模块无法解析：%s" % spec))

        for m in RE_ASSET.finditer(code):
            spec = m.group(1)
            if not check_asset(spec):
                problems.append((rel, "静态资源缺失：%s" % spec))

    print("检查 %d 个模块（.js/.uvue/.uts），%d 条 import 语句" % (file_count, import_count))

    export_problems = check_named_exports()
    print("具名导出校验：%d 个不匹配" % len(export_problems))
    problems.extend(export_problems)

    node = shutil.which("node")
    if node:
        syntax_fail = 0
        syntax_total = 0
        for path in iter_js():
            syntax_total += 1
            rel = os.path.relpath(path, ROOT).replace("\\", "/")
            r = subprocess.run([node, "--check", "--input-type=module"],
                               stdin=open(path, "r", encoding="utf-8", errors="ignore"),
                               capture_output=True, text=True)
            if r.returncode != 0:
                syntax_fail += 1
                first = (r.stderr or "").strip().splitlines()
                problems.append((rel, "语法错误：%s" % (first[0] if first else "unknown")))
        print("语法校验：%d 个 .js，失败 %d 个（.uvue 由 HBuilderX 编译期校验）" % (syntax_total, syntax_fail))
    else:
        print("语法校验：未检测到 node，已跳过")

    if problems:
        print("")
        print("存在 %d 个问题：" % len(problems))
        for rel, msg in problems:
            print("  %-42s %s" % (rel, msg))
        return 1

    print("")
    print("通过：依赖全部可解析，语法无误。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
