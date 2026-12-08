# 家庭相册

一个自己架设的家庭相册网站：家人在手机或电脑上打开链接，登录后就能看照片、传照片、删照片。
照片存在你自己的电脑或服务器上，不依赖任何第三方相册服务。

- 纯 Python + 原生 HTML/CSS/JavaScript，没有前端框架，没有构建步骤
- 手机、微信内置浏览器都能正常用
- 账号制登录：**只有管理员能建账号**，家人只能看 / 传 / 删照片
- 登录一次就长期记住，不用反复输密码

---

## 一、五分钟跑起来

需要先装好 [Python 3.9 以上](https://www.python.org/downloads/)（Windows 安装时记得勾选 “Add Python to PATH”）。

```bash
# 1. 装依赖（只有一个：Pillow，用来生成缩略图）
pip install -r requirements.txt

# 2. 建你自己的管理员账号（密码会提示输入两遍，输入时不显示）
python tools/account.py owner 你的账号名

# 3. 启动
python server.py
```

浏览器会自动打开 <http://127.0.0.1:8765/>，用刚才的账号密码登录。

Windows 上也可以直接双击 `start.bat`。

### 想先看看效果

仓库里不带照片。想看示例效果，先生成一组示例照片再刷新清单：

```bash
python tools/make_demo.py     # 生成 3 个示例相册、16 张示意图
python tools/scan.py          # 生成缩略图和照片清单
```

### 想放自己的照片

两种方式，随便选：

- **在网页里传**：登录后点右下角「上传」，选照片、选相册。照片会存进 `photos/`。
- **直接往文件夹里丢**：在 `photos/` 下新建一个文件夹（文件夹名 = 相册名），把照片放进去，然后运行 `python tools/scan.py` 刷新清单。

示例照片不想要了：删掉 `photos/` 下的三个 `demo-` 文件夹，再运行一次 `python tools/scan.py`。

---

## 二、功能一览

| 功能 | 说明 |
| --- | --- |
| 相册浏览 | 一个文件夹就是一个相册，可写名称、说明、日期 |
| 时间线 | 所有照片按拍摄时间按月排列 |
| 搜索 | 按文件名或说明文字找照片 |
| 收藏 | 点照片右上角的小心心 |
| 灯箱 | 点开大图，左右滑动 / 方向键翻页，可播放幻灯片 |
| 照片说明 | 每张照片下面可以直接打字写一句话 |
| 上传 | 手机可直接拍照或选图，单张最大 25MB |
| 新建相册 | 网页里直接建 |
| 删除 | 单张删除、批量删除（不可恢复） |
| 账号登录 | 管理员建号；家人只能看 / 传 / 删；登录一次长期记住 |
| 自动刷新 | 别人新传了照片，页面会自动更新，不用手动刷 |
| 深色模式 | 跟随系统，也可手动切换 |
| 备份 | 一条命令把线上照片下载回本地 |

---

## 三、目录结构

```
家庭相册/
├── index.html              入口页面（含登录页）
├── css/style.css           样式
├── js/app.js               主要逻辑：相册、上传、删除、账号管理
├── js/store.js             浏览器本地存储（收藏、说明）
├── js/data.js              照片清单 —— 由 scan.py 自动生成，别手改
├── server.py               网站服务：静态文件 + 上传 / 删除 / 登录接口
├── photos/                 照片都在这里（仓库里是空的，你的照片不会被提交）
│   ├── 春节团聚/            一个文件夹 = 一个相册
│   │   ├── album.json       可选：相册的显示名、说明、日期
│   │   └── IMG_0001.jpg
│   └── _thumbs/            缩略图，自动生成，不用管
├── tools/
│   ├── scan.py             扫描照片、生成缩略图和清单
│   ├── accounts.py         账号存取（密码只存哈希）
│   ├── account.py          命令行管理账号
│   ├── make_demo.py        生成示例照片
│   └── backup_from_server.py  把线上照片备份回本地
├── album.config.json       配置：照片文件夹、端口等
├── accounts.json           账号数据（本地建号后才有；部署时必须一起带上）
├── share-cover.jpg         微信分享时的封面图（仓库里没有，自己放一张即可）
├── start.bat               Windows 双击启动
└── requirements.txt        依赖
```

---

## 四、照片怎么组织

- `photos/<文件夹>/` 就是一个相册，文件夹名就是相册名。
- 想让相册有更好看的名字和说明，在文件夹里放一个 `album.json`：

  ```json
  {
    "name": "春节团聚",
    "desc": "年夜饭、贴春联、客厅里的笑声",
    "date": "2025-01-29"
  }
  ```

- 支持的格式：`.jpg` `.jpeg` `.png` `.webp` `.gif` `.bmp` `.avif`。
- 拍摄时间优先读照片自带的 EXIF，没有就用文件修改时间。
- 改了 `photos/` 里的内容（自己手动增删照片）后，运行 `python tools/scan.py` 刷新清单。在网页里上传 / 删除会自动刷新。

### 照片放在项目外面

如果你的照片已经在别的文件夹（比如 `D:/我的照片`），不想复制一份，
可以改 `album.config.json` 里的 `photoRoot`：

```json
{
  "photoRoot": "D:/我的照片",
  "defaultAlbum": "未分类照片",
  "host": "127.0.0.1",
  "port": 8765,
  "openBrowser": true
}
```

这样启动时会先把 `photoRoot` 里的照片**复制**一份到 `photos/`（源文件不会被改动），
上传的照片也会存进 `photoRoot`。相对路径按项目根目录算。

---

## 五、账号与权限

| | 管理员（owner） | 家人（member） |
| --- | --- | --- |
| 看照片 | ✅ | ✅ |
| 上传照片 | ✅ | ✅ |
| 删除照片 | ✅ | ✅ |
| 新建相册 | ✅ | ✅ |
| 新建 / 删除账号 | ✅ | ❌ |
| 改别人密码 | ✅ | ❌ |
| 改自己密码 | ✅ | ✅（要填旧密码） |

**登录记住**：登录成功后，凭证会同时存在 Cookie（有效期 10 年）和浏览器本地存储里，
所以这台设备以后打开就直接进，不用再输密码。只有这几种情况需要重新登录：
手动清空了浏览器数据、换了新手机、或者管理员改了这个账号的密码。

**命令行管理账号**（网页里管理员登录后点页脚「账号管理」也能管）：

```bash
python tools/account.py owner 账号名    # 建管理员
python tools/account.py add 账号名      # 建家人账号
python tools/account.py list            # 看有哪些账号
python tools/account.py passwd 账号名   # 改密码（该账号在所有设备上会被踢下线）
python tools/account.py remove 账号名   # 删除账号
```

账号规则：账号名 2–20 位，可用字母、数字、下划线、连字符和中文；密码至少 6 位。

---

## 六、部署到线上

本地跑起来只有你自己能看。想发给家人，需要部署到一台有公网地址的服务器或托管平台。

### 通用要求

1. **启动命令**：`python server.py`（不要用 `python main.py`）
2. **安装命令**：`pip install -r requirements.txt`
3. **端口**：程序会自动读取平台注入的 `PORT` 环境变量。检测到 `PORT` 就进入「公开模式」：
   - 监听 `0.0.0.0:$PORT`
   - 照片存进项目里的 `photos/`
   - 不自动打开浏览器
4. **必须带上 `accounts.json`**，否则网站会锁死（见下面的安全说明）。

如果平台支持设置环境变量但没有 `PORT`，可以自己指定端口：`PORT=8000 python server.py`。

### ⚠️ 上线前必读

- **一定要先建管理员账号**（`python tools/account.py owner 账号名`），并确认 `accounts.json` 跟着项目一起传上去。
  公开模式下如果既没有账号文件也没有密码文件，网站会**锁死**，谁都进不去 —— 这是故意的，
  防止账号文件漏传时网站变成“谁都能看”。
- **不要把 `album.password`、备份用的凭据文件传到线上**。`.gitignore` 已经帮你挡掉。
- 照片存在服务器的 `photos/` 目录里。**如果平台重启会清空磁盘，照片就会丢**，
  请确认平台有持久化存储，或者定期用下面的备份命令把照片拉回本地。

### 微信分享

仓库里不带封面图。想让分享到微信时带缩略图：放一张图片到项目根目录，命名为 `share-cover.jpg`
（建议 1200×630 左右），然后把 `index.html` 里两处 `og:image` / `twitter:image` 的地址
改成「你的网址 + `/share-cover.jpg`」（微信不认相对路径）。
标题和描述在同一个文件的头部，可以一起改。没有封面图不影响正常使用，只是分享出去没有缩略图。

如果你的托管平台在网址里带一个 `sharecode=xxxx` 参数，程序会自动识别并附加到所有资源地址上；
没有这个参数也不影响使用。

---

## 七、把线上照片备份回本地

```bash
python tools/backup_from_server.py --url https://你的网址 --user 你的账号 --password 你的密码
```

- 照片会按线上的相册结构下载到 `album.config.json` 里的 `photoRoot`（默认 `photos/`）。
- 已经存在且大小一致的文件会跳过，**重复运行很安全**。
- 不想把密码写在命令行里，可以写一个凭据文件（**放在项目目录外面**）：

  ```json
  {
    "url": "https://你的网址",
    "user": "你的账号",
    "password": "你的密码",
    "dest": "D:/我的照片备份"
  }
  ```

  然后：`python tools/backup_from_server.py --config D:/backup-credentials.json --log D:/backup.log`

---

## 八、常见问题

**Q：打开是空白的 / 没有照片？**
运行 `python tools/scan.py` 重新生成清单；确认 `photos/` 下确实有图片文件。

**Q：提示“缺少 Pillow”？**
`pip install -r requirements.txt`

**Q：端口被占用？**
改 `album.config.json` 里的 `port`（比如 8770），或者先关掉占用这个端口的程序。

**Q：忘了管理员密码？**
在电脑上运行 `python tools/account.py passwd 账号名` 重设。

**Q：家人说打不开链接？**
确认服务是「公开模式」跑的（有 `PORT` 环境变量），并且平台分配的网址能访问。

**Q：照片传不上去？**
单张上限 25MB（改 `server.py` 里的 `MAX_UPLOAD` 可以调大）。
另外如果平台前面有网关，也要在平台侧放开上传体积限制。

**Q：想换网站名字？**
改 `index.html` 头部的 `<title>` 和 `og:title` / `og:description`。

**Q：想换主题色？**
改 `css/style.css` 开头的 CSS 变量。

---

## 九、安全说明

- 密码**只存哈希**（PBKDF2-HMAC-SHA256，20 万次迭代 + 随机盐），不存明文。
- 登录接口有防穷举：同一个 IP 一分钟内输错 8 次会被暂时拒绝。
- 网站只对外提供必要的文件（首页、样式、脚本、照片）。`server.py`、配置文件、账号文件、
  点开头的隐藏文件一律返回 404。
- 删除接口只接受图片后缀，并校验路径确实在照片文件夹内，防止用 `../` 越界删文件。
- 令牌由账号和密码哈希推导出来：服务重启不会把人踢下线；改了密码或删了账号，旧令牌立刻失效。
- **删除照片不可恢复**，没有回收站。

---

## 十、给二次开发的人

- 照片清单 `js/data.js` 的结构：`{ generatedAt, albums: [...], photos: [...] }`，
  由 `tools/scan.py` 生成，前端 `js/app.js` 直接读 `window.PHOTO_MANIFEST`。
- 接口一览（都在 `server.py`）：

  | 方法 | 路径 | 作用 |
  | --- | --- | --- |
  | GET | `/api/ping` | 判断服务状态、返回当前登录账号 |
  | GET | `/api/version` | 清单生成时间，前端据此发现新照片 |
  | GET | `/api/authmode` | 登录模式（账号 / 密码 / 无 / 锁死） |
  | POST | `/api/login` | 账号 + 密码换令牌 |
  | POST | `/api/logout` | 退出登录 |
  | POST | `/api/upload` | 上传一张照片 |
  | POST | `/api/album` | 新建相册 |
  | POST | `/api/rescan` | 重新扫描 |
  | POST | `/api/delete` | 删除照片（支持批量） |
  | GET / POST | `/api/accounts` | 列出 / 新建账号（仅管理员） |
  | POST | `/api/accounts/password` | 改密码 |
  | POST | `/api/accounts/delete` | 删除账号（仅管理员） |

- 想加功能，改 `js/app.js`（界面）和 `server.py`（接口）两个文件就够了，没有编译步骤。
