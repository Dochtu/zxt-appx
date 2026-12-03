#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
生成 uni-push 的 Android 通知图标资源（幂等，可重复执行）。

为什么需要：
  Android 5.0+ 通知栏小图标只取 PNG 的 alpha 通道并强制染色，
  彩色图会变成一个纯色方块。所以 push_small.png 必须是「白色剪影 + 透明背景」。
  老工程把彩色插画 static/LM.png 直接填进 manifest 的 small 图标位，
  真机上显示的就是个方块，这里按规范重做。

输入：static/icons/1024x1024.png（应用图标，RGBA）
输出：nativeResources/android/res/drawable-*/push.png 和 push_small.png
      push.png       通知大图（彩色原图，缩放到各密度）
      push_small.png 通知小图标（白色剪影，去掉底部文字，只留盾牌主体）
"""
import os
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, 'static', 'icons', '1024x1024.png')
RES = os.path.join(ROOT, 'nativeResources', 'android', 'res')

# 小图标只保留盾牌主体，裁掉「智巡通」与下方副标题：
# 原图 1024 高，文字大约从 62% 处开始，18~36px 下文字会糊成一团噪点。
TEXT_TOP_RATIO = 0.615

# drawable 密度 -> (push.png 尺寸, push_small.png 尺寸)
DENSITIES = {
    'ldpi': (48, 18),
    'mdpi': (64, 24),
    'hdpi': (96, 36),
    'xhdpi': (128, 48),
    'xxhdpi': (192, 72),
    'xxxhdpi': (None, 96),   # 官方只要求 xxxhdpi 提供 push_small
}

PADDING_RATIO = 0.06


def build_small_mask(src):
    """把彩色图标转成「图形=255、背景=0」的 mask，并裁掉底部文字。"""
    w, h = src.size
    px = src.load()
    mask = Image.new('L', (w, h), 0)
    mp = mask.load()
    limit = int(h * TEXT_TOP_RATIO)

    for y in range(limit):
        for x in range(w):
            r, g, b, a = px[x, y]
            if a < 20:
                continue
            mx, mn = max(r, g, b), min(r, g, b)
            # 背景是从白到浅灰的渐变：饱和度极低且亮度高，两者都不满足才算图形
            if (mx - mn) > 28 or mx < 190:
                mp[x, y] = 255

    bbox = mask.getbbox()
    if not bbox:
        raise SystemExit('未能从 %s 提取出图形轮廓' % SRC)
    return mask.crop(bbox)


def to_white(mask):
    """mask -> 纯白剪影（RGB 全白，alpha 取 mask）。"""
    white = Image.new('RGBA', mask.size, (255, 255, 255, 0))
    white.putalpha(mask)
    return white


def square(image, size, harden=False):
    """按长边等比缩放并居中到透明方形画布，四周留 PADDING_RATIO 边距。

    harden=True 时对 alpha 做二值化：
    小尺寸下细线抗锯齿后会留下半透明灰点，真机通知栏上看着像脏点，
    化实后边缘干脆、形状更容易辨认。
    注意别加膨胀（MaxFilter）——实测 18/24px 膨胀一次就糊成一坨白块，
    反而是把细节吃掉。
    """
    inner = max(1, int(size * (1 - PADDING_RATIO * 2)))
    w, h = image.size
    scale = min(inner / w, inner / h)
    resized = image.resize((max(1, round(w * scale)), max(1, round(h * scale))), Image.LANCZOS)

    if harden:
        alpha = resized.getchannel('A').point(lambda v: 255 if v > 96 else 0)
        resized.putalpha(alpha)

    canvas = Image.new('RGBA', (size, size), (255, 255, 255, 0))
    canvas.paste(resized, ((size - resized.size[0]) // 2, (size - resized.size[1]) // 2))
    return canvas


def main():
    src = Image.open(SRC).convert('RGBA')
    silhouette = to_white(build_small_mask(src))

    for density, (big_size, small_size) in DENSITIES.items():
        out_dir = os.path.join(RES, 'drawable-' + density)
        os.makedirs(out_dir, exist_ok=True)

        if big_size:
            big = square(src, big_size)
            big.save(os.path.join(out_dir, 'push.png'), optimize=True)

        small = square(silhouette, small_size, harden=True)
        small.save(os.path.join(out_dir, 'push_small.png'), optimize=True)

        print('drawable-%-8s push.png=%-4s push_small.png=%s'
              % (density, big_size or '-', small_size))


if __name__ == '__main__':
    main()
