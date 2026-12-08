#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把照片源文件夹（album.config.json 里的 photoRoot，默认就是项目里的 photos/）同步到 photos/，
生成缩略图并写出 js/data.js（网站读取的照片清单）。

用法：
    python tools/scan.py            同步 + 扫描
    python tools/scan.py --no-sync  只扫描 photos/，不同步

规则：
    <photoRoot>/<相册文件夹>/<照片>   一个文件夹 = 一个相册
    <photoRoot>/<照片>              直接放在根目录的照片归入 defaultAlbum
    <相册文件夹>/album.json         可选：{"name": "显示名", "desc": "一句话说明", "date": "2024-02-10"}
    photos/_thumbs/                 缩略图自动生成到这里，不用手动管

photoRoot 写成相对路径时按项目根目录算；它就是 photos/ 本身时不做同步（避免自己复制自己）。
照片源里的文件不会被改动，只会被复制一份到 photos/ 供网站和发布使用。
"""
import json
import os
import re
import shutil
import sys
from datetime import datetime
from pathlib import Path

try:
    from PIL import Image, ImageOps
except ImportError:
    print("缺少 Pillow，请先运行：pip install pillow")
    sys.exit(1)

ROOT = Path(__file__).resolve().parent.parent
PHOTOS = ROOT / "photos"
THUMBS = PHOTOS / "_thumbs"
OUT = ROOT / "js" / "data.js"
CONFIG = ROOT / "album.config.json"

EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp", ".avif"}
THUMB_SIZE = 520
THUMB_QUALITY = 80

Image.MAX_IMAGE_PIXELS = 120_000_000


def load_config():
    cfg = {}
    if CONFIG.exists():
        try:
            cfg = json.loads(CONFIG.read_text(encoding="utf-8"))
        except Exception as exc:
            print(f"  ! album.config.json 解析失败，用默认值：{exc}")
    # 环境变量优先：线上部署时用 ALBUM_PHOTO_ROOT 指到服务器上的文件夹
    return {
        "photoRoot": os.environ.get("ALBUM_PHOTO_ROOT") or cfg.get("photoRoot") or "",
        "defaultAlbum": os.environ.get("ALBUM_DEFAULT_ALBUM") or cfg.get("defaultAlbum") or "未分类照片",
    }


def slug(text):
    text = re.sub(r"[\\/:*?\"<>|]+", "-", text).strip()
    return text or "album"


def read_album_meta(folder):
    meta_file = folder / "album.json"
    meta = {}
    if meta_file.exists():
        try:
            meta = json.loads(meta_file.read_text(encoding="utf-8"))
        except Exception as exc:  # 写错了也不要中断扫描
            print(f"  ! {meta_file} 解析失败，已忽略：{exc}")
    return {
        "name": str(meta.get("name") or folder.name),
        "desc": str(meta.get("desc") or ""),
        "date": str(meta.get("date") or ""),
    }


def exif_datetime(path):
    """优先取 EXIF 拍摄时间，取不到返回 None。"""
    try:
        with Image.open(path) as img:
            exif = img.getexif()
        for tag in (36867, 36868):  # DateTimeOriginal / DateTimeDigitized
            value = exif.get(tag)
            if value:
                return datetime.strptime(str(value), "%Y:%m:%d %H:%M:%S")
    except Exception:
        pass
    return None


def filename_datetime(name):
    """从文件名里猜日期，支持 2024-02-10、20240210、IMG_20240210_120000 等写法。"""
    patterns = [
        (r"(20\d{2})[-_.]?(\d{2})[-_.]?(\d{2})[_\- ]?(\d{2})[-_.]?(\d{2})[-_.]?(\d{2})", 6),
        (r"(20\d{2})[-_.]?(\d{2})[-_.]?(\d{2})", 3),
    ]
    for pattern, groups in patterns:
        m = re.search(pattern, name)
        if not m:
            continue
        try:
            if groups == 6:
                return datetime(*(int(m.group(i)) for i in range(1, 7)))
            return datetime(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            continue
    return None


def photo_datetime(path):
    return exif_datetime(path) or filename_datetime(path.stem) or datetime.fromtimestamp(path.stat().st_mtime)


def make_thumb(src, dst):
    """生成缩略图；源图没变就跳过。"""
    if dst.exists() and dst.stat().st_mtime >= src.stat().st_mtime:
        return
    dst.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(src) as img:
        img = ImageOps.exif_transpose(img)
        img = img.convert("RGB")
        img.thumbnail((THUMB_SIZE, THUMB_SIZE), Image.LANCZOS)
        img.save(dst, "JPEG", quality=THUMB_QUALITY, optimize=True)


def image_size(src):
    try:
        with Image.open(src) as img:
            w, h = img.size
            orientation = img.getexif().get(274, 1)
        if orientation in (5, 6, 7, 8):
            w, h = h, w
        return w, h
    except Exception:
        return 0, 0


def rel(path):
    return path.relative_to(ROOT).as_posix()


def is_image(path):
    return path.is_file() and path.suffix.lower() in EXTS


def copy_if_needed(src, dst):
    """源文件更新了才复制，返回是否真的复制了。"""
    if dst.exists():
        s, d = src.stat(), dst.stat()
        if s.st_size == d.st_size and int(s.st_mtime) <= int(d.st_mtime):
            return False
    dst.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(src, dst)
    return True


def sync_from_root(cfg, verbose=True):
    """把 photoRoot 里的照片复制到 photos/（只复制，不改动源文件）。"""
    root_value = cfg.get("photoRoot") or ""
    if not root_value:
        return 0
    src_root = Path(root_value).expanduser()
    if not src_root.is_absolute():
        src_root = ROOT / src_root
    if not src_root.exists():
        if verbose:
            print(f"  ! 照片源文件夹不存在：{src_root}")
        return 0
    src_root = src_root.resolve()
    photos_resolved = PHOTOS.resolve()
    # 源目录就是 photos/ 或者把 photos/ 包在里面时不做同步，避免自己复制自己
    if src_root == photos_resolved or photos_resolved in src_root.parents:
        return 0

    copied = 0
    default_album = slug(cfg.get("defaultAlbum") or "未分类照片")

    for entry in sorted(src_root.iterdir(), key=lambda p: p.name.lower()):
        if entry.name.startswith("_") or entry.name.startswith("."):
            continue
        if entry.is_dir():
            target = PHOTOS / entry.name
            for f in sorted(entry.iterdir(), key=lambda p: p.name.lower()):
                if is_image(f) or f.name == "album.json":
                    copied += 1 if copy_if_needed(f, target / f.name) else 0
        elif is_image(entry):
            # 直接丢在根目录的照片
            copied += 1 if copy_if_needed(entry, PHOTOS / default_album / entry.name) else 0

    if verbose and copied:
        print(f"  从 {src_root} 同步了 {copied} 个文件")
    return copied


def main(sync=True, verbose=True):
    if not PHOTOS.exists():
        PHOTOS.mkdir(parents=True)

    cfg = load_config()
    if sync:
        sync_from_root(cfg, verbose)

    albums = []
    photos = []
    skipped = 0

    for folder in sorted((p for p in PHOTOS.iterdir() if p.is_dir()), key=lambda p: p.name):
        if folder.name.startswith("_") or folder.name.startswith("."):
            continue
        files = sorted((f for f in folder.iterdir() if is_image(f)), key=lambda f: f.name.lower())
        if not files:
            continue

        meta = read_album_meta(folder)
        album_id = slug(folder.name)
        album_photos = []

        for f in files:
            try:
                dt = photo_datetime(f)
                thumb = THUMBS / album_id / (f.stem + ".jpg")
                make_thumb(f, thumb)
                w, h = image_size(f)
            except Exception as exc:
                if verbose:
                    print(f"  ! 跳过 {f.name}：{exc}")
                skipped += 1
                continue
            album_photos.append(
                {
                    "id": f"{album_id}/{f.name}",
                    "albumId": album_id,
                    "name": f.name,
                    "src": rel(f),
                    "thumb": rel(thumb),
                    "w": w,
                    "h": h,
                    "takenAt": dt.isoformat(timespec="seconds"),
                    "size": f.stat().st_size,
                    "source": "folder",
                }
            )

        if not album_photos:
            continue
        album_photos.sort(key=lambda p: p["takenAt"])
        photos.extend(album_photos)
        albums.append(
            {
                "id": album_id,
                "name": meta["name"],
                "desc": meta["desc"],
                "date": meta["date"] or album_photos[-1]["takenAt"][:10],
                "count": len(album_photos),
                "cover": album_photos[-1]["id"],
                "source": "folder",
            }
        )
        if verbose:
            print(f"  + {meta['name']}（{len(album_photos)} 张）")

    albums.sort(key=lambda a: a["date"], reverse=True)
    manifest = {
        "generatedAt": datetime.now().isoformat(timespec="seconds"),
        "albums": albums,
        "photos": photos,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(
        "// 由 tools/scan.py 自动生成，请不要手动修改\n"
        "window.PHOTO_MANIFEST = " + json.dumps(manifest, ensure_ascii=False, indent=1) + ";\n",
        encoding="utf-8",
    )
    if verbose:
        print(f"共 {len(albums)} 个相册、{len(photos)} 张照片 -> {rel(OUT)}" + (f"（跳过 {skipped} 张）" if skipped else ""))
    return manifest


if __name__ == "__main__":
    main(sync="--no-sync" not in sys.argv)
