/* 本机存储：浏览器里上传的照片、相册，以及每张照片的收藏和说明。 */
(function () {
  'use strict';

  var DB_NAME = 'family-album';
  var DB_VERSION = 1;
  var dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) {
        reject(new Error('当前浏览器不支持本地存储'));
        return;
      }
      var req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains('albums')) {
          db.createObjectStore('albums', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('photos')) {
          var photos = db.createObjectStore('photos', { keyPath: 'id' });
          photos.createIndex('albumId', 'albumId', { unique: false });
        }
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'id' });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('打开本地存储失败')); };
    });
    return dbPromise;
  }

  function tx(storeNames, mode, run) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(storeNames, mode);
        var result;
        try {
          result = run(t);
        } catch (err) {
          reject(err);
          return;
        }
        t.oncomplete = function () { resolve(result && result.value !== undefined ? result.value : result); };
        t.onerror = function () { reject(t.error || new Error('写入失败')); };
        t.onabort = function () { reject(t.error || new Error('写入被中断')); };
      });
    });
  }

  function reqToPromise(req) {
    return new Promise(function (resolve, reject) {
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  var Store = {
    all: function (store) {
      return open().then(function (db) {
        return reqToPromise(db.transaction(store, 'readonly').objectStore(store).getAll());
      });
    },
    put: function (store, value) {
      return tx([store], 'readwrite', function (t) { t.objectStore(store).put(value); });
    },
    putMany: function (store, values) {
      return tx([store], 'readwrite', function (t) {
        var os = t.objectStore(store);
        values.forEach(function (v) { os.put(v); });
      });
    },
    remove: function (store, id) {
      return tx([store], 'readwrite', function (t) { t.objectStore(store).delete(id); });
    },
    removeMany: function (store, ids) {
      return tx([store], 'readwrite', function (t) {
        var os = t.objectStore(store);
        ids.forEach(function (id) { os.delete(id); });
      });
    },
    clear: function (store) {
      return tx([store], 'readwrite', function (t) { t.objectStore(store).clear(); });
    },

    /* 读出所有本机数据，并把 blob 转成可以直接显示的地址 */
    load: function () {
      return Promise.all([Store.all('albums'), Store.all('photos'), Store.all('meta')])
        .then(function (res) {
          var albums = res[0] || [];
          var photos = (res[1] || []).map(function (p) {
            var copy = Object.assign({}, p);
            copy.src = copy.blob ? URL.createObjectURL(copy.blob) : '';
            copy.thumb = copy.thumbBlob ? URL.createObjectURL(copy.thumbBlob) : copy.src;
            return copy;
          });
          return { albums: albums, photos: photos, meta: res[2] || [] };
        });
    },

    /* 生成缩略图，返回 { thumbBlob, w, h } */
    makeThumb: function (blob) {
      return createImageBitmap(blob).then(function (bmp) {
        var max = 520;
        var scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
        var w = Math.max(1, Math.round(bmp.width * scale));
        var h = Math.max(1, Math.round(bmp.height * scale));
        var canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(bmp, 0, 0, w, h);
        var fullW = bmp.width, fullH = bmp.height;
        if (bmp.close) bmp.close();
        return new Promise(function (resolve) {
          canvas.toBlob(function (out) {
            resolve({ thumbBlob: out || blob, w: fullW, h: fullH });
          }, 'image/jpeg', 0.82);
        });
      });
    }
  };

  window.AlbumStore = Store;
})();
