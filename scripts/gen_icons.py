#!/usr/bin/env python3
"""生成菜单栏模板图标与应用图标（纯标准库，不依赖 PIL）。"""
import zlib, struct, os, math

OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'src', 'assets')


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


def coverage(fn, x, y, n=4):
    """fn(x,y) 返回 [0,1] 覆盖率，做 n×n 超采样"""
    acc = 0.0
    for i in range(n):
        for j in range(n):
            acc += fn(x + (i + 0.5) / n, y + (j + 0.5) / n)
    return acc / (n * n)


def seg_dist(px, py, x1, y1, x2, y2):
    dx, dy = x2 - x1, y2 - y1
    den = dx * dx + dy * dy
    t = 0.0 if den == 0 else max(0.0, min(1.0, ((px - x1) * dx + (py - y1) * dy) / den))
    return math.hypot(px - (x1 + t * dx), py - (y1 + t * dy))


def tray_icon(size=44):
    """四个取景角标：18px 下依然一眼能看出是「截图」。

    早期版本是「方框 + 右下小方块」，缩小到 18px 后小方块糊成一个缺角，
    看着像图标画坏了，所以改成四角括号。
    """
    u = size / 44.0                # 所有尺寸按 44 画布标定，再等比缩放
    half = 2.2 * u                 # 线宽 4.4 的一半
    inset = 10.0 * u               # 描边中心线到画布边的距离
    arm = 7.0 * u                  # 每个角伸出的臂长（留出中段空隙才像角标）
    a, b = inset, size - inset     # 框的左上 / 右下中心线
    corners = [
        (a, a, 1, 1),   # 左上：(x, y, 向右, 向下)
        (b, a, -1, 1),  # 右上
        (a, b, 1, -1),  # 左下
        (b, b, -1, -1), # 右下
    ]
    rows = []
    for y in range(size):
        row = []
        for x in range(size):
            def cov(px, py):
                for (cx, cy, sx, sy) in corners:
                    if seg_dist(px, py, cx, cy, cx + sx * arm, cy) <= half:
                        return 1.0
                    if seg_dist(px, py, cx, cy, cx, cy + sy * arm) <= half:
                        return 1.0
                return 0.0
            v = coverage(cov, x, y)
            row += [0, 0, 0, int(round(v * 255))]
        rows.append(row)
    return rows


def app_icon(size=512):
    rows = []
    c = size / 2
    for y in range(size):
        row = []
        for x in range(size):
            d_bg = rrect_sdf(x, y, c, c, c - 8, c - 8, size * 0.222)
            inside = 1.0 if d_bg < 0 else 0.0
            if not inside:
                row += [0, 0, 0, 0]
                continue
            # 竖向渐变
            t = y / size
            r0, g0, b0 = 0x53, 0x9B, 0xFF
            r1, g1, b1 = 0x1B, 0x45, 0xD6
            r = int(r0 + (r1 - r0) * t); g = int(g0 + (g1 - g0) * t); b = int(b0 + (b1 - b0) * t)
            # 白色取景框
            d_o = rrect_sdf(x, y, c, c - size * 0.02, size * 0.30, size * 0.225, size * 0.055)
            d_i = rrect_sdf(x, y, c, c - size * 0.02, size * 0.235, size * 0.16, size * 0.038)
            frame = 1.0 if (d_o < 0 and d_i > 0) else 0.0
            dot = 1.0 if math.hypot(x - c, y - (c - size * 0.02)) < size * 0.062 else 0.0
            w = max(frame, dot)
            if w > 0:
                r = int(r + (255 - r) * w); g = int(g + (255 - g) * w); b = int(b + (255 - b) * w)
            row += [r, g, b, 255]
        rows.append(row)
    return rows


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    # 1x / 2x 两份，macOS 才会按 18pt 渲染而不是把大图缩糊
    write_png(os.path.join(OUT, 'trayTemplate.png'), 18, 18, tray_icon(18))
    write_png(os.path.join(OUT, 'trayTemplate@2x.png'), 36, 36, tray_icon(36))
    write_png(os.path.join(OUT, 'appicon.png'), 512, 512, app_icon(512))
    print('icons written to', os.path.normpath(OUT))
