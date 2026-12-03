# -*- coding: utf-8 -*-
"""
uni-app x 迁移规则检查（ucss / 蒸汽模式）
==========================================

用途：
    在迁移期扫描 .uvue / .vue 文件，把「App 端会编译失败或视觉错乱」的写法挡在提交之前。
    这不是通用 lint，只覆盖本项目的十九条硬规则，宁可窄也不能噪声大。

用法：
    python scripts/lint-appx.py            # 扫当前工程
    python scripts/lint-appx.py --quiet    # 只输出问题行

退出码：
    0 = 无 ERROR（可能有 WARN）；1 = 存在 ERROR

规则清单：
    E1 后代/子/兄弟选择器（App 端蒸汽模式不支持关系选择器）
    E2 tag / #id / [attr] / 通配符选择器（只允许 class）
    E3 伪元素 ::before / ::after（App 端不支持）
    E4 scoped（非 web 平台不支持，统一走样式隔离策略 2.0）
    E5 选项式 API / mixin（蒸汽模式仅支持组合式）
    E6 plus.* 调用（uni-app x 不支持）
    W1 document / window 直接访问（仅 H5 分支可保留）
    W2 文本写在容器里（<view>xxx</view> 会被自动包 text，样式将失效）
    E7 样式表之间 @import（uni.scss 注入后按目标页面目录解析 → Can't find stylesheet）
    E8 老 uni-app 有、uni-app x 没有的 API（uni.upx2px / createSelectorQuery / getSystemInfo*）
    E9 模板引用了脚本里不存在的变量（重构 script 时删了 computed，模板还在用）
    E10 background-image 受限写法（背景图 / 角度 / 超两个颜色停靠点 → 声明被静默丢弃）
    E11 align-items 不支持 baseline/start/end（同样静默丢弃）
    E12 gap 属性（ucss 不支持，写了不报错、只是不生效 → 元素全挤在一起）
    E13 grid 布局 / min()·max()·clamp() 函数值（ucss 不支持，整条声明被丢弃）
    E14 overflow-y/x 的 auto·scroll（App 端 view 不会滚 → 内容被裁掉且无提示）
    E15 vh / vw 视口单位（ucss 长度单位只有 px / rpx / 数字，height·width 另加百分比）
    E16 display 只接受 flex / none（block / inline / grid 会编译报错）
    E17 min-height / max-height 用百分比（这两个属性只接受 length）
    E18 对 uni.request / uploadFile / downloadFile 链 .then（它们返回 RequestTask，不是 Promise）
"""

import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

RE_STYLE = re.compile(r"<style(\s[^>]*)?>(.*?)</style>", re.S)
RE_RULE = re.compile(r"([^{}]+)\{([^{}]*)\}")
RE_COMMENT = re.compile(r"/\*.*?\*/", re.S)

TAG_NAMES = {
    "view", "text", "image", "button", "input", "textarea", "scroll-view", "swiper",
    "canvas", "label", "form", "picker", "video", "map", "navigator", "web-view", "slot",
    "page", "body", "html", "div", "span", "p", "a", "img", "ul", "li", "table",
}

# 老 uni-app 有、uni-app x 没有的 API（命中即 ERROR）。
# 这些都是运行时报错而非编译报错，静态检查是唯一能提前发现的手段。
BANNED_APIS = {
    "uni.upx2px(": "用 @/utils/rpx.js 的 rpx2px()（uni-app x 的 API 是 uni.rpx2px）",
    "uni.getSystemInfoSync(": "用 uni.getDeviceInfo / getAppBaseInfo / getWindowInfo 分开取",
    "uni.getSystemInfo(": "用 uni.getDeviceInfo / getAppBaseInfo / getWindowInfo 分开取",
    "uni.canvasToTempFilePath(": "uni-app x 无此 API → 用 @/utils/canvas 的 exportCanvasDataUrl()",
    "uni.createCanvasContext(": "uni-app x 用 createCanvasContextAsync → 走 @/utils/canvas 的 getCanvasRendering()",
}


def walk_files(root):
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in
                       ("node_modules", "unpackage", "uni_modules", ".git", "static")]
        for name in filenames:
            if name.endswith((".uvue", ".vue")):
                yield os.path.join(dirpath, name)


def walk_js_files(root):
    """只收 .js（不含 static / node_modules / unpackage / scripts 自身）"""
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in
                       ("node_modules", "unpackage", "uni_modules", ".git", "static", "scripts")]
        for name in filenames:
            if name.endswith(".js"):
                yield os.path.join(dirpath, name)


def check_selector(sel, rel, line_no, issues):
    sel = sel.strip()
    if not sel or sel.startswith("@"):
        return
    # SCSS 嵌套时，正则会把「声明块尾部 + 嵌套选择器」整体当成选择器，
    # 出现分号即说明这不是一条干净的选择器，先拦掉，避免误报标签/id 选择器。
    if ";" in sel:
        if "&" in sel:
            issues.append(("E1", rel, line_no, "SCSS 嵌套父选择器 &：%s" % sel.replace("\n", " ")[-40:]))
        return
    # @keyframes 内部的 0% / from / to 不是选择器
    if re.match(r"^(\d+%|from|to)$", sel):
        return
    if re.search(r"\s[.#a-zA-Z\[]", sel.replace("\n", " ")) and not sel.startswith("@"):
        # 存在空白分隔即视为关系选择器（.a .b）
        if re.search(r"[.#\]\w]\s+[.#\[]", sel):
            issues.append(("E1", rel, line_no, "关系选择器（后代）：%s" % sel.replace("\n", " ")))
    if re.search(r"[>+~]", sel):
        issues.append(("E1", rel, line_no, "关系选择器（子/兄弟）：%s" % sel.replace("\n", " ")))
    if "::" in sel or re.search(r":[a-zA-Z-]+\s*[({,]", sel):
        if "::before" in sel or "::after" in sel or re.search(r"(?<!:):(before|after)\b", sel):
            issues.append(("E3", rel, line_no, "伪元素：%s" % sel.replace("\n", " ")))
        elif re.search(r":(hover|active|focus|first-child|last-child|not)\b", sel):
            issues.append(("E3", rel, line_no, "伪类（App 端支持有限）：%s" % sel.replace("\n", " ")))
    if "#" in sel:
        issues.append(("E2", rel, line_no, "id 选择器：%s" % sel.replace("\n", " ")))
    if "[" in sel:
        issues.append(("E2", rel, line_no, "属性选择器：%s" % sel.replace("\n", " ")))
    if "*" in sel:
        issues.append(("E2", rel, line_no, "通配符选择器：%s" % sel.replace("\n", " ")))
    for part in re.split(r"\s+|>|\+|~|,", sel):
        part = part.strip()
        if not part or part.startswith((".", "@", ":", "[")):
            continue
        tag = re.split(r"[.#:\[{\s]", part)[0]
        if tag in TAG_NAMES:
            issues.append(("E2", rel, line_no, "标签选择器：%s" % sel.replace("\n", " ")))


def check_file(path):
    rel = os.path.relpath(path, ROOT).replace("\\", "/")
    src = open(path, "r", encoding="utf-8", errors="ignore").read()
    issues = []
    # 模板注释里会写迁移说明（例如「plus.runtime.quit → uni.exit」），必须先剥掉，
    # 否则说明文字会被当成真实调用 —— 这条误报在登录页首迁时就撞上了。
    src_no_html_comment = re.sub(r"<!--.*?-->", "", src, flags=re.S)

    for m in RE_STYLE.finditer(src):
        attrs = m.group(1) or ""
        body = m.group(2) or ""
        style_start_line = src[:m.start()].count("\n") + 1
        if "scoped" in attrs:
            issues.append(("E4", rel, style_start_line, "style 使用了 scoped"))
        body_clean = RE_COMMENT.sub("", body)
        for r in RE_RULE.finditer(body_clean):
            sel_raw = r.group(1)
            offset = body_clean[:r.start()].count("\n")
            check_selector(sel_raw, rel, style_start_line + offset, issues)

    # 用已剥注释的源码判定：迁移说明里会写旧写法（如 `mixins: [...]`），
    # 那是文档不是代码 —— 这类「注释当代码」的误报已经出现四次了。
    if re.search(r"<script[^>]*\bsetup\b", src_no_html_comment) is None and "export default" in src_no_html_comment:
        issues.append(("E5", rel, 1, "选项式 API（蒸汽模式仅支持组合式）"))
    if re.search(r"\bmixins\s*:", src_no_html_comment):
        issues.append(("E5", rel, 1, "使用了 mixin（蒸汽模式不支持）"))

    # 运行时才报错的 API：老 uni-app 有、uni-app x 没有
    for api, advice in BANNED_APIS.items():
        for i, line in enumerate(src_no_html_comment.splitlines(), 1):
            if api in line and not line.strip().startswith(("//", "*")):
                issues.append(("E8", rel, i, "不可用 API %s → %s" % (api.rstrip("("), advice)))
                break
    if "plus." in src_no_html_comment:
        for i, line in enumerate(src_no_html_comment.splitlines(), 1):
            if "plus." in line and "#ifdef H5" not in line:
                issues.append(("E6", rel, i, "plus.* 调用：%s" % line.strip()[:70]))
                break


    # E10：background-image 在 App 平台的三种受限写法（官方文档 + 真机验证）
    #   ① url() 背景图：App 原生不支持，只有 linear-gradient | none
    #   ② 角度（135deg）：只接受 to right / to bottom right 等方向关键字
    #   ③ 三个及以上颜色停靠点：只支持 <color-start>, <color-stop> 两个
    for m in re.finditer(r"<style[^>]*>(.*?)</style>", src, re.S):
        body = strip_comments_src(m.group(1))
        if re.search(r"background-image\s*:\s*url\(", body):
            issues.append(("E10", rel, 1, "App 不支持背景图 url()（仅 linear-gradient | none）"))
            break
        bad_angle = re.search(r"linear-gradient\(\s*[^)]*?\d+deg", body)
        if bad_angle:
            issues.append(("E10", rel, 1, "linear-gradient 不支持角度，改用 to bottom right 等方向关键字"))
            break
        for grad in re.findall(r"linear-gradient\(([^)]*)\)", body):
            # 方向关键字不含逗号，故逗号数 = 颜色数 - 1
            if grad.count(",") > 2:
                issues.append(("E10", rel, 1, "linear-gradient 只支持两个颜色停靠点（超出部分会被丢弃）"))
                break
        else:
            continue
        break


    # E11：ucss 不支持的 align-items 取值（只接受 center | flex-start | flex-end | stretch）
    # baseline / start / end 会被静默丢弃，回落到默认值 —— 与 linear-gradient 同一类静默失效
    for m in re.finditer(r"<style[^>]*>(.*?)</style>", src, re.S):
        body = strip_comments_src(m.group(1))
        bad = re.search(r"align-items\s*:\s*(baseline|start|end|self-start|self-end)\b", body)
        if bad:
            issues.append(("E11", rel, 1, "align-items 不支持 %s（仅 center/flex-start/flex-end/stretch）" % bad.group(1)))
            break

    # E12：ucss 不支持 gap（flex 行列间距）
    # 这条最容易骗人：编译通过、控制台无警告、样式表里也还在，只是间距恒为 0，
    # 表现为"所有元素挤在一起"，第一反应往往是"style 没生效"而不是"这条声明被丢了"。
    # 替代写法：子元素 margin-right / margin-left，wrap 场景再加 margin-bottom。
    for m in re.finditer(r"<style[^>]*>(.*?)</style>", src, re.S):
        body = strip_comments_src(m.group(1))
        bad = re.search(r"(?<![a-zA-Z-])gap\s*:", body)
        if bad:
            line_no = src[:m.start()].count("\n") + 1 + body[:bad.start()].count("\n")
            issues.append(("E12", rel, line_no, "ucss 不支持 gap → 改用子元素 margin"))
            break

    # E13：ucss 不支持 grid，也不支持 min()/max()/clamp() 这类函数值。
    # 这两类同样是"整条声明被丢弃"：grid 一丢，四列布局塌成一列；
    # min(86vh, 690px) 一丢，高度变 auto（面板要么没有高度要么撑满）。
    for m in re.finditer(r"<style[^>]*>(.*?)</style>", src, re.S):
        body = strip_comments_src(m.group(1))
        bad = re.search(r"display\s*:\s*grid\b|grid-template", body)
        if bad:
            line_no = src[:m.start()].count("\n") + 1 + body[:bad.start()].count("\n")
            issues.append(("E13", rel, line_no, "ucss 不支持 grid → 改用 flex + 百分比/等分"))
            break
        bad_fn = re.search(r"(?<![a-zA-Z-])(?:min|max|clamp)\(", body)
        if bad_fn:
            line_no = src[:m.start()].count("\n") + 1 + body[:bad_fn.start()].count("\n")
            issues.append(("E13", rel, line_no, "ucss 不支持 min()/max()/clamp() → 改成确定的数值"))
            break

    # E14：view 上的 overflow-y/x: auto|scroll 在 App 端不会滚动。
    # 它比 gap 更危险：gap 只是难看，这条会让超出部分的内容**直接看不见**，
    # 而样式表里看着完全正常。需要滚动的区域一律用 <scroll-view direction="vertical|horizontal">。
    for m in re.finditer(r"<style[^>]*>(.*?)</style>", src, re.S):
        body = strip_comments_src(m.group(1))
        bad = re.search(r"overflow-[xy]\s*:\s*(auto|scroll)", body)
        if bad:
            line_no = src[:m.start()].count("\n") + 1 + body[:bad.start()].count("\n")
            issues.append(("E14", rel, line_no, "App 端 view 不支持滚动溢出 → 改用 scroll-view"))
            break

    # E15：vh / vw 在 ucss 里**不存在**。
    # 这是编译期硬错误（不是静默失效），报错原文：
    #   property value '100vh' is not supported for 'min-height'
    # 替代：页面根节点用 flex:1；需要比例的容器用百分比（仅 height/width 支持）或落成 px/rpx。
    for m in re.finditer(r"<style[^>]*>(.*?)</style>", src, re.S):
        body = strip_comments_src(m.group(1))
        bad = re.search(r"\b\d+(?:\.\d+)?v[hw]\b", body)
        if bad:
            line_no = src[:m.start()].count("\n") + 1 + body[:bad.start()].count("\n")
            issues.append((
                "E15", rel, line_no,
                "ucss 不支持视口单位 %s → 页面根用 flex:1，其余用 %% 或 px/rpx" % bad.group(0)
            ))
            break

    # E16：display 的值是 enum，只有 flex / none（uvue 默认就是 flex）。
    for m in re.finditer(r"<style[^>]*>(.*?)</style>", src, re.S):
        body = strip_comments_src(m.group(1))
        bad = re.search(r"display\s*:\s*([a-z-]+)", body)
        if bad and bad.group(1) not in ("flex", "none"):
            line_no = src[:m.start()].count("\n") + 1 + body[:bad.start()].count("\n")
            issues.append((
                "E16", rel, line_no,
                "display 不支持 %s（仅 flex / none）→ 用 flex-direction 或包裹一层" % bad.group(1)
            ))
            break

    # E17：min-height / max-height 的值限制是 "length"，百分比不在其中（height 才可以）。
    for m in re.finditer(r"<style[^>]*>(.*?)</style>", src, re.S):
        body = strip_comments_src(m.group(1))
        bad = re.search(r"(?<![a-z-])m(?:in|ax)-height\s*:\s*\d+(?:\.\d+)?%", body)
        if bad:
            line_no = src[:m.start()].count("\n") + 1 + body[:bad.start()].count("\n")
            issues.append((
                "E17", rel, line_no,
                "%s 不接受百分比（只接受 length）→ 改 px / rpx 或用 flex:1" % bad.group(0).split(":")[0].strip()
            ))
            break

    check_uni_promise_chain(rel, src, issues)

    base = os.path.basename(path)
    if base != "App.uvue" and "uni-app x" not in src:
        for i, line in enumerate(src_no_html_comment.splitlines(), 1):
            if re.search(r"\bdocument\.|\bwindow\.", line):
                stripped = line.strip()
                if stripped.startswith("//") or stripped.startswith("*"):
                    continue
                issues.append(("W1", rel, i, "DOM 访问：%s" % stripped[:70]))
                break

    tmpl = re.search(r"<template>(.*)</template>", src, re.S)
    if tmpl:
        inner = re.sub(r"<!--.*?-->", "", tmpl.group(1), flags=re.S)
        for m in re.finditer(r"<(?:view|scroll-view)[^>]*>([^<>\n]{2,})</(?:view|scroll-view)>", inner):
            text = m.group(1).strip()
            if text and not text.startswith("{{") and not re.match(r"^[\s:：\-—|/]+$", text):
                issues.append(("W2", rel, 1, "文本直接写在容器里：%s" % text[:40]))

    return issues



# ============ E9：模板引用了脚本里不存在的标识符 ============
# 背景（真实故障）：重构头像页时漏掉 5 个 computed，模板仍引用 isShowImg，
# 报 ReferenceError 只在运行到该页时才暴露。这类问题可以静态检出。

RE_TPL = re.compile(r"<template>(.*)</template>", re.S)
RE_SCRIPT = re.compile(r"<script[^>]*>(.*?)</script>", re.S)
RE_MUSTACHE = re.compile(r"\{\{(.*?)\}\}", re.S)
RE_BIND_ATTR = re.compile(r'(?::|v-bind:)[\w.-]+\s*=\s*"([^"]*)"')
RE_DIRECTIVE = re.compile(r'v-(?:if|else-if|show|for|model)[\w:.-]*\s*=\s*"([^"]*)"')
RE_EVENT = re.compile(r'@[\w.-]+\s*=\s*"([^"]*)"')
# 负向后顾：点号后面的名字是属性访问（a.b.c 只取 a），不算模板变量
RE_IDENT = re.compile(r"(?<![\w$.])[A-Za-z_$][\w$]*")

# 模板里合法但不来自脚本的名字
TPL_ALLOW = {
    "true", "false", "null", "undefined", "if", "else", "in", "of", "new", "typeof",
    "return", "function", "void", "await", "instanceof", "this", "Math", "JSON", "String",
    "Number", "Boolean", "Array", "Object", "Date", "console", "uni", "item", "index",
    "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent"
}

SCRIPT_DEF = re.compile(r"\b(?:const|let|var|function|class)\s+([A-Za-z_$][\w$]*)")
SCRIPT_IMPORT_LIST = re.compile(r"import\s*\{([^}]+)\}\s*from")
SCRIPT_IMPORT_DEFAULT = re.compile(r"import\s+([A-Za-z_$][\w$]*)\s+from")


def defined_names(script):
    names = set(SCRIPT_DEF.findall(script))
    for group in SCRIPT_IMPORT_LIST.findall(script):
        for part in group.split(","):
            part = part.strip()
            if not part:
                continue
            names.add(part.split(" as ")[-1].strip())
    names.update(SCRIPT_IMPORT_DEFAULT.findall(script))
    # defineProps / defineEmits 解构出来的名字
    for m in re.finditer(r"(?:const|let)\s*\{([^}]+)\}\s*=\s*defineProps", script):
        for part in m.group(1).split(","):
            part = part.strip()
            if part:
                names.add(part.split(":")[-1].strip())
    return names



def prop_names(script):
    """提取 defineProps({ ... }) 里的键名（模板可直接使用，不是未定义变量）。

    需要自己配平括号：prop 的值本身是对象（{ type: String, default: '' }），
    非贪婪正则会提前截断。
    """
    names = set()
    idx = script.find('defineProps')
    while idx != -1:
        brace = script.find('{', idx)
        if brace == -1:
            break
        depth = 0
        end = -1
        for i in range(brace, len(script)):
            ch = script[i]
            if ch == '{':
                depth += 1
            elif ch == '}':
                depth -= 1
                if depth == 0:
                    end = i
                    break
        if end == -1:
            break
        body = script[brace + 1:end]
        # 只取顶层键：按深度 0 扫描
        depth = 0
        token = ''
        for ch in body:
            if ch in '{[(':
                depth += 1
            elif ch in '}])':
                depth -= 1
            if ch == ',' and depth == 0:
                m = re.match(r'\s*([A-Za-z_$][\w$]*)\s*:', token)
                if m:
                    names.add(m.group(1))
                token = ''
            else:
                token += ch
        m = re.match(r'\s*([A-Za-z_$][\w$]*)\s*:', token)
        if m:
            names.add(m.group(1))
        idx = script.find('defineProps', end)
    return names


def template_idents(tpl):
    """提取模板里会参与求值的表达式，收集其中的标识符"""
    exprs = []
    exprs.extend(RE_MUSTACHE.findall(tpl))
    exprs.extend(RE_BIND_ATTR.findall(tpl))
    exprs.extend(RE_DIRECTIVE.findall(tpl))
    exprs.extend(RE_EVENT.findall(tpl))

    idents = set()
    for expr in exprs:
        # 去掉字符串字面量内容，避免把文案当成标识符
        cleaned = re.sub(r"'[^']*'", "''", expr)
        cleaned = re.sub(r'"[^"]*"', '""', cleaned)
        for name in RE_IDENT.findall(cleaned):
            idents.add(name)
    return idents


def blank_js_comments(src):
    """把 JS 注释抹成空白但保留换行 —— 后续要按字符位置定位，行号不能漂。"""
    src = re.sub(r"/\*.*?\*/", lambda m: "\n" * m.group(0).count("\n"), src, flags=re.S)
    src = re.sub(r"(?m)^\s*//.*$", lambda m: "\n" * m.group(0).count("\n"), src)
    return src


def check_uni_promise_chain(rel, src, issues):
    """E18：uni.request/uploadFile/downloadFile 返回的是 RequestTask，不能 .then。

    真实故障：utils/request.js 写成 `uni.request({...}).then(...)`，
    运行时报 `TypeError: uni.request(...).then is not a function` ——
    编译期完全不报，所有接口在发出前就失败；而登录页的兜底文案又把这类失败说成
    「账号或密码错误」，排查方向被带偏了整整一轮。
    """
    src = blank_js_comments(src)
    apis = ("uni.request(", "uni.uploadFile(", "uni.downloadFile(", "uni.connectSocket(")
    for api in apis:
        idx = 0
        while True:
            i = src.find(api, idx)
            if i < 0:
                break
            start = i + len(api) - 1
            depth = 0
            end = -1
            for k in range(start, len(src)):
                c = src[k]
                if c == "(":
                    depth += 1
                elif c == ")":
                    depth -= 1
                    if depth == 0:
                        end = k
                        break
            if end < 0:
                break
            j = end + 1
            while j < len(src) and src[j] in " \t\r\n":
                j += 1
            if src.startswith(".then", j):
                issues.append((
                    "E18", rel, src[:i].count("\n") + 1,
                    "%s 返回 RequestTask 不是 Promise，不能 .then → 包一层 new Promise 用 success/fail" % api[:-1]
                ))
                return
            idx = end


def check_template_refs(path, rel, src):
    """E9：模板引用了脚本未定义的标识符"""
    tpl_m = RE_TPL.search(src)
    script_m = RE_SCRIPT.search(src)
    if not tpl_m or not script_m:
        return []

    # 先剥模板注释：迁移说明里会写示例表达式（如 :class="['a', x]"），
    # 不剥会把它当成真实绑定，误报未定义变量。
    tpl = re.sub(r"<!--.*?-->", "", tpl_m.group(1), flags=re.S)
    script = script_m.group(1)
    available = defined_names(script)
    available.update(prop_names(strip_comments_src(script)))

    # v-for 引入的局部变量（(item, i) in list / item in list）
    for group in re.findall(r'v-for\s*=\s*"\(?([^)"]*?)\)?\s+(?:in|of)\s', tpl):
        for part in group.split(","):
            part = part.strip()
            if part and RE_IDENT.fullmatch(part):
                available.add(part)

    issues = []
    for name in sorted(template_idents(tpl)):
        if name in available or name in TPL_ALLOW:
            continue
        # 只看首字母小写的（组件用法是大驼峰/带横线，不在此列）
        if not name[0].islower():
            continue
        issues.append(("E9", rel, 1, "模板引用了未定义的变量：%s" % name))
    return issues


def check_scss_imports():
    """样式表互引检查（E7）。

    背景（真实故障）：uni.scss 里写了 `@import './styles/_vars.scss'`，
    uni-app x 会把 uni.scss 注入到每个页面样式块，且按「目标文件所在目录」解析相对路径，
    注入到 pages/mine/setting/index.uvue 后解析成 pages/mine/setting/styles/_vars.scss → 编译报错：
        [plugin:uts] Can't find stylesheet to import
    结论：uni.scss 与各 .scss 一律不准出现 @import，公共样式直接内联；
    .uvue 只允许 App.uvue 引一次入口样式表。
    """
    issues = []
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in
                       ("node_modules", "unpackage", "uni_modules", ".git", "scripts", "static")]
        for fn in filenames:
            path = os.path.join(dirpath, fn)
            rel = os.path.relpath(path, ROOT).replace("\\", "/")
            if fn.endswith(".scss"):
                code = strip_comments_src(open(path, encoding="utf-8", errors="ignore").read())
                if "@import" in code:
                    issues.append(("E7", rel, 1, "scss 文件内出现 @import（注入后会按目标文件目录解析而找不到）"))
            elif fn.endswith((".uvue", ".vue")) and fn != "App.uvue":
                src = open(path, encoding="utf-8", errors="ignore").read()
                for m in re.finditer(r"<style[^>]*>(.*?)</style>", src, re.S):
                    if "@import" in strip_comments_src(m.group(1)):
                        issues.append(("E7", rel, 1, "页面/组件样式里出现 @import（公共样式请走全局 base.scss）"))
                        break
    return issues


def strip_comments_src(src):
    src = re.sub(r"/\*.*?\*/", "", src, flags=re.S)
    src = re.sub(r"(?m)^\s*//.*$", "", src)
    return src


def main():
    root = ROOT
    if len(sys.argv) > 1 and os.path.isdir(sys.argv[1]):
        root = sys.argv[1]
    quiet = "--quiet" in sys.argv

    all_issues = []
    count = 0
    for path in walk_files(root):
        count += 1
        all_issues.extend(check_file(path))
    all_issues.extend(check_scss_imports())
    for path in walk_files(root):
        rel = os.path.relpath(path, root).replace('\\', '/')
        src = open(path, 'r', encoding='utf-8', errors='ignore').read()
        all_issues.extend(check_template_refs(path, rel, src))

    # .js 单独跑一遍「运行时才炸」的规则。
    # ★ 为什么不能直接把 .js 塞进 walk_files：那套规则是给 uvue 写的
    #   （<style> / <template> / <script setup>），对纯 JS 要么无效要么误报
    #   （E5 会把每个 .js 都判成"选项式 API"）。而 E18 恰恰最常在 .js 里犯 ——
    #   本次就是 utils/request.js 写错了 uni.request 的 Promise 用法。
    for path in walk_js_files(root):
        rel = os.path.relpath(path, root).replace('\\', '/')
        src = open(path, 'r', encoding='utf-8', errors='ignore').read()
        js_issues = []
        check_uni_promise_chain(rel, src, js_issues)
        all_issues.extend(js_issues)
        count += 1

    errors = [i for i in all_issues if i[0].startswith("E")]
    warns = [i for i in all_issues if i[0].startswith("W")]

    if not quiet:
        print("检查 %d 个文件" % count)
        print("ERROR %d 项，WARN %d 项" % (len(errors), len(warns)))
        print("")

    for code, rel, line, msg in errors + warns:
        print("%-3s %s:%s  %s" % (code, rel, line, msg))

    if not errors and not warns and not quiet:
        print("通过：未发现违反十九条硬规则的写法。")

    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
