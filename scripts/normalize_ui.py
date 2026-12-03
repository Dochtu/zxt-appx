# -*- coding: utf-8 -*-
"""全工程 UI 取值归一化（只改颜色/字号/圆角/阴影四类 token，不动结构与业务逻辑）

用法：
    python scripts/normalize_ui.py          # 试运行，只打印将改动多少处
    python scripts/normalize_ui.py --write  # 真正写回文件
"""
import re
import sys
import glob

WRITE = '--write' in sys.argv

# ---- 文字色：79 种收敛到 11 个语义色 ----
TEXT_COLOR_MAP = {
    # 主文字
    '#303d4f': '#1f2533', '#333333': '#1f2533', '#1f2d3d': '#1f2533',
    '#1a2230': '#1f2533', '#3c4759': '#1f2533', '#172033': '#1f2533',
    '#1d2b47': '#1f2533', '#0c2a5e': '#1f2533', '#444444': '#1f2533',
    '#555555': '#1f2533', '#000000': '#1f2533',
    # 次要文字
    '#4b5563': '#5f6b7d', '#5b6472': '#5f6b7d', '#666666': '#5f6b7d',
    '#5f6878': '#5f6b7d', '#4a5568': '#5f6b7d', '#6b7f9e': '#5f6b7d',
    '#7b8794': '#5f6b7d', '#5a6b7f': '#5f6b7d',
    # 弱化文字
    '#9aa0aa': '#9aa3b1', '#8a94a6': '#9aa3b1', '#8a93a0': '#9aa3b1',
    '#8a96a8': '#9aa3b1', '#999999': '#9aa3b1', '#b6bcc6': '#9aa3b1',
    '#b8c0cc': '#9aa3b1', '#a8b0bd': '#9aa3b1', '#8b95a5': '#9aa3b1',
    '#8792a2': '#9aa3b1', '#96a1b2': '#9aa3b1', '#aab3c0': '#9aa3b1',
    '#b0b6bf': '#9aa3b1', '#b6bdc9': '#9aa3b1', '#b7b7b7': '#9aa3b1',
    '#9aa4b2': '#9aa3b1', '#7a90ad': '#9aa3b1',
    # 占位/禁用（比弱化再淡一档，单独保留）
    '#c2c6cf': '#c2c6cf', '#c3c9d3': '#c2c6cf', '#c6cdd8': '#c2c6cf',
    '#c3ccd9': '#c2c6cf', '#c3cad6': '#c2c6cf', '#d5dae2': '#c2c6cf',
    '#d1d5db': '#c2c6cf',
    # 品牌蓝的各种方言
    '#3b82f6': '#1d6df2', '#1677ff': '#1d6df2', '#007aff': '#1d6df2',
    '#1890ff': '#1d6df2', '#2563eb': '#1d6df2', '#1f6fea': '#1d6df2',
    '#1f6feb': '#1d6df2', '#2378ff': '#1d6df2', '#5878bc': '#1d6df2',
    '#4a6fa5': '#1d6df2', '#3a6bb5': '#1d6df2',
    # 语义色
    '#e74c3c': '#d93b33', '#dc2626': '#d93b33', '#ef4444': '#d93b33',
    '#d93025': '#d93b33', '#c45656': '#d93b33', '#a33a33': '#d93b33',
    '#52c41a': '#22a06b', '#059669': '#22a06b', '#2f8f5b': '#22a06b',
    '#ea580c': '#a86a1f', '#d98600': '#a86a1f', '#b45309': '#a86a1f',
    '#db6d36': '#a86a1f', '#6b4a12': '#a86a1f',
}

# ---- 字号：18 种收敛到 6 档 ----
FONT_MAP = {
    '18': '20', '21': '20',
    '23': '24', '26': '24',
    '27': '28', '29': '28', '30': '28',
    '34': '32',
    '36': '38', '40': '38', '42': '38', '46': '38',
}

# ---- 圆角：21 种收敛到 3 档（按半高成圆的 36/40/41/42/45/68 保持不动）----
RADIUS_MAP = {
    '12': '16', '14': '16',
    '18': '24', '20': '24', '22': '24', '26': '24', '28': '24', '32': '24',
}

# ---- 阴影：非品牌、非方向性的散值收敛到 2 档 ----
SHADOW_MAP = {
    '0 6rpx 20rpx rgba(31, 45, 61, 0.05)': '0 2rpx 12rpx rgba(34, 44, 70, 0.04)',
    '0 4rpx 18rpx rgba(34, 44, 70, 0.05)': '0 2rpx 12rpx rgba(34, 44, 70, 0.04)',
    '0 6rpx 18rpx rgba(31, 45, 61, 0.06)': '0 2rpx 12rpx rgba(34, 44, 70, 0.04)',
    '0 2rpx 8rpx rgba(0, 0, 0, 0.1)': '0 2rpx 12rpx rgba(34, 44, 70, 0.04)',
    '0 2rpx 6rpx rgba(0, 0, 0, 0.2)': '0 2rpx 12rpx rgba(34, 44, 70, 0.04)',
    '0 6rpx 24rpx rgba(0, 0, 0, 0.12)': '0 8rpx 24rpx rgba(34, 44, 70, 0.08)',
    '0 8rpx 24rpx rgba(31, 45, 61, 0.14)': '0 8rpx 24rpx rgba(34, 44, 70, 0.08)',
    '0 18rpx 48rpx rgba(23, 67, 148, 0.08)': '0 8rpx 24rpx rgba(34, 44, 70, 0.08)',
}

TEXT_COLOR_PAT = re.compile(r'(?<![-a-zA-Z])color:[ \t]*(#[0-9a-fA-F]{6})')
# 属性形式的 color，同样要排除 background-color="..." 这类尾巴
ATTR_COLOR_PAT = re.compile(r'(?<![-a-zA-Z])color="(#[0-9a-fA-F]{6})"')
FONT_PAT = re.compile(r'font-size:[ \t]*([0-9.]+)rpx')
RADIUS_PAT = re.compile(r'border-radius:[ \t]*([0-9.]+)rpx')
SHADOW_PAT = re.compile(r'box-shadow:[ \t]*([^;\n]+)')


def sub_colors(m):
    """只用于 `color: #xxx` 声明形式。"""
    hexv = m.group(1).lower()
    new = TEXT_COLOR_MAP.get(hexv)
    if not new or new == hexv:
        return m.group(0)
    return m.group(0).replace(m.group(1), new, 1)


def sub_attr_colors(m):
    """只用于模板里的 color="#xxx" 属性。

    ★ 必须整体重建字符串并补回闭合引号。
    曾经写成「前缀切片 + 新值」，切片恰好停在十六进制结束处，把结尾的 " 丢了，
    结果 25 处 app-icon 变成 color="#9aa3b1 />，模板直接语法错误。
    """
    hexv = m.group(1).lower()
    new = TEXT_COLOR_MAP.get(hexv)
    if not new or new == hexv:
        return m.group(0)
    return 'color="%s"' % new


def sub_font(m):
    new = FONT_MAP.get(m.group(1))
    return 'font-size: %srpx' % new if new else m.group(0)


def sub_radius(m):
    new = RADIUS_MAP.get(m.group(1))
    return 'border-radius: %srpx' % new if new else m.group(0)


def sub_shadow(m):
    raw = m.group(1).strip()
    new = SHADOW_MAP.get(raw)
    return 'box-shadow: %s' % new if new else m.group(0)


files = sorted(glob.glob('pages/**/*.uvue', recursive=True)) + \
        sorted(glob.glob('components/**/*.uvue', recursive=True)) + \
        ['styles/base.scss']

total = {'color': 0, 'font': 0, 'radius': 0, 'shadow': 0}
report = []

for f in files:
    with open(f, encoding='utf-8') as fh:
        src = fh.read()
    if f.endswith('.scss'):
        head, style = '', src
    elif '<style' in src:
        head, style = src[:src.index('<style')], src[src.index('<style'):]
    else:
        continue

    counts = {}
    for key, pat, fn in (('color', TEXT_COLOR_PAT, sub_colors),
                         ('color', ATTR_COLOR_PAT, sub_attr_colors),
                         ('font', FONT_PAT, sub_font),
                         ('radius', RADIUS_PAT, sub_radius),
                         ('shadow', SHADOW_PAT, sub_shadow)):
        hits = [m for m in pat.finditer(style) if fn(m) != m.group(0)]
        counts[key] = counts.get(key, 0) + len(hits)
        style = pat.sub(fn, style)
        # 颜色还要处理模板里的 color="#..." 属性
    head_hits = [m for m in ATTR_COLOR_PAT.finditer(head) if sub_attr_colors(m) != m.group(0)]
    if head_hits:
        counts['color'] = counts.get('color', 0) + len(head_hits)
        head = ATTR_COLOR_PAT.sub(sub_attr_colors, head)

    n = sum(counts.values())
    if n:
        report.append((f, counts, n))
        for k, v in counts.items():
            total[k] = total.get(k, 0) + v
        if WRITE:
            with open(f, 'w', encoding='utf-8') as fh:
                fh.write(head + style)

print('%-52s %s' % ('文件', '颜色/字号/圆角/阴影'))
for f, c, n in report:
    print('%-52s %s' % (f.replace('\\', '/'), c))
print('----')
print('共 %d 个文件，改动 %d 处：%s' % (len(report), sum(total.values()), total))
print('模式：%s' % ('已写入' if WRITE else '试运行（加 --write 才写入）'))
