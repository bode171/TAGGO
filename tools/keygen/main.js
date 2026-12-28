// TAGGO-Keygen – Lizenz-Keys erzeugen (nur für den Hersteller, wird NICHT mit TAGGO ausgeliefert)
// Start: Lizenz-erstellen.bat oder Verknüpfung "TAGGO-Keygen" auf dem Desktop.
// Der private Schlüssel liegt im Lizenz-Ordner (Standard: Dokumente\Reifenplatzer-Lizenz), NIE im Code-Ordner.
'use strict';

const { app, BrowserWindow, ipcMain, dialog, clipboard, shell, Menu, safeStorage } = require('electron');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const L = require('../../lizenz');

app.setName('TAGGO-Keygen');
const CONFIG = () => path.join(app.getPath('userData'), 'einstellungen.json');
const KEYFILE = 'privater-schluessel.pem';
const DB = 'lizenzen.json';
const CSV = 'ausgestellte-lizenzen.csv';
const WEG = 'geloeschte-lizenzen.json';          // Papierkorb: gelöschte Keys (für „Rückgängig“)
const SPERR = 'sperrliste.json';                 // gesperrte Keys mit Namen (nur hier lokal)
const REPO = 'bode171/TAGGO';                    // dorthin (Zweig "sperrliste") geht die öffentliche Liste – nur Prüfsummen

let win = null;
let folder = null;
let priv = null;

const readJson = (f, fb) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return fb; } };
function writeJson(f, obj) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + '.tmp', JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(f + '.tmp', f);
}

function defaultFolder() {
  return process.env.RP_LIZENZ_ORDNER || path.join(app.getPath('documents'), 'Reifenplatzer-Lizenz');
}
function loadFolder() {
  folder = readJson(CONFIG(), {}).ordner || defaultFolder();
  priv = null;
  try { priv = crypto.createPrivateKey(fs.readFileSync(path.join(folder, KEYFILE))); } catch (e) { priv = null; }
  if (priv) migrateCsv();
}
function setFolder(dir) {
  writeJson(CONFIG(), { ...readJson(CONFIG(), {}), ordner: dir });
  loadFolder();
}

// ---------- Liste der Lizenzen ----------
const dbFile = () => path.join(folder, DB);
const loadDb = () => readJson(dbFile(), []);

// Früher gab es nur die CSV-Datei: einmalig in die Liste übernehmen
function migrateCsv() {
  if (fs.existsSync(dbFile())) return;
  const rows = [];
  try {
    const lines = fs.readFileSync(path.join(folder, CSV), 'utf8').replace(/^﻿/, '').split(/\r?\n/).filter(Boolean);
    for (const line of lines.slice(1)) {
      const [name, until, issued, , key, device] = line.split(';');
      if (!key) continue;
      rows.push({ name, device: device || '', until: until || '', issued: issued || '', key, format: 1 });
    }
  } catch (e) { /* keine alte Liste */ }
  writeJson(dbFile(), rows);
}

function writeCsv(rows, file) {
  const esc = (v) => String(v == null ? '' : v).replace(/[;\r\n]/g, ' ');
  const head = 'Name;Geräte-ID;Ausgestellt;Gültig bis;Status;Key';
  const bl = blockedIds();
  const body = rows.map((r) => [r.name, r.device || 'ohne Gerät', r.issued, r.until || 'unbegrenzt', statusOf(r, bl), r.key].map(esc).join(';'));
  fs.writeFileSync(file, '﻿' + [head, ...body].join('\r\n') + '\r\n', 'utf8');
}

// ---------- Sperrliste ----------
const sperrFile = () => path.join(folder, SPERR);
const loadSperr = () => readJson(sperrFile(), { gesperrt: [], hochgeladen: '', ausstehend: false });
const saveSperr = (s) => writeJson(sperrFile(), s);
const idOf = (key) => { const d = L.decodeKey(key); return d.ok ? L.keyId(d.key) : null; };
function blockedIds() { return new Set(loadSperr().gesperrt.map((x) => x.id)); }

function getToken() {
  const enc = readJson(CONFIG(), {}).githubToken;
  if (!enc) return '';
  try { return safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(Buffer.from(enc, 'base64')) : Buffer.from(enc, 'base64').toString('utf8'); } catch (e) { return ''; }
}
function setToken(tok) {
  const enc = tok ? (safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(tok) : Buffer.from(tok, 'utf8')).toString('base64') : '';
  writeJson(CONFIG(), { ...readJson(CONFIG(), {}), githubToken: enc });
}
async function gh(token, method, url, body) {
  const res = await fetch('https://api.github.com' + url, {
    method,
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'TAGGO-Keygen', 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000)
  });
  let j = null; try { j = await res.json(); } catch (e) { /* leer */ }
  return { status: res.status, j };
}
// Öffentliche Liste (nur Prüfsummen) als eigenen Zweig "sperrliste" ins Repo schreiben
async function uploadSperr() {
  const token = getToken();
  const sp = loadSperr();
  if (!token) { sp.ausstehend = true; saveSperr(sp); return { ok: false, noToken: true, text: 'Noch kein GitHub-Zugang eingerichtet – die Sperre gilt erst, wenn sie hochgeladen ist.' }; }
  try {
    const content = JSON.stringify({ v: 1, stand: new Date().toISOString(), gesperrt: [...new Set(sp.gesperrt.map((x) => x.id))].sort() }, null, 1) + '\n';
    const ref = await gh(token, 'GET', `/repos/${REPO}/git/ref/heads/sperrliste`);
    if (ref.status === 401) throw new Error('Der GitHub-Zugang ist ungültig oder abgelaufen.');
    const parent = ref.status === 200 ? ref.j.object.sha : null;
    const tree = await gh(token, 'POST', `/repos/${REPO}/git/trees`, { tree: [{ path: 'sperrliste.json', mode: '100644', type: 'blob', content }] });
    if (tree.status !== 201) throw new Error(tree.status === 403 || tree.status === 404 ? 'Der GitHub-Zugang darf nicht ins Repo TAGGO schreiben (Berechtigung „Contents: Read and write“ fehlt).' : 'GitHub-Fehler ' + tree.status);
    const commit = await gh(token, 'POST', `/repos/${REPO}/git/commits`, { message: 'Sperrliste aktualisiert (TAGGO-Keygen)', tree: tree.j.sha, parents: parent ? [parent] : [] });
    if (commit.status !== 201) throw new Error('GitHub-Fehler ' + commit.status);
    const upd = parent
      ? await gh(token, 'PATCH', `/repos/${REPO}/git/refs/heads/sperrliste`, { sha: commit.j.sha, force: true })
      : await gh(token, 'POST', `/repos/${REPO}/git/refs`, { ref: 'refs/heads/sperrliste', sha: commit.j.sha });
    if (upd.status !== 200 && upd.status !== 201) throw new Error('GitHub-Fehler ' + upd.status);
    sp.ausstehend = false; sp.hochgeladen = new Date().toISOString(); saveSperr(sp);
    return { ok: true };
  } catch (e) {
    sp.ausstehend = true; saveSperr(sp);
    return { ok: false, text: e.name === 'TimeoutError' || /fetch failed/.test(e.message) ? 'Kein Internet – die Sperrliste wird beim nächsten Mal hochgeladen.' : e.message };
  }
}
function onlineState() {
  const sp = loadSperr();
  return { token: !!getToken(), hochgeladen: sp.hochgeladen || '', ausstehend: !!sp.ausstehend, anzahl: sp.gesperrt.length };
}

function statusOf(r, blocked) {
  if (blocked && blocked.has(idOf(r.key))) return 'gesperrt';
  if (!r.until) return 'aktiv';
  const [y, m, d] = r.until.split('-').map(Number);
  return new Date(y, m - 1, d, 23, 59, 59).getTime() < Date.now() ? 'abgelaufen' : 'aktiv';
}

function state() {
  const bl = priv ? blockedIds() : new Set();
  return { folder, hasKey: !!priv, undo: priv && loadWeg().length ? loadWeg().pop().keys.length : 0, online: priv ? onlineState() : null, rows: priv ? loadDb().map((r) => ({ ...r, status: statusOf(r, bl) })) : [] };
}

// ---------- Fenster ----------
function createWindow() {
  win = new BrowserWindow({
    width: 1100, height: 760, minWidth: 860, minHeight: 560,
    backgroundColor: '#0e1014', title: 'TAGGO-Keygen',
    icon: path.join(__dirname, '..', '..', 'src', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false }
  });
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]));
  } else {
    Menu.setApplicationMenu(null);
  }
  win.loadFile(path.join(__dirname, 'index.html'));
}

ipcMain.handle('kg:state', () => state());

ipcMain.handle('kg:checkDevice', (e, text) => {
  const problem = L.deviceCodeProblem(text);
  return problem ? { ok: false, text: problem } : { ok: true, text: L.normDeviceCode(text) };
});

ipcMain.handle('kg:issue', (e, { name, device, mode, until }) => {
  if (!priv) return { ok: false, text: 'Der private Schlüssel fehlt.' };
  name = String(name || '').trim();
  if (!name) return { ok: false, text: 'Bitte einen Namen eingeben.' };
  const problem = L.deviceCodeProblem(device);
  if (problem) return { ok: false, text: problem };
  const today = new Date(); today.setHours(0, 0, 0, 0);
  let end = null;
  if (mode === 'year') { end = new Date(today); end.setFullYear(end.getFullYear() + 1); }
  if (mode === 'date') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(until || '');
    if (!m) return { ok: false, text: 'Bitte ein Ablaufdatum wählen.' };
    end = new Date(+m[1], +m[2] - 1, +m[3]);
    if (end < today) return { ok: false, text: 'Das Ablaufdatum liegt in der Vergangenheit.' };
  }
  const key = L.makeKeyV2(priv, { name, device, until: end, issued: today });
  const check = L.decodeKey(key);
  if (!check.ok) return { ok: false, text: 'Der Key lässt sich nicht prüfen – passt der Schlüssel zu TAGGO?' };
  const row = { name, device: check.device, issued: check.issuedText, until: check.expiresText, key, format: 2 };
  const rows = loadDb();
  rows.push(row);
  writeJson(dbFile(), rows);
  try { writeCsv(rows, path.join(folder, CSV)); } catch (e) { /* CSV ist in Excel geöffnet – egal, die Liste ist gespeichert */ }
  clipboard.writeText(key);
  return { ok: true, row: { ...row, status: statusOf(row) } };
});

// Keys aus der Liste löschen (funktionieren beim Kunden weiter – dafür gibt es Sperren).
// Gelöschte Keys kommen in den Papierkorb, damit sich das Löschen zurücknehmen lässt.
const loadWeg = () => readJson(path.join(folder, WEG), []);
function saveRows(rows) {
  writeJson(dbFile(), rows);
  try { writeCsv(rows, path.join(folder, CSV)); } catch (err) { /* CSV ist in Excel geöffnet – egal */ }
}
ipcMain.handle('kg:delete', (e, keys) => {
  const set = new Set([].concat(keys));
  const rows = loadDb();
  const gone = rows.map((r, pos) => ({ ...r, pos })).filter((r) => set.has(r.key));
  if (!gone.length) return state();
  writeJson(path.join(folder, WEG), [...loadWeg(), { geloescht: new Date().toISOString(), keys: gone }]);   // erst sichern, dann löschen
  saveRows(rows.filter((r) => !set.has(r.key)));
  return state();
});
// Letztes Löschen zurücknehmen
ipcMain.handle('kg:undelete', () => {
  const weg = loadWeg();
  const last = weg.pop();
  if (!last) return state();
  const rows = loadDb();
  for (const { pos, ...r } of last.keys) if (!rows.some((x) => x.key === r.key)) rows.splice(Math.min(pos, rows.length), 0, r);
  saveRows(rows);
  writeJson(path.join(folder, WEG), weg);
  return state();
});
// Key sperren oder entsperren, dann die Liste hochladen
ipcMain.handle('kg:block', async (e, { key, on }) => {
  const id = idOf(key);
  if (!id) return { ...state(), error: 'Dieser Key lässt sich nicht lesen.' };
  const sp = loadSperr();
  const row = loadDb().find((r) => r.key === key) || {};
  sp.gesperrt = sp.gesperrt.filter((x) => x.id !== id);
  if (on) sp.gesperrt.push({ id, name: row.name || '', device: row.device || '', datum: new Date().toISOString().slice(0, 10) });
  sp.ausstehend = true;
  saveSperr(sp);
  const up = await uploadSperr();
  return { ...state(), upload: up };
});
ipcMain.handle('kg:upload', async () => ({ ...state(), upload: await uploadSperr() }));
// GitHub-Zugang prüfen und speichern
ipcMain.handle('kg:setToken', async (e, tok) => {
  tok = String(tok || '').trim();
  if (!tok) { setToken(''); return { ok: true, removed: true, state: state() }; }
  try {
    const r = await gh(tok, 'GET', `/repos/${REPO}`);
    if (r.status === 401) return { ok: false, text: 'Der Zugang wird von GitHub nicht angenommen. Bitte den Token noch einmal komplett kopieren.' };
    if (r.status !== 200) return { ok: false, text: 'Mit diesem Zugang ist das Repo TAGGO nicht erreichbar (bei „Repository access“ TAGGO auswählen).' };
    if (r.j && r.j.permissions && !r.j.permissions.push) return { ok: false, text: 'Der Zugang darf nur lesen. Bitte bei „Contents“ die Berechtigung „Read and write“ geben.' };
  } catch (err) { return { ok: false, text: 'Keine Verbindung zu GitHub – Internet prüfen.' }; }
  setToken(tok);
  const up = await uploadSperr();
  return { ok: up.ok, text: up.ok ? '' : up.text, state: state() };
});
ipcMain.handle('kg:openUrl', (e, url) => { if (/^https:\/\/github\.com\//.test(url)) shell.openExternal(url); return true; });

ipcMain.handle('kg:copy', (e, text) => { clipboard.writeText(String(text || '')); return true; });

ipcMain.handle('kg:csv', async () => {
  const r = await dialog.showSaveDialog(win, { title: 'Als CSV exportieren', defaultPath: path.join(app.getPath('documents'), 'TAGGO-Lizenzen.csv'), filters: [{ name: 'CSV', extensions: ['csv'] }] });
  if (r.canceled || !r.filePath) return null;
  writeCsv(loadDb(), r.filePath);
  return r.filePath;
});

ipcMain.handle('kg:backup', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Ordner für die Sicherung wählen (z. B. USB-Stick)', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return null;
  const target = path.join(r.filePaths[0], 'TAGGO-Lizenz-Sicherung');
  fs.mkdirSync(target, { recursive: true });
  for (const f of [KEYFILE, DB, CSV, 'oeffentlicher-schluessel.pem']) {
    if (fs.existsSync(path.join(folder, f))) fs.copyFileSync(path.join(folder, f), path.join(target, f));
  }
  return target;
});

// Sicherung (privater-schluessel.pem) laden: in den Lizenz-Ordner kopieren
ipcMain.handle('kg:loadBackup', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Sicherung laden: privater-schluessel.pem auswählen', filters: [{ name: 'Schlüssel', extensions: ['pem'] }], properties: ['openFile'] });
  if (r.canceled || !r.filePaths[0]) return state();
  const src = r.filePaths[0];
  try { crypto.createPrivateKey(fs.readFileSync(src)); } catch (e) { return { ...state(), error: 'In dieser Datei ist kein gültiger Schlüssel.' }; }
  fs.mkdirSync(folder, { recursive: true });
  const dir = path.dirname(src);
  if (path.resolve(dir) !== path.resolve(folder)) {
    fs.copyFileSync(src, path.join(folder, KEYFILE));
    for (const f of [DB, CSV]) {
      if (fs.existsSync(path.join(dir, f)) && !fs.existsSync(path.join(folder, f))) fs.copyFileSync(path.join(dir, f), path.join(folder, f));
    }
  }
  loadFolder();
  return state();
});

ipcMain.handle('kg:chooseFolder', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Lizenz-Ordner wählen (dort liegt privater-schluessel.pem)', defaultPath: folder, properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return state();
  const dir = r.filePaths[0];
  if (!fs.existsSync(path.join(dir, KEYFILE))) return { ...state(), error: `In diesem Ordner liegt keine Datei „${KEYFILE}“.` };
  setFolder(dir);
  return state();
});

ipcMain.handle('kg:openFolder', () => { shell.openPath(folder); return true; });

app.whenReady().then(() => {
  loadFolder();
  createWindow();
  // Sperrliste, die noch nicht hochgeladen werden konnte, jetzt und dann alle 30 Sekunden nachholen
  let busy = false;
  const retry = async () => {
    if (busy || !priv || !loadSperr().ausstehend || !getToken()) return;
    busy = true;
    const up = await uploadSperr();
    busy = false;
    if (up.ok && win && !win.isDestroyed()) win.webContents.send('kg:online');
  };
  retry(); setInterval(retry, 30000);
});
app.on('window-all-closed', () => app.quit());
