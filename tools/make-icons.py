#!/usr/bin/env python3
"""Генерация иконок расширения без внешних зависимостей.

Рисуем через знаковые функции расстояния (SDF): скруглённый квадрат с градиентом
и белая галочка. Сглаживание получается аналитически из расстояния до фигуры.

    python3 tools/make-icons.py
"""

import math
import os
import struct
import zlib

OUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "icons")
SIZES = (16, 32, 48, 128)

# Индиго-градиент, как акцент в интерфейсе расширения.
TOP = (99, 102, 241)
BOTTOM = (67, 56, 202)


def rounded_box_sdf(px, py, half, radius):
    """Расстояние до скруглённого квадрата с центром в нуле."""
    qx = abs(px) - half + radius
    qy = abs(py) - half + radius
    outside = math.hypot(max(qx, 0.0), max(qy, 0.0))
    inside = min(max(qx, qy), 0.0)
    return outside + inside - radius


def segment_sdf(px, py, ax, ay, bx, by):
    """Расстояние до отрезка ab."""
    vx, vy = bx - ax, by - ay
    wx, wy = px - ax, py - ay
    denom = vx * vx + vy * vy
    t = 0.0 if denom == 0 else max(0.0, min(1.0, (wx * vx + wy * vy) / denom))
    return math.hypot(wx - t * vx, wy - t * vy)


def coverage(distance, aa=0.7):
    """Расстояние -> альфа с мягким краем."""
    return max(0.0, min(1.0, 0.5 - distance / aa))


def render(size):
    """Возвращает RGBA-байты изображения size x size."""
    half = size / 2.0
    box_half = half * 0.94
    radius = size * 0.24

    # Галочка в долях от размера иконки.
    pts = [(0.26, 0.52), (0.43, 0.70), (0.75, 0.32)]
    seg = [(x * size, y * size) for x, y in pts]
    stroke = max(1.0, size * 0.115) / 2.0

    rows = bytearray()
    for y in range(size):
        rows.append(0)  # тип фильтра строки PNG
        py = y + 0.5
        # Вертикальный градиент фона.
        t = py / size
        bg = tuple(round(TOP[i] + (BOTTOM[i] - TOP[i]) * t) for i in range(3))
        for x in range(size):
            px = x + 0.5
            a_box = coverage(rounded_box_sdf(px - half, py - half, box_half, radius))

            d_check = min(
                segment_sdf(px, py, seg[0][0], seg[0][1], seg[1][0], seg[1][1]),
                segment_sdf(px, py, seg[1][0], seg[1][1], seg[2][0], seg[2][1]),
            )
            a_check = coverage(d_check - stroke)

            r = round(bg[0] + (255 - bg[0]) * a_check)
            g = round(bg[1] + (255 - bg[1]) * a_check)
            b = round(bg[2] + (255 - bg[2]) * a_check)
            rows += bytes((r, g, b, round(a_box * 255)))
    return bytes(rows)


def chunk(tag, data):
    return (
        struct.pack(">I", len(data))
        + tag
        + data
        + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)
    )


def write_png(path, size, raw):
    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)  # 8 бит, RGBA
    png = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", zlib.compress(raw, 9))
        + chunk(b"IEND", b"")
    )
    with open(path, "wb") as f:
        f.write(png)


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    for size in SIZES:
        path = os.path.join(OUT_DIR, f"icon{size}.png")
        write_png(path, size, render(size))
        print(f"  {path}  ({os.path.getsize(path)} байт)")


if __name__ == "__main__":
    main()
