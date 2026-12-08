#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
把线上相册里的照片下载到本地存一份（备份用）。

用法：
    python tools/backup_from_server.py --url https://你的网址 --code 分享码 \
        --user 账号 --password 密码

参数：
    --url       线上站点地址（不带结尾斜杠），必填
    --code      分享码（平台没用分享码就不用填）
    --user      账号名（线上是账号登录时必填）
    --password  密码
    --dest      下载到哪个文件夹（不填就用 album.config.json 里的 photoRoot）
    --thumbs    连缩略图一起下载（一般不需要）
    --log       把本次结果追加写到这个日志文件
    --config    凭据 JSON 文件，里面可以写 url / code / user / password / dest；
                命令行参数会覆盖它。不想把密码写在命令行里时用它，
                记得把这个文件放在项目目录外面，别一起传到线上。

下载位置：
    默认是 album.config.json 里的 photoRoot，保持线上的相册文件夹结构。
    已存在且大小一致的文件会跳过，重复运行很安全。
"""
import argparse
import json
import sys
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CONFIG = ROOT / "album.config.json"
PASSWORD_FILE = ROOT / "album.password"
DEFAULT_URL = ""
DEFAULT_CODE = ""


def load_config():
    cfg = {}
    if CONFIG.exists():
        try:
            cfg = json.loads(CONFIG.read_text(encoding="utf-8"))
        except Exception:
            cfg = {}
    return cfg


def fetch(url, timeout=120, data=None, headers=None):
    h = {"User-Agent": "album-backup/1.0"}
    if headers:
        h.update(headers)
    req = urllib.request.Request(url, data=data, headers=h)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def fetch_retry(url, tries=4):
    last = None
    for _ in range(tries):
        try:
            return fetch(url)
        except Exception as exc:
            last = exc
    raise last


def main():
    cfg = load_config()
    ap = argparse.ArgumentParser(description="备份线上相册照片到本地")
    ap.add_argument("--config", default="", help="凭据 JSON 文件（里面写 url/code/user/password/dest）")
    ap.add_argument("--url", default="", help="线上站点地址（不带结尾斜杠）")
    ap.add_argument("--code", default="", help="分享码")
    ap.add_argument("--dest", default="", help="下载到哪个文件夹")
    ap.add_argument("--thumbs", action="store_true", help="连缩略图一起下载（一般不需要）")
    ap.add_argument("--password", default="", help="密码（账号模式下配合 --user；不填则读项目根目录的 album.password）")
    ap.add_argument("--user", default="", help="账号名（线上是账号登录时必填）")
    ap.add_argument("--log", default="", help="把本次结果追加写到这个日志文件")
    args = ap.parse_args()

    # 凭据文件里的值作为默认值，命令行参数优先
    cred = {}
    if args.config:
        try:
            cred = json.loads(Path(args.config).expanduser().read_text(encoding="utf-8"))
        except Exception as exc:
            print(f"读取凭据文件失败：{exc}")
            sys.exit(1)
        if not isinstance(cred, dict):
            print("凭据文件格式不对，应该是一个 JSON 对象")
            sys.exit(1)

    def pick(name, given, fallback=""):
        if given:
            return given
        return cred.get(name) or fallback

    url = pick("url", args.url, DEFAULT_URL)
    code = pick("code", args.code, DEFAULT_CODE)
    dest_raw = pick("dest", args.dest, cfg.get("photoRoot") or "photos")
    args.user = pick("user", args.user)
    password = pick("password", args.password)

    if not url:
        print("缺少线上地址：用 --url https://你的网址，或在 --config 凭据文件里写 url。")
        sys.exit(1)

    # 定时任务在后台跑，输出没人看，所以把结果也写进日志
    log_lines = []

    def say(text=""):
        print(text)
        log_lines.append(text)

    base = url.rstrip("/")
    dest = Path(dest_raw).expanduser()
    if not dest.is_absolute():
        dest = ROOT / dest
    sep = "&" if "?" in base else "?"

    if not password and not args.user and PASSWORD_FILE.exists():
        try:
            password = PASSWORD_FILE.read_text(encoding="utf-8").splitlines()[0].strip()
        except Exception:
            password = ""

    def write_log(ok=True):
        if not args.log:
            return
        try:
            log_path = Path(args.log).expanduser()
            log_path.parent.mkdir(parents=True, exist_ok=True)
            stamp = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
            head = f"[{stamp}] {'成功' if ok else '有失败'}"
            with log_path.open("a", encoding="utf-8") as fh:
                fh.write(head + "\n")
                for line in log_lines:
                    fh.write("  " + line + "\n")
        except Exception as exc:
            print(f"（写日志失败：{exc}）")

    # 需要登录就先换令牌，之后每个请求都带上
    token = ""
    if password:
        login_url = base + "/api/login?" + urllib.parse.urlencode({"sharecode": code})
        payload = json.dumps({"username": args.user, "password": password}).encode("utf-8")
        try:
            res = json.loads(fetch(login_url, data=payload, headers={"Content-Type": "application/json"}).decode("utf-8"))
        except Exception as exc:
            say(f"登录失败：{exc}")
            write_log(False)
            sys.exit(1)
        if not res.get("ok"):
            say(f"登录失败：{res.get('error') or '账号或密码不对'}")
            write_log(False)
            sys.exit(1)
        token = res.get("token") or ""

    def asset(path):
        # 清单里的路径可能没有前导斜杠，先补上；中文要做百分号编码
        if not path.startswith("/"):
            path = "/" + path
        quoted = urllib.parse.quote(path, safe="/")
        params = {"sharecode": code}
        if token:
            params["token"] = token
        return base + quoted + sep + urllib.parse.urlencode(params)

    say("读取线上清单…")
    try:
        raw = fetch(asset("/js/data.js")).decode("utf-8")
    except Exception as exc:
        say(f"读取清单失败：{exc}")
        write_log(False)
        sys.exit(1)
    manifest = json.loads(raw[raw.index("{"): raw.rindex("}") + 1])
    photos = manifest.get("photos", [])
    albums = {a["id"]: a for a in manifest.get("albums", [])}
    say(f"线上共 {len(albums)} 个相册、{len(photos)} 张照片（清单生成于 {manifest.get('generatedAt', '未知')}）")

    jobs = []
    for p in photos:
        jobs.append((p["src"], dest / p["albumId"] / Path(p["src"]).name, p.get("size")))
        if args.thumbs and p.get("thumb"):
            jobs.append((p["thumb"], dest / p["albumId"] / "_thumbs" / Path(p["thumb"]).name, None))

    done = skipped = failed = 0
    total_bytes = 0

    def grab(job):
        src, target, size = job
        if target.exists() and size and target.stat().st_size == size:
            return ("skip", target, 0)
        try:
            data = fetch_retry(asset(src))
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
            return ("ok", target, len(data))
        except Exception as exc:
            return ("fail", target, str(exc))

    # 串行下载：走代理时并发连接容易被中断，串行最稳
    for job in jobs:
        status, target, info = grab(job)
        if status == "ok":
            done += 1
            total_bytes += info
            say(f"  + {target}")
        elif status == "skip":
            skipped += 1
        else:
            failed += 1
            say(f"  ! 失败 {target.name}：{info}")

    say("")
    say(f"下载完成：新增 {done} 个文件（{total_bytes / 1024 / 1024:.1f} MB），"
        f"跳过 {skipped} 个已存在，失败 {failed} 个")
    say(f"备份位置：{dest}")
    write_log(failed == 0)
    if failed:
        sys.exit(1)


if __name__ == "__main__":
    main()
