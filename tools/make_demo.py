#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
生成一组示例照片，方便第一次打开时看到效果。
想清空示例：直接删掉 photos/ 下的三个 demo 文件夹，再运行 python tools/scan.py

用法：
    python tools/make_demo.py
"""
import math
import random
from datetime import datetime, timedelta
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parent.parent
PHOTOS = ROOT / "photos"
W, H = 1400, 933

ALBUMS = [
    {
        "folder": "demo-春节团聚",
        "meta": {"name": "春节团聚", "desc": "年夜饭、贴春联、客厅里的笑声", "date": "2025-01-29"},
        "palettes": [
            ((255, 214, 170), (240, 120, 90), (120, 30, 40)),
            ((255, 232, 200), (250, 160, 110), (90, 40, 50)),
            ((255, 205, 190), (225, 90, 100), (70, 25, 45)),
        ],
        "count": 6,
        "start": datetime(2025, 1, 28, 18, 30),
        "step": timedelta(hours=3, minutes=20),
        "kind": "warm",
    },
    {
        "folder": "demo-周末郊游",
        "meta": {"name": "周末郊游", "desc": "爬山、野餐、湖边的风", "date": "2025-04-12"},
        "palettes": [
            ((190, 228, 255), (120, 180, 230), (40, 90, 110)),
            ((215, 240, 235), (120, 190, 160), (40, 80, 70)),
            ((255, 240, 205), (250, 190, 120), (70, 70, 90)),
        ],
        "count": 5,
        "start": datetime(2025, 4, 12, 9, 15),
        "step": timedelta(hours=1, minutes=40),
        "kind": "landscape",
    },
    {
        "folder": "demo-日常碎片",
        "meta": {"name": "日常碎片", "desc": "窗台、早餐、傍晚的阳台", "date": "2025-06-21"},
        "palettes": [
            ((250, 236, 222), (225, 185, 160), (110, 85, 80)),
            ((232, 240, 250), (170, 190, 220), (80, 90, 120)),
            ((255, 226, 210), (240, 150, 130), (90, 60, 70)),
        ],
        "count": 5,
        "start": datetime(2025, 6, 20, 8, 5),
        "step": timedelta(hours=5, minutes=10),
        "kind": "still",
    },
]


def lerp(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def vertical_gradient(size, top, bottom):
    w, h = size
    img = Image.new("RGB", (1, h))
    px = img.load()
    for y in range(h):
        px[0, y] = lerp(top, bottom, y / max(1, h - 1))
    return img.resize((w, h), Image.BILINEAR)


def hills(draw, w, h, color, seed, layers=3, base=0.62):
    rnd = random.Random(seed)
    for layer in range(layers):
        depth = layer / max(1, layers - 1)
        shade = lerp(color, (255, 255, 255), 0.18 * (1 - depth))
        y0 = h * (base + 0.08 * layer)
        amp = h * 0.07 * (1 + depth)
        freq = 1.2 + layer * 0.9
        phase = rnd.uniform(0, math.tau)
        points = [(0, h)]
        for x in range(0, w + 8, 8):
            y = y0 + math.sin(x / w * math.tau * freq + phase) * amp
            points.append((x, y))
        points.append((w, h))
        draw.polygon(points, fill=shade)


def bokeh(draw, w, h, color, seed, n=26):
    rnd = random.Random(seed)
    for _ in range(n):
        r = rnd.randint(14, 70)
        x = rnd.randint(0, w)
        y = rnd.randint(0, int(h * 0.7))
        t = rnd.uniform(0.15, 0.5)
        draw.ellipse([x - r, y - r, x + r, y + r], fill=lerp(color, (255, 255, 255), t))


def sun(draw, w, h, cx, cy, r, color):
    for i in range(8, 0, -1):
        rr = r * (1 + i * 0.35)
        draw.ellipse([cx - rr, cy - rr, cx + rr, cy + rr], fill=lerp(color, (255, 255, 255), 0.06 * i))
    draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=lerp(color, (255, 255, 255), 0.75))


def table_scene(draw, w, h, palette, seed):
    """俯视的圆桌：一圈盘子加双筷子。"""
    rnd = random.Random(seed)
    cx, cy = w * 0.5, h * 0.52
    radius = min(w, h) * 0.36
    draw.ellipse([cx - radius, cy - radius, cx + radius, cy + radius], fill=lerp(palette[2], (255, 255, 255), 0.25))
    draw.ellipse([cx - radius * 0.9, cy - radius * 0.9, cx + radius * 0.9, cy + radius * 0.9], fill=lerp(palette[1], (255, 255, 255), 0.35))
    for i in range(8):
        ang = i / 8 * math.tau + rnd.uniform(-0.1, 0.1)
        px = cx + math.cos(ang) * radius * 0.58
        py = cy + math.sin(ang) * radius * 0.58
        r = radius * 0.2
        draw.ellipse([px - r, py - r, px + r, py + r], fill=(255, 250, 244))
        food = lerp(palette[1], palette[2], rnd.uniform(0, 1))
        r2 = r * 0.62
        draw.ellipse([px - r2, py - r2, px + r2, py + r2], fill=food)
    r = radius * 0.3
    draw.ellipse([cx - r, cy - r, cx + r, cy + r], fill=(255, 248, 236))
    draw.ellipse([cx - r * 0.6, cy - r * 0.6, cx + r * 0.6, cy + r * 0.6], fill=lerp(palette[0], palette[1], 0.5))


def still_scene(draw, w, h, palette, seed):
    """窗台静物：窗框、窗外的光、桌上的杯子。"""
    rnd = random.Random(seed)
    win_w, win_h = w * 0.34, h * 0.5
    x0, y0 = w * 0.12, h * 0.12
    draw.rectangle([x0, y0, x0 + win_w, y0 + win_h], fill=lerp(palette[0], (255, 255, 255), 0.5))
    draw.rectangle([x0 + win_w / 2 - 4, y0, x0 + win_w / 2 + 4, y0 + win_h], fill=lerp(palette[2], (255, 255, 255), 0.6))
    draw.rectangle([x0, y0 + win_h / 2 - 4, x0 + win_w, y0 + win_h / 2 + 4], fill=lerp(palette[2], (255, 255, 255), 0.6))
    draw.rectangle([0, h * 0.72, w, h], fill=lerp(palette[2], (255, 255, 255), 0.2))
    for i in range(3):
        cx = w * (0.62 + i * 0.11)
        cw = w * 0.06
        ch = h * (0.14 + rnd.uniform(0, 0.06))
        draw.rounded_rectangle([cx, h * 0.72 - ch, cx + cw, h * 0.72], radius=int(cw * 0.3), fill=lerp(palette[1], (255, 255, 255), 0.4))
    sun(draw, w, h, w * 0.8, h * 0.24, w * 0.04, palette[1])


def make_photo(path, palette, kind, seed):
    img = vertical_gradient((W, H), palette[0], lerp(palette[0], palette[1], 0.55))
    draw = ImageDraw.Draw(img, "RGBA")
    if kind == "warm":
        bokeh(draw, W, H, palette[1], seed)
        table_scene(draw, W, H, palette, seed)
    elif kind == "landscape":
        sun(draw, W, H, W * (0.2 + 0.6 * ((seed * 37) % 10) / 10), H * 0.26, W * 0.035, palette[1])
        hills(draw, W, H, palette[2], seed)
    else:
        still_scene(draw, W, H, palette, seed)
    img = img.filter(ImageFilter.GaussianBlur(0.6))
    img.save(path, "JPEG", quality=84, optimize=True)


def main():
    for album in ALBUMS:
        folder = PHOTOS / album["folder"]
        folder.mkdir(parents=True, exist_ok=True)
        import json

        (folder / "album.json").write_text(json.dumps(album["meta"], ensure_ascii=False, indent=1), encoding="utf-8")
        for i in range(album["count"]):
            dt = album["start"] + album["step"] * i
            name = f"IMG_{dt.strftime('%Y%m%d_%H%M%S')}.jpg"
            palette = album["palettes"][i % len(album["palettes"])]
            make_photo(folder / name, palette, album["kind"], seed=hash((album["folder"], i)) & 0xFFFF)
        print(f"  + {album['meta']['name']}：{album['count']} 张")
    print("示例照片已生成，接着运行：python tools/scan.py")


if __name__ == "__main__":
    main()
