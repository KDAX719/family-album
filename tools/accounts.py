#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
账号管理：账号存在项目根目录的 accounts.json 里（这个文件不对外提供，网页下载不到）。

- 密码只存 PBKDF2-HMAC-SHA256 的哈希和随机盐，不存明文。
- 令牌 = base64url(账号名) + "." + HMAC(固定盐, 账号名 + 密码哈希)。
  它不依赖内存里的会话，所以服务重启不会把家人踢下线；
  改了某个账号的密码，这个账号在所有设备上的旧令牌立刻失效。
- 角色只有两种：
    owner   管理员：除了看/传/删照片，还能创建账号、给别人改密码、删除账号
    member  家人：只能看、传、删照片，不能碰账号
"""
import base64
import hashlib
import hmac
import json
import re
import secrets
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ACCOUNTS_FILE = ROOT / "accounts.json"
TOKEN_SALT = b"family-album-account-v1"
ITERATIONS = 200_000
LOCK = threading.RLock()

USERNAME_RE = re.compile(r"[A-Za-z0-9_\-\u4e00-\u9fa5]{2,20}")
MIN_PASSWORD = 6
_CACHE = {"stamp": None, "data": None}


def _hash(password, salt):
    return hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt.encode("utf-8"), ITERATIONS).hex()


def _b64(text):
    return base64.urlsafe_b64encode(text.encode("utf-8")).decode("ascii").rstrip("=")


def _unb64(text):
    pad = "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode((text + pad).encode("ascii")).decode("utf-8")


def load():
    """读出全部账号；文件不存在或写坏了就当成没有账号。
    按文件修改时间缓存，照片请求很多，不用每次都读盘。"""
    with LOCK:
        try:
            stamp = ACCOUNTS_FILE.stat().st_mtime_ns
        except OSError:
            _CACHE["stamp"] = None
            _CACHE["data"] = {"accounts": {}}
            return _CACHE["data"]
        if _CACHE["data"] is not None and _CACHE["stamp"] == stamp:
            return _CACHE["data"]
        try:
            data = json.loads(ACCOUNTS_FILE.read_text(encoding="utf-8"))
        except Exception as exc:
            print(f"accounts.json 读取失败：{exc}")
            data = {"accounts": {}}
        if not isinstance(data, dict) or not isinstance(data.get("accounts"), dict):
            data = {"accounts": {}}
        _CACHE["stamp"] = stamp
        _CACHE["data"] = data
        return data


def save(data):
    with LOCK:
        tmp = ACCOUNTS_FILE.with_name("accounts.json.tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
        tmp.replace(ACCOUNTS_FILE)
        _CACHE["stamp"] = None
        _CACHE["data"] = None


def enabled():
    """有账号文件就启用账号登录；没有就退回"一个公共密码"的老模式。"""
    return bool(load().get("accounts"))


def valid_username(name):
    return bool(USERNAME_RE.fullmatch(name or ""))


def find(name):
    return load()["accounts"].get(name or "")


def verify(name, password):
    """账号密码都对就返回账号信息，否则 None。"""
    account = find(name)
    if not account or not password:
        return None
    guess = _hash(password, account.get("salt") or "")
    if not hmac.compare_digest(guess, account.get("hash") or ""):
        return None
    return account


def issue_token(name):
    """给这个账号签一个长期令牌。"""
    account = find(name)
    if not account:
        return ""
    msg = f"{name}:{account.get('hash')}:{account.get('tokenVersion') or ''}".encode("utf-8")
    sig = hmac.new(TOKEN_SALT, msg, hashlib.sha256).hexdigest()
    return f"{_b64(name)}.{sig}"


def account_from_token(token):
    """令牌有效就返回账号信息，否则 None。"""
    if not token or "." not in token:
        return None
    head, _, sig = token.partition(".")
    try:
        name = _unb64(head)
    except Exception:
        return None
    account = find(name)
    if not account:
        return None
    expected = issue_token(name)
    if not expected or not hmac.compare_digest(token, expected):
        return None
    return account


def public_info(account):
    """给前端看的字段（绝不含哈希和盐）。"""
    return {
        "name": account.get("name"),
        "role": account.get("role", "member"),
        "display": account.get("display") or account.get("name"),
        "createdAt": account.get("createdAt", ""),
    }


def list_accounts():
    data = load()["accounts"]
    items = [public_info(a) for a in data.values()]
    items.sort(key=lambda a: (a["role"] != "owner", (a["createdAt"] or ""), a["name"] or ""))
    return items


def owner_exists():
    return any(a.get("role") == "owner" for a in load()["accounts"].values())


def create(name, password, role="member", display=""):
    """新建账号。返回 (账号信息, 错误信息)。"""
    name = (name or "").strip()
    if not valid_username(name):
        return None, "账号名要 2-20 位，只能用字母、数字、中文、下划线或减号"
    if not password or len(password) < MIN_PASSWORD:
        return None, f"密码至少 {MIN_PASSWORD} 位"
    with LOCK:
        data = load()
        if name in data["accounts"]:
            return None, "这个账号名已经被用了"
        if role == "owner" and owner_exists():
            return None, "只能有一个管理员账号"
        salt = secrets.token_hex(16)
        data["accounts"][name] = {
            "name": name,
            "role": "owner" if role == "owner" else "member",
            "display": (display or "").strip() or name,
            "salt": salt,
            "hash": _hash(password, salt),
            "tokenVersion": secrets.token_hex(8),
            "createdAt": time.strftime("%Y-%m-%dT%H:%M:%S"),
        }
        save(data)
        return public_info(data["accounts"][name]), ""


def set_password(name, password):
    """改密码：哈希和令牌版本一起换，旧设备上的令牌全部失效。"""
    if not password or len(password) < MIN_PASSWORD:
        return f"密码至少 {MIN_PASSWORD} 位"
    with LOCK:
        data = load()
        account = data["accounts"].get(name)
        if not account:
            return "账号不存在"
        salt = secrets.token_hex(16)
        account["salt"] = salt
        account["hash"] = _hash(password, salt)
        account["tokenVersion"] = secrets.token_hex(8)
        save(data)
        return ""


def set_display(name, display):
    with LOCK:
        data = load()
        account = data["accounts"].get(name)
        if not account:
            return "账号不存在"
        account["display"] = (display or "").strip() or name
        save(data)
        return ""


def remove(name):
    with LOCK:
        data = load()
        account = data["accounts"].get(name)
        if not account:
            return "账号不存在"
        if account.get("role") == "owner":
            return "管理员账号不能删除"
        data["accounts"].pop(name, None)
        save(data)
        return ""
