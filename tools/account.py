#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
在电脑上管理相册账号（网页里管理员也能管，这个脚本主要用来建第一个管理员）。

    python tools/account.py owner 小明          建管理员账号（密码会提示输入）
    python tools/account.py add 妈妈            建家人账号
    python tools/account.py list                列出所有账号
    python tools/account.py passwd 妈妈         改密码（会把这台账号在所有设备上踢下线）
    python tools/account.py remove 妈妈         删除账号

账号存在项目根目录的 accounts.json，密码只存哈希。
"""
import getpass
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import accounts as acct  # noqa: E402


def ask_password():
    pw = getpass.getpass("请输入密码（至少 6 位，输入时不显示）：")
    again = getpass.getpass("请再输一遍：")
    if pw != again:
        print("两次输入不一致，请重试。")
        sys.exit(1)
    return pw


def main():
    cmd = sys.argv[1] if len(sys.argv) > 1 else "list"
    name = sys.argv[2].strip() if len(sys.argv) > 2 else ""

    if cmd == "list":
        items = acct.list_accounts()
        if not items:
            print("还没有任何账号。用 python tools/account.py owner 账号名 建一个管理员。")
            return
        for a in items:
            print(f"{a['role']:6}  {a['name']}  （显示名：{a['display']}，建于 {a['createdAt']}）")
        return

    if cmd in ("owner", "add"):
        if not name:
            print("请给出账号名，例如：python tools/account.py owner 小明")
            sys.exit(1)
        role = "owner" if cmd == "owner" else "member"
        info, err = acct.create(name, ask_password(), role, name)
        if err:
            print("没建成：" + err)
            sys.exit(1)
        print(f"已创建{'管理员' if role == 'owner' else '家人'}账号：{info['name']}")
        return

    if cmd == "passwd":
        if not name:
            print("请给出要改密码的账号名。")
            sys.exit(1)
        err = acct.set_password(name, ask_password())
        if err:
            print("没改成：" + err)
            sys.exit(1)
        print(f"已修改 {name} 的密码，这个账号在所有设备上需要重新登录。")
        return

    if cmd == "remove":
        if not name:
            print("请给出要删除的账号名。")
            sys.exit(1)
        err = acct.remove(name)
        if err:
            print("没删成：" + err)
            sys.exit(1)
        print(f"已删除账号 {name}。")
        return

    print(__doc__)


if __name__ == "__main__":
    main()
