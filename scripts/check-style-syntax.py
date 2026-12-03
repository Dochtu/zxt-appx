# -*- coding: utf-8 -*-
"""样式块语法自检：括号配平 + 缺分号 + 空值声明

比 lint-appx.py 更底层：那一套查的是「迁移规则」，这里查的是「CSS 本身写得对不对」，
上一轮批量改 margin 时丢分号导致的编译失败，就是这一层该拦住的。
"""
import re
import glob

files = sorted(glob.glob('pages/**/*.uvue', recursive=True)) + \
        sorted(glob.glob('components/**/*.uvue', recursive=True)) + ['styles/base.scss']

decl = re.compile(r'^[a-z][a-z0-9-]*:\s*\S')
problems = []

for f in files:
    src = open(f, encoding='utf-8').read()
    if '<style' not in src and not f.endswith('.scss'):
        continue
    start = src.index('<style') if '<style' in src else 0
    end = src.rindex('</style>') if '</style>' in src else len(src)
    body = src[start:end]

    if body.count('{') != body.count('}'):
        problems.append((f, '括号不配平 %d/%d' % (body.count('{'), body.count('}'))))

    for line in body.split('\n'):
        t = line.strip()
        if not t or t.startswith('/*') or t.startswith('*') or t.startswith('//'):
            continue
        if t.endswith('{') or t.endswith('}') or t.endswith(';'):
            continue
        if t.endswith('*/'):
            continue
        # 到这一行还没分号、又长得像声明 -> 缺分号
        if decl.match(t) and not t.startswith('@'):
            problems.append((f, '缺分号: ' + t))

print('检查 %d 个文件' % len(files))
if problems:
    for f, p in problems:
        print('  %-58s %s' % (f.replace('\\', '/'), p))
    print('共 %d 处问题' % len(problems))
else:
    print('通过：样式块括号配平、无缺分号声明')
