// TAGGO – Lizenzprüfung (läuft im Hauptprozess, offline)
//
// Es gibt zwei Key-Formate. Beide bleiben für immer gültig – eine neue Programmversion darf
// nie einen Key ablehnen, den eine ältere Version angenommen hat (siehe tools/lizenz-test.js).
//
// Format 2 (ab Version 1.7.0, wie bei CoachD): nur Ziffern und Großbuchstaben in Fünfergruppen,
//   z. B. 2K8QM-T4XRA-…  (Crockford-Base32: Groß/klein egal, O = 0, I/L = 1, Striche/Leerzeichen egal).
//   Damit übersteht der Key E-Mail, WhatsApp & Co. (keine _ oder . die Messenger verändern).
//   Bytes:  0      Format (2)
//           1..12  Geräte-ID (12 Zeichen, ohne Striche)
//           13..14 gültig bis: Tag seit 2020-01-01 (uint16), 0xFFFF = unbegrenzt
//           15..16 ausgestellt: Tag seit 2020-01-01
//           17     Länge n des Namens, dann n Byte Name (UTF-8, höchstens 60)
//           danach 64 Byte Ed25519-Signatur über alle Bytes davor
//
// Format 1 (bis Version 1.6.0): RP1.<Base64url-JSON {n, e, i, id, d?}>.<Base64url-Signatur>
//
// Hier steckt nur der öffentliche Schlüssel: damit lassen sich Keys prüfen, aber keine neuen erstellen.
// DIESEN SCHLÜSSEL NIE ÄNDERN – sonst sind alle ausgestellten Keys ungültig.
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const PUBLIC_KEY = crypto.createPublicKey(`-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAW7PTeL1zSeoLimWZof3TVKhOa7x7rl/Zpzxti6sj4N8=
-----END PUBLIC KEY-----`);

const DAY = 24 * 3600 * 1000;
const CLOCK_TOLERANCE = 2 * DAY;   // so weit darf die Uhr zurückgehen (Zeitzonen, Sommerzeit, Reisen)
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';   // Crockford: ohne I, L, O, U (Verwechslungsgefahr)
const EPOCH = Date.UTC(2020, 0, 1);
const FOREVER = 0xFFFF;
const ID_SALT = 3;                 // Prüfzeichen der Geräte-ID (anders als bei CoachD, damit nichts verwechselt wird)

// ---------- Sperrliste ----------
// Gesperrte Keys stehen (nur als Prüfsumme, ohne Namen) in einer Datei auf GitHub. Der Keygen lädt sie hoch,
// TAGGO liest sie beim Start, wenn Internet da ist. Die zuletzt gelesene Liste wird gespeichert (gilt auch offline).
const SPERR_URL = 'https://raw.githubusercontent.com/bode171/TAGGO/sperrliste/sperrliste.json';
// Die Adresse oben liefert GitHub bis zu 5 Minuten lang veraltet aus. Damit eine Sperre sofort gilt, wird zuerst
// der neueste Stand des Zweigs "sperrliste" abgefragt (nie veraltet) und dann genau dieser Stand geladen.
const SPERR_REFS = 'https://github.com/bode171/TAGGO.git/info/refs?service=git-upload-pack';
const SPERR_STAND = (sha) => `https://raw.githubusercontent.com/bode171/TAGGO/${sha}/sperrliste.json`;
// Liefert eine Funktion: neue Liste (Array) oder null, wenn sich nichts geändert hat bzw. kein Internet da ist
function blocklistReader(fetchFn = fetch) {
  let sha = '', stand = '';
  const get = (url) => fetchFn(url, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
  return async () => {
    try {
      let next = '';
      try {
        const r = await get(SPERR_REFS);
        const m = r.ok && /([0-9a-f]{40}) refs\/heads\/sperrliste\b/.exec(await r.text());
        next = m ? m[1] : '';
      } catch (e) { /* Ausweichweg unten */ }
      if (next && next === sha) return null;
      const res = await get(next ? SPERR_STAND(next) : SPERR_URL + '?t=' + Date.now());
      if (!res.ok) return null;
      const obj = await res.json();
      const list = parseBlocklist(obj);
      if (!list) return null;
      if (!next && stand && String(obj.stand || '') <= stand) return null;   // veraltete Fassung vom Ausweichweg
      if (next) sha = next;
      stand = String(obj.stand || '');
      return list;
    } catch (e) { return null; }
  };
}
// Kennung eines Keys für die Sperrliste (aus dem Key in Normalform, siehe decodeKey().key)
function keyId(canonicalKey) {
  return crypto.createHash('sha256').update('TAGGO-Key|' + canonicalKey).digest('hex').slice(0, 16);
}
// Sperrliste aus dem Netz prüfen: nur 16-stellige Kennungen übernehmen
function parseBlocklist(obj) {
  const arr = obj && Array.isArray(obj.gesperrt) ? obj.gesperrt : null;
  return arr ? arr.filter((x) => /^[0-9a-f]{16}$/.test(x)) : null;
}

// ---------- Crockford-Base32 ----------
function b32clean(text) {
  return String(text || '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1').split('').filter((c) => B32.includes(c)).join('');
}
function b32encode(buf) {
  let bits = 0, val = 0, out = '';
  for (const byte of buf) {
    val = ((val << 8) | byte) & 0xFFFF; bits += 8;
    while (bits >= 5) { out += B32[(val >> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function b32decode(text) {
  const bytes = [];
  let bits = 0, val = 0;
  for (const c of text) {
    val = ((val << 5) | B32.indexOf(c)) & 0xFFFF; bits += 5;
    if (bits >= 8) { bytes.push((val >> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(bytes);
}
const group5 = (s) => s.match(/.{1,5}/g).join('-');

// ---------- Geräte-ID ----------
// Aus einer festen Kennung des Computers (Windows: MachineGuid, Mac: Hardware-UUID) wird eine ID wie
// "7F3K-92QM-XA41" berechnet (11 Zeichen + 1 Prüfzeichen gegen Tippfehler). Sie ändert sich nicht durch
// Updates oder Neuinstallation von TAGGO.
function machineId() {
  try {
    if (process.platform === 'win32') {
      const reg = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
      const out = execFileSync(reg, ['query', 'HKLM\\SOFTWARE\\Microsoft\\Cryptography', '/v', 'MachineGuid', '/reg:64'],
        { encoding: 'utf8', windowsHide: true, timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'] });
      const m = out.match(/MachineGuid\s+REG_SZ\s+([0-9a-fA-F-]{20,})/);
      if (m) return 'win:' + m[1].toLowerCase();
    } else if (process.platform === 'darwin') {
      const out = execFileSync('/usr/sbin/ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice'],
        { encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'] });
      const m = out.match(/"IOPlatformUUID"\s*=\s*"([0-9A-Fa-f-]{20,})"/);
      if (m) return 'mac:' + m[1].toLowerCase();
    } else {
      const id = fs.readFileSync('/etc/machine-id', 'utf8').trim();
      if (id) return 'linux:' + id;
    }
  } catch (e) { /* nicht ermittelbar */ }
  return null;
}

function checkChar(data) {
  let total = 0;
  for (let i = 0; i < data.length; i++) total += (i + 1) * B32.indexOf(data[i]);
  return B32[(total + ID_SALT) % 32];
}
const formatId = (raw) => `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8, 12)}`;

function idFromSource(source) {
  const data = b32encode(crypto.createHash('sha256').update('TAGGO-Geraet|' + source).digest()).slice(0, 11);
  return formatId(data + checkChar(data));
}

// Eingegebene Geräte-ID prüfen. Liefert "XXXX-XXXX-XXXX" oder null.
function normDeviceCode(text) {
  const raw = b32clean(text);
  if (raw.length !== 12 || checkChar(raw.slice(0, 11)) !== raw[11]) return null;
  return formatId(raw);
}
// Warum eine Geräte-ID nicht passt (für Meldungen im Generator)
function deviceCodeProblem(text) {
  const raw = b32clean(text);
  if (!raw) return 'Bitte die Geräte-ID eingeben.';
  if (raw.length !== 12) return `Die Geräte-ID hat 12 Zeichen (z. B. 7F3K-92QM-XA41) – hier sind es ${raw.length}.`;
  if (checkChar(raw.slice(0, 11)) !== raw[11]) return 'Die Geräte-ID stimmt nicht – vermutlich ein Tippfehler.';
  return '';
}

// ---------- Keys lesen ----------
const dayToIso = (n) => new Date(EPOCH + n * DAY).toISOString().slice(0, 10);
const isoToDay = (iso) => { const [y, m, d] = iso.split('-').map(Number); return Math.round((Date.UTC(y, m - 1, d) - EPOCH) / DAY); };

function result(data) {
  let expires = Infinity;
  if (data.expiresText) {
    // gilt bis einschließlich Ablauftag (23:59:59 Ortszeit)
    const [y, m, d] = data.expiresText.split('-').map(Number);
    expires = new Date(y, m - 1, d, 23, 59, 59).getTime();
  }
  return { ok: true, expires, ...data };
}

function decodeV1(text) {
  // unsichtbare Zeichen, Zeilenumbrüche, Anführungszeichen und lange Striche (Word, Outlook, Messenger) entfernen
  const clean = String(text || '').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\s\u200B-\u200D\u2060\uFEFF"'„“”‚‘’<>]/g, '');
  const m = clean.match(/RP1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}/);   // Signatur = genau 86 Zeichen
  if (!m) return { ok: false, reason: 'Das ist kein gültiger TAGGO-Key.' };
  const parts = m[0].split('.');
  const dec = (s) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  let data;
  try {
    if (!crypto.verify(null, Buffer.from(parts[1], 'utf8'), PUBLIC_KEY, dec(parts[2]))) {
      return { ok: false, reason: 'Der Key ist unvollständig oder wurde beim Kopieren verändert. Bitte den Key noch einmal komplett kopieren und einfügen.' };
    }
    data = JSON.parse(dec(parts[1]).toString('utf8'));
  } catch (e) {
    return { ok: false, reason: 'Der Key ist unvollständig oder wurde beim Kopieren verändert. Bitte den Key noch einmal komplett kopieren und einfügen.' };
  }
  if (!data || !/^\d{4}-\d{2}-\d{2}$/.test(data.e || '')) return { ok: false, reason: 'Der Key ist beschädigt.' };
  return result({ format: 1, key: m[0], name: data.n || '', expiresText: data.e, issuedText: data.i || '', id: data.id || '', device: data.d || '' });
}

function decodeV2(text) {
  const raw = b32clean(text);
  const bad = { ok: false, reason: 'Der Key ist unvollständig oder hat einen Tippfehler. Bitte den Key noch einmal komplett kopieren und einfügen.' };
  if (raw.length < 20) return { ok: false, reason: 'Das ist kein gültiger TAGGO-Key.' };
  const buf = b32decode(raw);
  if (buf[0] !== 2 || buf.length < 18 + 64) return bad;
  const n = buf[17];
  const end = 18 + n;
  if (buf.length < end + 64) return bad;
  const payload = buf.subarray(0, end);
  try {
    if (!crypto.verify(null, payload, PUBLIC_KEY, buf.subarray(end, end + 64))) return bad;
  } catch (e) { return bad; }
  const exp = buf.readUInt16BE(13);
  const devRaw = payload.subarray(1, 13).toString('ascii');
  return result({
    format: 2, key: group5(b32encode(buf.subarray(0, end + 64))),
    name: payload.subarray(18, end).toString('utf8'),
    expiresText: exp === FOREVER ? '' : dayToIso(exp),
    issuedText: dayToIso(buf.readUInt16BE(15)),
    id: '', device: formatId(devRaw)
  });
}

// Prüft nur Echtheit und Format eines Keys (ohne Datum und Gerät)
function decodeKey(text) {
  text = String(text || '');
  if (/RP1\./i.test(text)) return decodeV1(text);
  const r = decodeV2(text);
  if (r.ok) return r;
  // Steht noch anderer Text dabei (z. B. "Dein Key: …"), nur die Fünfergruppen nehmen
  const m = text.match(/[0-9A-Za-z]{5}(?:[\s-]+[0-9A-Za-z]{1,5}){15,}/);
  return m && m[0] !== text.trim() ? (decodeV2(m[0]).ok ? decodeV2(m[0]) : r) : r;
}

// ---------- Keys erstellen (nur im Generator, braucht den privaten Schlüssel) ----------
function makeKeyV2(privateKey, { name, device, until, issued = new Date() }) {
  const dev = normDeviceCode(device);
  if (!dev) throw new Error(deviceCodeProblem(device) || 'Die Geräte-ID stimmt nicht.');
  const nameBuf = Buffer.from(String(name || '').trim(), 'utf8').subarray(0, 60);
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const payload = Buffer.alloc(18 + nameBuf.length);
  payload[0] = 2;
  payload.write(b32clean(dev), 1, 'ascii');
  payload.writeUInt16BE(until ? isoToDay(iso(until)) : FOREVER, 13);
  payload.writeUInt16BE(isoToDay(iso(issued)), 15);
  payload[17] = nameBuf.length;
  nameBuf.copy(payload, 18);
  const sig = crypto.sign(null, payload, privateKey);
  return group5(b32encode(Buffer.concat([payload, sig])));
}

// ---------- Lizenz des Programms ----------
// Gespeichert wird an zwei Stellen: im Datenordner des Programms und als Sicherung im Benutzerordner
// (~/.taggo/lizenz.json). So bleibt die Freischaltung auch nach Deinstallieren/Neuinstallieren erhalten.
function createLicense(dataDir, backupDir = process.env.TAGGO_LIZENZ_SICHERUNG || path.join(os.homedir(), '.taggo')) {
  const file = path.join(dataDir, 'lizenz.json');
  const backup = path.join(backupDir, 'lizenz.json');
  const clockFile = path.join(dataDir, '.rp-uhr');

  const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
  const writeJson = (f, obj) => {
    try {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f + '.tmp', JSON.stringify(obj, null, 2), 'utf8');
      fs.renameSync(f + '.tmp', f);
    } catch (e) { /* egal */ }
  };
  // gespeicherten Stand lesen: Hauptdatei, sonst Sicherung
  const load = () => {
    const a = readJson(file) || {};
    const b = readJson(backup) || {};
    const cur = a.key ? { ...b, ...a } : { ...a, ...b };
    cur.lastSeen = Math.max(a.lastSeen || 0, b.lastSeen || 0, (readJson(clockFile) || {}).t || 0);
    return cur;
  };
  const save = (cur) => {
    writeJson(file, cur);
    writeJson(backup, cur);
    try { fs.writeFileSync(clockFile, JSON.stringify({ t: cur.lastSeen || 0 }), 'utf8'); } catch (e) { /* egal */ }
  };

  // Geräte-ID: aus dem Computer berechnet. Klappt das ausnahmsweise nicht (z. B. Zeitüberschreitung beim
  // Start), wird die zuletzt ermittelte ID dieses Computers verwendet, damit die Lizenz nicht plötzlich fehlt.
  let myDevice = null;
  function device() {
    if (myDevice) return myDevice;
    const src = machineId();
    const cur = load();
    if (src) {
      myDevice = idFromSource(src);
      if (cur.device !== myDevice) { cur.device = myDevice; save(cur); }
    } else if (cur.device) {
      myDevice = cur.device;
    } else {
      cur.rnd = cur.rnd || crypto.randomBytes(16).toString('hex');
      myDevice = idFromSource('rnd:' + cur.rnd);
      cur.device = myDevice;
      save(cur);
    }
    return myDevice;
  }

  function check(key, now = Date.now()) {
    const d = decodeKey(key);
    if (!d.ok) return d;
    const blocked = load().sperrliste || [];
    if (blocked.includes(keyId(d.key))) {
      return { ...d, ok: false, blocked: true, reason: 'Diese Lizenz wurde vom Hersteller gesperrt. Bitte beim Hersteller melden oder einen neuen Key eingeben.' };
    }
    if (d.device && normDeviceCode(d.device) !== device()) {
      return { ...d, ok: false, wrongDevice: true, reason: `Dieser Key gehört zu einem anderen Gerät (${d.device}). Die Geräte-ID dieses Computers ist ${device()}. Bitte beim Hersteller einen Key für dieses Gerät anfordern.` };
    }
    const daysLeft = d.expires === Infinity ? 99999 : Math.floor((d.expires - now) / DAY);
    if (now > d.expires) return { ...d, ok: false, expired: true, daysLeft, reason: `Die Lizenz ist am ${fmtDate(d.expiresText)} abgelaufen. Bitte einen neuen Key eingeben.` };
    const seen = load().lastSeen;
    if (seen && now < seen - CLOCK_TOLERANCE) return { ...d, ok: false, clock: true, reason: 'Das Datum des Computers stimmt nicht (es wurde zurückgestellt). Bitte Datum und Uhrzeit des Computers richtig einstellen.' };
    return { ...d, ok: true, daysLeft };
  }

  return {
    deviceCode: device,
    // aktueller Stand der gespeicherten Lizenz
    status() {
      const cur = load();
      if (!cur.key) return { ok: false, none: true, reason: 'Bitte einen Lizenz-Key eingeben.' };
      const r = check(cur.key);
      if (r.ok) { cur.lastSeen = Math.max(cur.lastSeen || 0, Date.now()); save(cur); }
      return r;
    },
    // Sperrliste aus dem Netz übernehmen (list = Array von Kennungen). Liefert den neuen Status.
    applyBlocklist(list) {
      if (!Array.isArray(list)) return this.status();
      const cur = load();
      cur.sperrliste = list;
      cur.sperrStand = new Date().toISOString();
      save(cur);
      return this.status();
    },
    // neuen Key prüfen und speichern
    activate(key) {
      const r = check(key);
      if (!r.ok) return r;
      const cur = load();
      cur.key = r.key;
      cur.activated = new Date().toISOString();
      cur.lastSeen = Math.max(cur.lastSeen || 0, Date.now());
      save(cur);
      return r;
    }
  };
}

function fmtDate(iso) {
  if (!iso) return 'unbegrenzt';
  const [y, m, d] = String(iso).split('-');
  return `${d}.${m}.${y}`;
}

module.exports = { SPERR_URL, blocklistReader, keyId, parseBlocklist, createLicense, decodeKey, fmtDate, normDeviceCode, deviceCodeProblem, makeKeyV2, b32clean, idFromSource, machineId };
