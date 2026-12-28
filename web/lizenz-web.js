// TAGGO Web – Lizenzprüfung im Browser (gleiche Keys wie im Windows-/Mac-Programm, Format 2).
//
// Der Key wird mit demselben öffentlichen Ed25519-Schlüssel geprüft wie in lizenz.js.
// Die Prüfung ist hier selbst geschrieben (BigInt), damit sie auf jedem iPad/Browser läuft –
// auch dort, wo der Browser Ed25519 nicht von Haus aus kann.
//
// Geräte-ID: Eine Website kann das Gerät nicht erkennen. Darum wird beim ersten Start eine
// Zufalls-ID erzeugt und im Browser gespeichert. Werden die Website-Daten gelöscht, gibt es
// eine neue ID (und es braucht einen neuen Key).
//
// Keys im alten Format 1 (RP1.…) werden hier nicht angenommen: die meisten sind an kein Gerät gebunden.
(function (root) {
  'use strict';

  var PUBLIC_KEY_B64 = 'W7PTeL1zSeoLimWZof3TVKhOa7x7rl/Zpzxti6sj4N8=';   // = lizenz.js, NIE ÄNDERN
  var B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
  var DAY = 24 * 3600 * 1000;
  var EPOCH = Date.UTC(2020, 0, 1);
  var FOREVER = 0xFFFF;
  var ID_SALT = 3;
  var CLOCK_TOLERANCE = 2 * DAY;
  // Sperrliste (wie lizenz.js): gesperrte Keys als Prüfsumme, vom Keygen auf GitHub hochgeladen
  var SPERR_URL = 'https://raw.githubusercontent.com/bode171/TAGGO/sperrliste/sperrliste.json';
  var SPERR_REF = 'https://api.github.com/repos/bode171/TAGGO/git/ref/heads/sperrliste';
  var sperrSha = '', sperrStand = '';

  // ---------- Base32 (Crockford) ----------
  function b32clean(text) {
    return String(text || '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').split('').filter(function (c) { return B32.indexOf(c) >= 0; }).join('');
  }
  function b32encode(bytes) {
    var bits = 0, val = 0, out = '';
    for (var i = 0; i < bytes.length; i++) {
      val = ((val << 8) | bytes[i]) & 0xFFFF; bits += 8;
      while (bits >= 5) { out += B32[(val >> (bits - 5)) & 31]; bits -= 5; }
    }
    if (bits > 0) out += B32[(val << (5 - bits)) & 31];
    return out;
  }
  function b32decode(text) {
    var bytes = [], bits = 0, val = 0;
    for (var i = 0; i < text.length; i++) {
      val = ((val << 5) | B32.indexOf(text[i])) & 0xFFFF; bits += 5;
      if (bits >= 8) { bytes.push((val >> (bits - 8)) & 255); bits -= 8; }
    }
    return new Uint8Array(bytes);
  }
  function group5(s) { return s.match(/.{1,5}/g).join('-'); }

  function checkChar(data) {
    var total = 0;
    for (var i = 0; i < data.length; i++) total += (i + 1) * B32.indexOf(data[i]);
    return B32[(total + ID_SALT) % 32];
  }
  function formatId(raw) { return raw.slice(0, 4) + '-' + raw.slice(4, 8) + '-' + raw.slice(8, 12); }
  function normDeviceCode(text) {
    var raw = b32clean(text);
    if (raw.length !== 12 || checkChar(raw.slice(0, 11)) !== raw[11]) return null;
    return formatId(raw);
  }

  function subtle() {
    var c = root.crypto || (typeof globalThis !== 'undefined' && globalThis.crypto);
    if (!c || !c.subtle) throw new Error('Dieser Browser kann den Key nicht prüfen (bitte die Seite über https öffnen).');
    return c.subtle;
  }
  function sha(alg, bytes) { return subtle().digest(alg, bytes).then(function (b) { return new Uint8Array(b); }); }

  // ---------- Ed25519 prüfen (RFC 8032) ----------
  var P = (1n << 255n) - 19n;
  var L = (1n << 252n) + 27742317777372353535851937790883648493n;
  function mod(a) { var r = a % P; return r < 0n ? r + P : r; }
  function pow(b, e) { var r = 1n; b = mod(b); while (e > 0n) { if (e & 1n) r = mod(r * b); b = mod(b * b); e >>= 1n; } return r; }
  function inv(a) { return pow(a, P - 2n); }
  var D = mod(-121665n * inv(121666n));
  var D2 = mod(2n * D);
  var SQRT_M1 = pow(2n, (P - 1n) / 4n);

  function bytesToInt(b) { var n = 0n; for (var i = b.length - 1; i >= 0; i--) n = (n << 8n) | BigInt(b[i]); return n; }

  // Punkt aus 32 Byte lesen; null wenn ungültig
  function decodePoint(b) {
    if (b.length !== 32) return null;
    var c = b.slice(); var sign = c[31] >> 7; c[31] &= 127;
    var y = bytesToInt(c);
    if (y >= P) return null;
    var y2 = mod(y * y), u = mod(y2 - 1n), v = mod(D * y2 + 1n);
    var x = mod(u * pow(v, 3n) * pow(u * pow(v, 7n), (P - 5n) / 8n));
    var vx2 = mod(v * x * x);
    if (vx2 !== u) { if (vx2 === mod(-u)) x = mod(x * SQRT_M1); else return null; }
    if (x === 0n && sign) return null;
    if (Number(x & 1n) !== sign) x = mod(-x);
    return [x, y, 1n, mod(x * y)];
  }
  function add(p, q) {
    var a = mod((p[1] - p[0]) * (q[1] - q[0])), b = mod((p[1] + p[0]) * (q[1] + q[0]));
    var c = mod(p[3] * D2 * q[3]), d = mod(p[2] * 2n * q[2]);
    var e = mod(b - a), f = mod(d - c), g = mod(d + c), h = mod(b + a);
    return [mod(e * f), mod(g * h), mod(f * g), mod(e * h)];
  }
  function mul(s, p) {
    var r = [0n, 1n, 1n, 0n], q = p;
    while (s > 0n) { if (s & 1n) r = add(r, q); q = add(q, q); s >>= 1n; }
    return r;
  }
  function same(p, q) { return mod(p[0] * q[2] - q[0] * p[2]) === 0n && mod(p[1] * q[2] - q[1] * p[2]) === 0n; }
  var BASE = (function () {
    var y = mod(4n * inv(5n)), b = new Uint8Array(32), t = y;
    for (var i = 0; i < 32; i++) { b[i] = Number(t & 255n); t >>= 8n; }
    return decodePoint(b);
  })();

  function b64(s) {
    if (typeof atob === 'function') { var bin = atob(s), o = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) o[i] = bin.charCodeAt(i); return o; }
    return new Uint8Array(Buffer.from(s, 'base64'));
  }
  var PUB = b64(PUBLIC_KEY_B64);

  function verify(msg, sig, pubKey) {
    var pk = pubKey || PUB;
    if (sig.length !== 64) return Promise.resolve(false);
    var A = decodePoint(pk), R = decodePoint(sig.slice(0, 32)), S = bytesToInt(sig.slice(32));
    if (!A || !R || S >= L) return Promise.resolve(false);
    var all = new Uint8Array(64 + msg.length);
    all.set(sig.slice(0, 32), 0); all.set(pk, 32); all.set(msg, 64);
    return sha('SHA-512', all).then(function (h) {
      var k = bytesToInt(h) % L;
      return same(mul(S, BASE), add(R, mul(k, A)));
    });
  }

  function keyId(canonicalKey) {
    return sha('SHA-256', new TextEncoder().encode('TAGGO-Key|' + canonicalKey)).then(function (h) {
      return Array.prototype.map.call(h.slice(0, 8), function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
    });
  }
  function parseBlocklist(obj) {
    var arr = obj && Array.isArray(obj.gesperrt) ? obj.gesperrt : null;
    return arr ? arr.filter(function (x) { return /^[0-9a-f]{16}$/.test(x); }) : null;
  }

  // ---------- Key lesen ----------
  function dayToIso(n) { return new Date(EPOCH + n * DAY).toISOString().slice(0, 10); }
  var BAD = 'Der Key ist unvollständig oder hat einen Tippfehler. Bitte den Key noch einmal komplett kopieren und einfügen.';

  function decodeOne(text) {
    var raw = b32clean(text);
    if (raw.length < 20) return Promise.resolve({ ok: false, reason: 'Das ist kein gültiger TAGGO-Key.' });
    var buf = b32decode(raw);
    if (buf[0] !== 2 || buf.length < 18 + 64) return Promise.resolve({ ok: false, reason: BAD });
    var end = 18 + buf[17];
    if (buf.length < end + 64) return Promise.resolve({ ok: false, reason: BAD });
    var payload = buf.slice(0, end);
    return verify(payload, buf.slice(end, end + 64)).then(function (good) {
      if (!good) return { ok: false, reason: BAD };
      var exp = (payload[13] << 8) | payload[14], iss = (payload[15] << 8) | payload[16];
      var expiresText = exp === FOREVER ? '' : dayToIso(exp), expires = Infinity;
      if (expiresText) { var p = expiresText.split('-').map(Number); expires = new Date(p[0], p[1] - 1, p[2], 23, 59, 59).getTime(); }
      return {
        ok: true, format: 2, key: group5(b32encode(buf.slice(0, end + 64))),
        name: new TextDecoder().decode(payload.slice(18, end)),
        expiresText: expiresText, issuedText: dayToIso(iss), expiresAt: expires,
        device: formatId(String.fromCharCode.apply(null, payload.slice(1, 13)))
      };
    }, function () { return { ok: false, reason: BAD }; });
  }

  function decodeKey(text) {
    text = String(text || '');
    if (/RP1\./i.test(text)) return Promise.resolve({ ok: false, reason: 'Das ist ein Key im alten Format. Für die Web-App bitte einen neuen Key für die unten angezeigte Geräte-ID anfordern.' });
    return decodeOne(text).then(function (r) {
      if (r.ok) return r;
      var m = text.match(/[0-9A-Za-z]{5}(?:[\s-]+[0-9A-Za-z]{1,5}){15,}/);
      if (!m || m[0] === text.trim()) return r;
      return decodeOne(m[0]).then(function (r2) { return r2.ok ? r2 : r; });
    });
  }

  // ---------- Lizenz dieser Web-App ----------
  // store: { get() -> Promise<obj|null>, set(obj) -> Promise } (IndexedDB); zusätzlich localStorage
  function createLicense(store) {
    var LS = 'taggo-lizenz';
    var lsGet = function () { try { return JSON.parse(root.localStorage.getItem(LS) || 'null'); } catch (e) { return null; } };
    var lsSet = function (o) { try { root.localStorage.setItem(LS, JSON.stringify(o)); } catch (e) { /* egal */ } };
    var cache = null;

    function load() {
      if (cache) return Promise.resolve(cache);
      return Promise.resolve(store ? store.get() : null).catch(function () { return null; }).then(function (a) {
        var b = lsGet() || {};
        a = a || {};
        // Geräte-ID: zuerst die schon bekannte behalten
        var cur = a.rnd ? Object.assign({}, b, a) : Object.assign({}, a, b);
        cur.lastSeen = Math.max(a.lastSeen || 0, b.lastSeen || 0);
        if (!cur.rnd) {
          var r = new Uint8Array(16); (root.crypto || globalThis.crypto).getRandomValues(r);
          cur.rnd = Array.prototype.map.call(r, function (x) { return ('0' + x.toString(16)).slice(-2); }).join('');
        }
        var enc = new TextEncoder().encode('TAGGO-Geraet|web:' + cur.rnd);
        return sha('SHA-256', enc).then(function (h) {
          var data = b32encode(h).slice(0, 11);
          cur.device = formatId(data + checkChar(data));
          cache = cur;
          return save(cur).then(function () { return cur; });
        });
      });
    }
    function save(cur) {
      lsSet(cur);
      return Promise.resolve(store ? store.set(cur) : null).catch(function () { /* egal */ });
    }

    function check(key, cur, now) {
      return decodeKey(key).then(function (d) {
        if (!d.ok) return d;
        return keyId(d.key).then(function (id) {
          if ((cur.sperrliste || []).indexOf(id) >= 0) {
            return Object.assign({}, d, { ok: false, blocked: true, reason: 'Diese Lizenz wurde vom Hersteller gesperrt. Bitte beim Hersteller melden oder einen neuen Key eingeben.' });
          }
          return checkRest(d, cur, now);
        });
      });
    }
    function checkRest(d, cur, now) {
      return Promise.resolve().then(function () {
        if (normDeviceCode(d.device) !== cur.device) {
          return Object.assign({}, d, { ok: false, wrongDevice: true, reason: 'Dieser Key gehört zu einem anderen Gerät (' + d.device + '). Die Geräte-ID hier ist ' + cur.device + '. Bitte einen Key für diese ID anfordern.' });
        }
        var daysLeft = d.expiresAt === Infinity ? 99999 : Math.floor((d.expiresAt - now) / DAY);
        if (now > d.expiresAt) return Object.assign({}, d, { ok: false, expired: true, daysLeft: daysLeft, reason: 'Die Lizenz ist am ' + fmtDate(d.expiresText) + ' abgelaufen. Bitte einen neuen Key eingeben.' });
        if (cur.lastSeen && now < cur.lastSeen - CLOCK_TOLERANCE) return Object.assign({}, d, { ok: false, clock: true, reason: 'Das Datum des Geräts stimmt nicht (es wurde zurückgestellt). Bitte Datum und Uhrzeit richtig einstellen.' });
        return Object.assign({}, d, { ok: true, daysLeft: daysLeft });
      });
    }
    function pub(r, cur) {
      return { ok: !!r.ok, blocked: !!r.blocked, none: !!r.none, expired: !!r.expired, wrongDevice: !!r.wrongDevice, reason: r.reason || '',
        name: r.name || '', expires: r.expiresText || '', daysLeft: r.daysLeft == null ? 0 : r.daysLeft, device: cur.device };
    }

    return {
      device: function () { return load().then(function (c) { return c.device; }); },
      status: function (now) {
        now = now || Date.now();
        return load().then(function (cur) {
          if (!cur.key) return pub({ ok: false, none: true, reason: 'Bitte einen Lizenz-Key eingeben.' }, cur);
          return check(cur.key, cur, now).then(function (r) {
            if (r.ok && now > (cur.lastSeen || 0)) { cur.lastSeen = now; return save(cur).then(function () { return pub(r, cur); }); }
            return pub(r, cur);
          });
        });
      },
      // Sperrliste übernehmen (Array von Kennungen)
      applyBlocklist: function (list) {
        var self = this;
        if (!Array.isArray(list)) return self.status();
        return load().then(function (cur) { cur.sperrliste = list; cur.sperrStand = new Date().toISOString(); return save(cur); }).then(function () { return self.status(); });
      },
      // Sperrliste aus dem Netz holen und übernehmen; ohne Internet bleibt die letzte Liste
      refreshBlocklist: function () {
        var self = this;
        if (typeof fetch !== 'function') return Promise.resolve(null);
        // zuerst den neuesten Stand erfragen (die feste Adresse ist bis zu 5 Minuten veraltet)
        return fetch(SPERR_REF, { cache: 'no-store' }).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
          .then(function (ref) {
            var sha = ref && ref.object && /^[0-9a-f]{40}$/.test(ref.object.sha) ? ref.object.sha : '';
            if (sha && sha === sperrSha) return null;
            return fetch(sha ? SPERR_URL.replace('/sperrliste/', '/' + sha + '/') : SPERR_URL + '?t=' + Date.now(), { cache: 'no-store' })
              .then(function (r) { return r.ok ? r.json() : null; })
              .then(function (j) {
                var list = parseBlocklist(j);
                if (!list || (!sha && sperrStand && String(j.stand || '') <= sperrStand)) return null;
                if (sha) sperrSha = sha;
                sperrStand = String(j.stand || '');
                return self.applyBlocklist(list);
              });
          })
          .catch(function () { return null; });
      },
      activate: function (key, now) {
        now = now || Date.now();
        return load().then(function (cur) {
          return check(key, cur, now).then(function (r) {
            if (!r.ok) return pub(r, cur);
            cur.key = r.key; cur.activated = new Date(now).toISOString(); cur.lastSeen = Math.max(cur.lastSeen || 0, now);
            return save(cur).then(function () { return pub(r, cur); });
          });
        });
      }
    };
  }

  function fmtDate(iso) {
    if (!iso) return 'unbegrenzt';
    var p = String(iso).split('-');
    return p[2] + '.' + p[1] + '.' + p[0];
  }

  var api = { keyId: keyId, parseBlocklist: parseBlocklist, createLicense: createLicense, decodeKey: decodeKey, verify: verify, fmtDate: fmtDate, normDeviceCode: normDeviceCode };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TaggoLizenz = api;
})(typeof window !== 'undefined' ? window : globalThis);
