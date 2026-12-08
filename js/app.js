/* 家庭相册前端：读取 js/data.js 里的照片清单，叠加浏览器里上传的照片。 */
(function () {
  'use strict';

  var ICON = {
    heart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20.5s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.9c0 5.4-7.5 10-7.5 10z"/></svg>',
    heartFill: '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M12 20.5s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.9c0 5.4-7.5 10-7.5 10z"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
    close: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    prev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
    next: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg>',
    zoom: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2M8.5 11h5M11 8.5v5"/></svg>',
    play: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M8 5.5v13l10.5-6.5z"/></svg>',
    pause: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M9 5v14M15 5v14"/></svg>',
    download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v12M7 11l5 5 5-5M4 20h16"/></svg>',
    upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4M7 9l5-5 5 5M4 20h16"/></svg>',
    photo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="3"/><circle cx="8.5" cy="10" r="1.6"/><path d="M21 15l-5-5-6 6-2-2-5 5"/></svg>',
    trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/></svg>',
    edit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>'
  };

  var state = {
    view: 'albums',
    albumId: null,
    query: '',
    selecting: false,
    selected: new Set(),
    photos: [],
    albums: [],
    local: { albums: [], photos: [], meta: [] },
    server: null,
    account: null,
    readOnly: false,
    hideDemo: localStorage.getItem('fa-hide-demo') === '1',
    title: localStorage.getItem('fa-title') || '我们的相册',
    lb: { open: false, list: [], index: 0, zoom: false, timer: null }
  };

  /* ---------- 小工具 ---------- */
  function $(sel, root) { return (root || document).querySelector(sel); }

  /* 线上访问时，服务器要求每个资源地址都带分享码（微信内置浏览器拿不到鉴权 cookie）。
     设了访问密码后还要再带一个令牌。这里统一给相对地址补上；本地打开不受影响。 */
  var SHARE_CODE = (function () {
    var m = /[?&]sharecode=([^&#]+)/.exec(location.search);
    return m ? decodeURIComponent(m[1]) : '';
  })();
  var ACCESS_TOKEN = window.__ACCESS_TOKEN__ || (window.__getToken ? window.__getToken() : '');
  function assetUrl(u) {
    if (!u || /^(blob:|data:|https?:|\/\/)/i.test(u)) return u;
    var parts = [];
    if (SHARE_CODE) parts.push('sharecode=' + encodeURIComponent(SHARE_CODE));
    if (ACCESS_TOKEN) parts.push('token=' + encodeURIComponent(ACCESS_TOKEN));
    if (!parts.length) return u;
    return u + (u.indexOf('?') >= 0 ? '&' : '?') + parts.join('&');
  }

  /* 令牌失效（比如主人改了密码）：三处存储一起清掉，退回输密码的页面 */
  function authExpired() {
    if (window.__setToken) window.__setToken('');
    else { try { localStorage.removeItem('fa-token'); } catch (e) {} }
    if (location.protocol === 'http:' || location.protocol === 'https:') location.reload();
  }

  /* 只带分享码、不带令牌的地址：用来让服务器只凭 Cookie 判断这台设备是否还有效 */
  function plainUrl(u) {
    return SHARE_CODE ? u + '?sharecode=' + encodeURIComponent(SHARE_CODE) : u;
  }

  /* 遇到 401 先别急着清令牌：可能是网络抖动或网关抽风。
     只凭 Cookie 再问一次服务器，确实不行了才让家人重新输密码。 */
  function handleAuth(r) {
    if (!r || r.status !== 401) return false;
    fetch(plainUrl('api/ping'), { cache: 'no-store', credentials: 'same-origin' }).then(function (res) {
      if (res.status === 401) authExpired();
    }).catch(function () { /* 网络不稳：什么都不动，下次再说 */ });
    return true;
  }

  function esc(str) {
    return String(str == null ? '' : str).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function newId(prefix) {
    var rand = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : (Date.now() + '-' + Math.random().toString(16).slice(2));
    return (prefix || 'id-') + rand;
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function toDate(iso) { var d = new Date(iso); return isNaN(d.getTime()) ? new Date(0) : d; }
  function fmtDate(iso, withTime) {
    var d = toDate(iso);
    var s = d.getFullYear() + '年' + (d.getMonth() + 1) + '月' + d.getDate() + '日';
    return withTime ? s + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) : s;
  }
  function fmtMonth(iso) { var d = toDate(iso); return d.getFullYear() + '年' + (d.getMonth() + 1) + '月'; }
  function fmtSize(bytes) {
    if (!bytes) return '';
    if (bytes < 1024 * 1024) return Math.round(bytes / 1024) + ' KB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }
  function byDateDesc(a, b) { return toDate(b.takenAt) - toDate(a.takenAt); }
  /* 相册的时间跨度：同一天只显示一次 */
  function dateRange(list) {
    var newest = list[0], oldest = list[list.length - 1];
    var a = fmtDate(newest.takenAt), b = fmtDate(oldest.takenAt);
    return a === b ? a : b + ' 至 ' + a;
  }

  function toast(msg) {
    var box = $('#toasts');
    var el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(function () { el.remove(); }, 2600);
  }

  /* ---------- 数据 ---------- */
  function mergeAll() {
    var manifest = window.PHOTO_MANIFEST || { albums: [], photos: [] };
    var local = state.local;
    var metaMap = new Map();
    local.meta.forEach(function (m) { metaMap.set(m.id, m); });

    var photos = manifest.photos.map(function (p) { return Object.assign({}, p, { source: 'folder' }); });
    local.photos.forEach(function (p) { photos.push(p); });
    photos.forEach(function (p) {
      var m = metaMap.get(p.id);
      p.fav = !!(m && m.fav);
      p.caption = (m && m.caption) || '';
    });

    var albums = manifest.albums.map(function (a) {
      return Object.assign({}, a, { source: 'folder', isDemo: a.id.indexOf('demo-') === 0 });
    });
    local.albums.forEach(function (a) { albums.push(Object.assign({}, a, { source: 'upload' })); });

    state.photos = photos;
    state.albums = albums;
  }

  /* 重新读一遍 js/data.js（本地服务扫描完之后用） */
  function reloadManifest() {
    return new Promise(function (resolve, reject) {
      var s = document.createElement('script');
      s.src = assetUrl('js/data.js?t=' + Date.now());
      s.onload = function () { s.remove(); mergeAll(); resolve(); };
      s.onerror = function () { s.remove(); reject(new Error('读取照片清单失败')); };
      document.head.appendChild(s);
    });
  }

  function loadData() {
    return AlbumStore.load().then(function (local) {
      state.local = local;
      mergeAll();

      // 清掉已经不存在的文件夹照片留下的备注
      var alive = new Set(state.photos.map(function (p) { return p.id; }));
      var orphans = local.meta.map(function (m) { return m.id; })
        .filter(function (id) { return id.indexOf('up-') !== 0 && !alive.has(id); });
      if (orphans.length) AlbumStore.removeMany('meta', orphans).catch(function () {});
    }).catch(function (err) {
      console.warn(err);
      state.local = { albums: [], photos: [], meta: [] };
      mergeAll();
      toast('本机存储不可用，浏览器里上传的照片无法保存');
    });
  }

  /* 通过分享链接（线上）打开时：只读，除非线上服务支持上传 */
  function isSharedLink() {
    var host = location.hostname;
    var isLocal = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
    return !isLocal && (location.protocol === 'http:' || location.protocol === 'https:');
  }

  /* 看看有没有上传服务（本地服务或线上服务都算），有的话上传的照片会存到服务器上，所有人可见 */
  function detectServer() {
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return Promise.resolve(null);
    return fetch(assetUrl('api/ping'), { cache: 'no-store' }).then(function (r) {
      if (handleAuth(r)) return null;
      if (!r.ok) return null;
      return r.json();
    }).then(function (info) {
      if (info && info.ok) {
        state.server = info;
        state.account = info.account || null;
        state.knownVersion = info.generatedAt || '';
        startWatch();
        render();
      }
      return info;
    }).catch(function () { return null; });
  }

  /* 别人上传了新照片时，自动把清单刷新一遍 */
  var watchTimer = null;
  function startWatch() {
    if (watchTimer || !state.server) return;
    watchTimer = setInterval(function () {
      if (document.hidden || state.lb.open || state.selecting) return;
      fetch(assetUrl('api/version'), { cache: 'no-store' }).then(function (r) {
        if (handleAuth(r)) return null;
        return r.ok ? r.json() : null;
      }).then(function (res) {
        if (!res || !res.ok || !res.generatedAt) return;
        if (res.generatedAt === state.knownVersion) return;
        state.knownVersion = res.generatedAt;
        return reloadManifest().then(function () {
          render();
          toast('有新照片了');
        });
      }).catch(function () {});
    }, 20000);
  }

  function visiblePhotos() {
    return state.photos.filter(function (p) {
      if (state.hideDemo && p.albumId.indexOf('demo-') === 0) return false;
      return true;
    });
  }
  function visibleAlbums() {
    return state.albums.filter(function (a) { return !(state.hideDemo && a.isDemo); });
  }
  function albumById(id) { return state.albums.find(function (a) { return a.id === id; }); }
  function photosOf(albumId) {
    return visiblePhotos().filter(function (p) { return p.albumId === albumId; }).sort(byDateDesc);
  }
  function coverOf(album) {
    var list = photosOf(album.id);
    if (!list.length) return null;
    var chosen = list.find(function (p) { return p.id === album.cover; });
    return chosen || list[0];
  }
  function matches(p, q) {
    var album = albumById(p.albumId);
    return p.name.toLowerCase().indexOf(q) >= 0 ||
      (p.caption || '').toLowerCase().indexOf(q) >= 0 ||
      (album && album.name.toLowerCase().indexOf(q) >= 0);
  }
  function currentPhotos() {
    var list = visiblePhotos();
    if (state.view === 'album') list = list.filter(function (p) { return p.albumId === state.albumId; });
    if (state.view === 'favorites') list = list.filter(function (p) { return p.fav; });
    var q = state.query.trim().toLowerCase();
    if (q) list = list.filter(function (p) { return matches(p, q); });
    return list.sort(byDateDesc);
  }

  function saveMeta(photo) {
    AlbumStore.put('meta', { id: photo.id, fav: !!photo.fav, caption: photo.caption || '' }).catch(function () {
      toast('保存失败');
    });
  }

  /* ---------- 渲染 ---------- */
  function render() {
    state.readOnly = isSharedLink() && !state.server;
    document.documentElement.setAttribute('data-theme', localStorage.getItem('fa-theme') || 'light');
    document.body.classList.toggle('is-readonly', state.readOnly);
    $('#siteTitle').textContent = state.title;
    document.title = state.title;
    Array.prototype.forEach.call(document.querySelectorAll('#tabs .tab'), function (tab) {
      tab.classList.toggle('is-active', tab.dataset.view === state.view);
    });
    var app = $('#app');
    if (state.view === 'albums') app.innerHTML = viewAlbums();
    else if (state.view === 'album') app.innerHTML = viewAlbum();
    else if (state.view === 'timeline') app.innerHTML = viewTimeline();
    else if (state.view === 'favorites') app.innerHTML = viewFavorites();
    var albums = visibleAlbums(), photos = visiblePhotos();
    $('#footerStat').textContent = albums.length + ' 个相册 · ' + photos.length + ' 张照片' +
      (photos.length ? ' · 最近 ' + fmtDate(photos.slice().sort(byDateDesc)[0].takenAt) : '');
    $('#serverNote').textContent = state.server
      ? (state.server.public ? '所有人上传的照片都会出现在这里' : '本地模式 · 上传的照片会存进 ' + state.server.photoRoot)
      : '';
    $('#rescanBtn').hidden = !state.server;

    // 账号相关入口：管理员能管账号，其他人能改自己的密码
    var acc = state.account;
    var note = $('#accountNote');
    if (note) note.textContent = acc ? '已登录：' + (acc.display || acc.name) + (acc.role === 'owner' ? '（管理员）' : '') : '';
    var accBtn = $('#accountsBtn');
    if (accBtn) accBtn.hidden = !(acc && acc.role === 'owner');
    var pwdBtn = $('#myPwdBtn');
    if (pwdBtn) pwdBtn.hidden = !acc;
    var outBtn = $('#logoutBtn');
    if (outBtn) outBtn.hidden = !acc;
  }

  function tileHTML(p) {
    var sel = state.selected.has(p.id);
    return '<div class="photo-tile' + (sel ? ' is-selected' : '') + '" data-photo="' + esc(p.id) + '" role="button" tabindex="0" aria-label="' + esc(p.caption || p.name) + '">' +
      '<img src="' + esc(assetUrl(p.thumb || p.src)) + '" alt="' + esc(p.caption || p.name) + '" loading="lazy" decoding="async">' +
      '<span class="tile-check">' + ICON.check + '</span>' +
      '<button type="button" class="tile-fav' + (p.fav ? ' is-on' : '') + '" data-fav="' + esc(p.id) + '" aria-label="收藏">' +
      (p.fav ? ICON.heartFill : ICON.heart) + '</button>' +
      '<span class="tile-caption">' + esc(p.caption || p.name) + '</span>' +
      '</div>';
  }

  function viewAlbums() {
    var albums = visibleAlbums().slice();
    var q = state.query.trim().toLowerCase();
    if (q) {
      albums = albums.filter(function (a) {
        return a.name.toLowerCase().indexOf(q) >= 0 || (a.desc || '').toLowerCase().indexOf(q) >= 0 ||
          photosOf(a.id).some(function (p) { return matches(p, q); });
      });
    }
    albums.sort(function (a, b) {
      var pa = photosOf(a.id)[0], pb = photosOf(b.id)[0];
      return (pb ? toDate(pb.takenAt) : 0) - (pa ? toDate(pa.takenAt) : 0);
    });

    var photos = visiblePhotos();
    var latest = photos.slice().sort(byDateDesc)[0];
    var head = '<div class="page-head"><div>' +
      '<h1 class="page-title">' + esc(state.title) + '</h1>' +
      '<p class="page-sub">' + (photos.length
        ? albums.length + ' 个相册 · ' + photos.length + ' 张照片 · 最近 ' + fmtDate(latest.takenAt)
        : '还没有照片，上传几张开始吧') + '</p>' +
      '</div><div class="head-actions">' +
      '<button type="button" class="btn btn-ghost btn-sm" data-action="rename-site">' + ICON.edit + '改个名字</button>' +
      '<button type="button" class="btn btn-sm" data-action="new-album">' + ICON.plus + '新建相册</button>' +
      '</div></div>';

    var notice = '';
    var demoCount = state.albums.filter(function (a) { return a.isDemo; }).length;
    if (!state.hideDemo && demoCount) {
      notice += '<div class="notice"><p>' + (state.readOnly
        ? '这些是示例照片，相册主人还没放上真照片。'
        : (state.server && state.server.public
          ? '这些是示例照片。点右上角「上传照片」就能传你自己的照片，传上去所有人都会看到。'
          : '现在显示的是示例照片，用来看效果。上传你自己的照片，或者把照片放进 <code>photos</code> 文件夹再运行一次扫描，就能换成真的。')) + '</p>' +
        (state.readOnly ? '' : '<button type="button" class="btn btn-sm" data-action="hide-demo">隐藏示例</button>') + '</div>';
    } else if (state.hideDemo && demoCount && !state.readOnly) {
      notice += '<div class="notice"><p>示例照片已隐藏。</p>' +
        '<button type="button" class="btn btn-sm" data-action="show-demo">显示示例</button></div>';
    }

    if (!albums.length) {
      return head + notice + '<div class="empty">' + ICON.photo +
        '<h3>' + (q ? '没有找到匹配的相册' : '还没有相册') + '</h3>' +
        '<p>' + (q ? '换个关键词试试。' : '新建一个相册，然后把照片拖进来。') + '</p>' +
        (q ? '' : '<button type="button" class="btn btn-primary" data-action="new-album">' + ICON.plus + '新建相册</button>') +
        '</div>';
    }

    var cards = albums.map(function (a) {
      var cover = coverOf(a);
      var list = photosOf(a.id);
      var date = list.length ? fmtDate(list[0].takenAt) : (a.date ? fmtDate(a.date) : '');
      return '<button type="button" class="album-card" data-album="' + esc(a.id) + '">' +
        '<div class="album-cover' + (cover ? '' : ' is-empty') + '">' +
        (cover ? '<img src="' + esc(assetUrl(cover.thumb || cover.src)) + '" alt="" loading="lazy" decoding="async">' : ICON.photo) +
        (a.isDemo ? '<span class="chip">示例</span>' : (a.source === 'upload' ? '<span class="chip">本机</span>' : '')) +
        '<span class="album-count">' + list.length + ' 张</span></div>' +
        '<div class="album-body"><h2 class="album-name">' + esc(a.name) + '</h2>' +
        (a.desc ? '<p class="album-desc">' + esc(a.desc) + '</p>' : '') +
        '<div class="album-date">' + esc(date) + '</div></div></button>';
    }).join('');

    return head + notice + '<div class="album-grid">' + cards +
      '<button type="button" class="album-card is-new" data-action="new-album">' + ICON.plus + '<span>新建相册</span></button>' +
      '</div>';
  }

  function viewAlbum() {
    var album = albumById(state.albumId);
    if (!album) { state.view = 'albums'; return viewAlbums(); }
    var list = currentPhotos();
    var all = photosOf(album.id);

    var head = '<div class="page-head"><div>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-action="back">' + ICON.back + '全部相册</button>' +
      '<h1 class="page-title" style="margin-top:6px">' + esc(album.name) + '</h1>' +
      '<p class="page-sub">' + (album.desc ? esc(album.desc) + ' · ' : '') + all.length + ' 张照片' +
      (all.length ? ' · ' + dateRange(all) : '') + '</p>' +
      '</div><div class="head-actions">' +
      (album.source === 'upload' ? '<button type="button" class="btn btn-ghost btn-sm" data-action="edit-album">' + ICON.edit + '编辑</button>' : '') +
      (list.length ? '<button type="button" class="btn btn-sm" data-action="slideshow">' + ICON.play + '播放</button>' : '') +
      (list.length ? '<button type="button" class="btn btn-sm" data-action="select">' + '选择</button>' : '') +
      '<button type="button" class="btn btn-primary btn-sm" data-action="add-photo">' + ICON.upload + '添加照片</button>' +
      '</div></div>';

    var bar = '';
    if (state.selecting) {
      bar = '<div class="select-bar">' +
        '<span class="count">已选 ' + state.selected.size + ' 张</span>' +
        '<button type="button" class="btn btn-sm" data-action="select-all">全选</button>' +
        '<button type="button" class="btn btn-sm" data-action="fav-selected">' + ICON.heart + '收藏</button>' +
        '<button type="button" class="btn btn-sm" data-action="move-selected">移到其他相册</button>' +
        '<button type="button" class="btn btn-sm btn-danger" data-action="delete-selected">' + ICON.trash + '删除</button>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-action="cancel-select">完成</button>' +
        '</div>';
    }

    if (!list.length) {
      return head + bar + '<div class="empty">' + ICON.photo +
        '<h3>' + (state.query ? '没有匹配的照片' : '这个相册还是空的') + '</h3>' +
        '<p>' + (state.query ? '换个关键词试试。' : '把照片拖到页面上，或者点下面的按钮选文件。') + '</p>' +
        (state.query ? '' : '<button type="button" class="btn btn-primary" data-action="add-photo">' + ICON.upload + '添加照片</button>') +
        '</div>';
    }
    return head + bar + '<div class="photo-grid' + (state.selecting ? ' is-selecting' : '') + '">' +
      list.map(tileHTML).join('') + '</div>';
  }

  function viewTimeline() {
    var list = currentPhotos();
    var head = '<div class="page-head"><div><h1 class="page-title">时间线</h1>' +
      '<p class="page-sub">按拍摄时间倒着排，' + list.length + ' 张照片</p></div></div>';
    if (!list.length) {
      return head + '<div class="empty">' + ICON.photo + '<h3>还没有照片</h3><p>上传照片之后，这里会按月份把它们排好。</p></div>';
    }
    var groups = [];
    list.forEach(function (p) {
      var key = fmtMonth(p.takenAt);
      var g = groups[groups.length - 1];
      if (!g || g.key !== key) { g = { key: key, items: [] }; groups.push(g); }
      g.items.push(p);
    });
    return head + groups.map(function (g) {
      return '<section class="timeline-group"><div class="group-head"><h2 class="group-title">' + esc(g.key) +
        '</h2><span class="group-count">' + g.items.length + ' 张</span></div>' +
        '<div class="photo-grid' + (state.selecting ? ' is-selecting' : '') + '">' + g.items.map(tileHTML).join('') + '</div></section>';
    }).join('');
  }

  function viewFavorites() {
    var list = currentPhotos();
    var head = '<div class="page-head"><div><h1 class="page-title">收藏</h1>' +
      '<p class="page-sub">点照片右上角的小心心，就会出现在这里</p></div></div>';
    if (!list.length) {
      return head + '<div class="empty">' + ICON.heart + '<h3>还没有收藏</h3><p>打开任意一张照片，点右上角的小心心。</p></div>';
    }
    return head + '<div class="photo-grid' + (state.selecting ? ' is-selecting' : '') + '">' + list.map(tileHTML).join('') + '</div>';
  }

  /* ---------- 弹窗 ---------- */
  var lastFocus = null;
  function openModal(html, onMount) {
    lastFocus = document.activeElement;
    var root = $('#modalRoot');
    root.innerHTML = '<div class="modal-backdrop"><div class="modal" role="dialog" aria-modal="true">' + html + '</div></div>';
    var backdrop = $('.modal-backdrop', root);
    backdrop.addEventListener('mousedown', function (e) { if (e.target === backdrop) closeModal(); });
    var first = $('input, textarea, select, button', root);
    if (first) first.focus();
    if (onMount) onMount(root);
  }
  function closeModal() {
    $('#modalRoot').innerHTML = '';
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }
  function confirmModal(title, text, okLabel, onOk) {
    openModal('<h2>' + esc(title) + '</h2><p class="hint">' + esc(text) + '</p>' +
      '<div class="modal-actions"><button type="button" class="btn" data-modal="cancel">取消</button>' +
      '<button type="button" class="btn btn-danger" data-modal="ok">' + esc(okLabel) + '</button></div>',
      function (root) {
        $('[data-modal="cancel"]', root).onclick = closeModal;
        $('[data-modal="ok"]', root).onclick = function () { closeModal(); onOk(); };
      });
  }

  function albumFormModal(title, album, onSubmit) {
    openModal('<h2>' + esc(title) + '</h2><p class="hint">相册名会显示在首页卡片上。</p>' +
      '<label class="field"><span>相册名</span><input type="text" id="albumName" maxlength="40" value="' + esc(album ? album.name : '') + '" placeholder="例如：2025 春节"></label>' +
      '<label class="field"><span>一句话说明（可不填）</span><input type="text" id="albumDesc" maxlength="80" value="' + esc(album ? album.desc || '' : '') + '" placeholder="例如：年夜饭、贴春联、客厅里的笑声"></label>' +
      '<div class="modal-actions">' +
      (album ? '<button type="button" class="btn btn-danger" data-modal="delete" style="margin-right:auto">' + ICON.trash + '删除相册</button>' : '') +
      '<button type="button" class="btn" data-modal="cancel">取消</button>' +
      '<button type="button" class="btn btn-primary" data-modal="ok">保存</button></div>',
      function (root) {
        function submit() {
          var name = $('#albumName', root).value.trim();
          var desc = $('#albumDesc', root).value.trim();
          if (!name) { $('#albumName', root).focus(); return; }
          closeModal();
          onSubmit({ name: name, desc: desc });
        }
        $('#albumName', root).addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
        $('#albumDesc', root).addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
        $('[data-modal="ok"]', root).onclick = submit;
        $('[data-modal="cancel"]', root).onclick = closeModal;
        var del = $('[data-modal="delete"]', root);
        if (del) del.onclick = function () {
          closeModal();
          deleteAlbum(album);
        };
      });
  }

  function createAlbum() {
    if (state.server) {
      return new Promise(function (resolve) {
        albumFormModal('新建相册', null, function (data) {
          fetch(assetUrl('api/album'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(data)
          }).then(function (r) { if (handleAuth(r)) return null; return r.json(); }).then(function (res) {
            if (!res) return;
            if (!res.ok) { toast(res.error || '新建失败'); return; }
            // 文件夹里还没有照片，扫描时不会出现，先在页面上放一个临时的
            var album = { id: res.albumId, name: data.name, desc: data.desc, source: 'folder', pending: true };
            state.albums.push(album);
            resolve(album);
          }).catch(function () { toast('新建失败，服务没响应'); });
        });
      });
    }
    return new Promise(function (resolve) {
      albumFormModal('新建相册', null, function (data) {
        var album = { id: newId('ua-'), name: data.name, desc: data.desc, createdAt: new Date().toISOString(), source: 'upload' };
        AlbumStore.put('albums', album).then(function () {
          state.albums.push(album);
          resolve(album);
        });
      });
    });
  }

  function deleteAlbum(album) {
    var list = photosOf(album.id);
    confirmModal('删除「' + album.name + '」', '相册里的 ' + list.length + ' 张照片也会一起删除，删除后无法恢复。', '删除', function () {
      var ids = list.map(function (p) { return p.id; });
      Promise.all([
        AlbumStore.remove('albums', album.id),
        ids.length ? AlbumStore.removeMany('photos', ids) : null,
        ids.length ? AlbumStore.removeMany('meta', ids) : null
      ]).then(function () {
        state.albums = state.albums.filter(function (a) { return a.id !== album.id; });
        state.photos = state.photos.filter(function (p) { return p.albumId !== album.id; });
        state.view = 'albums';
        state.albumId = null;
        render();
        toast('已删除');
      });
    });
  }

  function pickAlbumModal(title, onPick) {
    var albums = visibleAlbums().filter(function (a) {
      // 本地服务模式下上传会写进文件夹，所以只列文件夹相册
      if (state.server) return a.source === 'folder';
      return a.source === 'upload' || !a.isDemo;
    });
    openModal('<h2>' + esc(title) + '</h2><p class="hint">选一个相册，或者新建一个。</p>' +
      '<div class="pick-list">' +
      albums.map(function (a) {
        var cover = coverOf(a);
        return '<button type="button" class="pick-item" data-pick="' + esc(a.id) + '">' +
          (cover ? '<img src="' + esc(assetUrl(cover.thumb || cover.src)) + '" alt="">' : '<img alt="">') +
          '<span><strong>' + esc(a.name) + '</strong><small>' + photosOf(a.id).length + ' 张</small></span></button>';
      }).join('') +
      '<button type="button" class="pick-item" data-pick="__new__">' + ICON.plus +
      '<span><strong>新建相册</strong><small>起个新名字</small></span></button></div>' +
      '<div class="modal-actions"><button type="button" class="btn" data-modal="cancel">取消</button></div>',
      function (root) {
        $('[data-modal="cancel"]', root).onclick = closeModal;
        Array.prototype.forEach.call(root.querySelectorAll('[data-pick]'), function (btn) {
          btn.onclick = function () {
            var id = btn.dataset.pick;
            closeModal();
            if (id === '__new__') {
              createAlbum().then(function (album) { onPick(album.id); });
            } else {
              onPick(id);
            }
          };
        });
      });
  }

  function helpModal() {
    if (state.server && state.server.public) {
      openModal('<h2>怎么添加照片</h2><p class="hint">相册是公开的，谁都可以上传。</p>' +
        '<ol class="help-list">' +
        '<li><strong>点「上传照片」</strong>，或者把照片直接拖到网页上。</li>' +
        '<li>可以传到已有的相册，也可以新建一个相册。</li>' +
        '<li>上传的照片会存到服务器上，<strong>所有打开这个链接的人都能看到</strong>。</li>' +
        '<li>单张照片最大 25MB。别人新传的照片，页面会自动刷新出来。</li>' +
        '<li>点照片可以放大查看，左右滑动翻页，点「播放」自动放幻灯片。</li>' +
        '<li><strong>删除照片：</strong>打开照片后点右上角的垃圾桶，或者点相册里的「选择」勾几张再删。删除后无法恢复。</li>' +
        '</ol><div class="modal-actions"><button type="button" class="btn btn-primary" data-modal="ok">知道了</button></div>',
        function (el) { $('[data-modal="ok"]', el).onclick = closeModal; });
      return;
    }
    var root = state.server ? state.server.photoRoot : '';
    openModal('<h2>怎么添加照片</h2><p class="hint">两种方式，任选其一。</p>' +
      '<ol class="help-list">' +
      (root
        ? '<li><strong>直接拖进来（推荐）：</strong>把照片拖到网页上，或者点右上角的「上传照片」。照片会直接存进 <code>' + esc(root) + '</code>，成为电脑上的真实文件。</li>'
        : '<li><strong>直接拖进来：</strong>把照片拖到网页上，或者点右上角的「上传照片」。照片存在这台设备的浏览器里，不会上传到任何服务器。</li>') +
      '<li><strong>放进文件夹：</strong>在 <code>' + esc(root || 'photos') + '</code> 里新建一个文件夹当作相册，把照片放进去，然后点页面底部的「重新扫描文件夹」' +
      (root ? '（或者运行 <code>python tools/scan.py</code>）' : '（或者运行 <code>python tools/scan.py</code>）') + '。</li>' +
      '<li>文件夹里放一个 <code>album.json</code> 可以写相册名和说明：<code>{"name": "春节", "desc": "年夜饭"}</code></li>' +
      '<li>点照片可以放大查看，左右方向键翻页，点一下图片放大，点「播放」自动放幻灯片。照片下方的说明可以直接打字修改。</li>' +
      '<li><strong>删除照片：</strong>打开照片后点右上角的垃圾桶，或者点相册里的「选择」勾几张再删。删除后无法恢复。</li>' +
      '</ol><div class="modal-actions"><button type="button" class="btn btn-primary" data-modal="ok">知道了</button></div>',
      function (el) { $('[data-modal="ok"]', el).onclick = closeModal; });
  }

  function renameSiteModal() {
    openModal('<h2>给相册起个名字</h2><p class="hint">会显示在左上角和首页。</p>' +
      '<label class="field"><span>名字</span><input type="text" id="siteName" maxlength="30" value="' + esc(state.title) + '"></label>' +
      '<div class="modal-actions"><button type="button" class="btn" data-modal="cancel">取消</button>' +
      '<button type="button" class="btn btn-primary" data-modal="ok">保存</button></div>',
      function (root) {
        function submit() {
          var v = $('#siteName', root).value.trim();
          if (!v) return;
          state.title = v;
          localStorage.setItem('fa-title', v);
          closeModal();
          render();
        }
        $('#siteName', root).addEventListener('keydown', function (e) { if (e.key === 'Enter') submit(); });
        $('[data-modal="ok"]', root).onclick = submit;
        $('[data-modal="cancel"]', root).onclick = closeModal;
      });
  }

  /* ---------- 账号 ---------- */
  function apiPost(url, body) {
    return fetch(assetUrl(url), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {})
    }).then(function (r) { if (handleAuth(r)) return null; return r.json(); });
  }

  function accountsModal() {
    fetch(assetUrl('api/accounts'), { cache: 'no-store', credentials: 'same-origin' })
      .then(function (r) { if (handleAuth(r)) return null; return r.json(); })
      .then(function (res) {
        if (!res) return;
        if (!res.ok) { toast(res.error || '读取账号失败'); return; }
        var rows = res.accounts.map(function (a) {
          var isOwner = a.role === 'owner';
          return '<div class="acc-row">' +
            '<div class="acc-main"><strong>' + esc(a.display || a.name) + '</strong>' +
            '<small>账号：' + esc(a.name) + (isOwner ? ' · 管理员' : '') + '</small></div>' +
            '<div class="acc-actions">' +
            '<button type="button" class="btn btn-sm" data-acc-act="passwd" data-name="' + esc(a.name) + '">改密码</button>' +
            (isOwner ? '' : '<button type="button" class="btn btn-sm btn-danger" data-acc-act="remove" data-name="' + esc(a.name) + '">删除</button>') +
            '</div></div>';
        }).join('');

        openModal('<h2>账号管理</h2><p class="hint">只有你能在这里创建账号。家人拿到账号后可以看、上传、删除照片。</p>' +
          '<div class="acc-list">' + (rows || '<p class="hint">还没有账号</p>') + '</div>' +
          '<h3 class="acc-new-title">新建账号</h3>' +
          '<label class="field"><span>账号（登录用，2-20 位）</span><input type="text" id="newAccName" maxlength="20" placeholder="例如：妈妈"></label>' +
          '<label class="field"><span>显示名（可不填）</span><input type="text" id="newAccDisplay" maxlength="20" placeholder="例如：妈妈"></label>' +
          '<label class="field"><span>密码（至少 6 位）</span><input type="password" id="newAccPass" autocomplete="new-password" placeholder="设一个只有她知道的密码"></label>' +
          '<div class="modal-actions"><button type="button" class="btn" data-modal="cancel">关闭</button>' +
          '<button type="button" class="btn btn-primary" data-modal="ok">创建账号</button></div>',
          function (root) {
            $('[data-modal="cancel"]', root).onclick = closeModal;
            $('[data-modal="ok"]', root).onclick = function () {
              var name = $('#newAccName', root).value.trim();
              var display = $('#newAccDisplay', root).value.trim();
              var pass = $('#newAccPass', root).value;
              if (!name || !pass) { toast('账号和密码都要填'); return; }
              apiPost('api/accounts', { username: name, password: pass, display: display }).then(function (r) {
                if (!r) return;
                if (!r.ok) { toast(r.error || '创建失败'); return; }
                toast('已创建账号「' + r.account.name + '」，记得把账号和密码告诉本人');
                accountsModal();
              }).catch(function () { toast('创建失败，服务没响应'); });
            };
            Array.prototype.forEach.call(root.querySelectorAll('[data-acc-act]'), function (b) {
              b.onclick = function () {
                var n = b.dataset.name;
                if (b.dataset.accAct === 'passwd') {
                  closeModal();
                  resetPasswordModal(n);
                } else {
                  confirmModal('删除账号「' + n + '」', '这个账号将无法再登录，照片不受影响。', '删除', function () {
                    apiPost('api/accounts/delete', { username: n }).then(function (r) {
                      if (!r) return;
                      if (!r.ok) { toast(r.error || '删除失败'); return; }
                      toast('已删除账号 ' + n);
                      accountsModal();
                    }).catch(function () { toast('删除失败，服务没响应'); });
                  });
                }
              };
            });
          });
      }).catch(function () { toast('读取账号失败，服务没响应'); });
  }

  function resetPasswordModal(name) {
    openModal('<h2>给「' + esc(name) + '」改密码</h2><p class="hint">改完后这个账号在所有设备上都要重新登录。</p>' +
      '<label class="field"><span>新密码（至少 6 位）</span><input type="password" id="pwdNew" autocomplete="new-password"></label>' +
      '<div class="modal-actions"><button type="button" class="btn" data-modal="cancel">取消</button>' +
      '<button type="button" class="btn btn-primary" data-modal="ok">保存</button></div>',
      function (root) {
        $('[data-modal="cancel"]', root).onclick = closeModal;
        $('[data-modal="ok"]', root).onclick = function () {
          var pass = $('#pwdNew', root).value;
          if (!pass) { toast('请输入新密码'); return; }
          apiPost('api/accounts/password', { username: name, password: pass }).then(function (r) {
            if (!r) return;
            if (!r.ok) { toast(r.error || '修改失败'); return; }
            closeModal();
            toast('已修改「' + name + '」的密码');
          }).catch(function () { toast('修改失败，服务没响应'); });
        };
      });
  }

  function changeMyPasswordModal() {
    var me = state.account;
    if (!me) return;
    openModal('<h2>修改我的密码</h2><p class="hint">账号：' + esc(me.name) + '。改完后其他设备需要重新登录。</p>' +
      '<label class="field"><span>旧密码</span><input type="password" id="pwdOld" autocomplete="current-password"></label>' +
      '<label class="field"><span>新密码（至少 6 位）</span><input type="password" id="pwdNew" autocomplete="new-password"></label>' +
      '<div class="modal-actions"><button type="button" class="btn" data-modal="cancel">取消</button>' +
      '<button type="button" class="btn btn-primary" data-modal="ok">保存</button></div>',
      function (root) {
        $('[data-modal="cancel"]', root).onclick = closeModal;
        $('[data-modal="ok"]', root).onclick = function () {
          var oldPass = $('#pwdOld', root).value;
          var newPass = $('#pwdNew', root).value;
          if (!oldPass || !newPass) { toast('旧密码和新密码都要填'); return; }
          apiPost('api/accounts/password', { username: me.name, password: newPass, oldPassword: oldPass }).then(function (r) {
            if (!r) return;
            if (!r.ok) { toast(r.error || '修改失败'); return; }
            // 服务器会发一张新令牌，换上它，免得把自己也踢下线
            if (r.token) {
              if (window.__setToken) window.__setToken(r.token);
              window.__ACCESS_TOKEN__ = r.token;
              ACCESS_TOKEN = r.token;
            }
            closeModal();
            toast('密码已修改');
          }).catch(function () { toast('修改失败，服务没响应'); });
        };
      });
  }

  function logout() {
    confirmModal('退出登录', '退出后，这台设备再打开相册需要重新输入账号和密码。', '退出', function () {
      fetch(assetUrl('api/logout'), { method: 'POST', credentials: 'same-origin' }).catch(function () {}).then(function () {
        if (window.__setToken) window.__setToken('');
        location.reload();
      });
    });
  }

  /* ---------- 上传 ---------- */
  function pickFiles(albumId) {
    var input = $('#fileInput');
    input.value = '';
    input.onchange = function () {
      var files = Array.prototype.slice.call(input.files || []);
      if (files.length) uploadFiles(files, albumId);
    };
    input.click();
  }

  function requestUpload(files) {
    if (!files.length) return;
    if (state.readOnly) { toast('这个链接暂时不能上传，请把照片发给相册主人'); return; }
    if (state.view === 'album' && state.albumId) uploadFiles(files, state.albumId);
    else pickAlbumModal('传到哪个相册', function (id) { uploadFiles(files, id); });
  }

  function uploadFiles(files, albumId) {
    var album = albumById(albumId);
    if (state.server) {
      if (album && album.source === 'folder') return uploadToServer(files, album);
      return pickAlbumModal('传到哪个相册', function (id) { uploadFiles(files, id); });
    }

    var images = filterImages(files);
    if (!images.length) { toast('没有找到图片文件'); return; }

    var bar = $('#uploadBar'), fill = $('#uploadFill'), text = $('#uploadText');
    bar.hidden = false;
    var done = 0, failed = 0;

    function step(i) {
      if (i >= images.length) {
        bar.hidden = true;
        render();
        if (failed) toast('有 ' + failed + ' 张没能导入');
        else toast('已添加 ' + done + ' 张照片');
        if (done && state.view !== 'album') { state.view = 'album'; state.albumId = albumId; render(); }
        return;
      }
      var file = images[i];
      text.textContent = '正在导入 ' + (i + 1) + ' / ' + images.length;
      AlbumStore.makeThumb(file).then(function (info) {
        var photo = {
          id: newId('up-'),
          albumId: albumId,
          name: file.name,
          blob: file,
          thumbBlob: info.thumbBlob,
          w: info.w,
          h: info.h,
          size: file.size,
          takenAt: new Date(file.lastModified || Date.now()).toISOString(),
          source: 'upload'
        };
        return AlbumStore.put('photos', photo).then(function () {
          photo.src = URL.createObjectURL(photo.blob);
          photo.thumb = URL.createObjectURL(photo.thumbBlob);
          photo.fav = false;
          photo.caption = '';
          state.photos.push(photo);
          done++;
        });
      }).catch(function (err) {
        console.warn(err);
        failed++;
      }).then(function () {
        fill.style.width = ((i + 1) / images.length * 100) + '%';
        step(i + 1);
      });
    }
    fill.style.width = '0%';
    step(0);
  }

  function filterImages(files) {
    return files.filter(function (f) {
      return /^image\//.test(f.type) || /\.(jpe?g|png|webp|gif|bmp|avif)$/i.test(f.name);
    });
  }

  /* 上传凭证：存在这台设备的浏览器里（现在知道密码的人都能删照片，凭证只是留个记录） */
  function loadTokens() {
    try { return JSON.parse(localStorage.getItem('fa-upload-tokens') || '{}') || {}; }
    catch (e) { return {}; }
  }
  function rememberToken(photoId, token) {
    var all = loadTokens();
    all[photoId] = token;
    try { localStorage.setItem('fa-upload-tokens', JSON.stringify(all)); } catch (e) {}
  }
  function forgetTokens(ids) {
    var all = loadTokens();
    ids.forEach(function (id) { delete all[id]; });
    try { localStorage.setItem('fa-upload-tokens', JSON.stringify(all)); } catch (e) {}
  }

  /* ---------- 删除 ---------- */
  /* 服务器上的照片：知道访问密码的人都能删；浏览器里导入的照片：只有这台设备能删 */
  function canDelete(p) {
    if (!p) return false;
    if (p.source === 'upload') return true;
    return !!state.server;
  }

  function afterPhotosRemoved(ids) {
    state.photos = state.photos.filter(function (p) { return ids.indexOf(p.id) < 0; });
    ids.forEach(function (id) { state.selected.delete(id); });
    forgetTokens(ids);
    if (state.lb.open) {
      toggleSlideshow(false);
      state.lb.open = false;
      $('#lightbox').hidden = true;
      document.body.classList.remove('lb-open');
      document.body.style.overflow = '';
    }
  }

  function removeLocalPhotos(list) {
    var ids = list.map(function (p) { return p.id; });
    return Promise.all([AlbumStore.removeMany('photos', ids), AlbumStore.removeMany('meta', ids)]).then(function () {
      afterPhotosRemoved(ids);
      return { deleted: ids.length, failed: [] };
    });
  }

  function deleteOnServer(list) {
    return fetch(assetUrl('api/delete'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: list.map(function (p) { return { albumId: p.albumId, name: p.name }; }) })
    }).then(function (r) { if (handleAuth(r)) return null; return r.json(); }).then(function (res) {
      if (!res) return null;
      if (!res.ok) throw new Error(res.error || '删除失败');
      if (res.generatedAt) state.knownVersion = res.generatedAt;
      var failed = res.failed || [];
      var gone = list.filter(function (p) {
        return !failed.some(function (f) { return f.albumId === p.albumId && f.name === p.name; });
      }).map(function (p) { return p.id; });
      afterPhotosRemoved(gone);
      return reloadManifest().then(function () { return res; });
    });
  }

  function deletePhoto(p) {
    if (!canDelete(p)) { toast('文件夹里的照片，请在电脑上删除后点「刷新照片」'); return; }
    confirmModal('删除这张照片', '删除后所有人都看不到这张照片，也无法恢复。', '删除', function () {
      var job = p.source === 'upload' ? removeLocalPhotos([p]) : deleteOnServer([p]);
      job.then(function (res) {
        if (!res) return;
        render();
        toast(res.failed && res.failed.length ? '没能删除：' + (res.failed[0].error || '未知错误') : '已删除');
      }).catch(function (err) { toast((err && err.message) || '删除失败，服务没响应'); });
    });
  }

  /* 本地服务模式：照片直接写进 photoRoot 文件夹，然后重新扫描 */
  function uploadToServer(files, album) {
    var images = filterImages(files);
    if (!images.length) { toast('没有找到图片文件'); return; }

    var bar = $('#uploadBar'), fill = $('#uploadFill'), text = $('#uploadText');
    bar.hidden = false;
    fill.style.width = '0%';
    var done = 0, failed = 0, firstError = '';

    function step(i) {
      if (i >= images.length) {
        text.textContent = '正在整理相册…';
        fetch(assetUrl('api/rescan'), { method: 'POST' }).then(function (r) { if (handleAuth(r)) return null; return r.json(); }).then(function (res) {
          if (!res) { bar.hidden = true; return; }
          if (res && res.generatedAt) state.knownVersion = res.generatedAt;
          return reloadManifest();
        }).then(function () {
          bar.hidden = true;
          state.view = 'album';
          state.albumId = album.id;
          exitSelect();
          render();
          if (failed) toast('有 ' + failed + ' 张没能保存：' + firstError);
          else toast('已上传 ' + done + ' 张，所有人都能看到');
        }).catch(function (err) {
          bar.hidden = true;
          console.warn(err);
          toast('照片已保存，但刷新列表失败，请刷新页面');
        });
        return;
      }
      var file = images[i];
      text.textContent = '正在上传 ' + (i + 1) + ' / ' + images.length;
      fetch(assetUrl('api/upload'), {
        method: 'POST',
        headers: {
          'Content-Type': file.type || 'application/octet-stream',
          'X-File-Name': encodeURIComponent(file.name),
          'X-Album-Folder': encodeURIComponent(album.id),
          'X-Album-Name': encodeURIComponent(album.name || ''),
          'X-Album-Desc': encodeURIComponent(album.desc || '')
        },
        body: file
      }).then(function (r) { if (handleAuth(r)) return null; return r.json(); }).then(function (res) {
        if (!res) return;
        if (res.ok) {
          done++;
          if (res.token) rememberToken(res.albumId + '/' + res.saved, res.token);
        } else { failed++; firstError = firstError || res.error || '未知错误'; }
      }).catch(function () {
        failed++;
        firstError = firstError || '服务没响应，请检查网络';
      }).then(function () {
        fill.style.width = ((i + 1) / images.length * 100) + '%';
        step(i + 1);
      });
    }
    step(0);
  }

  function rescanFolders() {
    var btn = $('#rescanBtn');
    btn.disabled = true;
    btn.textContent = '正在刷新…';
    fetch(assetUrl('api/rescan'), { method: 'POST' }).then(function (r) { if (handleAuth(r)) return null; return r.json(); }).then(function (res) {
      if (!res) return;
      return reloadManifest().then(function () { return res; });
    }).then(function (res) {
      render();
      toast('已刷新：' + res.albums + ' 个相册、' + res.photos + ' 张照片');
    }).catch(function () {
      toast('刷新失败');
    }).then(function () {
      btn.disabled = false;
      btn.textContent = '刷新照片';
    });
  }

  /* ---------- 灯箱 ---------- */
  function buildLightbox() {
    var lb = $('#lightbox');
    lb.innerHTML =
      '<div class="lb-top"><span class="lb-counter" id="lbCounter"></span>' +
      '<button type="button" class="lb-btn" data-lb="fav" aria-label="收藏">' + ICON.heart + '</button>' +
      '<button type="button" class="lb-btn" data-lb="zoom" aria-label="放大">' + ICON.zoom + '</button>' +
      '<button type="button" class="lb-btn" data-lb="play" aria-label="播放幻灯片">' + ICON.play + '</button>' +
      '<button type="button" class="lb-btn" data-lb="download" aria-label="下载">' + ICON.download + '</button>' +
      '<button type="button" class="lb-btn" data-lb="delete" aria-label="删除这张照片" hidden>' + ICON.trash + '</button>' +
      '<button type="button" class="lb-btn" data-lb="close" aria-label="关闭">' + ICON.close + '</button></div>' +
      '<div class="lb-stage" id="lbStage">' +
      '<button type="button" class="lb-nav lb-prev" data-lb="prev" aria-label="上一张">' + ICON.prev + '</button>' +
      '<img class="lb-img" id="lbImg" alt="">' +
      '<button type="button" class="lb-nav lb-next" data-lb="next" aria-label="下一张">' + ICON.next + '</button></div>' +
      '<div class="lb-bottom"><input class="lb-caption" id="lbCaption" maxlength="120" placeholder="加一句说明…">' +
      '<div class="lb-meta" id="lbMeta"></div></div>';
  }

  function openLightbox(photoId, autoPlay) {
    var list = currentPhotos();
    if (!list.length) return;
    var idx = list.findIndex(function (p) { return p.id === photoId; });
    state.lb.open = true;
    state.lb.list = list;
    state.lb.index = idx < 0 ? 0 : idx;
    state.lb.zoom = false;
    $('#lightbox').hidden = false;
    document.body.classList.add('lb-open');
    document.body.style.overflow = 'hidden';
    updateLightbox();
    if (autoPlay) toggleSlideshow(true);
  }

  function closeLightbox() {
    toggleSlideshow(false);
    state.lb.open = false;
    $('#lightbox').hidden = true;
    document.body.classList.remove('lb-open');
    document.body.style.overflow = '';
    render();
  }

  function updateLightbox() {
    var lb = state.lb, p = lb.list[lb.index];
    if (!p) return closeLightbox();
    var img = $('#lbImg');
    img.classList.remove('is-zoomed');
    lb.zoom = false;
    img.src = assetUrl(p.src);
    img.alt = p.caption || p.name;
    $('#lbCounter').textContent = (lb.index + 1) + ' / ' + lb.list.length;
    var album = albumById(p.albumId);
    $('#lbMeta').textContent = [album ? album.name : '', fmtDate(p.takenAt, true), p.w && p.h ? p.w + ' × ' + p.h : '', fmtSize(p.size)]
      .filter(Boolean).join(' · ');
    var cap = $('#lbCaption');
    cap.value = p.caption || '';
    cap.readOnly = !!state.readOnly;
    cap.placeholder = state.readOnly ? '' : '加一句说明…';
    var favBtn = $('[data-lb="fav"]');
    favBtn.innerHTML = p.fav ? ICON.heartFill : ICON.heart;
    favBtn.classList.toggle('is-on', !!p.fav);
    // 知道密码的人都能删服务器上的照片；浏览器里导入的照片只有这台设备能删
    var delBtn = $('[data-lb="delete"]');
    if (delBtn) delBtn.hidden = !canDelete(p);
    $('[data-lb="play"]').innerHTML = lb.timer ? ICON.pause : ICON.play;
  }

  function stepLightbox(delta) {
    var lb = state.lb;
    if (lb.list.length < 2) return;
    lb.index = (lb.index + delta + lb.list.length) % lb.list.length;
    updateLightbox();
  }

  function toggleSlideshow(force) {
    var lb = state.lb;
    var on = force === undefined ? !lb.timer : force;
    if (lb.timer) { clearInterval(lb.timer); lb.timer = null; }
    if (on) {
      lb.timer = setInterval(function () { stepLightbox(1); }, 3200);
      if (lb.list.length < 2) { clearInterval(lb.timer); lb.timer = null; }
    }
    var btn = $('[data-lb="play"]');
    if (btn) btn.innerHTML = lb.timer ? ICON.pause : ICON.play;
  }

  function toggleFav(photo) {
    photo.fav = !photo.fav;
    saveMeta(photo);
    if (state.lb.open) {
      var btn = $('[data-lb="fav"]');
      btn.innerHTML = photo.fav ? ICON.heartFill : ICON.heart;
      btn.classList.toggle('is-on', photo.fav);
    }
  }

  /* ---------- 选择操作 ---------- */
  function selectedPhotos() {
    return state.photos.filter(function (p) { return state.selected.has(p.id); });
  }
  function exitSelect() { state.selecting = false; state.selected.clear(); }

  function favSelected() {
    var list = selectedPhotos();
    if (!list.length) { toast('先选几张照片'); return; }
    var turnOn = list.some(function (p) { return !p.fav; });
    list.forEach(function (p) { p.fav = turnOn; saveMeta(p); });
    exitSelect();
    render();
    toast(turnOn ? '已收藏 ' + list.length + ' 张' : '已取消收藏');
  }

  function moveSelected() {
    var list = selectedPhotos();
    var movable = list.filter(function (p) { return p.source === 'upload'; });
    if (!movable.length) { toast('文件夹里的照片请在电脑上移动'); return; }
    pickAlbumModal('移到哪个相册', function (targetId) {
      if (targetId === state.albumId) { toast('已经在那个相册里了'); return; }
      movable.forEach(function (p) { p.albumId = targetId; });
      AlbumStore.putMany('photos', movable.map(function (p) {
        return { id: p.id, albumId: p.albumId, name: p.name, blob: p.blob, thumbBlob: p.thumbBlob, w: p.w, h: p.h, size: p.size, takenAt: p.takenAt, source: 'upload' };
      })).then(function () {
        exitSelect();
        render();
        toast('已移动 ' + movable.length + ' 张');
      });
    });
  }

  function deleteSelected() {
    var list = selectedPhotos();
    if (!list.length) { toast('先选几张照片'); return; }
    var local = list.filter(function (p) { return p.source === 'upload'; });
    var remote = list.filter(function (p) { return p.source !== 'upload' && state.server; });
    var blocked = list.length - local.length - remote.length;
    if (!local.length && !remote.length) {
      toast('文件夹里的照片，请在电脑上删除后点「刷新照片」');
      return;
    }
    var total = local.length + remote.length;
    confirmModal('删除 ' + total + ' 张照片',
      '删除后无法恢复。' + (blocked ? '另外 ' + blocked + ' 张不在服务器上，需要在电脑上删除。' : ''),
      '删除', function () {
        var jobs = [];
        if (remote.length) jobs.push(deleteOnServer(remote));
        if (local.length) jobs.push(removeLocalPhotos(local));
        Promise.all(jobs).then(function (results) {
          var failed = 0;
          results.forEach(function (res) { if (res && res.failed) failed += res.failed.length; });
          exitSelect();
          render();
          if (failed) toast('已删除 ' + (total - failed) + ' 张，' + failed + ' 张没删掉');
          else toast('已删除 ' + total + ' 张');
        }).catch(function (err) { toast((err && err.message) || '删除失败，服务没响应'); });
      });
  }

  /* ---------- 事件 ---------- */
  function setView(view, albumId) {
    state.view = view;
    state.albumId = albumId || null;
    exitSelect();
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function bindEvents() {
    $('#tabs').addEventListener('click', function (e) {
      var tab = e.target.closest('.tab');
      if (tab) setView(tab.dataset.view);
    });
    $('#homeBtn').addEventListener('click', function () { setView('albums'); });

    $('#themeBtn').addEventListener('click', function () {
      var cur = document.documentElement.getAttribute('data-theme');
      localStorage.setItem('fa-theme', cur === 'dark' ? 'light' : 'dark');
      render();
    });

    $('#uploadBtn').addEventListener('click', function () {
      if (state.readOnly) { toast('这个链接暂时不能上传，请把照片发给相册主人'); return; }
      if (state.view === 'album' && state.albumId) pickFiles(state.albumId);
      else pickAlbumModal('传到哪个相册', function (id) { pickFiles(id); });
    });
    $('#helpBtn').addEventListener('click', helpModal);
    $('#rescanBtn').addEventListener('click', rescanFolders);
    var accountsBtn = $('#accountsBtn');
    if (accountsBtn) accountsBtn.addEventListener('click', accountsModal);
    var myPwdBtn = $('#myPwdBtn');
    if (myPwdBtn) myPwdBtn.addEventListener('click', changeMyPasswordModal);
    var logoutBtn = $('#logoutBtn');
    if (logoutBtn) logoutBtn.addEventListener('click', logout);

    $('#searchInput').addEventListener('input', function (e) {
      state.query = e.target.value;
      if (state.view === 'album' && !state.albumId) state.view = 'albums';
      render();
    });

    $('#app').addEventListener('click', function (e) {
      var favBtn = e.target.closest('[data-fav]');
      if (favBtn) {
        e.stopPropagation();
        var photo = state.photos.find(function (p) { return p.id === favBtn.dataset.fav; });
        if (photo) { toggleFav(photo); render(); }
        return;
      }
      var card = e.target.closest('[data-album]');
      if (card) { setView('album', card.dataset.album); return; }
      var tile = e.target.closest('[data-photo]');
      if (tile) {
        var id = tile.dataset.photo;
        if (state.selecting) {
          if (state.selected.has(id)) state.selected.delete(id); else state.selected.add(id);
          render();
        } else {
          openLightbox(id);
        }
        return;
      }
      var action = e.target.closest('[data-action]');
      if (!action) return;
      var name = action.dataset.action;
      if (name === 'back') setView('albums');
      else if (name === 'new-album') createAlbum().then(function (album) { setView('album', album.id); });
      else if (name === 'rename-site') renameSiteModal();
      else if (name === 'hide-demo') { state.hideDemo = true; localStorage.setItem('fa-hide-demo', '1'); render(); }
      else if (name === 'show-demo') { state.hideDemo = false; localStorage.removeItem('fa-hide-demo'); render(); }
      else if (name === 'add-photo') pickFiles(state.albumId);
      else if (name === 'slideshow') {
        var first = currentPhotos()[0];
        if (first) openLightbox(first.id, true);
      }
      else if (name === 'select') { state.selecting = true; render(); }
      else if (name === 'cancel-select') { exitSelect(); render(); }
      else if (name === 'select-all') {
        var list = currentPhotos();
        if (state.selected.size === list.length) state.selected.clear();
        else list.forEach(function (p) { state.selected.add(p.id); });
        render();
      }
      else if (name === 'fav-selected') favSelected();
      else if (name === 'move-selected') moveSelected();
      else if (name === 'delete-selected') deleteSelected();
      else if (name === 'edit-album') {
        var album = albumById(state.albumId);
        if (!album) return;
        albumFormModal('编辑相册', album, function (data) {
          album.name = data.name;
          album.desc = data.desc;
          AlbumStore.put('albums', { id: album.id, name: album.name, desc: album.desc, createdAt: album.createdAt, source: 'upload' })
            .then(function () { render(); toast('已保存'); });
        });
      }
    });

    $('#app').addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var tile = e.target.closest('[data-photo]');
      if (tile) { e.preventDefault(); tile.click(); }
    });

    // 灯箱
    var lb = $('#lightbox');
    lb.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-lb]');
      var p = state.lb.list[state.lb.index];
      if (btn) {
        var act = btn.dataset.lb;
        if (act === 'close') closeLightbox();
        else if (act === 'prev') { toggleSlideshow(false); stepLightbox(-1); }
        else if (act === 'next') { toggleSlideshow(false); stepLightbox(1); }
        else if (act === 'play') toggleSlideshow();
        else if (act === 'zoom') { state.lb.zoom = !state.lb.zoom; $('#lbImg').classList.toggle('is-zoomed', state.lb.zoom); }
        else if (act === 'fav' && p) toggleFav(p);
        else if (act === 'delete' && p) deletePhoto(p);
        else if (act === 'download' && p) {
          var a = document.createElement('a');
          a.href = assetUrl(p.src);
          a.download = p.name;
          document.body.appendChild(a);
          a.click();
          a.remove();
        }
        return;
      }
      if (e.target === $('#lbStage')) closeLightbox();
    });
    $('#lbImg').addEventListener('click', function (e) {
      e.stopPropagation();
      state.lb.zoom = !state.lb.zoom;
      var img = $('#lbImg');
      img.style.transformOrigin = (e.offsetX / img.clientWidth * 100) + '% ' + (e.offsetY / img.clientHeight * 100) + '%';
      img.classList.toggle('is-zoomed', state.lb.zoom);
    });
    $('#lbCaption').addEventListener('change', function (e) {
      var p = state.lb.list[state.lb.index];
      if (!p) return;
      p.caption = e.target.value.trim();
      saveMeta(p);
    });

    var touchX = null;
    lb.addEventListener('touchstart', function (e) { touchX = e.changedTouches[0].clientX; }, { passive: true });
    lb.addEventListener('touchend', function (e) {
      if (touchX === null) return;
      var dx = e.changedTouches[0].clientX - touchX;
      touchX = null;
      if (Math.abs(dx) > 55 && !state.lb.zoom) { toggleSlideshow(false); stepLightbox(dx < 0 ? 1 : -1); }
    }, { passive: true });

    document.addEventListener('keydown', function (e) {
      if ($('#modalRoot').innerHTML) {
        if (e.key === 'Escape') closeModal();
        return;
      }
      if (!state.lb.open) {
        if (e.key === 'Escape' && state.selecting) { exitSelect(); render(); }
        return;
      }
      if (document.activeElement === $('#lbCaption')) {
        if (e.key === 'Escape') $('#lbCaption').blur();
        else if (e.key === 'Enter') $('#lbCaption').blur();
        return;
      }
      if (e.key === 'Escape') closeLightbox();
      else if (e.key === 'ArrowLeft') { toggleSlideshow(false); stepLightbox(-1); }
      else if (e.key === 'ArrowRight') { toggleSlideshow(false); stepLightbox(1); }
      else if (e.key === ' ') { e.preventDefault(); toggleSlideshow(); }
    });

    // 拖拽上传
    var depth = 0;
    var veil = $('#dropVeil');
    window.addEventListener('dragenter', function (e) {
      if (!e.dataTransfer || Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') < 0) return;
      e.preventDefault();
      depth++;
      veil.classList.add('is-on');
    });
    window.addEventListener('dragover', function (e) {
      if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types, 'Files') >= 0) e.preventDefault();
    });
    window.addEventListener('dragleave', function () {
      depth = Math.max(0, depth - 1);
      if (!depth) veil.classList.remove('is-on');
    });
    window.addEventListener('drop', function (e) {
      if (!e.dataTransfer || !e.dataTransfer.files.length) return;
      e.preventDefault();
      depth = 0;
      veil.classList.remove('is-on');
      requestUpload(Array.prototype.slice.call(e.dataTransfer.files));
    });
  }

  /* ---------- 启动 ---------- */
  function init() {
    // 请浏览器尽量别自动清理本站数据（安卓 Chrome 等支持）
    if (navigator.storage && navigator.storage.persist) {
      try { navigator.storage.persist(); } catch (e) {}
    }
    var saved = localStorage.getItem('fa-theme');
    if (!saved) {
      localStorage.setItem('fa-theme', window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    }
    buildLightbox();
    bindEvents();
    render();
    loadData().then(function () {
      render();
      return detectServer();
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
