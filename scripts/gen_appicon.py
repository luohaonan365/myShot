#!/usr/bin/env python3
"""生成应用图标（1024×1024，纯标准库，不依赖 PIL）。

设计：macOS 圆角方形 + 对角渐变（蓝 → 紫），中间一枚白色光圈（aperture）。
光圈 = 外环 + 内六边形 + 六片旋转的叶片，16px 下仍能看出是「镜头/快门」，
比「方框 + 小圆点」更不容易在小尺寸下糊成一团。

用法：python3 scripts/gen_appicon.py [输出路径]
"""
import math
import os
import struct
import sys
import zlib

SIZE = 1024


def write_png(path, w, h, rows):
    raw = b''.join(b'\x00' + bytes(r) for r in rows)

    def chunk(tag, data):
        c = struct.pack('>I', len(data)) + tag + data
        return c + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)

    png = b'\x89PNG\r\n\x1a\n'
    png += chunk(b'IHDR', struct.pack('>IIBBBBB', w, h, 8, 6, 0, 0, 0))
    png += chunk(b'IDAT', zlib.compress(raw, 9))
    png += chunk(b'IEND', b'')
    with open(path, 'wb') as f:
        f.write(png)


def rrect_sdf(x, y, cx, cy, hw, hh, r):
    qx = abs(x - cx) - (hw - r)
    qy = abs(y - cy) - (hh - r)
    ax, ay = max(qx, 0.0), max(qy, 0.0)
    return math.hypot(ax, ay) + min(max(qx, qy), 0.0) - r


def seg_dist(px, py, x1, y1, x2, y2):
    dx, dy = x2 - x1, y2 - y1
    den = dx * dx + dy * dy
    t = 0.0 if den == 0 else max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / den))
    return math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))


def lerp(a, b, t):
    return a + (b - a) * t


def smoothstep(e0, e1, x):
    t = max(0.0, min(1.0, (x - e0) / (e1 - e0)))
    return t * t * (3 - 2 * t)


# ---- 图标几何（以 1024 画布标定）----
PAD = 100.0                     # 圆角方形四周留白（macOS 图标网格）
BOX = SIZE - PAD * 2            # 824
CX = CY = SIZE / 2.0
RADIUS = BOX * 0.2237           # ≈184，接近 macOS 的 squircle 观感

AP_R = BOX * 0.300              # 光圈外径
AP_STROKE = BOX * 0.046         # 线宽（32px 下仍有 1.2px，不会糊掉）
HEX_R = BOX * 0.132             # 内六边形半径


def hex_vertex(k, radius):
    a = math.radians(60 * k - 90)
    return CX + math.cos(a) * radius, CY + math.sin(a) * radius


def build_aperture_segments():
    """光圈 = 外环 + 六条与内切圆相切的弦。

    用「相切的弦」而不是「从中心放射的线」：六条弦两两相交，自然围出一个
    六边形光圈孔，边缘又都落在圆环上，缩小后不会出现一条穿过中心的怪线。
    """
    segs = []
    # 外环：96 段折线近似圆
    for k in range(96):
        a1 = math.radians(k * 360 / 96)
        a2 = math.radians((k + 1) * 360 / 96)
        segs.append((CX + math.cos(a1) * AP_R, CY + math.sin(a1) * AP_R,
                     CX + math.cos(a2) * AP_R, CY + math.sin(a2) * AP_R))
    # 内六边形：光圈孔的边界
    for k in range(6):
        x1, y1 = hex_vertex(k, HEX_R)
        x2, y2 = hex_vertex((k + 1) % 6, HEX_R)
        segs.append((x1, y1, x2, y2))
    # 六片刀片：从六边形顶点切向外环内侧，形成旋转的刀片
    inner = AP_R - AP_STROKE * 0.5
    for k in range(6):
        x1, y1 = hex_vertex(k, HEX_R)
        a = math.radians(60 * k - 90 + 62)
        segs.append((x1, y1, CX + math.cos(a) * inner, CY + math.sin(a) * inner))
    return segs


def render():
    segs = build_aperture_segments()
    half = AP_STROKE / 2.0
    reach = AP_R + AP_STROKE
    rows = []
    c0 = (0x3B, 0x82, 0xF6)     # 蓝
    c1 = (0x7C, 0x3A, 0xED)     # 紫
    for y in range(SIZE):
        row = []
        dy = y - CY
        near_row = abs(dy) < reach          # 这一行是否可能碰到光圈
        for x in range(SIZE):
            d_bg = rrect_sdf(x, y, CX, CY, BOX / 2, BOX / 2, RADIUS)
            if d_bg > 0:
                row += [0, 0, 0, 0]
                continue
            t = ((x - PAD) + (y - PAD)) / (BOX * 2)
            t = 0.0 if t < 0 else (1.0 if t > 1 else t)
            r = lerp(c0[0], c1[0], t)
            g = lerp(c0[1], c1[1], t)
            b = lerp(c0[2], c1[2], t)
            hi = smoothstep(0.55, 0.0, y / SIZE) * 0.16
            r, g, b = lerp(r, 255, hi), lerp(g, 255, hi), lerp(b, 255, hi)
            lo = smoothstep(0.55, 1.0, y / SIZE) * 0.10
            r, g, b = lerp(r, 0, lo), lerp(g, 0, lo), lerp(b, 0, lo)
            # 上沿一圈细高光：macOS 图标常见的「玻璃边」，让圆角不至于糊成一块
            rim = smoothstep(-2.5, 0.0, d_bg) * smoothstep(0.62, 0.0, y / SIZE) * 0.30
            if rim > 0:
                r, g, b = lerp(r, 255, rim), lerp(g, 255, rim), lerp(b, 255, rim)

            if near_row:
                dx = x - CX
                if dx * dx + dy * dy < reach * reach:
                    best = 1e9
                    for (x1, y1, x2, y2) in segs:
                        d = seg_dist(x, y, x1, y1, x2, y2)
                        if d < best:
                            best = d
                            if best <= 0:
                                break
                    # 解析抗锯齿：距离笔画中心小于半宽即覆盖，边缘 1px 过渡
                    w = half + 0.5 - best
                    if w > 0:
                        w = 1.0 if w > 1 else w
                        r, g, b = lerp(r, 255, w), lerp(g, 255, w), lerp(b, 255, w)
            row += [int(round(r)), int(round(g)), int(round(b)), 255]
        rows.append(row)
    return rows


if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(
        os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'assets', 'appicon.png')
    write_png(out, SIZE, SIZE, render())
    print('written', os.path.normpath(out))
