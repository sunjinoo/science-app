/* علوم، محرّك التطبيق: التوجيه، الدروس، المشغّل الصوتي، والامتحان. */
(function () {
  'use strict';

  /* رقم الكاش مصدره assets/version.js؛ ممنوع تكتب رقم هنا. */
  var CACHE_NAME = self.SCI_CACHE_VERSION;

  function cacheOpen() {
    if (!CACHE_NAME) return Promise.reject(new Error('cache version missing'));
    return caches.open(CACHE_NAME);
  }
  /* ---------------- التحميل للاستخدام من غير نت ---------------- */

  /* كاش مستقل عن كاش التطبيق: تحديث التطبيق بيمسح كاشه هو، لكن اللي المستخدم
     حمّله بنفسه بيفضل محفوظ. */
  /* كاش التحميل عايش بين النسخ: التحديث مش بيمسحه. والملفات اللي بتتغير فعلاً
     (شرح اتعدّل أو صوت اتسجل تاني) بس هي اللي بتتنزّل تاني، عن طريق بصمة محتوى
     (jsonHash / audioHash) جاية من المانيفست. */
  var OFFLINE_CACHE = 'sci-offline';
  var DL_KEY = 'sci.downloads.v1';

  function offlineCache() { return caches.open(OFFLINE_CACHE); }

  /* كل رابط ملف درَس أو صوت بياخد رقم النسخة: GitHub Pages بيخلي المتصفح يخزن
     الملفات عشر دقايق، فمن غير الرقم ده ممكن الصوت القديم أو الدرس القديم يفضل
     ظاهر بعد النشر. الرقم بيتغير مع كل نشر. */
  function avUrl(p) {
    var v = self.SCI_CACHE_VERSION || '0';
    return p + (p.indexOf('?') === -1 ? '?' : '&') + 'v=' + encodeURIComponent(v);
  }

  /* أصل المحتوى الوحيد: المانيفست وملفات الدروس والصوت بيتخدموا من GitHub Pages
     مهما كان الموقع نفسه مستضاف فين (CORS مفتوح هناك). السبب إن المحتوى بيتغيّر
     كل شوية وحجم الصوت أكبر من سقف استضافة الموقع؛ فاللي بيفضل على استضافة
     الموقع هو الكود بس: index.html و app.js و app.css و sw.js والأيقونات.
     لو حبيت تغيّر مكان المحتوى، ده المكان الوحيد اللي بيتغيّر. */
  var CONTENT_BASE = 'https://sunjinoo.github.io/science-app/';
  function contentPath(p) {
    return CONTENT_BASE + String(p || '').replace(/^\.?\//, '');
  }
  function contentUrl(p) { return avUrl(contentPath(p)); }
  function audioPath(p) {
    var s = String(p || '');
    return contentPath('audio/' + s.slice(s.lastIndexOf('/') + 1));
  }
  function audioUrl(p) { return avUrl(audioPath(p)); }

  function dlRead() {
    try {
      var o = JSON.parse(localStorage.getItem(DL_KEY) || '{}') || {};
      if (o.items) return o.items;          /* صيغة النسخ القديمة اللي كانت برقم نسخة */
      return o;
    } catch (e) { return {}; }
  }
  function dlWrite(o) {
    try { localStorage.setItem(DL_KEY, JSON.stringify({ items: o })); } catch (e) {}
  }
  function dlHas(id) { return !!dlRead()[id]; }
  function dlSaved() {
    var o = dlRead(), ids = [], bytes = 0;
    Object.keys(o).forEach(function (k) { ids.push(k); bytes += (o[k] && o[k].bytes) || 0; });
    return { ids: ids, bytes: bytes };
  }
  function lessonBytes(meta) { return ((meta && meta.bytes) || 0) + ((meta && meta.audioBytes) || 0); }

  function fmtBytes(b) {
    if (!b) return '0 كيلو';
    if (b < 1048576) return Math.max(1, Math.round(b / 1024)) + ' كيلو';
    var mb = b / 1048576;
    return (mb >= 10 ? Math.round(mb) : Math.round(mb * 10) / 10) + ' ميجا';
  }

  function dlSummaryText() {
    var s = dlSaved();
    if (!s.ids.length) return 'مفيش دروس محفوظة على الجهاز دلوقتي.';
    return 'محفوظ عندك ' + s.ids.length + ' درس · ' + fmtBytes(s.bytes) + '، وبيشتغلوا من غير نت.';
  }

  var dlRun = { running: false, done: 0, total: 0, bytes: 0, failed: [] };

  /* بينزّل درس ورا درس، ولما ملف يفشل الدرس كله يتحسب فاشل ويتشال نصه. */
  function downloadLessons(ids, onTick) {
    if (!('caches' in window)) return Promise.reject(new Error('no-cache'));
    var list = ids.slice();
    var rec = dlRead();
    dlRun = { running: true, done: 0, total: list.length, bytes: 0, failed: [] };
    function tick() { if (onTick) onTick(dlRun); }
    tick();
    return offlineCache().then(function (cache) {
      var i = 0;
      function step() {
        if (i >= list.length) {
          dlRun.running = false;
          tick();
          return { ok: list.length - dlRun.failed.length, failed: dlRun.failed.slice() };
        }
        var id = list[i++];
        var meta = metaById(id);
        if (!meta) { dlRun.failed.push(id); dlRun.done++; tick(); return step(); }
        /* كل ملف ليه مفتاح ثابت (من غير رقم نسخة) عشان يعيش بعد التحديث،
           وبصمة محتوى عشان نعرف هل اتغير فعلاً ولا لأ. */
        var files = [{ key: contentPath(meta.file), url: contentUrl(meta.file), hash: meta.jsonHash || '' }];
        if (meta.audio) files.push({ key: audioPath(meta.audio), url: audioUrl(meta.audio), hash: meta.audioHash || '' });
        var old = rec[id] || {};
        var j = 0;
        function nextFile() {
          if (j >= files.length) {
            rec[id] = {
              bytes: lessonBytes(meta), at: Date.now(),
              jh: meta.jsonHash || '', ah: meta.audioHash || ''
            };
            dlWrite(rec);
            dlRun.bytes += lessonBytes(meta);
            dlRun.done++;
            tick();
            return step();
          }
          var f = files[j++];
          /* الملف اللي بصمته زي القديمة: سايبه زي ما هو في الكاش */
          var same = (j === 1 ? old.jh : old.ah) && (j === 1 ? old.jh === f.hash : old.ah === f.hash);
          if (same) {
            return cache.match(f.key).then(function (hit) {
              if (hit) return nextFile();
              return grab(f);
            });
          }
          return grab(f);
        }
        function grab(f) {
          return fetch(f.url, { cache: 'no-store' }).then(function (res) {
            if (!res || !res.ok) throw new Error('bad');
            return cache.put(f.key, res.clone()).then(nextFile);
          }).catch(function () {
            dlRun.failed.push(id);
            dlRun.done++;
            tick();
            return Promise.all(files.map(function (x) {
              return cache.delete(x.key).catch(function () {});
            })).then(step);
          });
        }
        return nextFile();
      }
      return Promise.resolve(step());
    }).catch(function (e) {
      dlRun.running = false;
      tick();
      throw e;
    });
  }

  function removeLessons(ids) {
    var rec = dlRead();
    return offlineCache().then(function (cache) {
      return Promise.all(ids.map(function (id) {
        var meta = metaById(id);
        delete rec[id];
        var urls = [];
        if (meta) {
          urls.push(contentPath(meta.file));
          if (meta.audio) urls.push(audioPath(meta.audio));
        }
        return Promise.all(urls.map(function (u) { return cache.delete(u).catch(function () {}); }));
      })).then(function () { dlWrite(rec); });
    });
  }

  function dlCardHtml(label, ids) {
    if (!ids || !ids.length) return '';
    var bytes = 0;
    ids.forEach(function (id) { bytes += lessonBytes(metaById(id)); });
    return '<div class="dl-card">' +
        '<label class="dl-card-all"><input type="checkbox" id="dlAll"><span>' + esc(label) + '</span></label>' +
        '<span class="dl-card-size">' + ids.length + ' درس · ' + fmtBytes(bytes) + '</span>' +
      '</div>' +
      '<p class="dl-hint">علّم على اللي عايزه يشتغل من غير نت، وبعدين اضغط «حمّل المحدد». مفيش حاجة بتتحمّل لوحدها.</p>';
  }

  function dlBarHtml() {
    return '<div class="dl-bar" id="dlBar" hidden>' +
        '<div class="dl-prog" id="dlProg" hidden><i id="dlProgFill"></i></div>' +
        '<div class="dl-bar-row">' +
          '<span class="dl-bar-count" id="dlCount"></span>' +
          '<button class="btn btn-sm btn-primary" type="button" id="dlGo" disabled>حمّل المحدد</button>' +
          '<button class="btn btn-ghost btn-sm" type="button" id="dlRemove" hidden>إزالة</button>' +
          '<button class="btn btn-ghost btn-sm" type="button" id="dlCancel">إلغاء</button>' +
        '</div>' +
        '<p class="dl-note" id="dlNote"></p>' +
      '</div>';
  }

  /* شاشة الدرس: زر واحد للدرس نفسه. */
  function dlOneHtml(meta) {
    var b = fmtBytes(lessonBytes(meta));
    if (dlHas(meta.id)) {
      return '<div class="dl-one is-saved" id="dlOne">' +
          '<span class="dl-one-txt">محفوظ على الجهاز · ' + b + ' · بيشتغل من غير نت</span>' +
          '<button class="btn btn-ghost btn-sm" type="button" id="dlOneRemove">إزالة</button>' +
        '</div>';
    }
    return '<div class="dl-one" id="dlOne">' +
        '<span class="dl-one-txt">تحميل الدرس للاستخدام من غير نت · ' + b + '</span>' +
        '<button class="btn btn-sm" type="button" id="dlOneBtn">حمّل الدرس</button>' +
      '</div>';
  }

  function bindDlOnce() {
    if (state.dlBound) return;
    state.dlBound = true;
    appEl.addEventListener('change', function (e) {
      var d = state.dl;
      if (d && d.onChange && e.target && e.target.tagName === 'INPUT') d.onChange(e.target);
    });
    appEl.addEventListener('click', function (e) {
      var d = state.dl;
      if (!d || !d.onAction || !e.target) return;
      var id = e.target.id;
      if (!id) return;
      if (/^dl(Go|Remove|Cancel|Retry|OneBtn|OneRemove)$/.test(id)) {
        e.preventDefault();
        d.onAction(id);
      }
    });
  }

  function wireDl(allIds, groups) {
    bindDlOnce();
    var bar = document.getElementById('dlBar');
    if (!bar) return;
    var sel = {};
    groups = groups || {};

    function selBytes() {
      var b = 0;
      Object.keys(sel).forEach(function (id) { b += lessonBytes(metaById(id)); });
      return b;
    }
    function paintRows() {
      var marks = document.querySelectorAll('[data-size-for]');
      for (var i = 0; i < marks.length; i++) {
        var id = marks[i].getAttribute('data-size-for');
        var saved = dlHas(id);
        marks[i].textContent = fmtBytes(lessonBytes(metaById(id))) + (saved ? ' · محفوظ ✓' : '');
        marks[i].className = 'plan-size' + (saved ? ' is-saved' : '');
      }
    }
    function refresh() {
      var ids = Object.keys(sel);
      var all = document.getElementById('dlAll');
      if (all) {
        all.checked = ids.length > 0 && ids.length === allIds.length;
        all.indeterminate = ids.length > 0 && ids.length < allIds.length;
      }
      var saved = dlSaved();
      document.getElementById('dlCount').textContent = ids.length
        ? ('المحدد: ' + ids.length + ' درس · ' + fmtBytes(selBytes()))
        : ('المحفوظ عندك: ' + saved.ids.length + ' درس · ' + fmtBytes(saved.bytes));
      var go = document.getElementById('dlGo');
      go.disabled = !ids.length || dlRun.running;
      go.textContent = ids.length ? ('حمّل ' + fmtBytes(selBytes())) : 'حمّل المحدد';
      var rm = document.getElementById('dlRemove');
      rm.hidden = dlRun.running || !ids.some(dlHas);
      bar.hidden = false;
    }
    function onTick(run) {
      var prog = document.getElementById('dlProg');
      var fill = document.getElementById('dlProgFill');
      var note = document.getElementById('dlNote');
      if (!prog || !fill) return;
      if (run.running) {
        prog.hidden = false;
        fill.style.width = Math.round(run.done / Math.max(1, run.total) * 100) + '%';
        note.textContent = 'بيحمّل ' + run.done + ' من ' + run.total + ' · ' + fmtBytes(run.bytes);
        var go = document.getElementById('dlGo');
        if (go) go.disabled = true;
        var rm = document.getElementById('dlRemove');
        if (rm) rm.hidden = true;
      } else if (run.total) {
        fill.style.width = '100%';
      }
      paintRows();
    }
    function done(res) {
      paintRows();
      refresh();
      var note = document.getElementById('dlNote');
      if (res.failed.length) {
        var names = res.failed.map(function (id) {
          var m = metaById(id);
          return m ? m.title : id;
        }).join('، ');
        note.innerHTML = 'فشل ' + res.failed.length + ' درس: ' + esc(names) +
          ' <button class="btn btn-ghost btn-sm" type="button" id="dlRetry">حمّل اللي فشل بس</button>';
      } else {
        note.textContent = 'اتحمّل ' + res.ok + ' درس (' + fmtBytes(dlRun.bytes) + '). هتشتغل من غير نت.';
        toast('اتحمّل ' + res.ok + ' درس');
      }
    }
    function fail() {
      var note = document.getElementById('dlNote');
      if (note) note.textContent = 'التحميل مش راضي يكمّل. اتأكد من النت وجرّب تاني.';
      paintRows();
      refresh();
    }
    function start(ids) {
      if (!ids.length) return;
      downloadLessons(ids, onTick).then(done).catch(fail);
    }

    state.dl = {
      onChange: function (input) {
        if (input.id === 'dlAll') {
          sel = {};
          if (input.checked) allIds.forEach(function (id) { sel[id] = 1; });
          var boxes = document.querySelectorAll('input[data-lesson]');
          for (var i = 0; i < boxes.length; i++) boxes[i].checked = input.checked;
          refresh();
          return;
        }
        if (input.hasAttribute('data-group')) {
          var g = input.getAttribute('data-group');
          var mine = groups[g] || [];
          var on = input.checked;
          mine.forEach(function (id) {
            if (on) sel[id] = 1; else delete sel[id];
            var box = document.querySelector('input[data-lesson="' + id + '"]');
            if (box) box.checked = on;
          });
          refresh();
          return;
        }
        var id = input.getAttribute('data-lesson');
        if (!id) return;
        if (input.checked) sel[id] = 1; else delete sel[id];
        refresh();
      },
      onAction: function (which) {
        if (which === 'dlGo') return start(Object.keys(sel));
        if (which === 'dlRetry') return start(dlRun.failed.slice());
        if (which === 'dlCancel') {
          sel = {};
          var boxes = document.querySelectorAll('input[data-lesson], input[data-group]');
          for (var i = 0; i < boxes.length; i++) boxes[i].checked = false;
          refresh();
          return;
        }
        if (which === 'dlRemove') {
          var savedIds = Object.keys(sel).filter(dlHas);
          if (!savedIds.length) return;
          removeLessons(savedIds).then(function () {
            paintRows();
            refresh();
            document.getElementById('dlNote').textContent = 'اتشال ' + savedIds.length + ' درس من الجهاز.';
            toast('اتشال');
          });
        }
      }
    };
    refresh();
  }

  /* بعد أي تحديث: بنقارن بصمات المحتوى. الملف اللي اتغير بس هو اللي بيتنزّل تاني،
     واللي اتشال من الموقع بيتشال من الكاش، والباقي بيفضل زي ما هو. */
  function refreshDownloads() {
    var rec = dlRead();
    var ids = Object.keys(rec);
    if (!ids.length || !state.manifest) return;
    var byId = {};
    (state.manifest.lessons || []).forEach(function (l) { byId[l.id] = l; });
    var gone = [], stale = [];
    ids.forEach(function (id) {
      var m = byId[id];
      if (!m) { gone.push(id); return; }
      if ((rec[id].jh || '') !== (m.jsonHash || '') || (rec[id].ah || '') !== (m.audioHash || '')) stale.push(id);
    });
    if (gone.length) removeLessons(gone);
    if (stale.length) downloadLessons(stale).catch(function () {});
  }

  /* شاشة درس واحد: تحميل أو إزالة. */
  function wireDlOne(meta) {
    bindDlOnce();
    function repaint() {
      var box = document.getElementById('dlOne');
      if (box) box.outerHTML = dlOneHtml(meta);
    }
    state.dl = {
      onChange: null,
      onAction: function (which) {
        if (which === 'dlOneBtn') {
          downloadLessons([meta.id], function (run) {
            var txt = document.querySelector('#dlOne .dl-one-txt');
            if (txt && run.running) txt.textContent = 'بيحمّل ' + run.done + ' من ' + run.total + ' · ' + fmtBytes(run.bytes);
          }).then(function (res) {
            repaint();
            if (res.failed.length) toast('التحميل فشل. جرّب تاني والنت شغال.');
            else toast('اتحمّل الدرس');
          }).catch(function () {
            repaint();
            toast('التحميل مش راضي يكمّل.');
          });
        }
        if (which === 'dlOneRemove') {
          removeLessons([meta.id]).then(function () { repaint(); toast('اتشال'); });
        }
      }
    };
  }

  var STORE_KEY = 'sci.progress.v1';
  var THEME_KEY = 'sci.theme';
  var PASS_DEFAULT = 7;
  var SETTINGS_KEY = 'sci.settings.v1';
  var UNLOCK_KEY = 'sci.unlocked.v1';
  var SIZES = { sm: 15.5, md: 17, lg: 19, xl: 21 };

  var appEl = document.getElementById('app');
  var state = {
    manifest: null,
    searchIndex: null,
    searchPending: null,
    lessons: {},
    quiz: null,
    audio: null
  };

  /* ---------------- storage ---------------- */

  function readProgress() {
    try { return JSON.parse(localStorage.getItem(STORE_KEY)) || {}; } catch (e) { return {}; }
  }
  function writeProgress(p) {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(p)); } catch (e) {}
  }
  function getRec(id) {
    var p = readProgress();
    return p[id] || { best: null, attempts: 0, seq: 0, updated: 0 };
  }
  function saveRec(id, rec) {
    var p = readProgress();
    rec.updated = Date.now();
    p[id] = rec;
    writeProgress(p);
  }

  /* ---------------- settings ---------------- */

  function readSettings() {
    try {
      var s = JSON.parse(localStorage.getItem(SETTINGS_KEY));
      return (s && typeof s === 'object') ? s : {};
    } catch (e) { return {}; }
  }

  function setting(key, dflt) {
    var s = readSettings();
    return (s[key] === undefined || s[key] === null) ? dflt : s[key];
  }

  function saveSetting(key, value) {
    var s = readSettings();
    s[key] = value;
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch (e) {}
  }

  function themeChoice() { return setting('theme', 'system'); }
  function sizeChoice() { return setting('size', 'md'); }
  function rateChoice() { return parseFloat(setting('rate', 1)) || 1; }

  function isUnlocked(id) {
    try { var u = JSON.parse(localStorage.getItem(UNLOCK_KEY)) || {}; return !!u[id]; } catch (e) { return false; }
  }
  function unlock(id) {
    try {
      var u = JSON.parse(localStorage.getItem(UNLOCK_KEY)) || {};
      u[id] = true;
      localStorage.setItem(UNLOCK_KEY, JSON.stringify(u));
    } catch (e) {}
  }

  /* ---------------- helpers ---------------- */

  function escPlain(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // كل جزء معزول بـLRI/PDI بيتحول لعنصر LTR مستقل ما بيتكسرش في نصه.
  // من غير كده، لو المعادلة اتكسرت على سطرين، الكلام العربي اللي بعدها بيتقدم عليها.
  function esc(s) {
    return escPlain(s).replace(/\u2066([^\u2069]*)\u2069/g, function (m, inner) {
      return '<span class="eq">' + inner + '</span>';
    });
  }

  /* «...» marks an equation: keep it LTR inside Arabic text. */
  function fmt(s) {
    return esc(s).replace(/«([^»]+)»/g, function (m, inner) {
      return '<span class="eq">' + inner + '</span>';
    });
  }

  function fmtOpt(s) {
    if (/[\u0600-\u06FF]/.test(s)) return fmt(s);
    return '<span class="eq">' + esc(s) + '</span>';
  }

  function fmtTime(sec) {
    if (!isFinite(sec) || sec < 0) sec = 0;
    var m = Math.floor(sec / 60);
    var s = Math.floor(sec % 60);
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function hashStr(s) {
    var h = 2166136261;
    for (var i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function byKey(rand) {
    return function (item) { return { item: item, k: rand() }; };
  }
  function takeSorted(list) {
    return list.sort(function (a, b) { return a.k - b.k; }).map(function (x) { return x.item; });
  }

  function branchById(id) {
    var list = state.manifest.branches;
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function metaById(id) {
    var list = state.manifest.lessons;
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return null;
  }
  function lessonsOfBranch(bid) {
    return state.manifest.lessons.filter(function (l) { return l.branch === bid; })
      .sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
  }

  /* ---------------- icons ---------------- */

  var ICONS = {
    algebra: '<svg viewBox="0 0 24 24" aria-hidden="true"><text x="12" y="17.5" text-anchor="middle" font-family="Georgia, serif" font-size="14" font-style="italic" fill="currentColor">x\u00b2</text></svg>',
    geometry: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M4 19h16L4 5z"/><path d="M7.4 15.4h3.2v3.2"/></svg>',
    statistics: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M5.5 19v-7M12 19V5.5M18.5 19v-4.5"/></svg>',
    trigonometry: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="11" cy="13" r="7.5"/><path d="M11 13h7.5M11 13l5.3-5.3"/></svg>',
    flask: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6M10 3v6.2L4.9 18a2 2 0 0 0 1.7 3h10.8a2 2 0 0 0 1.7-3L14 9.2V3"/><path d="M7.2 15h9.6"/></svg>',
    leaf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19c0-8 5.5-13 14-13 0 8.5-5 14-13 14z"/><path d="M5 19 14 10"/></svg>',
    atom: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><circle cx="12" cy="12" r="2"/><ellipse cx="12" cy="12" rx="9" ry="4.2"/><ellipse cx="12" cy="12" rx="9" ry="4.2" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="4.2" transform="rotate(120 12 12)"/></svg>'
  };

  /* ---------------- theme ---------------- */

  function resolvedTheme() {
    var c = themeChoice();
    if (c === 'light' || c === 'dark') return c;
    return (window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches) ? 'light' : 'dark';
  }

  function applyTheme() {
    var theme = resolvedTheme();
    document.documentElement.setAttribute('data-theme', theme);
    var tc = document.getElementById('themeColor');
    if (tc) tc.setAttribute('content', theme === 'light' ? '#eef1f6' : '#080d17');
    paintThemeBtn(theme);
  }

  function applySize() {
    var key = sizeChoice();
    document.documentElement.setAttribute('data-size', key);
    document.documentElement.style.setProperty('--fs-base', (SIZES[key] || SIZES.md) + 'px');
  }

  var SUN_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><circle cx="12" cy="12" r="4.2" fill="currentColor"/><g stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 2.6v2.2M12 19.2v2.2M2.6 12h2.2M19.2 12h2.2M5.4 5.4l1.6 1.6M17 17l1.6 1.6M18.6 5.4L17 7M7 17l-1.6 1.6"/></g></svg>';
  var MOON_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9z" fill="currentColor"/></svg>';

  function paintThemeBtn(theme) {
    var btn = document.getElementById('themeBtn');
    if (!btn) return;
    btn.innerHTML = theme === 'dark' ? SUN_ICON : MOON_ICON;
    btn.setAttribute('aria-label', theme === 'dark' ? 'الوضع النهاري' : 'الوضع الليلي');
  }

  function bindTheme() {
    var btn = document.getElementById('themeBtn');
    if (!btn) return;
    btn.addEventListener('click', function () {
      var next = resolvedTheme() === 'dark' ? 'light' : 'dark';
      saveSetting('theme', next);
      applyTheme();
      var on = document.querySelectorAll('[data-theme-choice]');
      for (var i = 0; i < on.length; i++) {
        on[i].classList.toggle('is-on', on[i].getAttribute('data-theme-choice') === next);
      }
    });
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: light)');
      var onChange = function () { if (themeChoice() === 'system') applyTheme(); };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }
  }

  function stopAudio() {
    if (state.audio) {
      try { state.audio.pause(); } catch (e) {}
      state.audio = null;
    }
  }

  var PLAY_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.5v13l11-6.5z"/></svg>';
  var PAUSE_ICON = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="7" y="5" width="3.6" height="14" rx="1.2"/><rect x="13.4" y="5" width="3.6" height="14" rx="1.2"/></svg>';

  function mountAudio(src, label, onEnd) {
    var box = document.getElementById('player');
    if (!box) return;
    var playBtn = box.querySelector('.play-btn');
    var fill = box.querySelector('.player-fill');
    var timeEl = box.querySelector('.player-time');
    var bar = box.querySelector('.player-bar');
    var rateBtn = box.querySelector('.rate-btn');
    var note = document.getElementById('audioNote');

    var audio = new Audio();
    audio.preload = 'metadata';
    audio.src = src;
    state.audio = audio;

    /* بنسحب الملف كامل مرة واحدة عشان الـservice worker يخزنه، فيشتغل من غير نت
       حتى لو المتصفح مسح الكاش العادي بتاعه. درس واحد بس اللي بيتحمّل كده. */
    if (navigator.onLine && window.caches) {
      cacheOpen().then(function (cache) {
        return cache.match(src).then(function (hit) {
          if (!hit) return cache.add(src);
        });
      }).catch(function () {});
    }

    var rates = [1, 1.25, 1.5];
    var startRate = rateChoice();
    var rateIdx = rates.indexOf(startRate);
    if (rateIdx < 0) rateIdx = 0;
    audio.playbackRate = rates[rateIdx];
    rateBtn.textContent = rates[rateIdx] + '×';

    function paint() {
      var d = audio.duration || 0;
      var t = audio.currentTime || 0;
      var pct = d ? (t / d) * 100 : 0;
      fill.style.width = pct + '%';
      timeEl.textContent = fmtTime(t) + ' / ' + (d ? fmtTime(d) : '--:--');
    }

    playBtn.addEventListener('click', function () {
      if (audio.paused) {
        var p = audio.play();
        if (p && p.catch) p.catch(function () { showNote(navigator.onLine === false ? audioProblemNote() : 'الصوت مش راضي يشتغل. جرّب تضغط تاني.'); });
      } else {
        audio.pause();
      }
    });

    audio.addEventListener('play', function () { playBtn.innerHTML = PAUSE_ICON; playBtn.setAttribute('aria-label', 'إيقاف مؤقت'); });
    audio.addEventListener('pause', function () { playBtn.innerHTML = PLAY_ICON; playBtn.setAttribute('aria-label', 'تشغيل الشرح الصوتي'); });
    audio.addEventListener('ended', function () {
      playBtn.innerHTML = PLAY_ICON;
      audio.currentTime = 0;
      paint();
      if (typeof onEnd === 'function') onEnd();
    });
    audio.addEventListener('timeupdate', paint);
    audio.addEventListener('loadedmetadata', function () { paint(); if (note) note.hidden = true; });
    function audioProblemNote() {
      if (navigator.onLine === false) {
        return 'الصوت مش محمّل على الجهاز، فمش هيشتغل من غير نت. وصّل النت وشغّله مرة، أو حمّله من صفحة الصف زرار «حمّل الدرس».';
      }
      return 'الشرح الصوتي مش متاح دلوقتي. النص موجود تحت زي ما هو.';
    }

    audio.addEventListener('error', function () {
      showNote(audioProblemNote());
      playBtn.disabled = true;
      playBtn.style.opacity = '0.5';
    });

    function showNote(msg) {
      if (!note) return;
      note.textContent = msg;
      note.hidden = false;
    }

    function seekAt(clientX) {
      var rect = bar.getBoundingClientRect();
      var ratio = (rect.right - clientX) / rect.width;
      if (ratio < 0) ratio = 0;
      if (ratio > 1) ratio = 1;
      if (audio.duration) audio.currentTime = ratio * audio.duration;
      paint();
    }

    bar.addEventListener('click', function (e) { seekAt(e.clientX); });
    bar.addEventListener('pointerdown', function (e) { seekAt(e.clientX); });

    rateBtn.addEventListener('click', function () {
      rateIdx = (rateIdx + 1) % rates.length;
      audio.playbackRate = rates[rateIdx];
      rateBtn.textContent = rates[rateIdx] + '×';
      saveSetting('rate', rates[rateIdx]);
    });

    paint();
  }

  function toast(msg) {
    var t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.classList.add('is-out'); }, 1400);
    setTimeout(function () { t.remove(); }, 1900);
  }

  /* ---------------- views ---------------- */

  var LAST_GRADE_KEY = 'sci.lastGrade';

  function gradeById(id) {
    var gs = state.manifest.grades || [];
    for (var i = 0; i < gs.length; i++) if (gs[i].id === id) return gs[i];
    return null;
  }
  function branchesOfGrade(gid) {
    return state.manifest.branches.filter(function (b) { return b.grade === gid; });
  }
  function lastGrade() {
    try { return localStorage.getItem(LAST_GRADE_KEY); } catch (e) { return null; }
  }
  function rememberGrade(gid) {
    try { localStorage.setItem(LAST_GRADE_KEY, gid); } catch (e) {}
  }
  /* الدرس خلص لو الطالب قفل الشرح (اتفتح له الامتحان) أو نجح في الامتحان. */
  function lessonFinished(id) {
    if (isUnlocked(id)) return true;
    var r = getRec(id);
    var m = metaById(id);
    var pass = (m && m.pass) || PASS_DEFAULT;
    return r.best !== null && r.best >= pass;
  }
  function finishedIn(list) {
    var n = 0;
    (list || []).forEach(function (l) { if (lessonFinished(l.id)) n++; });
    return n;
  }

  /* وصف الصف بما فيه فعلًا: مسارات، أو قيد النشر، أو ولا حاجة. */
  function gradeLabel(gid) {
    var g = gradeById(gid) || {};
    var brs = branchesOfGrade(gid);
    var tracks = 0;
    brs.forEach(function (b) {
      (b.curriculum || []).forEach(function (it) {
        if (it.heading && /^\s*المسار/.test(it.heading)) tracks++;
      });
    });
    if (tracks) return tracks + (tracks === 2 ? ' مسارين' : ' مسارات');
    if (g.note) return g.note;
    return '';
  }

  function gradeStats(gid) {
    var brs = branchesOfGrade(gid);
    var ready = 0, total = 0, done = 0;
    var progress = readProgress();
    brs.forEach(function (b) {
      var isBook = b.book === true || /-t1$/.test(b.id);
      b.curriculum.forEach(function (item) {
        if (item.heading || item.coming) return;
        if (isBook) total++;
        /* الجاهز بيتحسب من دروس الكتاب بس، عشان الكسر يفضل متسق مع المقام. */
        if (item.lesson && isBook) {
          ready++;
          var r = progress[item.lesson];
          var m = metaById(item.lesson);
          var pass = (m && m.pass) || PASS_DEFAULT;
          if (r && r.best !== null && r.best >= pass) done++;
        }
      });
    });
    return { ready: ready, total: total, done: done, tracks: brs.length };
  }

  function trackCard(b) {
    var ls = lessonsOfBranch(b.id);
    var progress = readProgress();
    var best = null, bestSize = 0;
    ls.forEach(function (l) {
      var r = progress[l.id];
      if (r && r.best !== null && (best === null || r.best > best)) {
        best = r.best;
        bestSize = l.questions || 10;
      }
    });
    var fin = finishedIn(ls);
    var chips = '<span class="chip">' + ls.length + ' جاهز</span>' +
      (fin ? '<span class="chip chip-ok">خلصت ' + fin + '</span>' : '') +
      '<span class="chip">' + (b.curriculum || []).filter(function (it) { return !it.heading && !it.coming; }).length + ' في الخطة</span>';
    if (best !== null) chips += '<span class="chip chip-ok">أعلى نتيجة ' + best + '/' + bestSize + '</span>';

    return '<a class="branch-card" href="#/branch/' + b.id + '">' +
      '<span class="branch-icon">' + (ICONS[b.icon] || '') + '</span>' +
      '<span class="branch-body">' +
        '<h3>' + esc(b.name) + '</h3>' +
        '<p>' + esc(b.blurb) + '</p>' +
        '<span class="chip-row">' + chips + '</span>' +
      '</span>' +
    '</a>';
  }

  function gradeRows(gs) {
    return gs.map(function (g, i) {
      var st = gradeStats(g.id);
      var pct = st.total ? Math.round((st.done / st.total) * 100) : 0;
      return '<a class="grade-row" href="#/grade/' + g.id + '">' +
        '<span class="grade-num">' + (i + 1) + '</span>' +
        '<span class="grade-body">' +
          '<b>' + esc(g.name) + '</b>' +
          '<small>' + (gradeLabel(g.id) ? gradeLabel(g.id) + ' · ' : '') + st.ready + ' درس جاهز</small>' +
          '<span class="grade-bar"><span style="width:' + pct + '%"></span></span>' +
        '</span>' +
        '<span class="grade-go">›</span>' +
      '</a>';
    }).join('');
  }

  var STAGE_INFO = {
    g: { name: 'ابتدائي', grades: 'الأول إلى السادس', note: 'الكائنات الحية والنباتات والضوء والصوت والقوى' },
    m: { name: 'إعدادي', grades: 'الأول إلى الثالث', note: 'الأحياء والكيمياء والفيزياء وعلوم الأرض' },
    s: { name: 'ثانوي', grades: 'أولى، تانية وتالتة', note: 'العلوم المتكاملة والفيزياء والكيمياء بمناهج البكالوريا' }
  };

  function stageTotals(stage) {
    var gs = (state.manifest.grades || []).filter(function (g) { return g.id.charAt(0) === stage; });
    var ready = 0, total = 0;
    gs.forEach(function (g) { var st = gradeStats(g.id); ready += st.ready; total += st.total; });
    return { ready: ready, total: total, grades: gs.length };
  }

  function renderStagePicker() {
    var order = ['g', 'm', 's'];
    var cards = order.map(function (id) {
      var info = STAGE_INFO[id];
      var t = stageTotals(id);
      return '<a class="stage-card" href="#/stage/' + id + '">' +
        '<span class="stage-body">' +
          '<b>' + info.name + '</b>' +
          '<small>' + info.grades + '</small>' +
          '<span class="stage-note">' + info.note + '</span>' +
        '</span>' +
        '<span class="stage-stat">' +
          '<b class="stage-num">' + t.ready + '</b>' +
          '<small class="stage-num-lbl">جاهز من ' + t.total + '</small>' +
        '</span>' +
      '</a>';
    }).join('');

    var last = lastGrade();
    var lastBlock = '';
    if (last && gradeById(last)) {
      lastBlock = '<a class="resume" href="#/grade/' + last + '">كمّل من حيث ما وقفت: ' +
        esc(gradeById(last).name) + '</a>';
    }

    appEl.innerHTML =
      '<section class="hero">' +
        '<h1>علوم</h1>' +
        '<p>دروس علوم بالصوت والنص، أمثلة محلولة، وامتحان بعد كل درس.</p>' +
      '</section>' +
      '<div class="stage-grid">' + cards + '</div>' +
      lastBlock +
      '<p class="hero-note" style="margin-top:18px">' +
        ((state.manifest.grades || []).reduce(function (n, g) { return n + gradeStats(g.id).ready; }, 0)) + ' درس جاهز دلوقتي، والخطة كاملة ' +
        (state.manifest.grades || []).reduce(function (n, g) { return n + gradeStats(g.id).total; }, 0) + ' درس.</p>';
  }

  /* ---------------- years (grades grouped under one year) ---------------- */

  function yearKey(gid) { return String(gid).split('-')[0]; }

  function trackShort(g) {
    var i = (g.name || '').indexOf(' — ');
    return i > 0 ? g.name.slice(i + 3) : '';
  }

  function yearName(gs) {
    var i = (gs[0].name || '').indexOf(' — ');
    return i > 0 ? gs[0].name.slice(0, i) : (gs[0].name || '');
  }

  function yearsOfStage(stage) {
    var gs = (state.manifest.grades || []).filter(function (g) { return g.id.charAt(0) === stage; });
    var order = [], map = {};
    gs.forEach(function (g) {
      var k = yearKey(g.id);
      if (!map[k]) { map[k] = []; order.push(k); }
      map[k].push(g);
    });
    return order.map(function (k) { return { key: k, grades: map[k], name: yearName(map[k]) }; });
  }

  function yearStats(y) {
    var ready = 0, total = 0, done = 0, tracks = 0;
    y.grades.forEach(function (g) {
      var st = gradeStats(g.id);
      ready += st.ready; total += st.total; done += st.done; tracks += st.tracks;
    });
    return { ready: ready, total: total, done: done, tracks: tracks };
  }

  function yearRows(yrs) {
    return yrs.map(function (y, i) {
      var st = yearStats(y);
      var pct = st.total ? Math.round((st.done / st.total) * 100) : 0;
      var multi = y.grades.length > 1;
      var lbl = multi
        ? y.grades.map(trackShort).filter(Boolean).join('، ')
        : gradeLabel(y.grades[0].id);
      if (!multi && y.grades[0].note) lbl = y.grades[0].note;
      var sub = (lbl ? lbl + ' · ' : '') + st.ready + ' درس جاهز';
      if (st.done) sub += ' · خلصت ' + st.done;
      var href = multi ? '#/year/' + y.key : '#/grade/' + y.grades[0].id;
      return '<a class="grade-row" href="' + href + '">' +
        '<span class="grade-num">' + (i + 1) + '</span>' +
        '<span class="grade-body">' +
          '<b>' + esc(y.name) + '</b>' +
          '<small>' + esc(sub) + '</small>' +
          '<span class="grade-bar"><span style="width:' + pct + '%"></span></span>' +
        '</span>' +
        '<span class="grade-go">›</span>' +
      '</a>';
    }).join('');
  }

  function renderStageGrades(stage) {
    var info = STAGE_INFO[stage];
    if (!info) return renderStagePicker();
    appEl.innerHTML =
      '<nav class="crumbs"><a href="#/">الرئيسية</a><span>/</span><span>' + esc(info.name) + '</span></nav>' +
      '<h1 class="page-title">' + esc(info.name) + '</h1>' +
      '<p class="page-sub">' + esc(info.grades) + ' · كل صف لوحده بمنهجه.</p>' +
      '<div class="grade-list">' + yearRows(yearsOfStage(stage)) + '</div>';
  }

  function renderYearTracks(key) {
    var all = [];
    ['g', 'm', 's'].forEach(function (st) { all = all.concat(yearsOfStage(st)); });
    var y = null;
    for (var i = 0; i < all.length; i++) if (all[i].key === key) y = all[i];
    if (!y) return renderStagePicker();
    if (y.grades.length < 2) { location.replace('#/grade/' + y.grades[0].id); return; }
    var stage = y.key.charAt(0);
    var info = STAGE_INFO[stage] || { name: '' };
    var cards = y.grades.map(function (g) {
      var st = gradeStats(g.id);
      var brs = branchesOfGrade(g.id);
      var icon = (brs[0] && brs[0].icon) || 'algebra';
      return '<a class="branch-card" href="#/grade/' + g.id + '">' +
        '<span class="branch-icon">' + (ICONS[icon] || '') + '</span>' +
        '<span class="branch-body">' +
          '<h3>' + esc(trackShort(g) || g.name) + '</h3>' +
          '<span class="chip-row">' +
            '<span class="chip">' + st.ready + ' جاهز</span>' +
            '<span class="chip">' + st.total + ' في الخطة</span>' +
          '</span>' +
        '</span>' +
      '</a>';
    }).join('');
    appEl.innerHTML =
      '<nav class="crumbs"><a href="#/">الرئيسية</a><span>/</span>' +
        '<a href="#/stage/' + stage + '">' + esc(info.name) + '</a><span>/</span><span>' + esc(y.name) + '</span></nav>' +
      '<h1 class="page-title">' + esc(y.name) + '</h1>' +
      '<p class="page-sub">اختار المسار.</p>' +
      '<div class="grid grid-2">' + cards + '</div>';
  }

  function renderGradeList() {
    var gs = state.manifest.grades || [];
    appEl.innerHTML =
      '<nav class="crumbs"><a href="#/">الرئيسية</a><span>/</span><span>كل الصفوف</span></nav>' +
      '<h1 class="page-title">كل الصفوف</h1>' +
      '<div class="grade-list">' + gradeRows(gs) + '</div>';
  }

  function renderGrade(gid, remember) {
    var g = gradeById(gid);
    if (!g) return renderGradeList();
    if (remember !== false) rememberGrade(gid);
    var brs = branchesOfGrade(gid);
    var st = gradeStats(gid);
    /* صف مالوش غير فرع واحد: مفيش شاشة ترم في النص، بنعرض محتواه على طول. */
    if (brs.length === 1) return renderBranchContent(brs[0], g);

    appEl.innerHTML =
      '<nav class="crumbs"><a href="#/stage/' + g.id.charAt(0) + '">' + esc((STAGE_INFO[g.id.charAt(0)] || {}).name || 'المرحلة') + '</a><span>/</span><span>' + esc(g.name) + '</span></nav>' +
      '<h1 class="page-title">' + esc(g.name) + '</h1>' +
      '<p class="page-sub">' + st.ready + ' درس جاهز' + (st.done ? ' · خلصت ' + st.done : '') + '.</p>' +
      '<div class="grid grid-2">' + brs.map(trackCard).join('') + '</div>' +
      '<div style="margin-top:16px"><a class="btn btn-ghost btn-block" href="#/stage/' + g.id.charAt(0) + '">كل صفوف ' + esc((STAGE_INFO[g.id.charAt(0)] || {}).name || '') + '</a></div>';
  }

  function renderHome() {
    return renderStagePicker();
  }

  /* ---------------- subjects (first-level headings) ---------------- */

  var HEAD_RANKS = [
    { re: /^\s*المسار/, rank: 0 },
    { re: /^\s*المحور/, rank: 0 },
    { re: /^\s*المادة/, rank: 1 },
    { re: /^\s*الوحدة/, rank: 1 },
    { re: /^\s*الفصل/, rank: 2 },
    { re: /^\s*المفهوم/, rank: 3 }
  ];

  function headingRank(text) {
    for (var i = 0; i < HEAD_RANKS.length; i++) {
      if (HEAD_RANKS[i].re.test(text)) return HEAD_RANKS[i].rank;
    }
    return 1;
  }

  /* أول مستوى من العناوين بس هو اللي بيبقى كارت، واللي تحته بيفضل عنوان فرعي. */
  function branchSections(b) {
    var cur = b.curriculum || [];
    var sections = [];
    var current = null;
    cur.forEach(function (item, idx) {
      if (item.heading) {
        var rank = headingRank(item.heading);
        if (!current || rank <= current.rank) {
          current = { name: item.heading, rank: rank, at: idx, rows: [] };
          sections.push(current);
        } else {
          current.rows.push({ head: item.heading, at: idx });
        }
        return;
      }
      if (!current) {
        current = { name: '', rank: 0, at: -1, rows: [] };
        sections.push(current);
      }
      current.rows.push({ item: item, at: idx });
    });
    sections.forEach(function (s) {
      s.count = s.rows.filter(function (r) { return r.item && !r.item.coming; }).length;
    });
    return sections;
  }

  /* أقل من عنوانين يعني مفيش شاشة مواضيع، والقايمة تفضل زي ما هي. */
  function subjectSections(b) {
    var secs = branchSections(b).filter(function (s) { return s.name; });
    return secs.length >= 2 ? secs : null;
  }

  function planRowHtml(item, lessonNo, ready, progress, dlOn, grp) {
    var num = '<span class="plan-num">' + lessonNo + '</span>';
    var meta = item.lesson ? ready[item.lesson] : null;
    if (meta) {
      var r = progress[meta.id] || null;
      var pass = meta.pass || PASS_DEFAULT;
      var size = meta.questions || 10;
      var badge = r && r.best !== null ? ('أعلى نتيجة ' + r.best + '/' + size) : 'افتح الدرس';
      var check = lessonFinished(meta.id) ? '<span class="plan-check" aria-label="خلصت الدرس" title="خلصت الدرس">✓</span>' : '';
      var box = dlOn
        ? '<label class="dl-box"><input type="checkbox" data-lesson="' + meta.id + '" aria-label="اختار الدرس للتحميل"><span></span></label>'
        : '<span class="dl-box dl-box-off"></span>';
      var saved = dlHas(meta.id);
      var g = (grp === undefined || grp === null) ? '' : ' data-g="' + grp + '"';
      return '<div class="plan-row is-ready' + (check ? ' is-done' : '') + '"' + g + '>' + box +
        '<a class="plan-link" href="#/lesson/' + meta.id + '">' + check + num +
          '<span class="plan-body">' +
            '<span class="plan-title">' + esc(meta.title) + '</span>' +
            '<span class="plan-size' + (saved ? ' is-saved' : '') + '" data-size-for="' + meta.id + '">' +
              fmtBytes(lessonBytes(meta)) + (saved ? ' · محفوظ ✓' : '') + '</span>' +
          '</span>' +
          '<span class="plan-badge' + (r && r.best !== null && r.best >= pass ? ' is-pass' : '') + '">' + badge + '</span>' +
        '</a>' +
      '</div>';
    }
    return '<div class="plan-row is-coming"><span class="dl-box dl-box-off"></span>' + num +
      '<span class="plan-title">' + esc(item.title) + '</span>' +
      '<span class="plan-badge">قريب</span>' +
    '</div>';
  }

  function renderBranch(bid) {
    var b = branchById(bid);
    if (!b) return notFound();
    var g = gradeById(b.grade);
    if (g && branchesOfGrade(b.grade).length === 1) return renderBranchContent(b, g);
    return renderBranchContent(b, null);
  }

  /* محتوى الفرع نفسه. لو الصف مالوش غير فرع واحد، بيتعرض على طول من غير شاشة ترم. */
  function renderBranchContent(b, g) {
    var bid = b.id;
    var progress = readProgress();
    var ready = {};
    lessonsOfBranch(bid).forEach(function (l) { ready[l.id] = l; });
    var cur = b.curriculum || [];
    var readyCount = 0;

    var lessonNo = 0;
    var gidx = -1;
    var groups = {};
    cur.forEach(function (item) {
      if (item.heading) { gidx++; return; }
      if (item.lesson && ready[item.lesson]) (groups[gidx] = groups[gidx] || []).push(item.lesson);
    });
    var rows = cur.map(function (item) {
      if (item.heading) {
        var g = gidx;
        var gids = groups[g] || [];
        var gb = 0;
        gids.forEach(function (id) { gb += lessonBytes(ready[id]); });
        return '<div class="plan-head">' +
            (gids.length
              ? '<label class="plan-head-all"><input type="checkbox" data-group="' + g + '" aria-label="اختار القسم كله">' +
                '<span>' + esc(item.heading) + '</span></label>' +
                '<span class="plan-head-size">' + gids.length + ' درس · ' + fmtBytes(gb) + '</span>'
              : '<span>' + esc(item.heading) + '</span>') +
          '</div>';
      }
      lessonNo++;
      if (item.lesson && ready[item.lesson]) readyCount++;
      return planRowHtml(item, lessonNo, ready, progress, true, gidx);
    }).join('');

    var realCount = cur.filter(function (it) { return !it.heading && !it.coming; }).length;
    if (!realCount) rows = '';

    var stageName = (STAGE_INFO[(g ? g.id : b.grade).charAt(0)] || {}).name || 'المرحلة';
    var crumbs = g
      ? '<a href="#/stage/' + g.id.charAt(0) + '">' + esc(stageName) + '</a><span>/</span><span>' + esc(g.name) + '</span>'
      : '<a href="#/grade/' + b.grade + '">' + esc((gradeById(b.grade) || {}).name || 'الصف') + '</a><span>/</span><span>' + esc(b.name) + '</span>';
    var head =
      '<nav class="crumbs">' + crumbs + '</nav>' +
      '<h1 class="page-title">' + esc(g ? g.name : b.name) + '</h1>' +
      '<p class="page-sub">' + esc(b.blurb) + '</p>' +
      (realCount ? '<div class="chip-row" style="margin-bottom:16px">' +
        '<span class="chip chip-ok">' + readyCount + ' جاهز دلوقتي</span>' +
        '<span class="chip">' + realCount + ' في الخطة</span>' +
      '</div>' : '');

    /* فصل فيه مواضيع: العناوين الأولى كروت، والدروس جوه شاشة الموضوع. */
    var dlIds = lessonsOfBranch(bid).map(function (l) { return l.id; });
    var secs = realCount ? subjectSections(b) : null;
    if (secs) {
      var cards = secs.map(function (s) {
        return '<a class="branch-card" href="#/subject/' + b.id + '/' + s.at + '">' +
          '<span class="branch-icon">' + (ICONS[b.icon] || '') + '</span>' +
          '<span class="branch-body">' +
            '<h3>' + esc(s.name) + '</h3>' +
            '<p>' + (s.count ? s.count + ' درس' : 'قيد النشر') + '</p>' +
          '</span>' +
        '</a>';
      }).join('');
      appEl.innerHTML = head + dlCardHtml('الصف كله', dlIds) + examCardHtml(bid, null, 'امتحان شامل على الصف') +
        '<div class="grid grid-2">' + cards + '</div>' + dlBarHtml();
      wireDl(dlIds);
      return;
    }

    var comingTitle = '';
    cur.forEach(function (it) { if (it.coming && it.title && !comingTitle) comingTitle = it.title; });
    var emptyNote = '<div class="empty">' + esc(comingTitle || 'المنهج ده لسه ما نزلش عليه دروس. أول ما ينزل درس، هيظهر هنا على طول.') + '</div>';
    appEl.innerHTML = head + (realCount
      ? dlCardHtml('الصف كله', dlIds) + examCardHtml(bid, null, 'امتحان شامل على الصف') + '<div class="plan">' + rows + '</div>' + dlBarHtml()
      : emptyNote);
    if (realCount) wireDl(dlIds, groups);
  }

  function renderSubject(bid, at) {
    var b = branchById(bid);
    if (!b) return notFound();
    var secs = subjectSections(b);
    if (!secs) return renderBranch(bid);
    var sec = null;
    secs.forEach(function (s) { if (s.at === at) sec = s; });
    if (!sec) return renderBranch(bid);

    var progress = readProgress();
    var ready = {};
    lessonsOfBranch(bid).forEach(function (l) { ready[l.id] = l; });

    /* نفس ترقيم الدروس اللي في صفحة الفصل، عشان الأرقام تفضل زي ما هي. */
    var numbers = {};
    var n = 0;
    (b.curriculum || []).forEach(function (item, idx) {
      if (item.heading) return;
      n++;
      numbers[idx] = n;
    });

    var readyCount = 0;
    var rows = sec.rows.map(function (r) {
      if (r.head) return '<div class="plan-head"><span>' + esc(r.head) + '</span></div>';
      if (r.item.lesson && ready[r.item.lesson]) readyCount++;
      return planRowHtml(r.item, numbers[r.at], ready, progress, true);
    }).join('');
    var secIds = sec.rows.filter(function (r) {
      return r.item && r.item.lesson && ready[r.item.lesson];
    }).map(function (r) { return r.item.lesson; });

    var oneBranch = branchesOfGrade(b.grade).length === 1;
    appEl.innerHTML =
      '<nav class="crumbs"><a href="#/grade/' + b.grade + '">' + esc((gradeById(b.grade) || {}).name || 'الصف') + '</a><span>/</span>' +
        (oneBranch ? '' : '<a href="#/branch/' + b.id + '">' + esc(b.name) + '</a><span>/</span>') +
        '<span>' + esc(sec.name) + '</span></nav>' +
      '<h1 class="page-title">' + esc(sec.name) + '</h1>' +
      '<p class="page-sub">' + (oneBranch ? '' : esc(b.name) + ' · ') + sec.count + ' درس</p>' +
      '<div class="chip-row" style="margin-bottom:16px">' +
        '<span class="chip chip-ok">' + readyCount + ' جاهز دلوقتي</span>' +
        '<span class="chip">' + sec.count + ' في الخطة</span>' +
      '</div>' +
      (sec.count
        ? dlCardHtml('القسم كله', secIds) + examCardHtml(bid, sec.at, 'امتحان القسم: ' + sec.name) + '<div class="plan">' + rows + '</div>' + dlBarHtml()
        : '<div class="empty">القسم ده قيد النشر: كتبه لسه ما نزلتش، ومش هنكتب حاجة من عندنا.</div>');
    if (sec.count) wireDl(secIds);
  }

  /* ---------------- الدروس المحفوظة ---------------- */

  function renderDownloads() {
    var s = dlSaved();
    var byGrade = {};
    s.ids.forEach(function (id) {
      var m = metaById(id);
      if (!m) return;
      var b = branchById(m.branch) || { grade: 'x' };
      (byGrade[b.grade] = byGrade[b.grade] || []).push(m);
    });
    var body = s.ids.length ? Object.keys(byGrade).map(function (gid) {
      var g = gradeById(gid) || { name: gid };
      var list = byGrade[gid].sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
      return '<div class="plan-head"><span>' + esc(g.name) + '</span></div>' + list.map(function (m) {
        return '<div class="plan-row"><a class="plan-link" href="#/lesson/' + m.id + '">' +
            '<span class="plan-body"><span class="plan-title">' + esc(m.title) + '</span>' +
            '<span class="plan-size is-saved">' + fmtBytes(lessonBytes(m)) + ' · محفوظ ✓</span></span>' +
          '</a>' +
          '<span class="dl-row-act"><button class="btn btn-ghost btn-sm" type="button" data-remove="' + m.id + '">إزالة</button></span>' +
        '</div>';
      }).join('');
    }).join('') : '<div class="empty">مفيش دروس محفوظة. افتح أي صف وعلّم على الدروس اللي عايزها تشتغل من غير نت.</div>';

    appEl.innerHTML =
      '<nav class="crumbs"><a href="#/settings">الإعدادات</a><span>/</span><span>الدروس المحفوظة</span></nav>' +
      '<h1 class="page-title">الدروس المحفوظة</h1>' +
      '<p class="page-sub">' + dlSummaryText() + '</p>' +
      '<div class="plan">' + body + '</div>' +
      (s.ids.length ? '<div style="margin-top:14px"><button class="btn btn-danger btn-block" type="button" id="dlClearAll">امسح كل الدروس المحفوظة</button></div>' : '');

    var btns = appEl.querySelectorAll('[data-remove]');
    for (var i = 0; i < btns.length; i++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          removeLessons([btn.getAttribute('data-remove')]).then(function () { toast('اتشال'); render(); });
        });
      })(btns[i]);
    }
    var clr = document.getElementById('dlClearAll');
    if (clr) clr.addEventListener('click', function () {
      removeLessons(dlSaved().ids).then(function () { toast('اتمسح كله'); render(); });
    });
  }

  function notFound() {
    appEl.innerHTML = '<div class="empty">الصفحة دي مش موجودة. <a href="#/" style="color:var(--accent)">ارجع للرئيسية</a></div>';
  }

  function renderSettings() {
    var m = state.manifest;
    var themeC = themeChoice();
    var sizeC = sizeChoice();
    var rateC = rateChoice();

    function seg(name, options, current, unit) {
      return '<div class="seg" data-seg="' + name + '">' + options.map(function (o) {
        return '<button type="button" data-' + name + '-choice="' + o.v + '" class="' + (String(o.v) === String(current) ? 'is-on' : '') + '">' + o.label + '</button>';
      }).join('') + '</div>';
    }

    appEl.innerHTML =
      '<nav class="crumbs"><a href="#/">الرئيسية</a><span>/</span><span>الإعدادات</span></nav>' +
      '<h1 class="page-title">الإعدادات</h1>' +
      '<p class="page-sub">كل حاجة هنا بتتحفظ على الجهاز، وبتفضل زي ما هي لما ترجع تاني.</p>' +

      '<section class="set-block">' +
        '<h2>المظهر</h2>' +
        '<p class="set-hint">حسب النظام معناه إن التطبيق يمشي ورا إعداد تليفونك.</p>' +
        seg('theme', [
          { v: 'light', label: 'فاتح' },
          { v: 'dark', label: 'غامق' },
          { v: 'system', label: 'حسب النظام' }
        ], themeC) +
      '</section>' +

      '<section class="set-block">' +
        '<h2>حجم الخط</h2>' +
        '<p class="set-hint">بيأثر على الشرح والأسئلة، مش على العناوين الكبيرة.</p>' +
        seg('size', [
          { v: 'sm', label: 'صغير' },
          { v: 'md', label: 'عادي' },
          { v: 'lg', label: 'كبير' },
          { v: 'xl', label: 'كبير جدًا' }
        ], sizeC) +
        '<div class="set-preview">ده شكل الشرح بالحجم اللي اخترته: الكائنات الحية بتتغذى وتتنفس وتنمو.</div>' +
      '</section>' +

      '<section class="set-block">' +
        '<h2>سرعة الشرح الصوتي</h2>' +
        '<p class="set-hint">السرعة الافتراضية لما تشغّل أي درس. تقدر تغيّرها وقت التشغيل كمان.</p>' +
        seg('rate', [
          { v: '1', label: 'عادي' },
          { v: '1.25', label: 'أسرع شوية' },
          { v: '1.5', label: 'أسرع' }
        ], rateC) +
      '</section>' +

      '<section class="set-block">' +
        '<h2>بدون نت</h2>' +
        '<p class="set-hint">اللي بتحمّله من الدروس بيشتغل من غير نت: الشرح والرسومات والامتحان والصوت.</p>' +
        '<p class="set-hint" id="offlineStatus" style="margin-top:0">' + dlSummaryText() + '</p>' +
        '<a class="btn btn-block" href="#/downloads">إدارة الدروس المحفوظة</a>' +
      '</section>' +

      '<section class="set-block">' +
        '<h2>تقدمك</h2>' +
        '<p class="set-hint">ده بيمسح أعلى نتيجة لكل درس وكل المحاولات المسجلة على الجهاز. مفيش رجوع بعد كده.</p>' +
        '<button class="btn btn-block" type="button" id="clearBtn">امسح التقدم والنتائج</button>' +
        '<div id="clearZone"></div>' +
      '</section>' +

      '<section class="set-block">' +
        '<h2>عن التطبيق</h2>' +
        '<p class="set-hint">علوم، نسخة 0.1. ' + m.lessons.length + ' دروس جاهزة، و' +
          (m.branches.reduce(function (n, b) { if (!/-t1$/.test(b.id)) return n; return n + (b.curriculum || []).filter(function (it) { return !it.heading && !it.coming; }).length; }, 0)) + ' درس في الخطة.</p>' +
      '</section>';

    var segs = document.querySelectorAll('[data-seg]');
    for (var i = 0; i < segs.length; i++) {
      (function (segEl) {
        var name = segEl.getAttribute('data-seg');
        segEl.addEventListener('click', function (e) {
          var btn = e.target.closest('button');
          if (!btn) return;
          var raw = btn.getAttribute('data-' + name + '-choice');
          var val = name === 'rate' ? parseFloat(raw) : raw;
          saveSetting(name, val);
          var kids = segEl.querySelectorAll('button');
          for (var j = 0; j < kids.length; j++) kids[j].classList.toggle('is-on', kids[j] === btn);
          if (name === 'theme') applyTheme();
          if (name === 'size') applySize();
          if (name === 'rate') toast('اتحفظت السرعة');
        });
      })(segs[i]);
    }

    document.getElementById('clearBtn').addEventListener('click', function () {
      var zone = document.getElementById('clearZone');
      zone.innerHTML = '<div class="confirm-box"><p>متأكد؟ كل النتائج وأعلى نتيجة هتتمسح.</p>' +
        '<div class="confirm-actions"><button class="btn btn-danger" type="button" id="clearYes">أيوه، امسح</button>' +
        '<button class="btn btn-ghost" type="button" id="clearNo">لا، رجوع</button></div></div>';
      document.getElementById('clearNo').addEventListener('click', function () { zone.innerHTML = ''; });
      document.getElementById('clearYes').addEventListener('click', function () {
        try { localStorage.removeItem(STORE_KEY); } catch (e) {}
        zone.innerHTML = '<p class="set-hint" style="color:var(--accent)">اتمسح. كل الدروس رجعت من الأول.</p>';
        toast('اتمسح التقدم');
      });
    });

  }

  async function getLesson(id) {
    if (state.lessons[id]) return state.lessons[id];
    var meta = metaById(id);
    if (!meta) return null;
    var res = await fetch(contentUrl(meta.file), { cache: 'force-cache' });
    var data = await res.json();
    state.lessons[id] = data;
    return data;
  }

  function lessonHeader(lesson, b) {
    var rec = getRec(lesson.id);
    var qSize = lesson.quiz.size || 10;
    var pool = (lesson.quiz.questions || []).length;
    var chips = '<span class="chip">' + esc(lesson.level) + '</span>' +
      '<span class="chip">' + lesson.minutes + ' دقايق</span>' +
      '<span class="chip">' + pool + ' سؤال في البنك</span>';
    if (rec.best !== null) chips += '<span class="chip chip-ok">أعلى نتيجة ' + rec.best + '/' + qSize + '</span>';

    return '<nav class="crumbs"><a href="#/grade/' + b.grade + '">' + esc((gradeById(b.grade) || {}).name || 'الصف') + '</a><span>/</span>' +
      '<a href="#/branch/' + b.id + '">' + esc(b.name) + '</a></nav>' +
      '<header class="lesson-head">' +
        '<h1>' + esc(lesson.title) + '</h1>' +
        '<p>' + esc(lesson.subtitle || '') + '</p>' +
        '<div class="chip-row">' + chips + '</div>' +
      '</header>';
  }

  function ruleBlock(lesson) {
    return '<div class="rule">' +
      '<div class="rule-label">' + esc(lesson.rule.label) + '</div>' +
      lesson.rule.lines.map(function (l) { return '<div class="rule-line">' + esc(l) + '</div>'; }).join('') +
      (lesson.rule.note ? '<div class="rule-note">' + fmt(lesson.rule.note) + '</div>' : '') +
    '</div>';
  }

  function stepsBlock(lesson) {
    return '<div class="card"><ol class="steps">' +
      lesson.steps.map(function (st) {
        return '<li><b>' + fmt(st.title) + '</b><span>' + fmt(st.detail) + '</span></li>';
      }).join('') +
    '</ol></div>';
  }

  // اتجاه سطر التعبير: لو أول حرف قوي لاتيني يبقى ltr، ولو عربي يبقى rtl.
  // من غير كده العزل (LRI/PDI) بيخلي أول حرف قوي عربي فيقلب ترتيب السطر كله.
  function dirOf(t) {
    var s = String(t || '').replace(/[\u2066-\u2069]/g, '');
    var m = s.match(/[A-Za-z\u0370-\u03ff\u0600-\u06FF]/);
    if (!m) return 'rtl';
    return /[\u0600-\u06FF]/.test(m[0]) ? 'rtl' : 'ltr';
  }

  function examplesBlock(lesson) {
    return lesson.examples.map(function (ex) {
      return '<div class="card example">' +
        '<div class="example-title">' + esc(ex.title) + '</div>' +
        '<div class="problem">' + esc(ex.problem) + '</div>' +
        ex.lines.map(function (ln) {
          return '<div class="exline"><span class="lbl">' + fmt(ln.label) + '</span><span class="expr" dir="' + dirOf(ln.expr) + '">' + esc(ln.expr) + '</span></div>';
        }).join('') +
        (ex.check ? '<div class="checkline" dir="' + dirOf(ex.check) + '">' + fmt(ex.check) + '</div>' : '') +
      '</div>';
    }).join('');
  }

  function warnBlock(lesson) {
    if (!lesson.warn) return '';
    return '<div class="warn"><h3>' + esc(lesson.warn.title) + '</h3><ul>' +
      lesson.warn.items.map(function (i) { return '<li>' + fmt(i) + '</li>'; }).join('') +
    '</ul></div>';
  }

  function examCard(lesson) {
    var pool = (lesson.quiz.questions || []).length;
    var sizes = [10, 20];
    var opts = sizes.filter(function (n) { return n < pool; });
    var segs = opts.map(function (n) {
      return '<button type="button" data-n="' + n + '"' + (n === 10 ? ' class="is-on"' : '') + '>' + n + ' سؤال</button>';
    }).join('') + '<button type="button" data-n="' + pool + '">كل الأسئلة (' + pool + ')</button>';

    return '<section class="cta" id="examCard">' +
      '<h3>خلاص، جاهز للامتحان</h3>' +
      '<p>اختار عدد الأسئلة، والنتيجة في الآخر مع الإجابة الصح لكل سؤال غلط.</p>' +
      '<div class="seg" data-seg="examlen" style="margin-bottom:12px">' + segs + '</div>' +
      '<button class="btn btn-primary btn-block" type="button" id="startExam">ابدأ الامتحان</button>' +
    '</section>';
  }

  function bindExamCard(lesson) {
    var card = document.getElementById('examCard');
    if (!card) return;
    var chosen = 10;
    var seg = card.querySelector('[data-seg="examlen"]');
    seg.addEventListener('click', function (e) {
      var btn = e.target.closest('button');
      if (!btn) return;
      chosen = parseInt(btn.getAttribute('data-n'), 10);
      var kids = seg.querySelectorAll('button');
      for (var i = 0; i < kids.length; i++) kids[i].classList.toggle('is-on', kids[i] === btn);
    });
    document.getElementById('startExam').addEventListener('click', function () {
      location.hash = '#/quiz/' + lesson.id + '?n=' + chosen;
    });
  }

  function paintLessonPane(lesson, b) {
    var pane = document.getElementById('lessonPane');
    if (!pane) return;
    var unlocked = isUnlocked(lesson.id);
    var firstExamples = lesson.examples.slice(0, 2);

    var brief = '<div class="card brief" style="margin-top:14px">' +
      '<div class="brief-title">الخلاصة السريعة</div>' +
      lesson.rule.lines.map(function (l) { return '<div class="rule-line" style="font-size:18px;text-align:start;margin:0 0 6px">' + esc(l) + '</div>'; }).join('') +
      (lesson.rule.note ? '<p>' + fmt(lesson.rule.note) + '</p>' : '') +
      '<ul>' + lesson.steps.slice(0, 4).map(function (st) { return '<li>' + fmt(st.title) + '</li>'; }).join('') + '</ul>' +
    '</div>';

    var hasAudio = !!(lesson.audio && lesson.audio.src);
    var playerBlock = hasAudio
      ? '<div class="player" id="player" style="margin-top:16px">' +
          '<button class="play-btn" type="button" aria-label="تشغيل الشرح الصوتي">' + PLAY_ICON + '</button>' +
          '<div class="player-main">' +
            '<div class="player-top"><span class="player-label">' + esc(lesson.audio.label || 'شرح صوتي') + '</span>' +
            '<span class="player-time">0:00 / --:--</span></div>' +
            '<div class="player-bar"><div class="player-track"><div class="player-fill"></div></div></div>' +
          '</div>' +
          '<button class="rate-btn" type="button" aria-label="سرعة التشغيل">1×</button>' +
        '</div>' +
        '<p class="audio-note" id="audioNote" hidden></p>'
      : '<div class="card" style="margin-top:16px">' +
          '<div class="brief-title">الشرح الصوتي لسه</div>' +
          '<p>الدرس ده مستني التسجيل بالصوت الجديد. الشرح المكتوب والأمثلة والامتحان شغالين عادي.</p>' +
        '</div>';

    var body =
      playerBlock +
      figureBlock(lesson.figure) +
      firstFigure(lesson) +
      brief +
      '<section class="block"><h2 class="block-title">مثال محلول</h2>' + examplesBlock({ examples: firstExamples }) + '</section>' +
      restFigures(lesson) +
      '<button class="btn btn-block" type="button" id="expandBtn">الشرح الكتابي كامل</button>' +
      '<div id="fullText" hidden>' +
        '<section class="block"><h2 class="block-title">الشرح</h2><div class="card script">' +
          explainText(lesson) +
        '</div></section>' +
        '<section class="block"><h2 class="block-title">الخطوات</h2>' + stepsBlock(lesson) + '</section>' +
        '<section class="block"><h2 class="block-title">كل الأمثلة</h2>' + examplesBlock(lesson) + '</section>' +
        (lesson.warn ? '<section class="block">' + warnBlock(lesson) + '</section>' : '') +
      '</div>' +
      '<div class="done-row"><button class="btn ' + (unlocked ? 'btn-ghost' : 'btn-primary') + ' btn-block" type="button" id="doneBtn">' +
        (unlocked ? 'تم ✓ — الامتحان مفتوح' : 'تم، خلصت الشرح') + '</button></div>' +
      (unlocked ? examCard(lesson) : '<p class="locked-hint">الامتحان بيفتح بعد ما تسمع الشرح للآخر أو تضغط «تم».</p>');

    pane.innerHTML = body;

    var expand = document.getElementById('expandBtn');
    expand.addEventListener('click', function () {
      var full = document.getElementById('fullText');
      full.hidden = !full.hidden;
      expand.textContent = full.hidden ? 'الشرح الكتابي كامل' : 'اقفل الشرح المفصل';
      if (!full.hidden) full.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

    document.getElementById('doneBtn').addEventListener('click', function () {
      unlock(lesson.id);
      toast('الامتحان اتفتح');
      paintLessonPane(lesson, b);
    });

    if (!hasAudio) return;
    mountAudio(audioUrl(lesson.audio.src), lesson.audio.label, function onEnd() {
      if (!isUnlocked(lesson.id)) {
        unlock(lesson.id);
        toast('خلصت الشرح، الامتحان اتفتح');
        paintLessonPane(lesson, b);
      }
    });

    if (unlocked) bindExamCard(lesson);
  }

  async function renderLesson(id) {
    var meta = metaById(id);
    if (!meta) return notFound();
    appEl.innerHTML = '<div class="skeleton"></div><div class="skeleton" style="margin-top:14px;height:180px"></div>';

    var lesson;
    try {
      lesson = await getLesson(id);
    } catch (e) {
      appEl.innerHTML = '<div class="empty">الدرس مش راضي يحمّل. جرّب تحديث الصفحة.</div>';
      return;
    }

    var b = branchById(lesson.branch) || { id: lesson.branch, name: '' };
    appEl.innerHTML = lessonHeader(lesson, b) + dlOneHtml(meta) + '<div id="lessonPane"></div>';
    wireDlOne(meta);
    paintLessonPane(lesson, b);
  }

  /* ---------------- quiz ---------------- */

  function buildQuiz(lesson, seedNum, size) {
    var rand = rng(hashStr(lesson.id) + seedNum * 7919);
    var pool = lesson.quiz.questions.map(byKey(rand));
    var want = size || lesson.quiz.size || 10;
    var picked = takeSorted(pool).slice(0, Math.min(want, lesson.quiz.questions.length));
    return picked.map(function (q) {
      var idx = takeSorted(q.options.map(function (o, i) { return { item: i, k: rand() }; }));
      var options = idx.map(function (i) { return q.options[i]; });
      var answer = idx.indexOf(q.answer);
      return { q: q.q, options: options, answer: answer, why: q.why };
    });
  }

  function startQuiz(lesson, size) {
    var rec = getRec(lesson.id);
    rec.seq = (rec.seq || 0) + 1;
    saveRec(lesson.id, rec);
    state.quiz = {
      lesson: lesson,
      size: size,
      questions: buildQuiz(lesson, rec.seq, size),
      i: 0,
      answers: [],
      revealed: false,
      chosen: null
    };
  }

  async function renderQuiz(id, size) {
    var meta = metaById(id);
    if (!meta) return notFound();
    appEl.innerHTML = '<div class="skeleton"></div>';
    var lesson;
    try {
      lesson = await getLesson(id);
    } catch (e) {
      appEl.innerHTML = '<div class="empty">الامتحان مش راضي يحمّل. جرّب تحديث الصفحة.</div>';
      return;
    }
    startQuiz(lesson, size);
    var b = branchById(lesson.branch) || { id: lesson.branch, name: '' };

    appEl.innerHTML =
      '<nav class="crumbs"><a href="#/">الرئيسية</a><span>/</span>' +
      '<a href="#/branch/' + b.id + '">' + esc(b.name) + '</a><span>/</span>' +
      '<a href="#/lesson/' + lesson.id + '">' + esc(lesson.title) + '</a></nav>' +
      '<div class="quiz-top">' +
        '<div class="bar"><span id="qbar" style="width:0%"></span></div>' +
        '<span class="quiz-count" id="qcount"></span>' +
      '</div>' +
      '<div id="quizBody"></div>';

    paintQuestion();
  }

  function paintQuestion() {
    var q = state.quiz;
    var item = q.questions[q.i];
    var body = document.getElementById('quizBody');
    if (!body) return;

    var bar = document.getElementById('qbar');
    var count = document.getElementById('qcount');
    bar.style.width = ((q.i) / q.questions.length * 100) + '%';
    count.textContent = 'سؤال ' + (q.i + 1) + ' من ' + q.questions.length;

    var keys = ['أ', 'ب', 'ج', 'د', 'هـ'];
    var opts = item.options.map(function (o, i) {
      return '<button class="opt" type="button" data-i="' + i + '">' +
        '<span class="key">' + keys[i] + '</span><span>' + fmtOpt(o) + '</span></button>';
    }).join('');

    body.innerHTML =
      '<h2 class="q-text">' + fmt(item.q) + '</h2>' +
      '<div class="options" id="opts">' + opts + '</div>' +
      '<div id="feedback"></div>' +
      '<div id="qnext" style="margin-top:16px"></div>';

    q.revealed = false;
    q.chosen = null;

    document.getElementById('opts').addEventListener('click', function (e) {
      var btn = e.target.closest('.opt');
      if (!btn || q.revealed) return;
      chooseOption(parseInt(btn.getAttribute('data-i'), 10));
    });
  }

  function chooseOption(i) {
    var q = state.quiz;
    var item = q.questions[q.i];
    q.revealed = true;
    q.chosen = i;
    var correct = i === item.answer;
    q.answers.push({ correct: correct, chosen: i, item: item });

    var opts = Array.prototype.slice.call(document.querySelectorAll('.opt'));
    opts.forEach(function (btn) {
      var idx = parseInt(btn.getAttribute('data-i'), 10);
      btn.disabled = true;
      if (idx === item.answer) btn.classList.add('is-correct');
      else if (idx === i) btn.classList.add('is-wrong');
      else btn.classList.add('is-muted');
    });

    var fb = document.getElementById('feedback');
    fb.innerHTML = '<div class="feedback ' + (correct ? 'good' : 'bad') + '">' +
      '<b>' + (correct ? 'صح ✓' : 'الإجابة الصح: ' + fmtOpt(item.options[item.answer])) + '</b>' +
      (item.why ? fmt(item.why) : '') + '</div>';

    var last = q.i === q.questions.length - 1;
    document.getElementById('qnext').innerHTML =
      '<button class="btn btn-primary btn-block" type="button" id="nextBtn">' +
      (last ? 'شوف النتيجة' : 'السؤال اللي بعده') + '</button>';

    document.getElementById('nextBtn').addEventListener('click', function () {
      if (last) return finishQuiz();
      q.i++;
      paintQuestion();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });

    document.getElementById('qbar').style.width = ((q.i + 1) / q.questions.length * 100) + '%';
  }

  function finishQuiz() {
    var q = state.quiz;
    var lesson = q.lesson;
    var size = q.questions.length;
    var score = q.answers.filter(function (a) { return a.correct; }).length;
    var pass = lesson.quiz.pass || PASS_DEFAULT;

    var rec = getRec(lesson.id);
    rec.attempts = (rec.attempts || 0) + 1;
    var isBest = rec.best === null || score > rec.best;
    if (isBest) rec.best = score;
    saveRec(lesson.id, rec);

    var wrong = q.answers.filter(function (a) { return !a.correct; });

    var msg;
    if (score === size) msg = 'كامل. ماشاء الله، حفظت الدرس.';
    else if (score >= pass) msg = 'تمام، عدّيت. راجع اللي غلطت فيه وخلاص.';
    else msg = 'محتاج مراجعة سريعة للدرس، وبعدها جرّب تاني.';

    var review = wrong.map(function (a) {
      return '<div class="review-item">' +
        '<div class="rq">' + fmt(a.item.q) + '</div>' +
        '<div class="ra">الإجابة الصح: ' + fmtOpt(a.item.options[a.item.answer]) + '</div>' +
        (a.item.why ? '<div class="rw">' + fmt(a.item.why) + '</div>' : '') +
      '</div>';
    }).join('');

    appEl.innerHTML =
      '<div class="result">' +
        '<div class="ring" style="--p:' + Math.round(score / size * 100) + '">' +
          '<div class="ring-inner"><span><b>' + score + '</b><small>من ' + size + '</small></span></div>' +
        '</div>' +
        '<h2>' + esc(msg) + '</h2>' +
        '<p>' + (isBest ? 'دي أعلى نتيجة ليك في الدرس ده.' : 'أعلى نتيجة ليك: ' + rec.best + '/' + size + '.') + '</p>' +
        '<p>' + (wrong.length ? 'غلطت في ' + wrong.length + ' من ' + size + '.' : 'مفيش ولا غلطة.') + '</p>' +
      '</div>' +
      (wrong.length ? '<div class="review"><h3>راجع دول</h3>' + review + '</div>' : '') +
      '<div class="result-actions">' +
        '<button class="btn btn-primary btn-block" type="button" id="retake">إعادة المحاولة بأسئلة جديدة</button>' +
        '<button class="btn btn-block" type="button" id="share">شارك النتيجة</button>' +
        '<a class="btn btn-ghost btn-block" href="#/lesson/' + lesson.id + '">ارجع للدرس</a>' +
      '</div>' +
      '<div id="shareBox"></div>';

    document.getElementById('retake').addEventListener('click', function () {
      startQuiz(lesson, size);
      renderQuizShellOnly(lesson);
    });

    document.getElementById('share').addEventListener('click', function () {
      shareScore(lesson, score, size);
    });

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function renderQuizShellOnly(lesson) {
    var b = branchById(lesson.branch);
    appEl.innerHTML =
      '<nav class="crumbs"><a href="#/">الرئيسية</a><span>/</span>' +
      '<a href="#/branch/' + b.id + '">' + esc(b.name) + '</a><span>/</span>' +
      '<a href="#/lesson/' + lesson.id + '">' + esc(lesson.title) + '</a></nav>' +
      '<div class="quiz-top">' +
        '<div class="bar"><span id="qbar" style="width:0%"></span></div>' +
        '<span class="quiz-count" id="qcount"></span>' +
      '</div>' +
      '<div id="quizBody"></div>';
    paintQuestion();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function shareScore(lesson, score, size) {
    var text = 'حليت ' + score + ' من ' + size + ' في درس «' + lesson.title + '» على تطبيق علوم.';
    if (navigator.share) {
      navigator.share({ title: 'علوم', text: text }).catch(function () {});
      return;
    }
    var done = function () {
      var box = document.getElementById('shareBox');
      if (box) box.innerHTML = '<div class="share-box">' + esc(text) + '<br><span style="color:var(--muted)">انسخ النص ده وابعته.</span></div>';
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () {
        var box = document.getElementById('shareBox');
        if (box) box.innerHTML = '<div class="share-box">اتنسخ ✓، ' + esc(text) + '</div>';
      }).catch(done);
    } else {
      done();
    }
  }



  /* ---------------- figures ---------------- */

  var FIG_W = 320, FIG_H = 220;
  /* مساحة الرسم جوه الإطار، وسيبنا هامش فوق وتحت وعلى الجنبين للنصوص. */
  var FIG_PAD_X = 34, FIG_PAD_TOP = 40, FIG_PAD_BOT = 40;

  function fr(n) { return Math.round(n * 10) / 10; }

  function svgBox(inner) {
    return '<svg class="fig-svg" viewBox="0 0 ' + FIG_W + ' ' + FIG_H + '" preserveAspectRatio="xMidYMid meet" aria-hidden="true">' + inner + '</svg>';
  }
  function fLine(x1, y1, x2, y2, cls) {
    return '<line x1="' + fr(x1) + '" y1="' + fr(y1) + '" x2="' + fr(x2) + '" y2="' + fr(y2) + '" class="fig-s ' + (cls || '') + '"/>';
  }
  function fText(x, y, txt, cls, anchor) {
    if (!txt) return '';
    x = Math.max(18, Math.min(FIG_W - 18, x));
    y = Math.max(22, Math.min(FIG_H - 10, y));
    return '<text x="' + fr(x) + '" y="' + fr(y) + '" class="fig-t ' + (cls || '') + '" text-anchor="' + (anchor || 'middle') + '">' + esc(txt) + '</text>';
  }
  function fDot(x, y, r, cls, fill) {
    return '<circle cx="' + fr(x) + '" cy="' + fr(y) + '" r="' + fr(r) + '" class="fig-s ' + (cls || '') + '"' + (fill ? ' fill="' + fill + '"' : '') + '/>';
  }

  /* بيسجّل مكان كل نص، ولو النص هيزحم نص تاني بينزقه، ولو مفيش مكان بيسيبه. */
  /* بيتجنب النصوص التانية والخطوط المرسومة، وبيحرك النص قبل ما يفكر يسقطه. */
  function labeler() {
    var placed = [];
    var obst = [];
    function hits(box, list) {
      for (var i = 0; i < list.length; i++) {
        var b = list[i];
        if (!(box.x + box.w < b.x || b.x + b.w < box.x || box.y + box.h < b.y || b.y + b.h < box.y)) return true;
      }
      return false;
    }
    var api = function (x, y, txt, cls, anchor) {
      if (!txt) return '';
      var s = String(txt);
      var w = Math.min(FIG_W - 20, s.length * 7.6 + 10), h = 18;
      var tries = [[0, 0], [0, -20], [0, 20], [0, -38], [0, 38], [-26, 0], [26, 0], [0, -56], [0, 56],
                   [-42, -18], [42, -18], [-42, 18], [42, 18], [0, -74], [0, 74], [-60, 0], [60, 0]];
      var first = null;
      for (var i = 0; i < tries.length; i++) {
        var cx = Math.max(18, Math.min(FIG_W - 18, x + tries[i][0]));
        var cy = Math.max(24, Math.min(FIG_H - 12, y + tries[i][1]));
        var box = { x: cx - w / 2, y: cy - h + 4, w: w, h: h };
        if (!first) first = { cx: cx, cy: cy, box: box };
        if (!hits(box, placed) && !hits(box, obst)) { placed.push(box); return fText(cx, cy, txt, cls, anchor); }
      }
      /* مفيش مكان فاضي: بنحركه لأول مكان بدل ما نشيله. */
      placed.push(first.box);
      return fText(first.cx, first.cy, txt, cls, anchor);
    };
    api.addObstacle = function (x1, y1, x2, y2, pad) {
      var p = (pad == null) ? 4 : pad;
      obst.push({ x: Math.min(x1, x2) - p, y: Math.min(y1, y2) - p, w: Math.abs(x2 - x1) + 2 * p, h: Math.abs(y2 - y1) + 2 * p });
    };
    return api;
  }

  function figTriangle(s) {
    var v = (s.vertices && s.vertices.length === 3) ? s.vertices
      : [{ label: '\u0623', x: 62, y: 178 }, { label: '\u0628', x: 264, y: 178 }, { label: '\u062C', x: 130, y: 54 }];
    var L = labeler();
    var out = '<polygon class="fig-s" points="' + v.map(function (p) { return fr(p.x) + ',' + fr(p.y); }).join(' ') + '"/>';
    var cx = (v[0].x + v[1].x + v[2].x) / 3, cy = (v[0].y + v[1].y + v[2].y) / 3;
    v.forEach(function (p) {
      var dx = p.x - cx, dy = p.y - cy, l = Math.sqrt(dx * dx + dy * dy) || 1;
      out += L(p.x + dx / l * 20, p.y + dy / l * 20 + 5, p.label, 'fig-lbl');
    });
    (s.sides || []).forEach(function (sd) {
      var a = v[sd.from || 0], b = v[sd.to || 1];
      if (!a || !b) return;
      var mx = (a.x + b.x) / 2 - cx, my = (a.y + b.y) / 2 - cy;
      var dx = b.x - a.x, dy = b.y - a.y, l = Math.sqrt(dx * dx + dy * dy) || 1;
      var sign = ((-dy / l) * mx + (dx / l) * my) > 0 ? 1 : -1;
      out += L((a.x + b.x) / 2 - dy / l * 16 * sign, (a.y + b.y) / 2 + dx / l * 16 * sign + 4, sd.label, 'fig-lbl fig-mut');
    });
    (s.angles || []).forEach(function (an) {
      var i = an.at || 0, p = v[i], q1 = v[(i + 1) % 3], q2 = v[(i + 2) % 3];
      if (!p || !q1 || !q2) return;
      var a1 = Math.atan2(q1.y - p.y, q1.x - p.x), a2 = Math.atan2(q2.y - p.y, q2.x - p.x);
      var rr = 20;
      if (an.right) {
        var u1 = { x: Math.cos(a1) * rr, y: Math.sin(a1) * rr }, u2 = { x: Math.cos(a2) * rr, y: Math.sin(a2) * rr };
        out += '<path class="fig-s fig-acc" d="M' + fr(p.x + u1.x) + ' ' + fr(p.y + u1.y) + ' L' + fr(p.x + u1.x + u2.x) + ' ' + fr(p.y + u1.y + u2.y) + ' L' + fr(p.x + u2.x) + ' ' + fr(p.y + u2.y) + '"/>';
      } else {
        var p1 = { x: p.x + Math.cos(a1) * rr, y: p.y + Math.sin(a1) * rr };
        var p2 = { x: p.x + Math.cos(a2) * rr, y: p.y + Math.sin(a2) * rr };
        out += '<path class="fig-s fig-acc" d="M' + fr(p1.x) + ' ' + fr(p1.y) + ' A' + rr + ' ' + rr + ' 0 0 0 ' + fr(p2.x) + ' ' + fr(p2.y) + '"/>';
      }
      if (an.label) out += L(p.x + Math.cos((a1 + a2) / 2) * (rr + 20), p.y + Math.sin((a1 + a2) / 2) * (rr + 20), an.label, 'fig-lbl fig-acc');
    });
    return svgBox(out);
  }

  function figCircle(s) {
    var cx = 160, cy = 118, r = 62;
    var L = labeler();
    var out = fDot(cx, cy, r, '') + fDot(cx, cy, 2.6, 'fig-dot');
    var pts = {};
    (s.points || []).forEach(function (p) {
      var ang = (p.angle || 0) * Math.PI / 180;
      var x = cx + r * Math.cos(ang), y = cy - r * Math.sin(ang);
      pts[p.label] = { x: x, y: y, ang: ang };
      out += fDot(x, y, 3, 'fig-dot');
    });
    pts[s.center || '\u0645'] = { x: cx, y: cy, ang: null };
    /* النقط الأول، بعدين النصوص على الخطوط، عشان النقطة تكسب لو حصل زحمة. */
    (s.points || []).forEach(function (p) {
      var q = pts[p.label];
      if (!q) return;
      out += L(q.x + Math.cos(q.ang) * 24, q.y - Math.sin(q.ang) * 22 + 5, p.label, 'fig-lbl');
    });
    out += L(cx - 16, cy - 12, s.center || '\u0645', 'fig-lbl');
    if (s.radiusLabel) {
      var ra = -Math.PI / 4;
      out += fLine(cx, cy, cx + r * Math.cos(ra), cy + r * Math.sin(ra), 'fig-dash');
      out += L(cx + r * 0.5 + 14, cy - r * 0.5 - 8, s.radiusLabel, 'fig-lbl fig-mut');
    }
    (s.lines || []).forEach(function (ln) {
      var a = pts[ln.from], b = pts[ln.to];
      if (!a || !b) return;
      out += fLine(a.x, a.y, b.x, b.y, ln.dash ? 'fig-dash' : '');
      var dx = b.x - a.x, dy = b.y - a.y, l = Math.sqrt(dx * dx + dy * dy) || 1;
      out += L((a.x + b.x) / 2 - dy / l * 15, (a.y + b.y) / 2 + dx / l * 15 + 4, ln.label, 'fig-lbl fig-mut');
    });
    (s.angles || []).forEach(function (an) {
      var p = pts[an.at];
      if (!p) return;
      out += L(p.x + (an.dx || 0), p.y + (an.dy || 0), an.label, 'fig-lbl fig-acc');
    });
    return svgBox(out);
  }

  function figPlane(s) {
    var xr = s.x || [-4, 4], yr = s.y || [-3, 3];
    var Lx = FIG_PAD_X + 6, Rx = FIG_W - FIG_PAD_X - 6, Ty = FIG_PAD_TOP, By = FIG_H - FIG_PAD_BOT;
    function px(x) { return Lx + (x - xr[0]) / (xr[1] - xr[0]) * (Rx - Lx); }
    function py(y) { return By - (y - yr[0]) / (yr[1] - yr[0]) * (By - Ty); }
    var L = labeler();
    var out = '', gx, gy;
    for (gx = Math.ceil(xr[0]); gx <= xr[1]; gx++) out += fLine(px(gx), Ty, px(gx), By, 'fig-grid');
    for (gy = Math.ceil(yr[0]); gy <= yr[1]; gy++) out += fLine(Lx, py(gy), Rx, py(gy), 'fig-grid');
    var x0 = px(Math.min(Math.max(0, xr[0]), xr[1])), y0 = py(Math.min(Math.max(0, yr[0]), yr[1]));
    out += fLine(Lx, y0, Rx + 8, y0, 'fig-axis') + fLine(x0, By, x0, Ty - 8, 'fig-axis');
    out += '<path class="fig-axfill" d="M' + fr(Rx + 9) + ' ' + fr(y0) + ' l-8 -4.5 v9 z"/>';
    out += '<path class="fig-axfill" d="M' + fr(x0) + ' ' + fr(Ty - 9) + ' l-4.5 8 h9 z"/>';
    if (s.xLabel) out += fText(Rx + 4, y0 + 18, s.xLabel, 'fig-lbl fig-mut', 'end');
    if (s.yLabel) out += fText(x0 - 12, Ty - 4, s.yLabel, 'fig-lbl fig-mut', 'end');
    (s.curves || []).forEach(function (c) {
      var pts = c.pts || [];
      var d = pts.map(function (p, i) { return (i ? 'L' : 'M') + fr(px(p[0])) + ' ' + fr(py(p[1])); }).join(' ');
      out += '<path class="fig-s ' + (c.dash ? 'fig-dash' : 'fig-curve') + '" d="' + d + '"/>';
    });
    (s.lines || []).forEach(function (ln) {
      out += fLine(px(ln.x1), py(ln.y1), px(ln.x2), py(ln.y2), ln.dash ? 'fig-dash' : '');
    });
    /* الخطوط والمحاور بتبقى عوائق: النص مبيتقفلش على خط مش بتاعه. */
    L.addObstacle(Lx, y0, Rx + 8, y0, 3);
    L.addObstacle(x0, By, x0, Ty - 8, 3);
    (s.curves || []).forEach(function (c) {
      var pts = c.pts || [];
      for (var i = 1; i < pts.length; i++) L.addObstacle(px(pts[i - 1][0]), py(pts[i - 1][1]), px(pts[i][0]), py(pts[i][1]), 3);
    });
    (s.lines || []).forEach(function (ln) {
      L.addObstacle(px(ln.x1), py(ln.y1), px(ln.x2), py(ln.y2), 3);
    });
    /* النقط الأول: ليها الأولوية على نصوص الخطوط. */
    (s.points || []).forEach(function (p) {
      out += fDot(px(p.x), py(p.y), 3, 'fig-dot');
      out += L(px(p.x) + (p.dx || 0), py(p.y) + (p.dy || -12), p.label, 'fig-lbl');
    });
    (s.curves || []).forEach(function (c) {
      var pts = c.pts || [];
      if (!c.label || pts.length < 2) return;
      var ft = 0.72 * (pts.length - 1), mi = Math.floor(ft), t = ft - mi;
      var pa = pts[mi], pb = pts[Math.min(mi + 1, pts.length - 1)];
      var mx = px(pa[0]) + (px(pb[0]) - px(pa[0])) * t, my = py(pa[1]) + (py(pb[1]) - py(pa[1])) * t;
      var ddx = px(pb[0]) - px(pa[0]), ddy = py(pb[1]) - py(pa[1]);
      var lnn = Math.sqrt(ddx * ddx + ddy * ddy) || 1;
      out += L(mx - ddy / lnn * 22 + (c.dx || 0), my + ddx / lnn * 22 + (c.dy || 0), c.label, 'fig-lbl');
    });
    (s.lines || []).forEach(function (ln) {
      if (!ln.label) return;
      var mx = px(ln.x1) + (px(ln.x2) - px(ln.x1)) * 0.72, my = py(ln.y1) + (py(ln.y2) - py(ln.y1)) * 0.72;
      var ddx = px(ln.x2) - px(ln.x1), ddy = py(ln.y2) - py(ln.y1);
      var lnn = Math.sqrt(ddx * ddx + ddy * ddy) || 1;
      out += L(mx - ddy / lnn * 24, my + ddx / lnn * 24 + 5, ln.label, 'fig-lbl fig-mut');
    });
    return svgBox(out);
  }

  function figNumberline(s) {
    var min = (s.min != null) ? s.min : -3, max = (s.max != null) ? s.max : 5;
    var Lx = FIG_PAD_X, Rx = FIG_W - FIG_PAD_X, y = 118;
    function px(v) { return Lx + (v - min) / (max - min) * (Rx - Lx); }
    var L = labeler();
    var out = fLine(Lx, y, Rx, y, 'fig-axis') + '<path class="fig-axfill" d="M' + (Rx + 9) + ' ' + y + ' l-8 -4.5 v9 z"/>';
    var ticks = s.ticks || [], t;
    if (!ticks.length) {
      var raw = (max - min) / 8, mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
      var nrm = raw / mag;
      var step = (nrm <= 1 ? 1 : nrm <= 2 ? 2 : nrm <= 5 ? 5 : 10) * mag;
      for (t = Math.ceil(min / step) * step; t <= max + 1e-9; t += step) ticks.push(Math.round(t * 100) / 100);
    }
    ticks.forEach(function (v) {
      out += fLine(px(v), y - 5, px(v), y + 5, 'fig-axis');
      out += L(px(v), y + 24, String(v), 'fig-lbl fig-mut');
    });
    (s.points || []).forEach(function (p) {
      var x = px(p.value);
      out += fDot(x, y, 5, 'fig-acc', p.open ? 'var(--bg)' : 'var(--accent)');
      out += L(x, y + 48, p.label, 'fig-lbl');
    });
    (s.spans || []).forEach(function (sp) {
      var x1 = px(sp.from), x2 = px(sp.to);
      out += fLine(x1, y - 24, x2, y - 24, 'fig-acc');
      out += L((x1 + x2) / 2, y - 34, sp.label, 'fig-lbl fig-acc');
    });
    return svgBox(out);
  }

  function figBoxplot(s) {
    var vals = [s.min, s.q1, s.med, s.q3, s.max].filter(function (v) { return typeof v === 'number'; });
    var lo = Math.min.apply(null, vals), hi = Math.max.apply(null, vals);
    var ax = s.axis || [lo - 2, hi + 2];
    var Lx = FIG_PAD_X, Rx = FIG_W - FIG_PAD_X, y = 112;
    function px(v) { return Lx + (v - ax[0]) / (ax[1] - ax[0]) * (Rx - Lx); }
    var L = labeler();
    var out = fLine(Lx, y, Rx, y, 'fig-axis');
    out += fLine(px(s.min), y, px(s.q1), y, '') + fLine(px(s.q3), y, px(s.max), y, '');
    out += fLine(px(s.min), y - 18, px(s.min), y + 18, '') + fLine(px(s.max), y - 18, px(s.max), y + 18, '');
    out += '<rect class="fig-s" x="' + fr(px(s.q1)) + '" y="' + (y - 26) + '" width="' + fr(px(s.q3) - px(s.q1)) + '" height="52"/>';
    out += fLine(px(s.med), y - 26, px(s.med), y + 26, 'fig-acc');
    [s.min, s.q1, s.med, s.q3, s.max].forEach(function (v) {
      if (typeof v === 'number') out += L(px(v), y + 46, String(v), 'fig-lbl fig-mut');
    });
    if (s.label) out += L(FIG_W / 2, y - 46, s.label, 'fig-lbl');
    return svgBox(out);
  }

  function figForces(s) {
    var cx = 160, cy = 116, out = '';
    var L = labeler();
    if ((s.body || 'box') === 'point') out += fDot(cx, cy, 7, 'fig-dot');
    else out += '<rect class="fig-s" x="' + (cx - 32) + '" y="' + (cy - 24) + '" width="64" height="48" rx="6"/>';
    var labels = [];
    (s.forces || []).forEach(function (f) {
      var ang = (f.angle || 0) * Math.PI / 180;
      var len = f.length || 64;
      var ex = cx + Math.cos(ang) * len, ey = cy - Math.sin(ang) * len;
      out += fLine(cx, cy, ex, ey, 'fig-acc');
      var bx = ex - Math.cos(ang) * 10, by = ey + Math.sin(ang) * 10;
      out += '<path class="fig-accfill" d="M' + fr(ex) + ' ' + fr(ey) +
        ' L' + fr(bx - Math.sin(ang) * 5) + ' ' + fr(by - Math.cos(ang) * 5) +
        ' L' + fr(bx + Math.sin(ang) * 5) + ' ' + fr(by + Math.cos(ang) * 5) + ' z"/>';
      if (f.label) labels.push([ex + Math.cos(ang) * 18, ey - Math.sin(ang) * 14 + 5, f.label]);
    });
    labels.forEach(function (l) { out += L(l[0], l[1], l[2], 'fig-lbl fig-acc'); });
    if (s.bodyLabel) out += L(cx, cy + 5, s.bodyLabel, 'fig-lbl');
    return svgBox(out);
  }

  var FIGURES = { triangle: figTriangle, circle: figCircle, plane: figPlane, numberline: figNumberline, boxplot: figBoxplot, forces: figForces };

  function figSvg(f) {
    if (!f || !f.svg) return '';
    return '<figure class="figure">' +
      '<button class="fig-btn" type="button" aria-label="كبّر الرسمة">' +
        '<span class="fig-wrap" role="img" aria-label="' + escPlain(f.alt || f.title || '') + '">' + f.svg + '</span>' +
        '<span class="fig-zoom-icon" aria-hidden="true">+</span>' +
      '</button>' +
      (f.title && f.svg.indexOf('>' + f.title + '<') < 0 ? '<figcaption>' + esc(f.title) + '</figcaption>' : '') +
    '</figure>';
  }

  function figuresOf(lesson) {
    return (lesson && lesson.figures) ? lesson.figures : [];
  }

  function firstFigure(lesson) {
    var fs = figuresOf(lesson);
    return fs.length ? figSvg(fs[0]) : '';
  }

  /* الرسومات من التانية وراي، ظاهرة في جسم الدرس من غير ما تحتاج تفتح الشرح الكتابي. */
  function restFigures(lesson) {
    var fs = figuresOf(lesson).slice(1);
    if (!fs.length) return '';
    return '<section class="block"><h2 class="block-title">الرسومات</h2>' + fs.map(function (f) { return figSvg(f); }).join('') + '</section>';
  }

  function explainText(lesson) {
    var paras = lesson.explain || [];
    return paras.map(function (p) { return '<p>' + fmt(p) + '</p>'; }).join('');
  }

  function explainWithFigures(lesson, skipFirst) {
    var fs = figuresOf(lesson).slice(skipFirst ? 1 : 0);
    var byAfter = {};
    fs.forEach(function (f, i) {
      var k = (typeof f.after === 'number') ? f.after : i;
      if (!byAfter[k]) byAfter[k] = [];
      byAfter[k].push(f);
    });
    var paras = lesson.explain || [];
    var html = '';
    paras.forEach(function (p, i) {
      html += '<p>' + fmt(p) + '</p>';
      (byAfter[i] || []).forEach(function (f) { html += figSvg(f); });
    });
    /* أي شكل ملوش مكان محدد يتحط في الآخر */
    fs.forEach(function (f, i) {
      var k = (typeof f.after === 'number') ? f.after : i;
      if (k >= paras.length) html += figSvg(f);
    });
    return html;
  }

  function figureBlock(fig) {
    if (!fig) return '';
    var spec = fig.spec || fig;
    var type = String(fig.type || spec.type || '').toLowerCase();
    var svg = '';
    if (FIGURES[type]) { try { svg = FIGURES[type](spec); } catch (e) { svg = ''; } }
    var cap = fig.caption || spec.caption || '';
    if (!svg && !cap) return '';
    return '<figure class="figure">' + (svg
      ? '<button class="fig-btn" type="button" aria-label="كبّر الرسمة"><span class="fig-wrap">' + svg + '</span>' +
        '<span class="fig-zoom-icon" aria-hidden="true">+</span></button>'
      : '') +
      (cap ? '<figcaption>' + esc(cap) + '</figcaption>' : '') + '</figure>';
  }

  /* في وضع الزوم الرسمة بتتفتح بعرضها الطبيعي أو أكبر، وأصغر نص فيها يبقى 12 بكسل فعلي على الأقل.
     مش بنصغر الرسمة عشان تدخل الشاشة: اللي مش داخل بيتسحب. */
  function figZoomFit(fig) {
    var svg = fig.querySelector('svg');
    if (!svg) return;
    var vb = svg.viewBox && svg.viewBox.baseVal ? svg.viewBox.baseVal.width : 0;
    if (!vb) vb = parseFloat(svg.getAttribute('width')) || 720;
    var min = 999;
    svg.querySelectorAll('text').forEach(function (t) {
      var fs = parseFloat(getComputedStyle(t).fontSize) || parseFloat(t.getAttribute('font-size')) || 16;
      if (fs < min) min = fs;
    });
    if (min === 999) min = 12;
    var k = Math.max(1, 12 / min);
    svg.style.width = (vb * k).toFixed(1) + 'px';
    svg.style.maxWidth = 'none';
    /* لو الرسمة أوسع من الشاشة، تلميح صغير بيظهر ثانيتين ويختفي */
    requestAnimationFrame(function () {
      if (fig.scrollWidth - fig.clientWidth < 8) return;
      var hint = document.createElement('span');
      hint.className = 'fig-hint';
      hint.textContent = 'اسحب لرؤية باقي الرسمة';
      fig.appendChild(hint);
      requestAnimationFrame(function () { hint.classList.add('is-on'); });
      setTimeout(function () {
        hint.classList.remove('is-on');
        setTimeout(function () { if (hint.parentNode) hint.parentNode.removeChild(hint); }, 400);
      }, 2000);
    });
  }

  function figZoomReset(fig) {
    var svg = fig.querySelector('svg');
    if (svg) { svg.style.width = ''; svg.style.maxWidth = ''; }
    var hint = fig.querySelector('.fig-hint');
    if (hint && hint.parentNode) hint.parentNode.removeChild(hint);
  }

  /* الرسمة بتتفتح بحجم كامل بالضغط عليها، وتتقفل بالضغط على الخلفية أو زرار الاغلاق أو Esc. */
  function bindFigZoom() {
    document.addEventListener('click', function (e) {
      var t = e.target;
      var btn = t && t.closest ? t.closest('.fig-btn') : null;
      if (!btn) return;
      var fig = btn.closest('.figure');
      if (!fig) return;
      e.preventDefault();
      var open = fig.classList.toggle('is-zoom');
      if (open) figZoomFit(fig); else figZoomReset(fig);
      document.body.classList.toggle('fig-open', open);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      var f = document.querySelector('.figure.is-zoom');
      if (!f) return;
      f.classList.remove('is-zoom');
      figZoomReset(f);
      document.body.classList.remove('fig-open');
    });
  }

  /* ---------------- الامتحان الشامل ---------------- */

  var EXAM_SIZE = 20;
  var EXAM_KEY = 'sci.exams.v1';

  function examRead() {
    try { return JSON.parse(localStorage.getItem(EXAM_KEY) || '{}') || {}; } catch (e) { return {}; }
  }
  function examSave(key, rec) {
    var o = examRead();
    var cur = o[key];
    if (!cur || rec.best > cur.best) o[key] = rec;
    try { localStorage.setItem(EXAM_KEY, JSON.stringify(o)); } catch (e) {}
  }
  function examBest(key) {
    var r = examRead()[key];
    return r ? r.best : null;
  }

  function examLessons(bid, at) {
    var b = branchById(bid);
    if (!b) return [];
    var all = lessonsOfBranch(bid);
    if (at === null || at === undefined || isNaN(at)) return all;
    var secs = subjectSections(b);
    if (!secs) return all;
    var sec = null;
    secs.forEach(function (s) { if (s.at === at) sec = s; });
    if (!sec) return all;
    var ids = {};
    sec.rows.forEach(function (r) { if (r.item && r.item.lesson) ids[r.item.lesson] = 1; });
    var out = all.filter(function (l) { return ids[l.id]; });
    return out.length ? out : all;
  }

  function examKey(bid, at) { return bid + (at === null || at === undefined || isNaN(at) ? '' : '@' + at); }

  /* بيبني ورقة من بنوك أسئلة الدروس: توزيع عادل على الدروس، وترتيب مختلف لكل نموذج. */
  async function buildExamPaper(lessons, seedNum) {
    var rand = rng(hashStr('exam') + seedNum * 7919);
    var pool = [];
    for (var i = 0; i < lessons.length; i++) {
      var L = null;
      try { L = await getLesson(lessons[i].id); } catch (e) { L = null; }
      if (!L || !L.quiz || !L.quiz.questions) continue;
      L.quiz.questions.forEach(function (q) {
        pool.push({ lid: lessons[i].id, ltitle: lessons[i].title, q: q, k: rand() });
      });
    }
    pool.sort(function (a, b) { return a.k - b.k; });
    var cap = Math.max(1, Math.ceil(EXAM_SIZE / Math.max(1, lessons.length)));
    var count = {};
    var picked = [];
    pool.forEach(function (p) {
      if (picked.length >= EXAM_SIZE) return;
      count[p.lid] = count[p.lid] || 0;
      if (count[p.lid] >= cap) return;
      count[p.lid]++;
      picked.push(p);
    });
    pool.forEach(function (p) {
      if (picked.length >= EXAM_SIZE) return;
      if (picked.indexOf(p) === -1) picked.push(p);
    });
    return picked.map(function (p) {
      var idx = takeSorted(p.q.options.map(function (o, i) { return { item: i, k: rand() }; }));
      return {
        lid: p.lid,
        ltitle: p.ltitle,
        q: p.q.q,
        options: idx.map(function (i) { return p.q.options[i]; }),
        answer: idx.indexOf(p.q.answer),
        why: p.q.why
      };
    });
  }

  async function renderExam(bid, at, seedNum) {
    var lessons = examLessons(bid, at);
    if (!lessons.length) return notFound();
    var seed = (seedNum && seedNum > 0) ? seedNum : 1;
    appEl.innerHTML = '<div class="skeleton"></div><div class="skeleton" style="margin-top:14px;height:160px"></div>';
    var paper = await buildExamPaper(lessons, seed);
    if (!paper.length) {
      appEl.innerHTML = '<div class="empty">مفيش أسئلة كفاية للامتحان ده.</div>';
      return;
    }
    var b = branchById(bid);
    state.exam = { key: examKey(bid, at), bid: bid, at: at, seed: seed, paper: paper, i: 0, answers: [], scope: lessons.length };
    var secObj = null;
    if (!(at === null || at === undefined || isNaN(at))) {
      (subjectSections(b) || []).forEach(function (s) { if (s.at === at) secObj = s; });
    }
    var examTitle = secObj ? ('امتحان القسم: ' + (secObj.name || '')) : 'امتحان شامل';
    var label = secObj ? null : (b.name || 'الامتحان');
    appEl.innerHTML =
      '<nav class="crumbs"><a href="#/grade/' + b.grade + '">' + esc((gradeById(b.grade) || {}).name || 'الصف') + '</a><span>/</span>' +
        '<span>' + esc(examTitle) + '</span></nav>' +
      '<h1 class="page-title">' + esc(examTitle) + (label ? ' · ' + esc(label) : '') + '</h1>' +
      '<p class="page-sub">' + paper.length + ' سؤال من ' + lessons.length + ' درس · النموذج ' + seed + '</p>' +
      '<div class="quiz-top"><div class="bar"><span id="qbar" style="width:0%"></span></div>' +
        '<span class="quiz-count" id="qcount"></span></div>' +
      '<div id="quizBody"></div>';
    paintExamQuestion();
  }

  function paintExamQuestion() {
    var ex = state.exam;
    var item = ex.paper[ex.i];
    var body = document.getElementById('quizBody');
    if (!body) return;
    document.getElementById('qbar').style.width = (ex.i / ex.paper.length * 100) + '%';
    document.getElementById('qcount').textContent = 'سؤال ' + (ex.i + 1) + ' من ' + ex.paper.length;

    var keys = ['أ', 'ب', 'ج', 'د'];
    body.innerHTML =
      '<h2 class="q-text">' + fmt(item.q) + '</h2>' +
      '<p class="q-sub">' + esc(item.ltitle) + '</p>' +
      '<div class="opts" id="opts">' + item.options.map(function (o, i) {
        return '<button class="opt" type="button" data-i="' + i + '">' +
          '<span class="key">' + keys[i] + '</span><span>' + fmtOpt(o) + '</span></button>';
      }).join('') + '</div>' +
      '<div id="feedback"></div>' +
      '<div id="qnext" style="margin-top:16px"></div>';

    var btns = document.querySelectorAll('.opt');
    for (var i = 0; i < btns.length; i++) {
      (function (btn) {
        btn.addEventListener('click', function () { chooseExamOption(parseInt(btn.getAttribute('data-i'), 10)); });
      })(btns[i]);
    }
  }

  function chooseExamOption(i) {
    var ex = state.exam;
    var item = ex.paper[ex.i];
    var correct = i === item.answer;
    ex.answers.push({ correct: correct, chosen: i, item: item });

    var opts = Array.prototype.slice.call(document.querySelectorAll('.opt'));
    opts.forEach(function (btn) {
      var idx = parseInt(btn.getAttribute('data-i'), 10);
      btn.disabled = true;
      if (idx === item.answer) btn.classList.add('is-correct');
      else if (idx === i) btn.classList.add('is-wrong');
      else btn.classList.add('is-muted');
    });
    document.getElementById('feedback').innerHTML =
      '<div class="feedback ' + (correct ? 'good' : 'bad') + '">' +
        '<b>' + (correct ? 'صح ✓' : 'الإجابة الصح: ' + fmtOpt(item.options[item.answer])) + '</b>' +
        (item.why ? fmt(item.why) : '') + '</div>';

    var last = ex.i === ex.paper.length - 1;
    document.getElementById('qnext').innerHTML =
      '<button class="btn btn-primary btn-block" type="button" id="nextBtn">' +
        (last ? 'شوف النتيجة' : 'السؤال اللي بعده') + '</button>';
    document.getElementById('nextBtn').addEventListener('click', function () {
      if (last) return finishExam();
      ex.i++;
      paintExamQuestion();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
    document.getElementById('qbar').style.width = ((ex.i + 1) / ex.paper.length * 100) + '%';
  }

  function finishExam() {
    var ex = state.exam;
    var total = ex.paper.length;
    var score = ex.answers.filter(function (a) { return a.correct; }).length;
    var pct = Math.round(score / total * 100);
    examSave(ex.key, { best: score, total: total, at: Date.now() });

    /* أضعف الدروس: اللي فيه أكتر من غلطة */
    var wrong = {};
    ex.answers.forEach(function (a) {
      if (a.correct) return;
      wrong[a.item.lid] = wrong[a.item.lid] || { title: a.item.ltitle, n: 0 };
      wrong[a.item.lid].n++;
    });
    var weak = Object.keys(wrong).map(function (k) { return wrong[k]; })
      .sort(function (a, b) { return b.n - a.n; }).slice(0, 3);

    appEl.innerHTML =
      '<h1 class="page-title">نتيجة الامتحان</h1>' +
      '<div class="card" style="margin-top:14px;text-align:center">' +
        '<div style="font-size:44px;font-weight:800;color:var(--accent)">' + score + ' من ' + total + '</div>' +
        '<p style="color:var(--muted);margin:6px 0 0">' + pct + '% · النموذج ' + ex.seed + '</p>' +
      '</div>' +
      (weak.length
        ? '<div class="set-block"><h2>راجع الدروس دي</h2>' + weak.map(function (w) {
            return '<p class="set-hint" style="margin:6px 0">' + esc(w.title) + ' · ' + w.n + ' غلط</p>';
          }).join('') + '</div>'
        : '<div class="set-block"><h2>كل الأسئلة صح</h2><p class="set-hint">جرّب نموذج تاني بأسئلة مختلفة.</p></div>') +
      '<div class="set-block"><h2>الأجوبة</h2>' +
        ex.answers.map(function (a, i) {
          return '<div style="margin:0 0 12px"><b>' + (i + 1) + '. ' + fmt(a.item.q) + '</b>' +
            '<p class="set-hint" style="margin:4px 0">' +
            (a.correct ? 'إجابتك صح ✓' : 'إجابتك: ' + fmtOpt(a.item.options[a.chosen]) + ' · الصح: ' + fmtOpt(a.item.options[a.item.answer])) +
            '</p></div>';
        }).join('') +
      '</div>' +
      '<div style="margin-top:16px">' +
        '<a class="btn btn-primary btn-block" href="#/exam/' + ex.bid +
          (ex.at === null || ex.at === undefined || isNaN(ex.at) ? '' : '/' + ex.at) + '?n=' + (ex.seed + 1) + '">نموذج تاني</a>' +
      '</div>' +
      '<div style="margin-top:10px"><a class="btn btn-ghost btn-block" href="#/grade/' + branchById(ex.bid).grade + '">رجوع للصف</a></div>';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function examCardHtml(bid, at, label) {
    var lessons = examLessons(bid, at);
    if (lessons.length < 2) return '';
    var best = examBest(examKey(bid, at));
    return '<a class="exam-card" href="#/exam/' + bid + (at === null || at === undefined ? '' : '/' + at) + '">' +
        '<span class="exam-card-body">' +
          '<span class="exam-card-title">' + esc(label) + '</span>' +
          '<span class="exam-card-sub">' + EXAM_SIZE + ' سؤال من ' + lessons.length + ' درس · 4 نماذج مختلفة</span>' +
        '</span>' +
        '<span class="exam-card-best">' + (best !== null ? 'أعلى نتيجة ' + best : 'ابدأ') + '</span>' +
      '</a>';
  }

  /* ---------------- search ---------------- */

  function snorm(v) {
    return String(v)
      .replace(/[\u064B-\u0652\u0670\u06D6-\u06ED\u0640]/g, '')
      .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
      .replace(/\u0649/g, '\u064A')
      .replace(/\u0629/g, '\u0647')
      .replace(/\u0624/g, '\u0648')
      .replace(/\u0626/g, '\u064A')
      .toLowerCase();
  }

  function stoks(v) {
    var out = [], parts = snorm(v).split(/[^\p{L}\p{N}]+/u);
    for (var i = 0; i < parts.length; i++) if (parts[i].length >= 2) out.push(parts[i]);
    return out;
  }

  function loadSearchIndex() {
    if (state.searchIndex) return Promise.resolve(state.searchIndex);
    if (state.searchPending) return state.searchPending;
    state.searchPending = fetch(contentUrl('lessons/search.json'), { cache: 'force-cache' })
      .then(function (r) { return r.json(); })
      .then(function (d) { state.searchIndex = d; state.searchPending = null; return d; })
      .catch(function () { state.searchPending = null; return null; });
    return state.searchPending;
  }

  function searchLessons(query) {
    var idx = state.searchIndex;
    if (!idx) return null;
    var toks = stoks(query);
    if (!toks.length) return [];
    var hits = [];
    for (var i = 0; i < idx.lessons.length; i++) {
      var L = idx.lessons[i];
      var hay = ' ' + L.w + ' ';
      var score = 0, ok = true;
      for (var j = 0; j < toks.length; j++) {
        var t = toks[j];
        if (hay.indexOf(' ' + t + ' ') >= 0) score += 12;
        else if (hay.indexOf(t) >= 0) score += 5;
        else { ok = false; break; }
      }
      if (!ok) continue;
      for (var k = 0; k < toks.length; k++) {
        if (L.tn.indexOf(toks[k]) >= 0) score += 34;
        if (snorm(L.s).indexOf(toks[k]) >= 0) score += 10;
      }
      hits.push({ L: L, score: score });
    }
    hits.sort(function (a, b) { return b.score - a.score || a.L.t.localeCompare(b.L.t); });
    return hits.slice(0, 40).map(function (h) { return h.L; });
  }

  function searchHitHtml(L) {
    var b = branchById((metaById(L.i) || {}).branch);
    var crumb = b ? ((gradeById(b.grade) || {}).name || '') + ' · ' + b.name : '';
    return '<a class="hit" href="#/lesson/' + L.i + '">' +
      '<b>' + esc(L.t) + '</b>' +
      '<small>' + esc(crumb || L.l) + '</small>' +
    '</a>';
  }

  function renderSearch() {
    appEl.innerHTML =
      '<nav class="crumbs"><a href="#/">الرئيسية</a><span>/</span><span>بحث</span></nav>' +
      '<div class="search-box">' +
        '<input id="q" class="search-input" type="search" placeholder="دوّر على درس أو كلمة من الشرح" autocomplete="off" autocorrect="off" spellcheck="false" enterkeyhint="search" aria-label="بحث في الدروس">' +
      '</div>' +
      '<div id="searchOut" class="search-out"><p class="search-hint">اكتب كلمة من عنوان الدرس أو من الشرح.</p></div>';
    var input = document.getElementById('q');
    var out = document.getElementById('searchOut');
    var timer = null;
    function run() {
      var q = input.value.trim();
      if (!q) { out.innerHTML = '<p class="search-hint">اكتب كلمة من عنوان الدرس أو من الشرح.</p>'; return; }
      var res = searchLessons(q);
      if (res === null) {
        out.innerHTML = '<p class="search-hint">بيدوّر…</p>';
        loadSearchIndex().then(function (d) {
          if (!d) { out.innerHTML = '<p class="search-hint">البحث مش راضي يحمّل. جرّب تاني.</p>'; return; }
          run();
        });
        return;
      }
      if (!res.length) { out.innerHTML = '<p class="search-hint">مفيش درس فيه «' + esc(q) + '».</p>'; return; }
      out.innerHTML = '<p class="search-count">' + res.length + ' نتيجة</p>' + res.map(searchHitHtml).join('');
    }
    input.addEventListener('input', function () {
      if (timer) clearTimeout(timer);
      timer = setTimeout(run, 120);
    });
    input.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
    var pre = '';
    var hh = (location.hash || '');
    var qi = hh.indexOf('?');
    if (qi !== -1) {
      var mm = /(?:^|&)q=([^&]*)/.exec(hh.slice(qi + 1));
      if (mm) { try { pre = decodeURIComponent(mm[1]); } catch (e) { pre = mm[1]; } }
    }
    if (pre) { input.value = pre; run(); }
    input.focus();
    loadSearchIndex();
  }

  /* ---------------- router ---------------- */

  function parseRoute() {
    var raw = (location.hash || '#/').replace(/^#/, '');
    var qn = null;
    var qi = raw.indexOf('?');
    if (qi !== -1) {
      var qs = raw.slice(qi + 1);
      raw = raw.slice(0, qi);
      var mm = /(?:^|&)n=(\d+)/.exec(qs);
      if (mm) qn = parseInt(mm[1], 10);
    }
    var parts = raw.split('/').filter(Boolean);
    if (!parts.length) return { name: 'home' };
    if (parts[0] === 'branch' && parts[1]) return { name: 'branch', id: parts[1] };
    if (parts[0] === 'subject' && parts[1] && parts[2] !== undefined) return { name: 'subject', id: parts[1], at: parseInt(parts[2], 10) };
    if (parts[0] === 'lesson' && parts[1]) return { name: 'lesson', id: parts[1] };
    if (parts[0] === 'quiz' && parts[1]) return { name: 'quiz', id: parts[1], n: qn };
    if (parts[0] === 'settings') return { name: 'settings' };
    if (parts[0] === 'downloads') return { name: 'downloads' };
    if (parts[0] === 'exam' && parts[1]) return { name: 'exam', id: parts[1], at: (parts[2] !== undefined ? parseInt(parts[2], 10) : null), n: qn };
    if (parts[0] === 'search') return { name: 'search' };
    if (parts[0] === 'grades') return { name: 'grades' };
    if (parts[0] === 'stage' && parts[1]) return { name: 'stage', id: parts[1] };
    if (parts[0] === 'grade' && parts[1]) return { name: 'grade', id: parts[1] };
    if (parts[0] === 'year' && parts[1]) return { name: 'year', id: parts[1] };
    return { name: 'notfound' };
  }

  function render() {
    stopAudio();
    state.dl = null;
    state.exam = null;
    var r = parseRoute();
    if (r.name === 'home') return renderHome();
    if (r.name === 'branch') return renderBranch(r.id);
    if (r.name === 'subject') return renderSubject(r.id, r.at);
    if (r.name === 'lesson') return renderLesson(r.id);
    if (r.name === 'quiz') return renderQuiz(r.id, r.n);
    if (r.name === 'settings') return renderSettings();
    if (r.name === 'downloads') return renderDownloads();
    if (r.name === 'exam') return renderExam(r.id, r.at, r.n);
    if (r.name === 'search') return renderSearch();
    if (r.name === 'grades') return renderGradeList();
    if (r.name === 'stage') return renderStageGrades(r.id);
    if (r.name === 'grade') return renderGrade(r.id);
    if (r.name === 'year') return renderYearTracks(r.id);
    return notFound();
  }

  /* ---------------- service worker ---------------- */

  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
    var hadController = !!navigator.serviceWorker.controller;
    var reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadController || reloaded) return;
      reloaded = true;
      location.reload();
    });
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('sw.js').catch(function () {});
    });
  }

  /* ---------------- boot ---------------- */

  async function boot() {
    applyTheme();
    applySize();
    bindTheme();
    registerSW();
    bindFigZoom();
    try {
      var res = await fetch(contentUrl('lessons/manifest.json'), { cache: 'no-cache' });
      state.manifest = await res.json();
    } catch (e) {
      appEl.innerHTML = '<div class="empty">مش قادر أحمّل محتوى الدروس. جرّب تحديث الصفحة.</div>';
      return;
    }
    window.addEventListener('hashchange', render);
    render();
    setTimeout(refreshDownloads, 2500);
  }

  boot();
})();
