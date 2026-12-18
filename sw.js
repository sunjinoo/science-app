const CACHE = 'science-app-v1';

/* الهيكل الأساسي: بيتحمّل مع أول فتحة. */
const SHELL = [
  './',
  './index.html',
  './assets/app.css',
  './assets/app.js',
  './lessons/manifest.json',
  './lessons/search.json',
  './icon.svg',
  './manifest.webmanifest'
];

/* الدروس كلها بتتحفظ أوتوماتيك من المانيفست، فمش محتاج تضيف حاجة هنا. */
async function precache() {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL);
  try {
    const res = await fetch('./lessons/manifest.json', { cache: 'no-cache' });
    const manifest = await res.json();
    const files = (manifest.lessons || []).map((l) => './' + l.file.replace(/^\.?\//, ''));
    await Promise.all(files.map((f) => cache.add(f).catch(() => {})));
  } catch (e) {
    /* من غير نت في أول فتحة: الهيكل بس هو اللي بيتحفظ. */
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(precache().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function cacheKey(url) {
  return new Request(url, { method: 'GET' });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    event.respondWith(fetch(req).catch(() => caches.match('./index.html')));
    return;
  }

  const isMedia = /\.(mp3|wav|m4a|ogg)$/i.test(url.pathname);

  event.respondWith(
    caches.match(cacheKey(url.href), { ignoreVary: true }).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        /* بنحفظ الردود الكاملة بس: ردود الـ206 بتاعة الصوت مبتنفعش تتحفظ. */
        if (res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(cacheKey(url.href), copy)).catch(() => {});
        }
        return res;
      }).catch(() => {
        if (isMedia) return new Response('', { status: 504 });
        throw new Error('offline');
      });
    })
  );
});
