# -*- coding: utf-8 -*-
"""修复「页面滑不动 + 底部内容被截断」

根因：
    页面根容器写的是 `flex: 1`，它等价于 `flex: 1 1 0%`。
    其中 `flex-basis: 0` 意味着高度只取「分配到的剩余空间」（≈视口高度），而不是内容高度；
    内容一旦超过一屏，超出部分既不撑高根容器、也不计入页面滚动高度，直接被裁掉 ——
    表现就是手指滑不动、最后一屏内容永远显示不全。

改法：
    `flex: 1` → `flex-grow: 1; flex-shrink: 0;`
    - basis 回到默认 auto：高度 = max(内容高度, 可用空间)，内容多高页面就多高，能正常滚动；
    - 内容不足一屏时 grow 仍撑满整屏，保证灰色页面底色不断。
    flex-shrink: 0 同时禁止内容被压扁（App 端 min-height 默认 0，允许压到 0）。

不动的页面（根节点本身就是竖向 scroll-view，或页面里已有需要确定高度的 scroll-view）：
    pages/bootstrap、pages/index、pages/notice、pages/cycleInspection
"""
import re
import sys

# (文件, 页面根类名)
TARGETS = [
    ('pages/home/index.uvue', '.home'),
    ('pages/work/index.uvue', '.work-page'),
    ('pages/mine/index.uvue', '.mine'),
    ('pages/ledger/index.uvue', '.lg'),
    ('pages/taskView/index.uvue', '.tv'),
    ('pages/taskReply/index.uvue', '.trp'),
    ('pages/safety/fill/index.uvue', '.sfp'),
    ('pages/safety/formDetail/index.uvue', '.fd'),
    ('pages/safety/archive/index.uvue', '.ar'),
    ('pages/safety/dailyReview/index.uvue', '.dr'),
    ('pages/safety/todo/index.uvue', '.td'),
    ('pages/safety/my/index.uvue', '.my'),
    ('pages/college/index.uvue', '.college-page'),
    ('pages/common/agreement/index.uvue', '.agreement-page'),
    ('pages/mine/about/index.uvue', '.about'),
    ('pages/mine/pwd/index.uvue', '.pwd'),
    ('pages/mine/watermark/index.uvue', '.wm'),
    ('pages/mine/info/index.uvue', '.page'),
    ('pages/mine/avatar/index.uvue', '.av'),
    ('pages/login/index.uvue', '.login'),
]

REPLACEMENT = ('flex-grow: 1;\n'
               '    /* 不能用 flex: 1 简写 —— 它等价于 flex: 1 1 0%，basis 为 0 时\n'
               '       高度只等于视口高度，内容超出一屏既不撑高页面也不可滚动，\n'
               '       表现为「滑不动 + 底部被切」。basis auto 才能让页面随内容变高 */\n'
               '    flex-shrink: 0;')

done, miss = 0, []
for f, cls in TARGETS:
    src = open(f, encoding='utf-8').read()
    m = re.search(r'(\n  ' + re.escape(cls) + r' \{\n)(.*?)(\n  \})', src, re.S)
    if not m:
        miss.append((f, cls, '找不到规则块'))
        continue
    body = m.group(2)
    if 'flex: 1;' not in body:
        miss.append((f, cls, '块内没有 flex: 1;'))
        continue
    new_body = body.replace('flex: 1;', REPLACEMENT, 1)
    src = src[:m.start(2)] + new_body + src[m.end(2):]
    open(f, 'w', encoding='utf-8').write(src)
    done += 1

print('已修复 %d 个页面' % done)
for f, cls, why in miss:
    print('  跳过', f, cls, '|', why)
