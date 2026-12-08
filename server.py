#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
家庭相册服务：一边提供网页，一边接收上传的照片并存在服务器上。

两种运行方式：

1. 在自己电脑上（本地模式）
       python server.py            启动并打开浏览器
       python server.py --no-open  只启动，不打开浏览器
   照片存进 album.config.json 里的 photoRoot（默认就是项目里的 photos/），只监听本机。
   photoRoot 可以写成别的文件夹（比如 D:/我的照片），相对路径按项目根目录算。

2. 线上部署（公开模式）
   平台会注入 PORT 环境变量，此时自动：
   - 监听 0.0.0.0:$PORT
   - 照片存进项目里的 photos/ 文件夹（所有人上传的照片都放在一起）
   - 不打开浏览器
   任何拿到链接的人都能上传，上传的照片所有人都能看到。

接口：
    GET  /api/ping              前端判断有没有上传服务，同时返回当前登录的账号
    GET  /api/version           清单生成时间，前端用来发现别人新传了照片
    POST /api/login             账号 + 密码换访问令牌（JSON：{"username": "...", "password": "..."}）
    POST /api/logout            退出登录（清掉 Cookie）
    POST /api/upload            保存一张照片，请求头带 X-File-Name / X-Album-Name / X-Album-Desc
    POST /api/album             新建相册（JSON：{"name": "...", "desc": "..."}）
    POST /api/rescan            重新同步 + 扫描，返回最新清单概要
    POST /api/delete            删除照片（JSON：{"items":[{"albumId": "...", "name": "..."}, ...]}）
                                登录过的人都能删；一次最多 500 张，删除后重新扫描

账号（只有管理员能创建和删除账号）：
    GET  /api/accounts            列出所有账号（管理员）
    POST /api/accounts            新建账号（管理员）：{"username": "...", "password": "...", "display": "..."}
    POST /api/accounts/password   改密码：管理员可改任何人；其他人只能改自己的，且要填旧密码
    POST /api/accounts/delete     删除账号（管理员，不能删管理员自己）

登录：
    账号存在项目根目录的 accounts.json 里（详见 tools/accounts.py），密码只存哈希。
    登录成功后返回令牌，并用 Cookie 再存一份（有效期 10 年），前端还会存进浏览器，
    所以家人只需要登录一次，之后打开就能直接进。
    令牌由账号和密码哈希推导，服务重启不掉线；改密码后该账号的旧令牌全部失效。
    如果没有 accounts.json，就退回老模式：项目根目录的 album.password 里写一个公共密码。
    保险：线上（公开）部署时，如果既没有账号也没有公共密码，一律拒绝访问，
    不会因为账号文件没传上去而变成"谁都能看"。
"""
import hashlib
import hmac
import json
import mimetypes
import os
import re
import secrets
import sys
import threading
import time
import urllib.parse
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "tools"))

import scan as scanner  # noqa: E402
import accounts as acct  # noqa: E402

CONFIG_FILE = ROOT / "album.config.json"
PASSWORD_FILE = ROOT / "album.password"
SCAN_LOCK = threading.Lock()

# 线上部署时平台注入 PORT；有 PORT 就按公开模式跑
CLOUD = bool(os.environ.get("PORT"))
MAX_UPLOAD = 25 * 1024 * 1024  # 单张上限 25MB，手机原图一般够用

# 只对外提供网站真正需要的文件，其余（server.py、配置、备份脚本、隐藏文件）一律 404
PUBLIC_PREFIXES = ("/css/", "/js/", "/photos/")
PUBLIC_FILES = ("/", "/index.html", "/share-cover.jpg")
# 目录里以点开头的文件（上传凭证等）永远不给
NEVER_SERVE_SUFFIX = (".upload-tokens.json",)


def load_password():
    """密码来自 album.password 的第一行；也可以用环境变量 ALBUM_PASSWORD 覆盖。"""
    pw = os.environ.get("ALBUM_PASSWORD")
    if pw is None and PASSWORD_FILE.exists():
        try:
            pw = PASSWORD_FILE.read_text(encoding="utf-8").splitlines()[0]
        except Exception as exc:
            print(f"album.password 读取失败：{exc}")
            pw = None
    return (pw or "").strip()


PASSWORD = load_password()
# 令牌 = HMAC(固定盐, 密码)。不依赖内存里的会话，所以重启不掉线；改密码即失效。
TOKEN_SALT = b"family-album-access-v1"
ACCESS_TOKEN = hmac.new(TOKEN_SALT, PASSWORD.encode("utf-8"), hashlib.sha256).hexdigest() if PASSWORD else ""
# 登录后除了返回令牌，还用 Cookie 存一份：微信/手机浏览器清掉 localStorage 时，Cookie 往往还在
TOKEN_COOKIE = "fa_token"
TOKEN_COOKIE_MAX_AGE = 10 * 365 * 24 * 3600  # 10 年，基本等于一直有效

# 记录每个 IP 最近输错的时刻，用来限制穷举密码
LOGIN_FAILS = {}
LOGIN_LOCK = threading.Lock()


def load_config():
    cfg = {}
    if CONFIG_FILE.exists():
        try:
            cfg = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
        except Exception as exc:
            print(f"album.config.json 解析失败，用默认值：{exc}")
    return {
        "photoRoot": cfg.get("photoRoot") or "photos",
        "defaultAlbum": cfg.get("defaultAlbum") or "未分类照片",
        "host": cfg.get("host") or "127.0.0.1",
        "port": int(cfg.get("port") or 8765),
        "openBrowser": bool(cfg.get("openBrowser", True)),
    }


def resolve_photo_root(value):
    """相对路径按项目根目录算，这样换台电脑、改盘符都不用改配置。"""
    path = Path(value).expanduser()
    return path if path.is_absolute() else (ROOT / path)


CFG = load_config()

if CLOUD:
    # 公开模式：照片直接存进 photos/，扫描时不用再复制一份
    PHOTO_ROOT = ROOT / "photos"
    HOST = "0.0.0.0"
    PORT = int(os.environ["PORT"])
    os.environ["ALBUM_PHOTO_ROOT"] = str(PHOTO_ROOT)
    os.environ["ALBUM_DEFAULT_ALBUM"] = CFG["defaultAlbum"]
else:
    PHOTO_ROOT = resolve_photo_root(os.environ.get("ALBUM_PHOTO_ROOT") or CFG["photoRoot"])
    HOST = CFG["host"]
    PORT = CFG["port"]


def safe_name(name, fallback="photo.jpg"):
    """去掉路径和 Windows 不允许的字符。"""
    name = Path(str(name).replace("\\", "/")).name
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "-", name).strip(" .")
    return name or fallback


def safe_folder(name):
    """相册文件夹名：只允许一层名字，不允许 .. 和路径分隔符。"""
    name = safe_name(name, fallback="")
    if name in ("", ".", "..") or name.startswith("_") or name.startswith("."):
        return ""
    return name


def unique_path(folder, name):
    """同名文件不覆盖：加 (1)、(2)……"""
    target = folder / name
    if not target.exists():
        return target
    stem, suffix = target.stem, target.suffix
    for i in range(1, 1000):
        candidate = folder / f"{stem} ({i}){suffix}"
        if not candidate.exists():
            return candidate
    return folder / f"{stem}-{int(time.time())}{suffix}"


def album_folder(name):
    """相册名 -> photoRoot 下的文件夹名（和 scan.slug 保持一致）。"""
    return scanner.slug(name) or scanner.slug(CFG["defaultAlbum"])


def ensure_album(name, desc):
    folder = PHOTO_ROOT / album_folder(name)
    folder.mkdir(parents=True, exist_ok=True)
    meta_file = folder / "album.json"
    meta = {}
    if meta_file.exists():
        try:
            meta = json.loads(meta_file.read_text(encoding="utf-8"))
        except Exception:
            meta = {}
    changed = False
    if name and meta.get("name") != name:
        meta["name"] = name
        changed = True
    if desc is not None and meta.get("desc") != desc:
        meta["desc"] = desc
        changed = True
    if changed or not meta_file.exists():
        meta_file.write_text(json.dumps(meta, ensure_ascii=False, indent=1), encoding="utf-8")
    return folder


def existing_album(folder_name, name, desc):
    """上传到已有相册：文件夹名由前端给（就是清单里的相册 id），不覆盖已有的 album.json。"""
    folder_name = safe_folder(folder_name)
    if not folder_name:
        return ensure_album(name or CFG["defaultAlbum"], desc)
    folder = PHOTO_ROOT / folder_name
    folder.mkdir(parents=True, exist_ok=True)
    meta_file = folder / "album.json"
    if not meta_file.exists() and name:
        meta_file.write_text(json.dumps({"name": name, "desc": desc or ""}, ensure_ascii=False, indent=1), encoding="utf-8")
    return folder


def token_file(folder):
    return folder / ".upload-tokens.json"


def read_tokens(folder):
    f = token_file(folder)
    if not f.exists():
        return {}
    try:
        data = json.loads(f.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except Exception:
        return {}


def write_tokens(folder, tokens):
    try:
        token_file(folder).write_text(json.dumps(tokens, ensure_ascii=False, indent=1), encoding="utf-8")
    except Exception as exc:
        print(f"写入上传凭证失败：{exc}")


def run_scan():
    with SCAN_LOCK:
        return scanner.main(sync=True, verbose=False)


def run_cleanup():
    """一次性清理：项目根目录有 cleanup.txt 时，按里面列的相对路径删文件，然后删掉清单本身。"""
    f = ROOT / "cleanup.txt"
    if not f.exists():
        return
    try:
        lines = [ln.strip() for ln in f.read_text(encoding="utf-8").splitlines() if ln.strip()]
    except Exception:
        lines = []
    for rel_path in lines:
        try:
            target = (ROOT / rel_path).resolve()
            # 只允许删 photos/ 里面的东西
            if ROOT.resolve() not in target.parents or not str(target).startswith(str((ROOT / "photos").resolve())):
                print(f"跳过越界路径：{rel_path}")
                continue
            if target.is_file():
                target.unlink()
                print(f"已清理：{rel_path}")
        except Exception as exc:
            print(f"清理 {rel_path} 失败：{exc}")
    try:
        f.unlink()
    except Exception:
        pass


class Handler(SimpleHTTPRequestHandler):
    server_version = "FamilyAlbum/1.1"

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    # 打印日志时不要带时间戳刷屏
    def log_message(self, fmt, *args):
        if self.path.startswith("/api/"):
            return
        super().log_message(fmt, *args)

    def end_headers(self):
        self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def send_json(self, obj, status=200, cookie=None):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        if cookie:
            self.send_header("Set-Cookie", cookie)
        self.end_headers()
        self.wfile.write(body)

    def header_text(self, key, default=""):
        raw = self.headers.get(key)
        if not raw:
            return default
        try:
            return urllib.parse.unquote(raw)
        except Exception:
            return default

    def read_body(self, limit):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            return None
        if length <= 0 or length > limit:
            return None
        return self.rfile.read(length)

    def read_json(self, limit=1024 * 64):
        body = self.read_body(limit)
        if not body:
            return {}
        try:
            data = json.loads(body.decode("utf-8"))
        except Exception:
            return {}
        return data if isinstance(data, dict) else {}

    # ---------- 访问密码 ----------
    def cookie_token(self):
        raw = self.headers.get("Cookie") or ""
        for part in raw.split(";"):
            name, _, value = part.strip().partition("=")
            if name == TOKEN_COOKIE:
                try:
                    return urllib.parse.unquote(value)
                except Exception:
                    return ""
        return ""

    def client_tokens(self):
        """令牌有三个来源：地址参数（图片、样式这些标签只能用这种方式）、请求头、Cookie（浏览器自己带）。
        三个都返回，任意一个有效就算通过——这样地址里那条过期了，Cookie 有效也照样能进。"""
        q = urllib.parse.parse_qs(urllib.parse.urlparse(self.path).query)
        candidates = [
            (q.get("token") or [""])[0],
            self.headers.get("X-Access-Token") or "",
            self.cookie_token(),
        ]
        return [t for t in candidates if t]

    def is_https(self):
        proto = (self.headers.get("X-Forwarded-Proto") or "").lower()
        if proto:
            return proto == "https"
        return (self.headers.get("Origin") or "").lower().startswith("https")

    def token_cookie(self, token):
        """登录成功时下发一个长期 Cookie。"""
        if not token:
            return f"{TOKEN_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax"
        parts = [f"{TOKEN_COOKIE}={urllib.parse.quote(token)}", "Path=/",
                 f"Max-Age={TOKEN_COOKIE_MAX_AGE}", "SameSite=Lax"]
        if self.is_https():
            parts.append("Secure")
        return "; ".join(parts)

    def current_account(self):
        """账号模式下：令牌对应的账号；没登录返回 None。"""
        for t in self.client_tokens():
            account = acct.account_from_token(t)
            if account:
                return account
        return None

    def auth_mode(self):
        """当前是哪种登录方式：account 账号 / password 公共密码 / none 不需要登录 / locked 锁死。"""
        if acct.enabled():
            return "account"
        if ACCESS_TOKEN:
            return "password"
        # 线上公开部署却没有任何凭证：宁可锁死，也不能变成谁都能看
        return "locked" if CLOUD else "none"

    def authorized(self):
        mode = self.auth_mode()
        if mode == "account":
            return self.current_account() is not None
        if mode == "password":
            return any(hmac.compare_digest(t, ACCESS_TOKEN) for t in self.client_tokens())
        return mode == "none"

    def require_owner(self):
        """只有管理员能用的接口：返回账号，不是管理员就报错并返回 None。"""
        account = self.current_account()
        if not account:
            self.deny(api=True)
            return None
        if account.get("role") != "owner":
            self.send_json({"ok": False, "error": "只有管理员可以管理账号"}, 403)
            return None
        return account

    def deny(self, api=False):
        locked = self.auth_mode() == "locked"
        msg = "网站还没配置账号，请联系管理员" if locked else ("需要先登录" if acct.enabled() else "需要先输入访问密码")
        if api:
            self.send_json({"ok": False, "error": msg, "needAuth": True}, 401)
        else:
            body = msg.encode("utf-8")
            self.send_response(401)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    def path_is_public(self, path):
        """只放行网站需要的文件。"""
        if path in PUBLIC_FILES:
            return True
        if not path.startswith(PUBLIC_PREFIXES):
            return False
        if path.endswith(NEVER_SERVE_SUFFIX):
            return False
        # 任何一级目录以点开头都不给（.upload-tokens.json、.git 等）
        return not any(seg.startswith(".") for seg in path.split("/") if seg)

    # ---------- GET ----------
    def do_GET(self):
        path = urllib.parse.urlparse(self.path).path
        if path == "/api/login":
            # 登录接口只接受 POST
            self.send_json({"ok": False, "error": "请用 POST"}, 405)
            return
        if path == "/api/authmode":
            # 登录页要据此决定显示"账号+密码"还是只显示"密码"；这个接口不需要凭证
            self.send_json({"ok": True, "mode": self.auth_mode()})
            return
        if path.startswith("/api/"):
            if not self.authorized():
                self.deny(api=True)
                return
            if path == "/api/ping":
                manifest = getattr(self.server, "manifest", None) or {}
                account = self.current_account()
                self.send_json({
                    "ok": True,
                    "public": CLOUD,
                    "photoRoot": "服务器" if CLOUD else str(PHOTO_ROOT),
                    "defaultAlbum": CFG["defaultAlbum"],
                    "maxUpload": MAX_UPLOAD,
                    "generatedAt": manifest.get("generatedAt", ""),
                    "authMode": self.auth_mode(),
                    "account": acct.public_info(account) if account else None,
                })
                return
            if path == "/api/version":
                manifest = getattr(self.server, "manifest", None) or {}
                self.send_json({
                    "ok": True,
                    "generatedAt": manifest.get("generatedAt", ""),
                    "albums": len(manifest.get("albums", [])),
                    "photos": len(manifest.get("photos", [])),
                })
                return
            if path == "/api/accounts":
                if not self.require_owner():
                    return
                self.send_json({"ok": True, "accounts": acct.list_accounts()})
                return
            self.send_json({"ok": False, "error": "未知接口"}, 404)
            return
        if not self.path_is_public(path):
            self.send_error(404, "Not Found")
            return
        # 页面骨架本身要能打开（否则没法显示输密码的界面），照片和清单必须先过密码
        if path not in PUBLIC_FILES and not self.authorized():
            self.deny()
            return
        super().do_GET()

    # ---------- POST ----------
    def do_POST(self):
        path = urllib.parse.urlparse(self.path).path
        try:
            if path == "/api/login":
                self.handle_login()
                return
            if path == "/api/logout":
                # 退出登录不需要凭证：它只是把 Cookie 清掉
                self.send_json({"ok": True}, cookie=self.token_cookie(""))
                return
            if not path.startswith("/api/"):
                self.send_json({"ok": False, "error": "未知接口"}, 404)
                return
            if not self.authorized():
                self.deny(api=True)
                return
            if path == "/api/upload":
                self.handle_upload()
            elif path == "/api/album":
                self.handle_album()
            elif path == "/api/rescan":
                self.handle_rescan()
            elif path == "/api/delete":
                self.handle_delete()
            elif path == "/api/accounts":
                self.handle_account_create()
            elif path == "/api/accounts/password":
                self.handle_account_password()
            elif path == "/api/accounts/delete":
                self.handle_account_delete()
            else:
                self.send_json({"ok": False, "error": "未知接口"}, 404)
        except Exception as exc:  # 任何意外都返回 JSON，前端好处理
            print(f"接口出错 {path}: {exc}")
            self.send_json({"ok": False, "error": str(exc)}, 500)

    def handle_login(self):
        data = self.read_json(1024 * 8)
        ip = self.client_address[0]
        now = time.time()
        # 连续试错太多就先晾一会儿，避免有人穷举密码
        with LOGIN_LOCK:
            fails = [t for t in LOGIN_FAILS.get(ip, []) if now - t < 60]
            if len(fails) >= 8:
                LOGIN_FAILS[ip] = fails
                self.send_json({"ok": False, "error": "试错太多，请过一分钟再试"}, 429)
                return

        def failed(message):
            with LOGIN_LOCK:
                LOGIN_FAILS.setdefault(ip, []).append(now)
            self.send_json({"ok": False, "error": message}, 401)

        if acct.enabled():
            username = str(data.get("username") or "").strip()
            password = str(data.get("password") or "")
            account = acct.verify(username, password)
            if not account:
                failed("账号或密码不对")
                return
            with LOGIN_LOCK:
                LOGIN_FAILS.pop(ip, None)
            token = acct.issue_token(username)
            self.send_json({
                "ok": True,
                "token": token,
                "protected": True,
                "account": acct.public_info(account),
            }, cookie=self.token_cookie(token))
            return

        # 老模式：只有一个公共密码
        if not ACCESS_TOKEN:
            if self.auth_mode() == "locked":
                self.send_json({"ok": False, "error": "网站还没配置账号，请联系管理员"}, 403)
                return
            self.send_json({"ok": True, "token": "", "protected": False})
            return
        guess = str(data.get("password") or "")
        if not hmac.compare_digest(guess.encode("utf-8"), PASSWORD.encode("utf-8")):
            failed("密码不对")
            return
        with LOGIN_LOCK:
            LOGIN_FAILS.pop(ip, None)
        self.send_json({"ok": True, "token": ACCESS_TOKEN, "protected": True}, cookie=self.token_cookie(ACCESS_TOKEN))

    # ---------- 账号管理 ----------
    def handle_account_create(self):
        if not self.require_owner():
            return
        data = self.read_json(1024 * 8)
        info, err = acct.create(
            str(data.get("username") or ""),
            str(data.get("password") or ""),
            "member",
            str(data.get("display") or ""),
        )
        if err:
            self.send_json({"ok": False, "error": err}, 400)
            return
        self.send_json({"ok": True, "account": info})

    def handle_account_password(self):
        me = self.current_account()
        if not me:
            self.deny(api=True)
            return
        data = self.read_json(1024 * 8)
        target = str(data.get("username") or me["name"]).strip()
        new_password = str(data.get("password") or "")
        if me.get("role") != "owner":
            # 家人只能改自己的，而且要先把旧密码对上
            if target != me["name"]:
                self.send_json({"ok": False, "error": "只能改自己的密码"}, 403)
                return
            if not acct.verify(me["name"], str(data.get("oldPassword") or "")):
                self.send_json({"ok": False, "error": "旧密码不对"}, 403)
                return
        err = acct.set_password(target, new_password)
        if err:
            self.send_json({"ok": False, "error": err}, 400)
            return
        if target == me["name"]:
            # 自己改密码：马上换一张新令牌，免得把自己也踢下线
            token = acct.issue_token(me["name"])
            self.send_json({"ok": True, "token": token}, cookie=self.token_cookie(token))
        else:
            self.send_json({"ok": True})

    def handle_account_delete(self):
        if not self.require_owner():
            return
        data = self.read_json(1024 * 8)
        err = acct.remove(str(data.get("username") or "").strip())
        if err:
            self.send_json({"ok": False, "error": err}, 400)
            return
        self.send_json({"ok": True})

    def handle_upload(self):
        name = safe_name(self.header_text("X-File-Name"))
        folder_name = self.header_text("X-Album-Folder").strip()
        album_name = self.header_text("X-Album-Name").strip() or CFG["defaultAlbum"]
        album_desc = self.header_text("X-Album-Desc")
        body = self.read_body(MAX_UPLOAD)
        if body is None:
            self.send_json({"ok": False, "error": "文件为空或太大（单张上限 25MB）"}, 400)
            return
        if not Path(name).suffix.lower() in scanner.EXTS:
            self.send_json({"ok": False, "error": "只支持图片文件"}, 400)
            return
        folder = existing_album(folder_name, album_name, album_desc)
        target = unique_path(folder, name)
        target.write_bytes(body)
        # 记一个凭证：只有拿到它的人（也就是上传者自己）才能删掉这张照片
        token = secrets.token_urlsafe(16)
        tokens = read_tokens(folder)
        tokens[target.name] = token
        write_tokens(folder, tokens)
        self.send_json({
            "ok": True,
            "albumId": scanner.slug(folder.name),
            "saved": target.name,
            "token": token,
        })

    def find_photo_files(self, folder_name, file_name):
        """把「相册 + 文件名」解析成磁盘上真实存在的图片文件。

        同一个照片可能在两个地方：photoRoot（本地模式下可能是项目外的文件夹，线上就是 photos/）
        和项目里的 photos/ 副本。删除时两边都要删，否则重新扫描时又会被同步回来。
        返回 (文件列表, 错误信息)。
        """
        folder_name = safe_folder(folder_name or "")
        file_name = safe_name(file_name or "", fallback="")
        if not folder_name or not file_name:
            return [], "缺少参数"
        if Path(file_name).suffix.lower() not in scanner.EXTS:
            return [], "只能删除图片文件"

        bases = []
        for base in (PHOTO_ROOT, ROOT / "photos"):
            try:
                resolved = base.resolve()
            except Exception:
                continue
            if resolved not in bases:
                bases.append(resolved)

        found = []
        for base in bases:
            target = base / folder_name / file_name
            try:
                target = target.resolve()
            except Exception:
                continue
            # 必须真的在这个文件夹里面，防止 ../ 之类的路径绕出去
            if base not in target.parents:
                continue
            if target.is_file() and target not in found:
                found.append(target)
        if not found:
            return [], "照片不存在"
        return found, ""

    def remove_one(self, folder_name, file_name):
        """删掉一张照片（源文件 + 副本 + 缩略图 + 上传凭证），返回错误信息或空串。"""
        targets, err = self.find_photo_files(folder_name, file_name)
        if err:
            return err
        for target in targets:
            try:
                target.unlink()
            except Exception as exc:
                return f"删除失败：{exc}"

        # 凭证、缩略图这些附属文件删不干净也不影响，失败了就算了
        for base in {PHOTO_ROOT, ROOT / "photos"}:
            try:
                folder = base / folder_name
                if folder.is_dir():
                    tokens = read_tokens(folder)
                    if tokens.pop(file_name, None) is not None:
                        write_tokens(folder, tokens)
            except Exception:
                pass
        try:
            thumb = scanner.THUMBS / folder_name / (Path(file_name).stem + ".jpg")
            if thumb.is_file():
                thumb.unlink()
        except Exception:
            pass
        return ""

    def handle_delete(self):
        body = self.read_body(1024 * 256)
        if not body:
            self.send_json({"ok": False, "error": "缺少内容"}, 400)
            return
        try:
            data = json.loads(body.decode("utf-8"))
        except Exception:
            self.send_json({"ok": False, "error": "内容格式不对"}, 400)
            return

        items = data.get("items")
        if not isinstance(items, list):
            # 兼容单张的写法：{"albumId": "...", "name": "..."}
            items = [{"albumId": data.get("albumId"), "name": data.get("name")}]
        items = [it for it in items if isinstance(it, dict)]
        if not items:
            self.send_json({"ok": False, "error": "没有要删除的照片"}, 400)
            return
        if len(items) > 500:
            self.send_json({"ok": False, "error": "一次最多删除 500 张"}, 400)
            return

        # 能通过访问密码就能删（do_POST 里已经校验过），这里只管把文件删干净
        deleted = 0
        failed = []
        for it in items:
            folder_name = str(it.get("albumId") or "")
            file_name = str(it.get("name") or "")
            err = self.remove_one(folder_name, file_name)
            if err:
                failed.append({"albumId": folder_name, "name": file_name, "error": err})
            else:
                deleted += 1

        manifest = run_scan()
        self.server.manifest = manifest
        self.send_json({
            "ok": True,
            "deleted": deleted,
            "failed": failed,
            "generatedAt": manifest["generatedAt"],
            "albums": len(manifest["albums"]),
            "photos": len(manifest["photos"]),
        })

    def handle_album(self):
        body = self.read_body(1024 * 64)
        if not body:
            self.send_json({"ok": False, "error": "缺少内容"}, 400)
            return
        data = json.loads(body.decode("utf-8"))
        name = (data.get("name") or "").strip()
        if not name:
            self.send_json({"ok": False, "error": "相册名不能为空"}, 400)
            return
        folder = ensure_album(name, (data.get("desc") or "").strip())
        self.send_json({"ok": True, "albumId": scanner.slug(folder.name), "name": name})

    def handle_rescan(self):
        manifest = run_scan()
        self.server.manifest = manifest
        self.send_json({
            "ok": True,
            "generatedAt": manifest["generatedAt"],
            "albums": len(manifest["albums"]),
            "photos": len(manifest["photos"]),
        })


def main():
    if not PHOTO_ROOT.exists():
        PHOTO_ROOT.mkdir(parents=True, exist_ok=True)
        print(f"已创建照片文件夹：{PHOTO_ROOT}")

    print("正在整理照片（第一次会比较慢）…")
    run_cleanup()
    manifest = None
    try:
        manifest = run_scan()
        print(f"现有 {len(manifest['albums'])} 个相册、{len(manifest['photos'])} 张照片")
    except Exception as exc:
        print(f"扫描失败（不影响启动）：{exc}")

    server = ThreadingHTTPServer((HOST, PORT), Handler)
    server.manifest = manifest or {}

    if acct.enabled():
        owner = next((a["name"] for a in acct.load()["accounts"].values() if a.get("role") == "owner"), "（未设置）")
        print(f"账号登录已启用：管理员是 {owner}，共 {len(acct.load()['accounts'])} 个账号。")
        print("在网页里用管理员账号登录后，点「账号管理」可以给家人建账号。")
    elif ACCESS_TOKEN:
        print("访问密码已启用：打开页面需要先输入密码。")
    elif CLOUD:
        print("⚠️ 没有账号也没有访问密码：公开模式下已锁死，谁都进不去。")
        print("   请在项目根目录放 accounts.json（用 python tools/account.py owner 账号名 创建）。")
    else:
        print("未设置账号也未设置访问密码：任何人打开链接都能看和传。")

    if CLOUD:
        print(f"公开模式已启动，端口 {PORT}，照片存在 {PHOTO_ROOT}")
    else:
        url = f"http://{HOST}:{PORT}/"
        print("")
        print(f"相册已启动：{url}")
        print(f"上传的照片会保存到：{PHOTO_ROOT}")
        print("按 Ctrl + C 关闭。")
        print("")
        if CFG["openBrowser"] and "--no-open" not in sys.argv:
            try:
                webbrowser.open(url)
            except Exception:
                pass

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已关闭。")
        server.server_close()


if __name__ == "__main__":
    mimetypes.add_type("image/webp", ".webp")
    mimetypes.add_type("image/avif", ".avif")
    main()
