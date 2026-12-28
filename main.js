// TAGGO – Hauptprozess (Fenster, Dateien, ffmpeg)
'use strict';

const { app, BrowserWindow, ipcMain, dialog, shell, Menu, protocol, clipboard } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn } = require('child_process');
const { Readable } = require('stream');
const { createLicense, blocklistReader } = require('./lizenz');
const { findUpdate } = require('./update');

// Eigene Protokolle:
//  rpapp://   liefert die Oberfläche aus (nötig, damit die Programm-Module geladen werden dürfen)
//  rpmedia:// liefert die Videos aus (Vorspulen per Range, Standbilder als PNG)
protocol.registerSchemesAsPrivileged([
  { scheme: 'rpapp', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
  { scheme: 'rpmedia', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true, bypassCSP: true } }
]);

const APP_ROOT = path.join(__dirname, 'src');
const APP_MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm', '.task': 'application/octet-stream',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.ico': 'image/x-icon'
};

function registerAppProtocol() {
  protocol.handle('rpapp', async (request) => {
    try {
      let rel = decodeURIComponent(new URL(request.url).pathname || '/');
      if (rel === '/' || rel === '') rel = '/index.html';
      const file = path.normalize(path.join(APP_ROOT, rel));
      if (!file.startsWith(APP_ROOT)) return new Response('verboten', { status: 403 });
      const data = await fs.promises.readFile(file);
      return new Response(data, { status: 200, headers: { 'Content-Type': APP_MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' } });
    } catch (err) {
      return new Response('nicht gefunden', { status: 404 });
    }
  });
}

const MIME = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', '3gp': 'video/mp4',
  webm: 'video/webm', mkv: 'video/x-matroska', ogv: 'video/ogg'
};

function mediaUrl(file) {
  return 'rpmedia://video/?p=' + encodeURIComponent(file);
}

function registerMediaProtocol() {
  protocol.handle('rpmedia', async (request) => {
    try {
      const u = new URL(request.url);
      const file = u.searchParams.get('p');
      const st = file && fs.existsSync(file) ? fs.statSync(file) : null;
      if (!st || !st.isFile()) return new Response('nicht gefunden', { status: 404 });
      const size = st.size;
      const ext = path.extname(file).slice(1).toLowerCase();
      const type = MIME[ext] || 'video/mp4';
      const baseHeaders = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*' };
      const range = request.headers.get('range');
      const m = range && range.match(/bytes=(\d*)-(\d*)/);
      if (m && size > 0) {
        let start = m[1] === '' ? NaN : parseInt(m[1], 10);
        let end = m[2] === '' ? NaN : parseInt(m[2], 10);
        if (isNaN(start)) { start = Math.max(0, size - (isNaN(end) ? 0 : end)); end = size - 1; }
        if (isNaN(end) || end >= size) end = size - 1;
        if (start > end || start >= size) {
          return new Response(null, { status: 416, headers: { ...baseHeaders, 'Content-Range': `bytes */${size}` } });
        }
        const stream = fs.createReadStream(file, { start, end });
        return new Response(Readable.toWeb(stream), {
          status: 206,
          headers: { ...baseHeaders, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${size}` }
        });
      }
      return new Response(Readable.toWeb(fs.createReadStream(file)), {
        status: 200,
        headers: { ...baseHeaders, 'Content-Length': String(size) }
      });
    } catch (err) {
      return new Response('Fehler: ' + err.message, { status: 500 });
    }
  });
}

// ---------- ffmpeg ----------
function resolveFfmpeg() {
  let p = null;
  try { p = require('ffmpeg-static'); } catch (e) { p = null; }
  if (p) p = p.replace(/app\.asar(?!\.unpacked)/, 'app.asar.unpacked');
  return p;
}
const FFMPEG = resolveFfmpeg();

function runFfmpeg(args, { duration = 0, onProgress } = {}) {
  return new Promise((resolve, reject) => {
    if (!FFMPEG || !fs.existsSync(FFMPEG)) {
      reject(new Error('ffmpeg wurde nicht gefunden.'));
      return;
    }
    const proc = spawn(FFMPEG, ['-hide_banner', ...args], { windowsHide: true });
    let stderr = '';
    proc.stderr.on('data', (d) => {
      const s = d.toString();
      stderr += s;
      if (stderr.length > 200000) stderr = stderr.slice(-100000);
      if (onProgress && duration > 0) {
        const m = s.match(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/);
        if (m) {
          const t = (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]);
          onProgress(Math.max(0, Math.min(1, t / duration)));
        }
      }
    });
    proc.on('error', reject);
    proc.on('close', (code) => resolve({ code, stderr }));
  });
}

async function probeVideo(file) {
  const { stderr } = await runFfmpeg(['-i', file]);
  const info = { duration: 0, fps: 30, width: 0, height: 0, hasAudio: false, codec: '' };
  const d = stderr.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  if (d) info.duration = (+d[1]) * 3600 + (+d[2]) * 60 + parseFloat(d[3]);
  const vLine = stderr.split('\n').find((l) => /Stream #.*Video:/.test(l));
  if (vLine) {
    const c = vLine.match(/Video:\s*([a-zA-Z0-9_]+)/);
    if (c) info.codec = c[1];
    const r = vLine.match(/,\s*(\d{2,5})x(\d{2,5})/);
    if (r) { info.width = +r[1]; info.height = +r[2]; }
    const f = vLine.match(/([\d.]+)\s*fps/) || vLine.match(/([\d.]+)\s*tbr/);
    if (f) info.fps = Math.round(parseFloat(f[1]) * 100) / 100 || 30;
  }
  info.hasAudio = /Stream #.*Audio:/.test(stderr);
  // Hochkant-Videos (z. B. iPhone): Drehung beachten
  const rot = stderr.match(/rotation of (-?[\d.]+) degrees/) || stderr.match(/rotate\s*:\s*(-?\d+)/);
  if (rot && Math.abs(Math.round(parseFloat(rot[1]))) % 180 === 90) {
    [info.width, info.height] = [info.height, info.width];
  }
  return info;
}

// ---------- Speicher ----------
function dataDir() {
  const dir = path.join(app.getPath('userData'), 'daten');
  fs.mkdirSync(path.join(dir, 'projekte'), { recursive: true });
  return dir;
}
function writeJsonAtomic(file, obj) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}
function safeName(s) {
  return String(s || 'Datei').replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Datei';
}
function projectFile(id) {
  return path.join(dataDir(), 'projekte', safeName(id) + '.json');
}

// ---------- Fenster ----------
let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1560,
    height: 940,
    minWidth: 1100,
    minHeight: 680,
    backgroundColor: '#0e1014',
    title: 'TAGGO',
    icon: path.join(__dirname, 'src', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  // Windows: kein Menü. Mac: schlankes Standardmenü (ohne geht dort Kopieren/Einfügen mit Cmd nicht)
  if (process.platform === 'darwin') {
    Menu.setApplicationMenu(Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]));
  } else {
    Menu.setApplicationMenu(null);
  }
  loadStartPage();
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools();
    if (input.type === 'keyDown' && input.key === 'F11') win.setFullScreen(!win.isFullScreen());
  });
}

// ---------- Umbenennung Reifenplatzer -> TAGGO: alte Daten (Projekte, Panels, Lizenz) übernehmen ----------
(function migrateOldData() {
  try {
    const appData = app.getPath('appData');
    const neu = path.join(appData, 'TAGGO');
    const alt = path.join(appData, 'Reifenplatzer');
    if (fs.existsSync(path.join(neu, 'daten')) || !fs.existsSync(path.join(alt, 'daten'))) return;
    try {
      if (!fs.existsSync(neu)) { fs.renameSync(alt, neu); return; }
    } catch (e) { /* Ordner gesperrt -> kopieren */ }
    fs.cpSync(path.join(alt, 'daten'), path.join(neu, 'daten'), { recursive: true });
  } catch (e) {
    console.error('Datenübernahme fehlgeschlagen:', e);
  }
})();

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (win.isMinimized()) win.restore(); win.focus(); }
  });
  app.whenReady().then(() => {
    registerAppProtocol();
    registerMediaProtocol();
    createWindow();
  });
  app.on('window-all-closed', () => app.quit());
}

function sendProgress(payload) {
  if (win && !win.isDestroyed()) win.webContents.send('progress', payload);
}

// ---------- Lizenz ----------
let license = null;
const lic = () => (license = license || createLicense(dataDir()));
// Nur das Nötige an die Oberfläche geben (nicht den Key selbst)
const publicInfo = (r) => ({ blocked: !!r.blocked, ok: !!r.ok, name: r.name || '', expires: r.expiresText || '', daysLeft: r.daysLeft, reason: r.reason || '', none: !!r.none, expired: !!r.expired, wrongDevice: !!r.wrongDevice, device: lic().deviceCode(), boundDevice: r.device || '' });

function loadStartPage(change = false) {
  const st = lic().status();
  win.loadURL(st.ok && !change ? 'rpapp://app/index.html' : 'rpapp://app/lizenz.html' + (change ? '?aendern=1' : ''));
}
// Sperrliste aus dem Netz holen (ohne Internet: die zuletzt geholte Liste gilt weiter)
async function refreshBlocklist() {
  const list = await readBlocklist();
  if (!list) return;
  const st = lic().applyBlocklist(list);
  if (!st.ok && win && !win.isDestroyed() && win.webContents.getURL().includes('/index.html')) {
    // offene Änderungen am Projekt noch speichern, dann zur Key-Seite
    try { await win.webContents.executeJavaScript('window.taggoSichern && window.taggoSichern()'); } catch (e) { /* egal */ }
    loadStartPage();
  }
}
const readBlocklist = blocklistReader();
// gleich beim Start und dann jede Minute: eine Sperre gilt so auch bei laufendem Programm sofort
app.whenReady().then(() => { setTimeout(refreshBlocklist, 500); setInterval(refreshBlocklist, 60 * 1000); });

// Läuft das Programm lange (über Mitternacht), regelmäßig nachprüfen
setInterval(() => {
  if (!win || win.isDestroyed()) return;
  if (win.webContents.getURL().includes('/index.html') && !lic().status().ok) loadStartPage();
}, 30 * 60 * 1000);

ipcMain.handle('license:status', () => publicInfo(lic().status()));
ipcMain.handle('license:activate', (e, key) => {
  const r = lic().activate(key);
  if (r.ok) setTimeout(() => win.loadURL('rpapp://app/index.html'), 1200);
  return publicInfo(r);
});
ipcMain.handle('license:copyDevice', () => { const c = lic().deviceCode(); clipboard.writeText(c); return c; });
ipcMain.handle('license:change', () => { loadStartPage(true); return true; });
ipcMain.handle('license:open', () => { if (lic().status().ok) win.loadURL('rpapp://app/index.html'); return true; });
ipcMain.handle('app:quit', () => { app.quit(); return true; });

// ---------- IPC: Projekte & Panels ----------
ipcMain.handle('store:list', () => {
  const dir = path.join(dataDir(), 'projekte');
  const list = [];
  for (const f of fs.readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    const p = readJson(path.join(dir, f), null);
    if (p && p.id) list.push({ id: p.id, name: p.name, updated: p.updated || 0, events: (p.events || []).length });
  }
  list.sort((a, b) => b.updated - a.updated);
  return list;
});
ipcMain.handle('project:load', (e, id) => readJson(projectFile(id), null));
ipcMain.handle('project:save', (e, project) => {
  writeJsonAtomic(projectFile(project.id), project);
  return true;
});
ipcMain.handle('project:delete', (e, id) => {
  try { fs.unlinkSync(projectFile(id)); } catch (err) { /* schon weg */ }
  return true;
});
ipcMain.handle('panels:load', () => readJson(path.join(dataDir(), 'panels.json'), null));
ipcMain.handle('panels:save', (e, panels) => {
  writeJsonAtomic(path.join(dataDir(), 'panels.json'), panels);
  return true;
});
ipcMain.handle('settings:load', () => readJson(path.join(dataDir(), 'einstellungen.json'), {}));
ipcMain.handle('settings:save', (e, s) => {
  writeJsonAtomic(path.join(dataDir(), 'einstellungen.json'), s);
  return true;
});

// Export / Import von Projekten und Panels als Datei
ipcMain.handle('json:export', async (e, { defaultName, data, ext }) => {
  const r = await dialog.showSaveDialog(win, {
    title: 'Speichern unter',
    defaultPath: safeName(defaultName) + '.' + ext,
    filters: [{ name: 'TAGGO-Datei', extensions: [ext] }]
  });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, JSON.stringify(data, null, 2), 'utf8');
  return r.filePath;
});
ipcMain.handle('json:import', async (e, { ext }) => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Datei öffnen',
    properties: ['openFile'],
    filters: [{ name: 'TAGGO-Datei', extensions: [ext, 'json'] }]
  });
  if (r.canceled || !r.filePaths.length) return null;
  return readJson(r.filePaths[0], null);
});

// ---------- IPC: Videos ----------
const VIDEO_EXT = ['mp4', 'mov', 'm4v', 'mkv', 'avi', 'webm', 'mts', 'm2ts', 'wmv', 'mpg', 'mpeg', '3gp'];

ipcMain.handle('video:open', async (e, { multi = true } = {}) => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Video wählen',
    properties: multi ? ['openFile', 'multiSelections'] : ['openFile'],
    filters: [{ name: 'Videos', extensions: VIDEO_EXT }, { name: 'Alle Dateien', extensions: ['*'] }]
  });
  if (r.canceled) return [];
  return r.filePaths;
});
ipcMain.handle('video:probe', async (e, file) => {
  try { return await probeVideo(file); } catch (err) { return { duration: 0, fps: 30, width: 0, height: 0, hasAudio: false, codec: '', error: err.message }; }
});
ipcMain.handle('file:url', (e, file) => mediaUrl(file));
ipcMain.handle('file:exists', (e, file) => { try { return fs.existsSync(file); } catch (err) { return false; } });
ipcMain.handle('file:basename', (e, file) => path.basename(file));
ipcMain.handle('file:reveal', (e, file) => { shell.showItemInFolder(file); return true; });

// Video in ein gut abspielbares Format (H.264) umwandeln
ipcMain.handle('video:convert', async (e, file) => {
  const info = await probeVideo(file);
  const parsed = path.parse(file);
  let out = path.join(parsed.dir, parsed.name + '_taggo.mp4');
  let n = 2;
  while (fs.existsSync(out)) out = path.join(parsed.dir, `${parsed.name}_taggo_${n++}.mp4`);
  const args = ['-y', '-i', file, '-map', '0:v:0', '-map', '0:a:0?', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20',
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', out];
  sendProgress({ kind: 'convert', label: 'Video wird umgewandelt …', value: 0 });
  const res = await runFfmpeg(args, { duration: info.duration, onProgress: (v) => sendProgress({ kind: 'convert', label: 'Video wird umgewandelt …', value: v }) });
  sendProgress({ kind: 'convert', done: true });
  if (res.code !== 0 || !fs.existsSync(out)) throw new Error('Umwandeln fehlgeschlagen.\n' + res.stderr.slice(-600));
  return out;
});

// ---------- IPC: Clip-Export ----------
// Alle Teile werden gleich kodiert (1920x1080, 30 fps, H.264, AAC 48 kHz stereo),
// damit sie verlustfrei aneinandergehängt werden können.
const OUT_W = 1920, OUT_H = 1080, OUT_FPS = 30;
const VF_BASE = `scale=${OUT_W}:${OUT_H}:force_original_aspect_ratio=decrease,pad=${OUT_W}:${OUT_H}:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1`;
const ENC = ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', String(OUT_FPS),
  '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-b:a', '160k', '-movflags', '+faststart'];
const SILENCE = ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo'];

// Laufendes Video von start bis end, optional mit Einblendung (transparentes PNG)
function videoSegmentArgs(seg, out) {
  const dur = Math.max(0.05, seg.end - seg.start);
  const args = ['-y', '-ss', seg.start.toFixed(3), '-i', seg.path];
  let idx = 1;
  let aMap = '0:a:0';
  if (!seg.hasAudio) { args.push(...SILENCE); aMap = `${idx}:a:0`; idx++; }
  let fc = `[0:v:0]${VF_BASE},fps=${OUT_FPS}`;
  // Ebenen: Laufwege (Bildfolge), dann Titel/Zeichnung (PNG)
  const layers = [];
  if (seg.seq) { args.push('-framerate', String(OUT_FPS), '-start_number', '0', '-i', seg.seq); layers.push(idx); idx++; }
  if (seg.overlay) { args.push('-i', seg.overlay); layers.push(idx); idx++; }
  if (!layers.length) fc += ',format=yuv420p[v]';
  layers.forEach((L, n) => { fc += `[b${n}];[b${n}][${L}:v]overlay=0:0${n === layers.length - 1 ? ',format=yuv420p[v]' : ''}`; });
  args.push('-t', dur.toFixed(3), '-filter_complex', fc, '-map', '[v]', '-map', aMap, ...ENC, out);
  return { args, dur };
}

// Standbild (Bild bei Zeitpunkt t) für hold Sekunden, mit Zeichnung, ohne Ton
function freezeSegmentArgs(frame, overlay, hold, out) {
  const h = hold.toFixed(3);
  const args = ['-y', '-loop', '1', '-framerate', String(OUT_FPS), '-t', h, '-i', frame, '-f', 'lavfi', '-t', h, '-i', 'anullsrc=r=48000:cl=stereo'];
  let fc = `[0:v]${VF_BASE}`;
  if (overlay) { args.push('-i', overlay); fc += '[b];[b][2:v]overlay=0:0,format=yuv420p[v]'; }
  else fc += ',format=yuv420p[v]';
  args.push('-t', h, '-filter_complex', fc, '-map', '[v]', '-map', '1:a', ...ENC, out);
  return args;
}

function writeDataUrl(dataUrl, file) {
  const b64 = String(dataUrl || '').split(',')[1];
  if (!b64) return null;
  fs.writeFileSync(file, Buffer.from(b64, 'base64'));
  return file;
}

async function concatFiles(parts, target, tmpDir, name) {
  const listFile = path.join(tmpDir, name + '_liste.txt');
  fs.writeFileSync(listFile, parts.map((p) => `file '${p.replace(/\\/g, '/').replace(/'/g, "'\\''")}'`).join('\n'), 'utf8');
  const res = await runFfmpeg(['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', '-movflags', '+faststart', target]);
  if (res.code !== 0) throw new Error('Zusammenfügen fehlgeschlagen.\n' + res.stderr.slice(-600));
}

// Plan für einen Clip: Abschnitte mit laufendem Video und Standbildern an den Zeichnungen
function planClip(clip, i, tmpDir) {
  const title = clip.titlePng ? writeDataUrl(clip.titlePng, path.join(tmpDir, `titel_${i}.png`)) : null;
  const steps = [];
  let cursor = clip.start;
  const drawings = (clip.drawings || []).filter((d) => d.t >= clip.start && d.t < clip.end).sort((a, b) => a.t - b.t);
  drawings.forEach((d, k) => {
    if (d.t - cursor > 0.04) steps.push({ kind: 'video', start: cursor, end: d.t, overlay: title });
    const png = writeDataUrl(d.png, path.join(tmpDir, `zeichnung_${i}_${k}.png`));
    steps.push({ kind: 'freeze', t: d.t, hold: Math.max(0.5, clip.hold || 3), overlay: png || title });
    cursor = d.t;
  });
  if (clip.end - cursor > 0.04 || !steps.length) steps.push({ kind: 'video', start: cursor, end: Math.max(clip.end, cursor + 0.1), overlay: title });
  const out = skipCuts(steps, clip.skip);
  for (const s of out) s.dur = s.kind === 'video' ? s.end - s.start : s.hold;
  return out;
}
// Weggeschnittene Bereiche (Werbung, Wiederholungen …) im Clip überspringen
function skipCuts(steps, cuts) {
  if (!cuts || !cuts.length) return steps;
  const sorted = cuts.slice().sort((a, b) => a.s - b.s);
  const inCut = (t) => sorted.some((k) => t >= k.s && t < k.e);
  const out = [];
  for (const s of steps) {
    if (s.kind !== 'video') { if (!inCut(s.t)) out.push(s); continue; }
    let t = s.start;
    for (const k of sorted) {
      if (k.e <= t || k.s >= s.end) continue;
      if (k.s - t > 0.04) out.push({ ...s, start: t, end: k.s });
      t = Math.max(t, k.e);
    }
    if (s.end - t > 0.04) out.push({ ...s, start: t, end: s.end });
  }
  return out.length ? out : steps;
}

// Laufwege eines Clips als Bildfolge für einen Videoabschnitt schreiben (fehlende Bilder = durchsichtig)
function trackSeq(clip, s, i, k, tmpDir) {
  const tf = clip.trackFrames;
  if (!tf || !tf.length || !clip.trackBlank) return null;
  if (!tf.some((f) => f.t >= s.start - 0.02 && f.t <= s.end + 0.02)) return null;
  const n = Math.max(1, Math.round((s.end - s.start) * OUT_FPS));
  const dir = path.join(tmpDir, `spur_${i}_${k}`);
  fs.mkdirSync(dir, { recursive: true });
  const blank = Buffer.from(clip.trackBlank.split(',')[1], 'base64');
  const bufs = new Map();
  let j = 0;
  for (let f = 0; f < n; f++) {
    const t = s.start + f / OUT_FPS;
    while (j + 1 < tf.length && Math.abs(tf[j + 1].t - t) <= Math.abs(tf[j].t - t)) j++;
    let buf = blank;
    if (Math.abs(tf[j].t - t) <= 0.6 / OUT_FPS) {
      buf = bufs.get(j);
      if (!buf) { buf = Buffer.from(tf[j].png.split(',')[1], 'base64'); bufs.set(j, buf); }
    }
    fs.writeFileSync(path.join(dir, `f_${String(f).padStart(5, '0')}.png`), buf);
  }
  return path.join(dir, 'f_%05d.png');
}

async function renderClip(clip, i, steps, outFile, tmpDir, progress) {
  const parts = [];
  for (let k = 0; k < steps.length; k++) {
    const s = steps[k];
    const out = steps.length === 1 ? outFile : path.join(tmpDir, `teil_${i}_${k}.mp4`);
    let res;
    if (s.kind === 'video') {
      const seq = trackSeq(clip, s, i, k, tmpDir);
      const { args } = videoSegmentArgs({ path: clip.path, hasAudio: clip.hasAudio, start: s.start, end: s.end, overlay: s.overlay, seq }, out);
      res = await runFfmpeg(args, { duration: s.dur, onProgress: (v) => progress(v * s.dur) });
    } else {
      const frame = path.join(tmpDir, `bild_${i}_${k}.png`);
      let fr = await runFfmpeg(['-y', '-ss', s.t.toFixed(3), '-i', clip.path, '-frames:v', '1', frame]);
      if (!fs.existsSync(frame)) fr = await runFfmpeg(['-y', '-ss', Math.max(0, s.t - 0.1).toFixed(3), '-i', clip.path, '-frames:v', '1', frame]);
      if (!fs.existsSync(frame)) throw new Error('Standbild für die Zeichnung konnte nicht erzeugt werden.\n' + fr.stderr.slice(-400));
      res = await runFfmpeg(freezeSegmentArgs(frame, s.overlay, s.hold, out), { duration: s.dur, onProgress: (v) => progress(v * s.dur) });
    }
    if (res.code !== 0) throw new Error(`Clip ${i + 1} konnte nicht erstellt werden.\n` + res.stderr.slice(-600));
    progress(s.dur, true);
    parts.push(out);
  }
  if (parts.length > 1) await concatFiles(parts, outFile, tmpDir, `clip_${i}`);
}

ipcMain.handle('clips:export', async (e, { clips, mode, defaultName }) => {
  if (!clips || !clips.length) return null;
  let target;
  if (mode === 'folder') {
    const r = await dialog.showOpenDialog(win, { title: 'Ordner für die Clips wählen', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths.length) return null;
    target = r.filePaths[0];
  } else {
    const r = await dialog.showSaveDialog(win, {
      title: 'Playlist als Video speichern',
      defaultPath: safeName(defaultName || 'Playlist') + '.mp4',
      filters: [{ name: 'MP4-Video', extensions: ['mp4'] }]
    });
    if (r.canceled || !r.filePath) return null;
    target = r.filePath;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taggo-'));
  const parts = [];
  try {
    const plans = clips.map((c, i) => planClip(c, i, tmpDir));
    const total = plans.flat().reduce((s, st) => s + st.dur, 0) || 1;
    let doneDur = 0;
    for (let i = 0; i < clips.length; i++) {
      const c = clips[i];
      const name = `${String(i + 1).padStart(3, '0')}_${safeName(c.label || 'Clip')}.mp4`;
      const out = mode === 'folder' ? path.join(target, name) : path.join(tmpDir, `clip_${i}.mp4`);
      const label = `Clip ${i + 1} von ${clips.length} wird erstellt …`;
      await renderClip(c, i, plans[i], out, tmpDir, (v, finished) => {
        if (finished) { doneDur += v; v = 0; }
        sendProgress({ kind: 'export', label, value: Math.min(0.99, (doneDur + v) / total) });
      });
      parts.push(out);
    }
    if (mode !== 'folder') {
      sendProgress({ kind: 'export', label: 'Clips werden zusammengefügt …', value: 0.99 });
      await concatFiles(parts, target, tmpDir, 'playlist');
    }
  } finally {
    sendProgress({ kind: 'export', done: true });
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (err) { /* egal */ }
  }
  return target;
});

// ---------- IPC: Text, Bilder, PDF ----------
ipcMain.handle('file:saveText', async (e, { defaultName, ext, content, bom }) => {
  const r = await dialog.showSaveDialog(win, {
    title: 'Speichern unter',
    defaultPath: safeName(defaultName) + '.' + ext,
    filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
  });
  if (r.canceled || !r.filePath) return null;
  fs.writeFileSync(r.filePath, (bom ? '\ufeff' : '') + content, 'utf8');
  return r.filePath;
});
ipcMain.handle('file:savePng', async (e, { defaultName, dataUrl }) => {
  const r = await dialog.showSaveDialog(win, {
    title: 'Bild speichern',
    defaultPath: safeName(defaultName) + '.png',
    filters: [{ name: 'PNG-Bild', extensions: ['png'] }]
  });
  if (r.canceled || !r.filePath) return null;
  const b64 = String(dataUrl).split(',')[1] || '';
  fs.writeFileSync(r.filePath, Buffer.from(b64, 'base64'));
  return r.filePath;
});
ipcMain.handle('report:pdf', async (e, { html, defaultName, landscape }) => {
  const r = await dialog.showSaveDialog(win, {
    title: 'PDF speichern',
    defaultPath: safeName(defaultName) + '.pdf',
    filters: [{ name: 'PDF', extensions: ['pdf'] }]
  });
  if (r.canceled || !r.filePath) return null;
  const tmp = path.join(os.tmpdir(), `taggo-bericht-${Date.now()}.html`);
  fs.writeFileSync(tmp, html, 'utf8');
  const pdfWin = new BrowserWindow({ show: false, webPreferences: { offscreen: true } });
  try {
    await pdfWin.loadFile(tmp);
    const pdf = await pdfWin.webContents.printToPDF({ pageSize: 'A4', landscape: !!landscape, printBackground: true, margins: { marginType: 'default' } });
    fs.writeFileSync(r.filePath, pdf);
  } finally {
    pdfWin.destroy();
    try { fs.unlinkSync(tmp); } catch (err) { /* egal */ }
  }
  return r.filePath;
});
ipcMain.handle('app:info', () => ({ version: app.getVersion(), ffmpeg: !!(FFMPEG && fs.existsSync(FFMPEG)), dataDir: dataDir() }));
// Neue Version? Der Knopf öffnet nur die Download-Adresse, die hier geprüft wurde
let update = null;
ipcMain.handle('app:update', async () => { update = (await findUpdate(app.getVersion())) || update; return update && { version: update.version }; });
ipcMain.handle('app:updateGet', () => { if (update) shell.openExternal(update.url); return !!update; });
ipcMain.handle('app:openDataDir', () => { shell.openPath(dataDir()); return true; });
ipcMain.handle('dialog:confirm', async (e, { message, detail, buttons }) => {
  const r = await dialog.showMessageBox(win, {
    type: 'question',
    buttons: buttons || ['OK', 'Abbrechen'],
    defaultId: 0,
    cancelId: (buttons || ['OK', 'Abbrechen']).length - 1,
    message,
    detail: detail || ''
  });
  return r.response;
});
