/* r2em Service Worker
 *
 * 策略：
 *   - HTML（导航请求）：网络优先，离线回缓存——保证能拿到最新入口页
 *   - bundle.js（全部业务逻辑入口）：SWR（缓存优先立即返回 + 后台拉新写入缓存），
 *     二次打开不再阻塞等 200KB 脚本下载；部署新版后后台更新，下次加载生效
 *   - 其余同源静态资源（css/svg/png/ico）：SWR（缓存优先立即返回 + 后台拉新写入缓存）
 *   - 跨源请求（R2 API、公共链接、预签名直链）：直接放行，绝不缓存用户数据
 */
var CACHE = 'r2em-runtime';

self.addEventListener('install', function (e) {
  // 清掉上一代运行时缓存：部署新版后第一个请求就回源拿新文件（"部署即生效"）
  e.waitUntil(caches.delete(CACHE));
  self.skipWaiting();
});

self.addEventListener('activate', function (e) {
  e.waitUntil((async function () {
    var names = await caches.keys();
    await Promise.all(names.filter(function (n) { return n !== CACHE; }).map(function (n) { return caches.delete(n); }));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', function (e) {
  var req = e.request;
  if (req.method !== 'GET') return;
  var url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // R2 API / 公开链接不缓存

  var accept = req.headers.get('accept') || '';
  var isHTML = req.mode === 'navigate' || accept.indexOf('text/html') !== -1;
  var isBundle = /\/js\/bundle\.js$/.test(url.pathname);
  var isStatic = /\.(?:js|css|svg|png|ico)$/.test(url.pathname);

  if (isHTML) {
    e.respondWith((async function () {
      try {
        var res = await fetch(req);
        if (res && res.ok) {
          var cache = await caches.open(CACHE);
          cache.put(req, res.clone());
        }
        return res;
      } catch (err) {
        var cached = await caches.match(req);
        if (cached) return cached;
        throw err;
      }
    })());
    return;
  }

  if (isBundle) {
    // bundle 用 SWR：先回缓存立即启动页面，同时后台请求最新版写入缓存；
    // 不再用 cache:'reload' 强迫每次打开都同步下载完整脚本
    e.respondWith((async function () {
      var cache = await caches.open(CACHE);
      var cached = await cache.match(req);
      var update = fetch(req).then(function (res) {
        if (res && res.ok) {
          var clone = res.clone();
          cache.put(req, clone);
        }
        return res;
      }).catch(function () { return null; });
      if (cached) {
        e.waitUntil(update.then(function () {}, function () {}));
        return cached;
      }
      var fresh = await update;
      if (!fresh) throw new Error('offline');
      return fresh;
    })());
    return;
  }

  if (isStatic) {
    e.respondWith((async function () {
      var cached = await caches.match(req);
      var update = fetch(req).then(function (res) {
        if (res && res.ok) {
          var clone = res.clone();
          caches.open(CACHE).then(function (c) { c.put(req, clone); });
        }
        return res;
      }).catch(function () { return null; });
      if (cached) {
        e.waitUntil(update.then(function () {}, function () {})); // 先回缓存，后台静默更新
        return cached;
      }
      var fresh = await update;
      if (!fresh) throw new Error('offline');
      return fresh;
    })());
  }
  // 其余同源请求不拦截
});
