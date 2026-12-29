#!/usr/bin/env python3
"""生成菜单栏 template 图标 —— 与应用图标是同一枚光圈（aperture）的线稿版。

图形构成与应用图标（scripts/gen_appicon.py）逐元素对应：
    外环   +   内六边形（光圈孔）   +   六片刀片（从六边形顶点切向外环内侧）
应用图标里这三样都是白色实线（画在蓝紫渐变底板上）；菜单栏不能有底板、只能是
单色 template，所以这里把同一套几何按 22pt 重新配比后画成黑色线稿：

    外环半径   0.44 × 画布（22pt 下外径约 19px，撑满菜单栏行高）
    线宽       0.068 × 画布（22pt 下约 1.5px；再粗刀片会和外环糊成一片，实测 0.090 会变成"齿轮"）
    六边形半径 0.42 × 外环（应用图标是 0.44，同构）
    刀片       从六边形顶点出发，+62° 方向切到外环内侧（与应用图标同角度）

客观限制（实测）：菜单栏图标是 22pt 单色 template，系统按深/浅色菜单栏自动反色，
只有 alpha 有意义；应用图标的渐变底板与 1024px 细节无法带过来。

用法：python3 scripts/gen_trayicon.py
"""
import math
import os
from PIL import Image, ImageDraw

OUT = os.path.join(os.path.dirname(__file__), '..', 'src', 'assets')
SS = 8                 # 超采样倍数
BASE = 44              # 设计画布（@2x，菜单栏按 22pt 显示）

CX = CY = BASE / 2.0
AP_R = BASE * 0.44     # 外环半径
AP_STROKE = BASE * 0.068   # 线宽
HEX_RATIO = 0.42       # 六边形半径 / 外环半径（应用图标为 0.44）
BLADE_SWEEP = 62       # 刀片张角（与应用图标一致）


def pt(ang, r):
    return CX + math.cos(math.radians(ang)) * r, CY + math.sin(math.radians(ang)) * r


def build(size):
    n = size * SS
    k = n / BASE
    img = Image.new('L', (n, n), 0)
    d = ImageDraw.Draw(img)
    R = AP_R
    w = AP_STROKE
    HR = R * HEX_RATIO
    W = max(2, int(round(w * k)))

    # 外环
    d.ellipse([(CX - R) * k, (CY - R) * k, (CX + R) * k, (CY + R) * k],
              outline=255, width=W)
    # 内六边形：光圈孔的边界
    hexv = [pt(60 * i - 90, HR) for i in range(6)]
    d.line([(x * k, y * k) for (x, y) in hexv] + [(hexv[0][0] * k, hexv[0][1] * k)],
           fill=255, width=W, joint='curve')
    # 六片刀片：从六边形顶点切向外环内侧
    inner = R - w * 0.5
    for i in range(6):
        x1, y1 = pt(60 * i - 90, HR)
        x2, y2 = pt(60 * i - 90 + BLADE_SWEEP, inner)
        d.line([(x1 * k, y1 * k), (x2 * k, y2 * k)], fill=255, width=W)

    return img.resize((size, size), Image.LANCZOS)


for size, name in ((44, 'trayTemplate@2x.png'), (22, 'trayTemplate.png')):
    a = build(size)
    out = Image.merge('RGBA', [
        Image.new('L', a.size, 0), Image.new('L', a.size, 0),
        Image.new('L', a.size, 0), a,
    ])
    path = os.path.join(OUT, name)
    out.save(path)
    print('wrote', path, out.size)
