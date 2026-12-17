// خُطى | رحلة القضاء — Service Worker: يتيح العمل دون إنترنت بعد أول تحميل.
// عند أي تحديث للأداة: غيّر رقم VERSION ليحصل المستخدمون على النسخة الجديدة.
const VERSION = 'khuta-qadaa-v1.1.0';
const ASSETS = [
  './', './index.html', './manifest.webmanifest', './css/app.css',
  './js/app.js', './js/engine.js', './js/nlp.js', './js/store.js', './js/times.js', './js/content.js',
  './vendor/adhan.js',
  './fonts/tajawal-ar-500.woff2', './fonts/tajawal-ar-700.woff2', './fonts/tajawal-ar-800.woff2',
  './fonts/tajawal-la-500.woff2', './fonts/tajawal-la-700.woff2', './fonts/tajawal-la-800.woff2',
  './fonts/el-messiri-ar-700.woff2', './fonts/el-messiri-la-700.woff2', './fonts/aref-ruqaa-ar-400.woff2', './fonts/amiri-ar-700.woff2',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png', './icons/maskable-512.png',
];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// الصفحة: الشبكة أولًا (للحصول على التحديثات) ثم النسخة المخزنة. باقي الملفات: المخزن أولًا.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  if (req.mode === 'navigate') {
    e.respondWith(fetch(req).then(r => { const copy = r.clone(); caches.open(VERSION).then(c => c.put('./index.html', copy)); return r; })
      .catch(() => caches.match('./index.html')));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit || fetch(req).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
    return r;
  })));
});
