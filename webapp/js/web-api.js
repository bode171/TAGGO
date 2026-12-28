// TAGGO Web – Browser-Ersatz für die Windows-Brücke (window.rp).
// Die Oberfläche (src/) ist dieselbe wie im Windows-Programm; hier wird nur ersetzt,
// was dort der Hauptprozess macht: Speichern, Videos öffnen, Export.
(function () {
  'use strict';
  var WEB_VERSION = '1.13.1 · Stand 28.12., 21:00';
  var WEB_BUILD = 'my7pbrlx';

  // ---------------------------------------------------------------- Speicher (IndexedDB)
  var dbp = null, mem = { kv: {}, videos: {} }, noDb = false;
  function db() {
    if (!dbp) dbp = new Promise(function (res, rej) {
      try {
        var r = indexedDB.open('taggo-web', 1);
        r.onupgradeneeded = function () { r.result.createObjectStore('kv'); r.result.createObjectStore('videos'); };
        r.onsuccess = function () { res(r.result); };
        r.onerror = function () { rej(r.error); };
      } catch (e) { rej(e); }
    }).catch(function (e) { noDb = true; console.warn('IndexedDB nicht verfügbar', e); return null; });
    return dbp;
  }
  function op(store, mode, fn) {
    return db().then(function (d) {
      if (!d) return fn(null, mem[store]);
      return new Promise(function (res, rej) {
        var tx = d.transaction(store, mode), rq = fn(tx.objectStore(store));
        tx.oncomplete = function () { res(rq && rq.result); };
        tx.onerror = tx.onabort = function () { rej(tx.error || new Error('Speicherfehler')); };
      });
    });
  }
  function kvGet(k) { return op('kv', 'readonly', function (s, m) { return s ? s.get(k) : { result: m[k] }; }); }
  function kvSet(k, v) { return op('kv', 'readwrite', function (s, m) { if (!s) { m[k] = v; return null; } return s.put(v, k); }); }
  function kvDel(k) { return op('kv', 'readwrite', function (s, m) { if (!s) { delete m[k]; return null; } return s.delete(k); }); }
  function kvRange(prefix) {
    return op('kv', 'readonly', function (s, m) {
      if (!s) return { result: Object.keys(m).filter(function (k) { return k.indexOf(prefix) === 0; }).map(function (k) { return m[k]; }) };
      return s.getAll(IDBKeyRange.bound(prefix, prefix + '￿'));
    });
  }
  var clone = function (o) { return JSON.parse(JSON.stringify(o)); };

  // ---------------------------------------------------------------- Videos
  var pending = {}, urls = {}, names = {};
  function uidv() { return 'web:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
  function isWeb(p) { return typeof p === 'string' && p.indexOf('web:') === 0; }
  function putVideo(file) {
    var key = uidv();
    names[key] = file.name;
    var rec = { name: file.name, type: file.type || mimeOf(file.name), size: file.size, blob: file };
    pending[key] = op('videos', 'readwrite', function (s, m) { if (!s) { m[key] = rec; return null; } return s.put(rec, key); })
      .then(function () { delete pending[key]; return true; }, function (e) {
        // Speicher voll o. ä.: Video bleibt für diese Sitzung im Arbeitsspeicher nutzbar
        mem.videos[key] = rec; delete pending[key];
        toastMsg('Video konnte nicht dauerhaft gespeichert werden (Speicher voll?). Es ist nur bis zum Schließen verfügbar.');
        console.warn(e); return true;
      });
    mem.videos[key] = rec; // sofort nutzbar
    return key;
  }
  function getVideo(key) {
    if (mem.videos[key]) return Promise.resolve(mem.videos[key]);
    return op('videos', 'readonly', function (s, m) { return s ? s.get(key) : { result: m[key] }; }).then(function (r) { if (r) names[key] = r.name; return r || null; });
  }
  function mimeOf(n) {
    var e = String(n).split('.').pop().toLowerCase();
    return { mp4: 'video/mp4', m4v: 'video/x-m4v', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska' }[e] || 'video/mp4';
  }
  function urlFor(key) {
    if (urls[key]) return Promise.resolve(urls[key]);
    return getVideo(key).then(function (r) {
      if (!r) return '';
      var b = r.blob;
      if (b && !b.type) b = new Blob([b], { type: r.type || mimeOf(r.name) });
      urls[key] = URL.createObjectURL(b);
      return urls[key];
    });
  }
  function pickFiles(accept, multi) {
    return new Promise(function (res) {
      var i = document.createElement('input');
      i.type = 'file'; i.accept = accept; i.multiple = !!multi;
      i.style.cssText = 'position:fixed;left:-1000px;top:0;width:1px;height:1px;opacity:0';
      document.body.appendChild(i);
      var done = false;
      function fin(list) { if (done) return; done = true; res(list); setTimeout(function () { i.remove(); }, 0); }
      i.addEventListener('change', function () { fin(Array.prototype.slice.call(i.files || [])); });
      i.addEventListener('cancel', function () { fin([]); });
      i.click();
    });
  }
  function probe(key) {
    return urlFor(key).then(function (u) {
      return new Promise(function (res) {
        if (!u) { res({ duration: 0, fps: 30, width: 0, height: 0, hasAudio: false, codec: '', error: 'fehlt' }); return; }
        var v = document.createElement('video'); v.preload = 'metadata'; v.muted = true; v.playsInline = true;
        var t = setTimeout(function () { fin({ duration: 0, fps: 30, width: 0, height: 0, hasAudio: true, codec: '', error: 'Zeitüberschreitung' }); }, 15000);
        function fin(r) { clearTimeout(t); v.removeAttribute('src'); try { v.load(); } catch (e) {} res(r); }
        v.onloadedmetadata = function () { fin({ duration: isFinite(v.duration) ? v.duration : 0, fps: 30, width: v.videoWidth, height: v.videoHeight, hasAudio: true, codec: '' }); };
        v.onerror = function () { fin({ duration: 0, fps: 30, width: 0, height: 0, hasAudio: false, codec: '', error: 'Format wird nicht unterstützt' }); };
        v.src = u;
      });
    });
  }

  // ---------------------------------------------------------------- Dateien an den Nutzer geben
  var DL = null;
  (function getDL(n) {
    try { if (window.claude && window.claude.use) { window.claude.use('downloads').then(function (d) { DL = d; }, function () {}); return; } } catch (e) {}
    if (n < 40) setTimeout(function () { getDL(n + 1); }, 250);
  })(0);
  function safeName(n) { return String(n || 'TAGGO').replace(/[\\/:*?"<>|]+/g, '_').trim().slice(0, 120) || 'TAGGO'; }
  function offerFile(name, blob) {
    function anchor() {
      var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
      return name;
    }
    function fallback() {
      var f = null; try { f = new File([blob], name, { type: blob.type }); } catch (e) {}
      if (f && navigator.canShare && navigator.canShare({ files: [f] })) {
        return navigator.share({ files: [f] }).then(function () { return name; }, function (err) { return err && err.name === 'AbortError' ? null : anchor(); });
      }
      return Promise.resolve(anchor());
    }
    if (!DL) return fallback();
    return DL.save({ filename: name, data: blob }).then(function () { return name; }, function (err) {
      var c = err && err.code;
      if (c === 'declined') return null;
      if (c === 'rate_limited') { toastMsg('Bitte kurz warten und nochmal versuchen.'); return null; }
      if (c === 'host_unavailable') { toastMsg('Speichern geht in dieser App nicht – TAGGO bitte im Browser (Safari/Chrome) öffnen.'); return null; }
      return fallback();
    });
  }
  function dataUrlToBlob(u) {
    var p = String(u).split(','), mime = (p[0].match(/:(.*?);/) || [])[1] || 'application/octet-stream';
    var bin = atob(p[1] || ''), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime });
  }

  // ---------------------------------------------------------------- kleine Dialoge
  function toastMsg(t) { if (window.__taggoToast) window.__taggoToast(t); else console.log(t); }
  function dialog(title, text, buttons) {
    return new Promise(function (res) {
      var back = document.createElement('div'); back.className = 'web-dlg';
      var box = document.createElement('div'); box.className = 'web-dlg-box';
      var h = document.createElement('h2'); h.textContent = title; box.appendChild(h);
      if (text) { var p = document.createElement('p'); p.className = 'muted'; p.textContent = text; box.appendChild(p); }
      var row = document.createElement('div'); row.className = 'actions';
      buttons.forEach(function (b, i) {
        var x = document.createElement('button'); x.className = 'btn' + (i === 0 ? ' primary' : ''); x.textContent = b;
        x.addEventListener('click', function () { back.remove(); res({ index: i, event: true }); });
        row.appendChild(x);
      });
      box.appendChild(row); back.appendChild(box); document.body.appendChild(back);
    });
  }

  // ---------------------------------------------------------------- Lizenz
  // Gleiche Keys wie im Programm, gebunden an eine Geräte-ID, die im Browser gespeichert ist (web/lizenz-web.js).
  var LIC = window.TaggoLizenz ? window.TaggoLizenz.createLicense({
    get: function () { return kvGet('lizenz'); },
    set: function (o) { return kvSet('lizenz', clone(o)); }
  }) : {
    status: function () { return Promise.resolve({ ok: false, reason: 'Die Lizenzprüfung konnte nicht geladen werden. Bitte die Seite neu laden.', device: '–' }); },
    activate: function () { return this.status(); }
  };
  var licOpen = null;
  function fmtD(iso) { if (!iso) return 'unbegrenzt'; var p = String(iso).split('-'); return p[2] + '.' + p[1] + '.' + p[0]; }
  function isIOS() { return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1); }
  function standalone() { return navigator.standalone === true || (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches); }
  function copyText(t) {
    if (navigator.clipboard && navigator.clipboard.writeText) return navigator.clipboard.writeText(t).then(function () { return true; }, function () { return false; });
    try { var a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); var ok = document.execCommand('copy'); a.remove(); return Promise.resolve(ok); } catch (e) { return Promise.resolve(false); }
  }

  // Seite zum Eingeben des Keys. change = über ⚙ geöffnet (mit „Zurück“). Fertig, wenn freigeschaltet.
  function licenseScreen(change) {
    if (licOpen) return licOpen;
    return LIC.status().then(function (st) {
      if (st.ok && !change) return st;
      licOpen = new Promise(function (resolve) {
        var ov = document.createElement('div'); ov.className = 'lic-overlay';
        var box = document.createElement('div'); box.className = 'lic-box'; ov.appendChild(box);
        function add(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; box.appendChild(e); return e; }
        var brand = add('div', 'brand lic-brand'); var img = document.createElement('img'); img.src = 'icon.png'; img.className = 'logo'; img.alt = '';
        brand.appendChild(img); var bn = document.createElement('span'); bn.textContent = 'TAGGO'; brand.appendChild(bn);
        add('h2', '', change && st.ok ? 'Lizenz' : 'Lizenz eingeben');
        if (change && st.ok) add('div', 'lic-current', 'Lizenziert für: ' + (st.name || '–') + ' · gültig bis ' + fmtD(st.expires));
        var msg = add('div', 'lic-msg');
        function say(t, kind) { msg.textContent = t || ''; msg.className = 'lic-msg' + (kind ? ' ' + kind : ''); }
        if (change && st.ok) say('Hier können Sie einen neuen Key eingeben, z. B. zur Verlängerung.');
        else if (!st.none) say(st.reason, 'bad');
        else say('Willkommen! Bitte geben Sie Ihren Lizenz-Key ein, um TAGGO zu nutzen.');
        if (isIOS() && !standalone()) {
          add('div', 'lic-warn', 'Wichtig auf iPad/iPhone: Zuerst TAGGO zum Home-Bildschirm hinzufügen (Teilen-Symbol → „Zum Home-Bildschirm“) und TAGGO dann über das neue Symbol öffnen. Erst dort die Geräte-ID schicken – Safari und das Symbol haben verschiedene Geräte-IDs.');
        }
        var dev = add('div', 'lic-device');
        var dl = document.createElement('div'); dev.appendChild(dl);
        var dt = document.createElement('div'); dt.className = 'muted small'; dt.textContent = 'Geräte-ID dieses Geräts'; dl.appendChild(dt);
        var dc = document.createElement('div'); dc.className = 'lic-device-code'; dc.textContent = st.device || '–'; dl.appendChild(dc);
        var dbtn = document.createElement('div'); dbtn.className = 'lic-dev-btns'; dev.appendChild(dbtn);
        var cp = document.createElement('button'); cp.className = 'btn'; cp.textContent = 'Kopieren'; dbtn.appendChild(cp);
        cp.addEventListener('click', function () { copyText(st.device).then(function (ok) { cp.textContent = ok ? 'Kopiert ✓' : 'Bitte abschreiben'; setTimeout(function () { cp.textContent = 'Kopieren'; }, 1800); }); });
        if (navigator.share) {
          var sh = document.createElement('button'); sh.className = 'btn'; sh.textContent = 'Senden …'; dbtn.appendChild(sh);
          sh.addEventListener('click', function () { navigator.share({ title: 'TAGGO Geräte-ID', text: 'Meine TAGGO-Geräte-ID (Web-App): ' + st.device }).catch(function () {}); });
        }
        add('p', 'muted small lic-hint', 'Jeder Key gilt nur für ein Gerät. Schicken Sie diese Geräte-ID an den Hersteller – Sie bekommen dann einen Key genau für dieses Gerät. Hinweis: Werden die Website-Daten im Browser gelöscht, ändert sich die Geräte-ID.');
        var lab = add('label', 'muted small', 'Lizenz-Key'); lab.htmlFor = 'webLicKey';
        var ta = add('textarea'); ta.id = 'webLicKey'; ta.rows = 4; ta.spellcheck = false; ta.placeholder = 'z. B. 2K8QM-T4XRA-…';
        ta.setAttribute('autocapitalize', 'characters'); ta.setAttribute('autocorrect', 'off'); ta.setAttribute('autocomplete', 'off');
        var row = add('div', 'actions');
        function close(r) { ov.remove(); licOpen = null; resolve(r); }
        if (change) { var back = document.createElement('button'); back.className = 'btn'; back.textContent = 'Zurück'; row.appendChild(back); back.addEventListener('click', function () { close(st); }); }
        var go = document.createElement('button'); go.className = 'btn primary'; go.textContent = 'Freischalten'; row.appendChild(go);
        add('p', 'muted small', 'Den Key erhalten Sie vom Hersteller. Einfach komplett kopieren und oben einfügen.');
        function activate() {
          var key = ta.value.trim();
          if (!key) { say('Bitte zuerst den Key einfügen.', 'bad'); return; }
          go.disabled = true; say('Key wird geprüft …');
          LIC.activate(key).then(function (r) {
            if (r.ok) { say('Freigeschaltet für ' + (r.name || '–') + ' · gültig bis ' + fmtD(r.expires) + '.', 'good'); setTimeout(function () { close(r); }, 1200); }
            else { say(r.reason, 'bad'); go.disabled = false; }
          }, function (e) { say(String(e && e.message || e), 'bad'); go.disabled = false; });
        }
        go.addEventListener('click', activate);
        ta.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); activate(); } });
        document.body.appendChild(ov);
      });
      return licOpen;
    });
  }

  // ---------------------------------------------------------------- Fortschritt
  var progressFns = [];
  function progress(p) { progressFns.forEach(function (f) { try { f(p); } catch (e) {} }); }

  // ---------------------------------------------------------------- Video-Export im Browser
  var OUT_W = 1920, OUT_H = 1080, XW = 1280, XH = 720;
  var xv = null, actx = null, adest = null;
  function exportVideoEl() {
    if (xv) return xv;
    xv = document.createElement('video');
    xv.playsInline = true; xv.setAttribute('playsinline', ''); xv.preload = 'auto'; xv.crossOrigin = 'anonymous';
    xv.style.cssText = 'position:fixed;right:0;bottom:0;width:160px;height:90px;opacity:0.01;pointer-events:none;z-index:-1';
    document.body.appendChild(xv);
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) { actx = new AC(); var src = actx.createMediaElementSource(xv); adest = actx.createMediaStreamDestination(); src.connect(adest); }
    } catch (e) { actx = null; adest = null; }
    return xv;
  }
  function pickMime() {
    if (!window.MediaRecorder) return null;
    var c = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    for (var i = 0; i < c.length; i++) { try { if (MediaRecorder.isTypeSupported(c[i])) return c[i]; } catch (e) {} }
    return '';
  }
  function loadImg(src) {
    return new Promise(function (res) { if (!src) { res(null); return; } var i = new Image(); i.onload = function () { res(i); }; i.onerror = function () { res(null); }; i.src = src; });
  }
  function seek(v, t) {
    return new Promise(function (res) {
      if (Math.abs(v.currentTime - t) < 0.02 && v.readyState >= 2) { res(); return; }
      var to = setTimeout(done, 5000);
      function done() { clearTimeout(to); v.removeEventListener('seeked', done); res(); }
      v.addEventListener('seeked', done); v.currentTime = t;
    });
  }
  function setSrc(v, url) {
    return new Promise(function (res) {
      if (v.getAttribute('src') === url && v.readyState >= 1) { res(true); return; }
      var to = setTimeout(function () { fin(false); }, 15000);
      function fin(ok) { clearTimeout(to); v.removeEventListener('loadeddata', ok1); v.removeEventListener('error', bad); res(ok); }
      function ok1() { fin(true); } function bad() { fin(false); }
      v.addEventListener('loadeddata', ok1); v.addEventListener('error', bad);
      v.src = url; v.load();
    });
  }
  function planClip(c) {
    var steps = [], cursor = c.start;
    var dr = (c.drawings || []).filter(function (d) { return d.t >= c.start && d.t < c.end; }).sort(function (a, b) { return a.t - b.t; });
    dr.forEach(function (d) {
      if (d.t - cursor > 0.04) steps.push({ kind: 'video', start: cursor, end: d.t, overlay: c.titlePng });
      steps.push({ kind: 'freeze', t: d.t, hold: Math.max(0.5, c.hold || 3), overlay: d.png || c.titlePng });
      cursor = d.t;
    });
    if (c.end - cursor > 0.04 || !steps.length) steps.push({ kind: 'video', start: cursor, end: Math.max(c.end, cursor + 0.1), overlay: c.titlePng });
    steps = skipCuts(steps, c.skip);
    steps.forEach(function (s) { s.dur = s.kind === 'video' ? s.end - s.start : s.hold; });
    return steps;
  }
  // Weggeschnittene Bereiche (Werbung, Wiederholungen …) im Clip überspringen
  function skipCuts(steps, cuts) {
    if (!cuts || !cuts.length) return steps;
    var inCut = function (t) { return cuts.some(function (k) { return t >= k.s && t < k.e; }); };
    var out = [];
    steps.forEach(function (s) {
      if (s.kind !== 'video') { if (!inCut(s.t)) out.push(s); return; }
      var t = s.start;
      cuts.slice().sort(function (a, b) { return a.s - b.s; }).forEach(function (k) {
        if (k.e <= t || k.s >= s.end) return;
        if (k.s - t > 0.04) out.push({ kind: 'video', start: t, end: k.s, overlay: s.overlay });
        t = Math.max(t, k.e);
      });
      if (s.end - t > 0.04) out.push({ kind: 'video', start: t, end: s.end, overlay: s.overlay });
    });
    return out.length ? out : steps;
  }
  function makeRecorder(canvas, mime) {
    var stream = canvas.captureStream(30);
    if (adest) adest.stream.getAudioTracks().forEach(function (t) { stream.addTrack(t); });
    var opts = { videoBitsPerSecond: 8000000 }; if (mime) opts.mimeType = mime;
    var mr; try { mr = new MediaRecorder(stream, opts); } catch (e) { mr = new MediaRecorder(stream); }
    var chunks = [];
    mr.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data); };
    return {
      mr: mr,
      start: function () { mr.start(500); },
      pause: function () { if (mr.state === 'recording') try { mr.pause(); } catch (e) {} },
      resume: function () { if (mr.state === 'paused') try { mr.resume(); } catch (e) {} },
      stop: function () { return new Promise(function (res) { mr.onstop = function () { res(new Blob(chunks, { type: (mr.mimeType || mime || 'video/webm').split(';')[0] })); }; if (mr.state !== 'inactive') mr.stop(); else res(new Blob(chunks)); }); }
    };
  }
  async function renderClips(clips, mode, cancel, onProg) {
    var v = exportVideoEl();
    var cv = document.createElement('canvas'); cv.width = XW; cv.height = XH;
    var g = cv.getContext('2d');
    var mime = pickMime();
    if (mime === null || !cv.captureStream) throw new Error('Dieser Browser kann keine Videos erstellen.');
    var plans = clips.map(planClip);
    var total = plans.reduce(function (s, p) { return s + p.reduce(function (a, st) { return a + st.dur; }, 0); }, 0) || 1, doneDur = 0;
    function frame(img, clip) {
      g.fillStyle = '#000'; g.fillRect(0, 0, XW, XH);
      var w = v.videoWidth || 16, h = v.videoHeight || 9, k = Math.min(XW / w, XH / h);
      var rect = { x: (XW - w * k) / 2, y: (XH - h * k) / 2, w: w * k, h: h * k };
      try { g.drawImage(v, rect.x, rect.y, rect.w, rect.h); } catch (e) {}
      // Laufwege (Follow) im laufenden Video
      if (clip && clip.drawTracks) { try { clip.drawTracks(g, v.currentTime, rect); } catch (e) {} }
      if (img) g.drawImage(img, 0, 0, XW, XH);
    }
    var outs = [], rec = null;
    for (var i = 0; i < clips.length; i++) {
      if (cancel.on) break;
      var c = clips[i], url = await urlFor(c.path);
      if (!url || !(await setSrc(v, url))) throw new Error('Video für Clip ' + (i + 1) + ' lässt sich nicht laden.');
      if (!rec) { await seek(v, c.start); frame(null); rec = makeRecorder(cv, mime); rec.start(); rec.pause(); }
      var steps = plans[i];
      for (var k = 0; k < steps.length; k++) {
        if (cancel.on) break;
        var s = steps[k], img = await loadImg(s.overlay);
        if (s.kind === 'video') {
          await seek(v, s.start); frame(img, c); rec.resume();
          try { await v.play(); } catch (e) { v.muted = true; await v.play(); }
          await new Promise(function (res) {
            (function loop() {
              if (cancel.on || v.ended || v.currentTime >= s.end - 0.02) { res(); return; }
              if (v.paused) v.play().catch(function () {}); // falls etwas die Wiedergabe angehalten hat
              frame(img, c); onProg((doneDur + Math.max(0, v.currentTime - s.start)) / total, i);
              requestAnimationFrame(loop);
            })();
          });
          v.pause(); rec.pause();
        } else {
          await seek(v, s.t); frame(img); rec.resume();
          var t0 = performance.now();
          await new Promise(function (res) {
            (function loop() {
              var el = (performance.now() - t0) / 1000;
              if (cancel.on || el >= s.hold) { res(); return; }
              frame(img); onProg((doneDur + el) / total, i);
              requestAnimationFrame(loop);
            })();
          });
          rec.pause();
        }
        doneDur += s.dur;
      }
      if (mode === 'folder') { outs.push(await rec.stop()); rec = null; }
    }
    if (rec) outs.push(await rec.stop());
    return { blobs: outs, ext: (mime || '').indexOf('mp4') > -1 ? 'mp4' : 'webm' };
  }
  // ZIP ohne Kompression (Videos sind schon komprimiert)
  var CRC = (function () { var t = new Uint32Array(256); for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  function crc32(u8) { var c = 0xFFFFFFFF; for (var i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  async function makeZip(files) {
    var parts = [], central = [], offset = 0, enc = new TextEncoder();
    for (var i = 0; i < files.length; i++) {
      var data = new Uint8Array(await files[i].blob.arrayBuffer()), name = enc.encode(files[i].name), crc = crc32(data);
      var h = new DataView(new ArrayBuffer(30));
      h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
      h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
      parts.push(h.buffer, name, data);
      var cd = new DataView(new ArrayBuffer(46));
      cd.setUint32(0, 0x02014b50, true); cd.setUint16(4, 20, true); cd.setUint16(6, 20, true); cd.setUint16(8, 0x0800, true);
      cd.setUint32(16, crc, true); cd.setUint32(20, data.length, true); cd.setUint32(24, data.length, true); cd.setUint16(28, name.length, true); cd.setUint32(42, offset, true);
      central.push(cd.buffer, name);
      offset += 30 + name.length + data.length;
    }
    var cdSize = central.reduce(function (s, b) { return s + (b.byteLength || b.length); }, 0);
    var end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
    return new Blob(parts.concat(central, [end.buffer]), { type: 'application/zip' });
  }
  async function exportClips(o) {
    var clips = o.clips || [];
    if (!clips.length) return null;
    var v = exportVideoEl();
    var firstUrl = await urlFor(clips[0].path);
    await setSrc(v, firstUrl);
    var mins = Math.max(1, Math.round(clips.reduce(function (s, c) { return s + (c.end - c.start) + (c.drawings || []).length * (c.hold || 3); }, 0) / 60));
    var go = await dialog('Video-Export starten',
      'Das Video wird in Echtzeit aufgenommen (ca. ' + mins + ' Min.). Bitte TAGGO solange geöffnet und im Vordergrund lassen und das Gerät nicht sperren.',
      ['Export starten', 'Abbrechen']);
    if (go.index !== 0) return null;
    // im Antippen starten (wichtig für iPad: Ton und Wiedergabe sind sonst gesperrt)
    // (das kurze Anspielen darf die eigentliche Aufnahme später nicht wieder anhalten)
    var started = false, prime = null;
    try { if (actx && actx.state === 'suspended') actx.resume(); var pp = v.play(); if (pp && pp.then) prime = pp.then(function () { if (!started) v.pause(); }, function () {}); } catch (e) {}
    if (prime) await Promise.race([prime, new Promise(function (r) { setTimeout(r, 1500); })]);
    started = true;
    var cancel = { on: false };
    var stopBtn = document.createElement('button'); stopBtn.className = 'btn web-cancel'; stopBtn.textContent = 'Export abbrechen';
    stopBtn.addEventListener('click', function () { cancel.on = true; });
    var pbox = document.getElementById('progress'); if (pbox) pbox.appendChild(stopBtn);
    try {
      var r = await renderClips(clips, o.mode, cancel, function (val, i) { progress({ kind: 'export', label: 'Clip ' + (i + 1) + ' von ' + clips.length + ' wird aufgenommen …', value: Math.min(0.99, val) }); });
      progress({ kind: 'export', done: true });
      if (cancel.on) { toastMsg('Export abgebrochen.'); return null; }
      var base = safeName(o.defaultName || 'Playlist');
      if (o.mode === 'folder' && r.blobs.length > 1) {
        progress({ kind: 'export', label: 'ZIP-Datei wird gepackt …', value: 0.99 });
        var files = r.blobs.map(function (b, i) { return { name: String(i + 1).padStart(3, '0') + '_' + safeName(clips[i].label || 'Clip') + '.' + r.ext, blob: b }; });
        var zip = await makeZip(files);
        progress({ kind: 'export', done: true });
        return await offerFile(base.replace(/ Playlist$/, '') + ' Clips.zip', zip);
      }
      var nm = o.mode === 'folder' ? safeName(clips[0].label || 'Clip') : base;
      return await offerFile(nm + '.' + r.ext, r.blobs[0]);
    } finally {
      progress({ kind: 'export', done: true });
      stopBtn.remove();
      try { v.pause(); } catch (e) {}
    }
  }

  // ---------------------------------------------------------------- Brücke
  window.rp = {
    web: true,
    listProjects: function () {
      return kvRange('p:').then(function (all) {
        return (all || []).filter(function (p) { return p && p.id; }).map(function (p) { return { id: p.id, name: p.name, updated: p.updated || 0, events: (p.events || []).length }; })
          .sort(function (a, b) { return b.updated - a.updated; });
      });
    },
    loadProject: function (id) { return kvGet('p:' + id).then(function (p) { return p || null; }); },
    saveProject: function (p) { return kvSet('p:' + p.id, clone(p)).then(function () { return true; }); },
    deleteProject: function (id) { return kvDel('p:' + id).then(function () { return true; }); },
    loadPanels: function () { return kvGet('panels').then(function (p) { return p || null; }); },
    savePanels: function (p) { return kvSet('panels', clone(p)).then(function () { return true; }); },
    loadSettings: function () { return kvGet('settings').then(function (s) { return s || {}; }); },
    saveSettings: function (s) { return kvSet('settings', clone(s)).then(function () { return true; }); },
    exportJson: function (o) {
      var blob = new Blob([JSON.stringify(o.data, null, 2)], { type: 'application/json' });
      return offerFile(safeName(o.defaultName) + '.' + (o.ext === 'rpanel' ? 'panel' : 'taggo') + '.json', blob);
    },
    importJson: function (o) {
      return pickFiles('.json,.reifen,.rpanel,application/json', false).then(function (fs) {
        if (!fs.length) return null;
        return fs[0].text().then(function (t) { try { return JSON.parse(t); } catch (e) { toastMsg('Datei nicht lesbar.'); return null; } });
      });
    },
    openVideos: function (o) {
      return pickFiles('video/*,.mp4,.mov,.m4v,.webm', o && o.multi).then(function (fs) {
        if (fs.length) progress({ kind: 'import', label: fs.length > 1 ? fs.length + ' Videos werden übernommen …' : 'Video wird übernommen …', value: 0.5 });
        var keys = fs.map(putVideo);
        return Promise.all(keys.map(function (k) { return pending[k]; })).then(function () { progress({ kind: 'import', done: true }); return keys; });
      });
    },
    probe: probe,
    convert: function () { return Promise.reject(new Error('Umwandeln ist in der Web-App nicht möglich.')); },
    fileUrl: urlFor,
    exists: function (p) {
      if (!isWeb(p)) return Promise.resolve(false);
      if (pending[p] || mem.videos[p]) return Promise.resolve(true);
      return getVideo(p).then(function (r) { return !!r; }, function () { return false; });
    },
    basename: function (p) {
      if (names[p]) return Promise.resolve(names[p]);
      if (isWeb(p)) return getVideo(p).then(function (r) { return r ? r.name : 'Video'; });
      return Promise.resolve(String(p).split(/[\\/]/).pop());
    },
    reveal: function () { return Promise.resolve(true); },
    exportClips: exportClips,
    saveText: function (o) { return offerFile(safeName(o.defaultName) + '.' + o.ext, new Blob([(o.bom ? '﻿' : '') + o.content], { type: o.ext === 'csv' ? 'text/csv' : 'text/plain' })); },
    savePng: function (o) { return offerFile(safeName(o.defaultName) + '.png', dataUrlToBlob(o.dataUrl)); },
    savePdf: function (o) { return offerFile(safeName(o.defaultName) + '.html', new Blob([o.html], { type: 'text/html' })); },
    info: function () { return Promise.resolve({ version: WEB_VERSION, ffmpeg: true, dataDir: 'Browser-Speicher dieses Geräts', web: true }); },
    // neue Fassung online? (version.json entsteht beim Bauen der Web-App)
    update: function () {
      return fetch('version.json?t=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; })
        .then(function (j) { return j && j.build && j.build !== WEB_BUILD ? { version: String(j.version), build: String(j.build) } : null; })
        .catch(function () { return null; });
    },
    updateGet: function (u) { location.replace(location.pathname + '?neu=' + encodeURIComponent(u.build)); return Promise.resolve(true); },
    openDataDir: function () { return Promise.resolve(true); },
    confirm: function (o) {
      return dialog(o.message || '', o.detail || '', o.buttons || ['OK', 'Abbrechen']).then(function (r) { return r.index; });
    },
    licenseStatus: function () { return LIC.status(); },
    licenseActivate: function (key) { return LIC.activate(key); },
    licenseGate: function () {
      return licenseScreen(false).then(function (st) {
        // danach im Hintergrund die Sperrliste holen; ist der Key gesperrt, wieder die Key-Seite zeigen
        startBlockWatch();
        return st;
      });
    },
    licenseChange: function () { return licenseScreen(true); },
    licenseCopyDevice: function () { return LIC.status().then(function (st) { return copyText(st.device).then(function (ok) { return ok ? st.device : ''; }); }); },
    licenseOpen: function () { return Promise.resolve(true); },
    quit: function () { return Promise.resolve(true); },
    pathForFile: function (file) { try { return putVideo(file); } catch (e) { return ''; } },
    onProgress: function (fn) { progressFns.push(fn); return function () { progressFns = progressFns.filter(function (f) { return f !== fn; }); }; }
  };
  // Sperrliste: beim Öffnen, bei jeder Rückkehr zu TAGGO und alle 2 Minuten (öfter erlaubt GitHub im Browser nicht)
  var watching = false, lastLook = 0;
  function lookBlocked() {
    if (document.hidden || Date.now() - lastLook < 20000) return;
    lastLook = Date.now();
    LIC.refreshBlocklist().then(function (r) {
      if (!r || r.ok) return;
      return Promise.resolve(window.taggoSichern && window.taggoSichern()).catch(function () {}).then(function () { licenseScreen(false); });
    });
  }
  function startBlockWatch() {
    if (!LIC.refreshBlocklist) return;
    lookBlocked();
    if (watching) return;
    watching = true;
    setInterval(lookBlocked, 120000);
    document.addEventListener('visibilitychange', lookBlocked);
  }
  try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
  // ---------------------------------------------------------------- Neue Fassung sofort laden
  // Das iPad hält die Seite sonst bis zu einigen Minuten im Zwischenspeicher. Beim Start wird darum kurz
  // nachgesehen, ob es eine neuere Fassung gibt – wenn ja, wird einmal neu geladen (Key und Projekte bleiben).
  try {
    var me = (document.currentScript && document.currentScript.src) || '';
    var myBust = (me.match(/[?&]v=([w]+)/) || [])[1];
    if (myBust && location.protocol === 'https:') {
      fetch('index.html?check=' + Date.now(), { cache: 'no-store' }).then(function (r) { return r.ok ? r.text() : ''; }).then(function (html) {
        var latest = (html.match(/web-api.js?v=([w]+)/) || [])[1];
        if (!latest || latest === myBust) return;
        if (sessionStorage.getItem('taggo-neu-geladen') === latest) return;   // nicht im Kreis laden
        sessionStorage.setItem('taggo-neu-geladen', latest);
        location.replace(location.pathname + '?v=' + latest);
      }).catch(function () {});
    }
  } catch (e) {}

  // ---------------------------------------------------------------- Abstand oben (iPad-Statusleiste)
  // Auf iPad/iPhone liegt die Statusleiste (Uhrzeit, Akku) über der Seite und macht darunter alles milchig.
  // Darum lässt TAGGO dort oben 56 Pixel frei (auf dem iPad ausprobiert, Dezember 2026); der Rest wird gestaucht.
  var isIOS2 = /iPad|iPhone|iPod/.test(navigator.userAgent) || ((/Macintosh/.test(navigator.userAgent) || navigator.platform === 'MacIntel') && navigator.maxTouchPoints > 1);
  try { if (isIOS2) document.documentElement.classList.add('ios-app'); } catch (e) {}
  window.rp.layoutInfo = function () {
    return 'Anzeige: Fenster ' + window.innerWidth + '×' + window.innerHeight + ', Bildschirm ' + screen.width + '×' + screen.height + ', iOS ' + (isIOS2 ? 'ja (Abstand oben 56)' : 'nein');
  };
})();
