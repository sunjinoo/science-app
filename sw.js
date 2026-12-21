/* كل الكاش بتاع التطبيق ده محصور في البادئة دي، عشان ميمسحش كاش أي موقع تاني
   على نفس الدومين (sunjinoo.github.io فيه مشاريع تانية). */
importScripts('./assets/version.js?v=214');
const PREFIX = 'sci-app-';
const CACHE = self.SCI_CACHE_VERSION;   /* المصدر الوحيد: assets/version.js */
/* كاش التحميل اليدوي: مستقل عن كاش التطبيق، وعمره أطول منه (تحديث التطبيق مش بيمسحه). */
const OFFLINE = 'sci-offline';
/* سطر مولّد من سكربت النشر: بيخلي sw.js نفسه يتغيّر مع كل نشر، عشان المتصفح يلقط التحديث. */
const BUILD_STAMP = 'v214';

/* المحتوى كله (المانيفست والدروس والصوت) بيتخدم من GitHub Pages حتى لو الموقع
   نفسه على استضافة تانية (surge). الأصل ده هو الوحيد المسموح نتدخّل فيه من بره
   أصل الموقع، وبس تحت /science-app/. */
const CONTENT_ORIGIN = 'https://sunjinoo.github.io';
const CONTENT_PREFIX = '/science-app/';
const CONTENT_BASE = CONTENT_ORIGIN + CONTENT_PREFIX;
/* نفس رقم النسخة اللي التطبيق بيحطه على روابط المحتوى، عشان مفاتيح الكاش تتطابق. */
const CV = encodeURIComponent(CACHE);
function contentUrl(p) { return CONTENT_BASE + String(p).replace(/^\.?\//, '') + '?v=' + CV; }

/* الهيكل الأساسي: بيتحمّل مع أول فتحة. */
const SHELL = [
  './',
  './index.html',
  './assets/app.css?v=214',
  './assets/version.js?v=214',
  './assets/app.js?v=214',
  './icon.svg',
  './manifest.webmanifest'
];

/* المحتوى اللي بيتغير كتير: بيتجاب من أصل المحتوى مش من أصل الموقع. */
const SHELL_CONTENT = ['lessons/manifest.json', 'lessons/search.json'];

/* الدروس كلها بتتحفظ أوتوماتيك من المانيفست، فمش محتاج تضيف حاجة هنا.
   الصوت مش بيتحفظ هنا: بيتحفظ أول ما الدرس يتفتح، أو من زرار «حمّل كل الدروس». */
async function precache() {
  const cache = await caches.open(CACHE);
  await cache.addAll(SHELL);
  await Promise.all(SHELL_CONTENT.map((f) => cache.add(contentUrl(f)).catch(() => {})));
  try {
    const res = await fetch(contentUrl('lessons/manifest.json'), { cache: 'no-cache' });
    const manifest = await res.json();
    const files = (manifest.lessons || []).map((l) => contentUrl(l.file));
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
      .then((keys) => Promise.all(
        keys
          .filter((k) => (k.indexOf(PREFIX) === 0 || k === 'science-app-v1' || k.indexOf('sci-offline-') === 0) && k !== CACHE && k !== OFFLINE)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

function isMedia(url) {
  return /\.(mp3|wav|m4a|ogg)$/i.test(url.pathname);
}

/* الصوت بيتطلب بـRange، ورد الـ206 مش بينفع يتخزن. فبنخزن الملف كامل،
   وبنقطّع الرد بنفسنا لما الطلب بيطلب جزء. */
async function serveFromCache(req, cached) {
  const buf = await cached.clone().arrayBuffer();
  const type = cached.headers.get('content-type') || 'audio/mpeg';
  const total = buf.byteLength;
  const range = req.headers.get('range');
  if (!range) {
    return new Response(buf, {
      status: 200,
      headers: { 'Content-Type': type, 'Content-Length': String(total), 'Accept-Ranges': 'bytes' }
    });
  }
  const m = /bytes=(\d*)-(\d*)/.exec(range);
  let start = m && m[1] ? parseInt(m[1], 10) : 0;
  let end = m && m[2] ? parseInt(m[2], 10) : total - 1;
  if (!isFinite(start) || start < 0) start = 0;
  if (!isFinite(end) || end >= total) end = total - 1;
  if (start > end) {
    return new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */' + total } });
  }
  const slice = buf.slice(start, end + 1);
  return new Response(slice, {
    status: 206,
    statusText: 'Partial Content',
    headers: {
      'Content-Type': type,
      'Content-Length': String(slice.byteLength),
      'Content-Range': 'bytes ' + start + '-' + end + '/' + total,
      'Accept-Ranges': 'bytes'
    }
  });
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  let url;
  try { url = new URL(req.url); } catch (e) { return; }
  const foreignContent = url.origin === CONTENT_ORIGIN && url.pathname.indexOf(CONTENT_PREFIX) === 0;
  if (url.origin !== self.location.origin && !foreignContent) return;

  /* طلبات فحص النسخة (__fresh) بتتخطى الكاش تمامًا: بنجيبها من الشبكة على طول،
     عشان الصفحة تعرف إن في نسخة جديدة بدل ما تقرا version.js القديمة من الكاش. */
  if (url.searchParams.has('__fresh')) {
    event.respondWith(fetch(new Request(url.href, { cache: 'no-store' })));
    return;
  }

  /* كل ملفات الدروس وقائمة الدروس بيتجيبوا من الشبكة الأول دايمًا، والكاش هو
     الاحتياطي وقت انقطاع النت. السبب: لو الملف اتخزن وقت نشر لسه ما خلصش،
     النسخة القديمة تفضل ظاهرة لحد النشر اللي بعده. */
  if (/\/lessons\/[^/]+\.json$/.test(url.pathname)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      try {
        const res = await fetch(new Request(url.href, { cache: 'no-store' }));
        if (res && res.status === 200) {
          try { await cache.put(url.href, res.clone()); } catch (e) {}
        }
        return res;
      } catch (e) {
        const hit = await cache.match(url.href, { ignoreVary: true });
        if (hit) return hit;
        throw e;
      }
    })());
    return;
  }

  if (req.mode === 'navigate') {
    /* cache: 'reload' عشان الصفحة نفسها (index.html) ما تتجابش من كاش المتصفح العادي،
       اللي GitHub Pages بيسيبه عشر دقايق؛ من غير كده الزائر القديم يفضل على النسخة القديمة. */
    event.respondWith(
      fetch(new Request(req.url, { cache: 'reload', credentials: 'same-origin' }))
        .catch(() => caches.match('./index.html'))
    );
    return;
  }

  const media = isMedia(url);

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    let hit = await cache.match(url.href, { ignoreVary: true });
    if (!hit) {
      try {
        const off = await caches.open(OFFLINE);
        /* التحميل بيتخزن بمفتاح من غير رقم النسخة، فبندوّر بالشكل ده كمان */
        const bare = new URL(url.href);
        bare.searchParams.delete('v');
        hit = await off.match(url.href, { ignoreVary: true }) || await off.match(bare.href, { ignoreVary: true });
      } catch (e) { /* المتصفح مش بيدعم caches: كمّل عادي */ }
    }
    if (hit) return media ? serveFromCache(req, hit) : hit;

    try {
      /* بنسحب الملف كامل (من غير Range) عشان ينفع يتخزن. */
      const res = await fetch(new Request(url.href, { cache: 'no-store' }));
      if (res.status === 200) {
        try { await cache.put(url.href, res.clone()); } catch (e) {}
        /* لو الطلب كان بيطلب جزء، بنرد عليه من النسخة الكاملة اللي لسه خزناها */
        if (media && req.headers.get('range')) return serveFromCache(req, res.clone());
      }
      return res;
    } catch (e) {
      if (media) return new Response('', { status: 504, statusText: 'Offline' });
      throw new Error('offline');
    }
  })());
});
