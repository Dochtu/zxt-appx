# -*- coding: utf-8 -*-
"""
路由与跳转一致性检查
====================

用途：
    迁移后期每次改页面文件名 / 增删路由都要跑一遍。它查四类"不会报错但一定出问题"的错：

    1. pages.json 里的路由指向不存在的文件（改名后最容易发生）
    2. tabBar 的 pagePath 没在 pages 里注册（tabBar 会静默少一个 tab）
    3. tabBar 图标文件缺失（真机上 tab 图标变空白，不报错）
    4. 代码里 `url: '/pages/xxx'` 跳到一个不存在的页面（点击后无反应或报错）
    5. 反查：pages 目录下存在 .uvue 但没注册路由（孤儿页，永远到不了）

用法：
    python scripts/check-routes.py
    python scripts/check-routes.py --quiet

退出码：
    0 = 全部一致；1 = 发现问题
"""

import io
import json
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
QUIET = "--quiet" in sys.argv

# 只扫这些目录里的跳转（pages/components/utils/api/store）
SCAN_DIRS = ["pages", "components", "utils", "api", "store"]

# ★ 不能只匹配 `url: '/pages/xxx'` —— 大量跳转是常量或拼出来的：
#   `WORK_PAGE_URL = '/pages/index'`、`buildFillPageUrl()`、`buildCollegeOverviewUrl()`
#   都不会长成 `url:` 的样子。只要出现一个以 /pages/ 开头的字符串字面量就当成跳转目标，
#   宁可多查几个（误报成本低），也不要漏掉真正会 404 的那一个。
RE_URL = re.compile(r"['\"`](/pages/[^'\"`?#]+)")


def page_file_of(route_path):
    """路由 → 实际文件（返回命中的路径或 None）"""
    for candidate in (route_path + ".uvue", route_path + ".nvue", os.path.join(route_path, "index.uvue")):
        full = os.path.join(ROOT, candidate)
        if os.path.isfile(full):
            return candidate
    return None


def load_pages_json():
    with io.open(os.path.join(ROOT, "pages.json"), "r", encoding="utf-8") as f:
        return json.load(f)


def scan_jumps():
    """收集所有代码里的页面跳转目标（去掉前导 / 与查询串）"""
    hits = []
    for base in SCAN_DIRS:
        for dirpath, dirnames, filenames in os.walk(os.path.join(ROOT, base)):
            for name in filenames:
                if not name.endswith((".uvue", ".vue", ".js", ".uts")):
                    continue
                full = os.path.join(dirpath, name)
                rel = os.path.relpath(full, ROOT).replace("\\", "/")
                try:
                    src = io.open(full, "r", encoding="utf-8", errors="ignore").read()
                except IOError:
                    continue
                # 注释里的示例路径不算真实跳转。
                # ★ 用等量换行替换而不是删空：否则后面报出的行号会整体偏移，
                #   排查时对不上源码（这个坑第一次跑就踩了）。
                src = re.sub(
                    r"<!--.*?-->",
                    lambda m: "\n" * m.group(0).count("\n"),
                    src,
                    flags=re.S,
                )
                for i, line in enumerate(src.splitlines(), 1):
                    stripped = line.strip()
                    if stripped.startswith("//") or stripped.startswith("*"):
                        continue
                    for m in RE_URL.finditer(line):
                        target = m.group(1).lstrip("/")
                        # 以 / 结尾的是前缀判断（如 indexOf('/pages/safety/') === 0），
                        # 不是某个具体页面，跳过
                        if target.endswith("/"):
                            continue
                        hits.append((rel, i, target))
    return hits


def main():
    cfg = load_pages_json()
    pages = cfg.get("pages", [])
    problems = []

    # ---- 1. 路由 → 文件 ----
    for item in pages:
        route = item.get("path", "")
        if not page_file_of(route):
            problems.append(("E-ROUTE", route, "pages.json 注册了但找不到对应 .uvue 文件"))

    registered = {item.get("path", "") for item in pages}

    # ---- 2 & 3. tabBar ----
    tab_list = (cfg.get("tabBar") or {}).get("list", [])
    for tab in tab_list:
        page_path = tab.get("pagePath", "")
        if page_path not in registered:
            problems.append(("E-TABBAR", page_path, "tabBar 页面未在 pages 中注册"))
        for key in ("iconPath", "selectedIconPath"):
            icon = tab.get(key)
            if icon and not os.path.isfile(os.path.join(ROOT, icon)):
                problems.append(("E-ICON", icon, "tabBar 图标文件不存在（tab 会显示空白）"))

    # ---- 4. 代码跳转 → 注册路由（精确匹配）----
    tab_paths = {t.get("pagePath", "") for t in tab_list}
    for rel, line_no, target in scan_jumps():
        # ★ 必须与 pages.json 的 path **精确**比对，不能用 page_file_of 的宽容匹配。
        #   运行期 reLaunch/navigateTo 是按字符串精确匹配注册路径的：
        #   `/pages/login` 不会命中 `pages/login/index`。
        #   宽容匹配（只看文件存在）会把这类真 bug 放行 —— 2026-11-03 审计的 P0-2
        #   就是这么漏掉的（session.js/push.js 跳 /pages/login，真机必然失败）。
        if target not in registered:
            hint = ""
            if target + "/index" in registered:
                hint = "（该页注册为 /%s/index，必须带 /index）" % target
            problems.append(
                ("E-JUMP", "%s:%d" % (rel, line_no), "跳转到未注册的页面 /%s%s" % (target, hint))
            )

    # ---- 5. 孤儿页 ----
    pages_dir = os.path.join(ROOT, "pages")
    for dirpath, dirnames, filenames in os.walk(pages_dir):
        for name in filenames:
            if not name.endswith(".uvue"):
                continue
            rel = os.path.relpath(os.path.join(dirpath, name), ROOT).replace("\\", "/")
            # 同一个文件在 pages.json 里有两种合法写法：`a/b/index` 与 `a/b`。
            # 注意 `pages/index` 本身也以 /index 结尾，但它是顶层页，不能被剥成 `pages` ——
            # 所以两种写法都作为候选去比对，而不是先剥再比。
            route = rel[:-5]
            candidates = {route}
            if route.endswith("/index") and route.count("/") >= 2:
                candidates.add(route[: -len("/index")])
            if not (candidates & registered):
                problems.append(("W-ORPHAN", rel, "文件存在但未注册路由（永远到不了）"))

    # ---- 输出 ----
    if not problems:
        if not QUIET:
            print("检查 %d 条路由、%d 个 tabBar、%d 处跳转" % (len(pages), len(tab_list), len(scan_jumps())))
            print()
            print("通过：路由、tabBar、图标、跳转、孤儿页 全部一致。")
        return 0

    errors = [p for p in problems if p[0].startswith("E")]
    warns = [p for p in problems if p[0].startswith("W")]
    if not QUIET:
        print("检查 %d 条路由、%d 个 tabBar" % (len(pages), len(tab_list)))
        print()
    for kind, where, msg in problems:
        print("%-9s %-48s %s" % (kind, where, msg))
    if not QUIET:
        print()
        print("ERROR %d 项，WARN %d 项" % (len(errors), len(warns)))
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
