/* 静态资源 Service Worker：只缓存静态资源，绝不缓存 API / WS 响应。
   __BUILD_ID__ 由 vite 构建时按产物内容注入；版本变化即清理旧缓存并可强制刷新。 */
const BUILD_ID = '__BUILD_ID__';
const CACHE = 'wb-static-' + BUILD_ID;
const STATIC = ['/', '/index.html', '/manifest.json', '/icon-192.png', '/icon-512.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(STATIC))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    Promise.all([
      caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))),
      self.clients.claim(),
    ])
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  let url;
  try { url = new URL(req.url); } catch { return; }
  if (url.origin !== self.location.origin) return;
  // API、WS 与 SW 自身永不缓存，保证数据实时且新版本可拉取
  if (url.pathname.startsWith('/api/') || url.pathname === '/ws' || url.pathname === '/sw.js') return;

  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put('/index.html', copy));
          }
          return res;
        })
        .catch(async () => {
          // 离线兜底：返回缓存的应用壳，并注入离线标记，让页面显示静态离线提示。
          // 绝不使用任何 API / WS 缓存（它们从不进入缓存）。
          const cached = await caches.match('/index.html');
          if (!cached) {
            return new Response(
              '<!doctype html><meta charset="utf-8"><title>离线</title>' +
              '<body style="font-family:system-ui;padding:48px;text-align:center;color:#25333a;background:#f4f6f7">' +
              '<h1>当前处于离线状态</h1><p>尚未缓存应用，请联网打开一次本工作台后再离线使用。</p></body>',
              { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }
            );
          }
          const html = await cached.text();
          const marked = html.replace('<head>', '<head><script>window.__WB_OFFLINE__=1<\/script>');
          return new Response(marked, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } });
        })
    );
    return;
  }

  if (url.pathname.startsWith('/assets/') || STATIC.includes(url.pathname)) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy));
        }
        return res;
      }))
    );
  }
});
