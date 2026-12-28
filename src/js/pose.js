// TAGGO – Skelett (Körperhaltung) für Videos in Frontansicht, z. B. Torwart-Technik.
// Gelenke, Hände und Füße werden als Punkte erkannt und mit Linien verbunden (MediaPipe, läuft auf dem Gerät,
// ohne Internet). Dazu: Handschuh-Linie mit Winkel (sind die Handschuhe auf einer Höhe?) und Spuren von Händen
// und Füßen (Bewegungsablauf).

// Punkte (MediaPipe-Nummern)
export const P = {
  nose: 0, lSh: 11, rSh: 12, lEl: 13, rEl: 14, lWr: 15, rWr: 16, lHand: 19, rHand: 20,
  lHip: 23, rHip: 24, lKn: 25, rKn: 26, lAn: 27, rAn: 28, lHeel: 29, rHeel: 30, lToe: 31, rToe: 32
};
// Verbindungen [von, nach, Seite] – Seite: l = links (vom Spieler aus), r = rechts, m = Mitte
const BONES = [
  [11, 12, 'm'], [11, 23, 'm'], [12, 24, 'm'], [23, 24, 'm'],
  [11, 13, 'l'], [13, 15, 'l'], [15, 19, 'l'], [15, 17, 'l'], [15, 21, 'l'], [17, 19, 'l'],
  [12, 14, 'r'], [14, 16, 'r'], [16, 20, 'r'], [16, 18, 'r'], [16, 22, 'r'], [18, 20, 'r'],
  [23, 25, 'l'], [25, 27, 'l'], [27, 29, 'l'], [29, 31, 'l'], [27, 31, 'l'],
  [24, 26, 'r'], [26, 28, 'r'], [28, 30, 'r'], [30, 32, 'r'], [28, 32, 'r']
];
const JOINTS = [0, 11, 12, 13, 14, 15, 16, 19, 20, 23, 24, 25, 26, 27, 28, 31, 32];
const BIG = new Set([15, 16, 19, 20, 27, 28, 31, 32]);   // Hände und Füße hervorheben
export const POSE_COLORS = { l: '#2f8cff', r: '#ff7a1a', m: '#ffffff' };

let landmarker = null, zoomer = null, loading = null, lastTs = 0;

// Programmordner (funktioniert im Windows-Programm und in der Web-App)
const base = () => new URL('../', import.meta.url).href;

export function poseReady() { return !!landmarker; }

export async function loadPose() {
  if (landmarker) return landmarker;
  if (loading) return loading;
  loading = (async () => {
    const vision = await import(base() + 'vendor/mediapipe/vision_bundle.mjs');
    const files = await vision.FilesetResolver.forVisionTasks(base() + 'vendor/mediapipe/wasm');
    const opts = (delegate, mode, n) => ({
      baseOptions: { modelAssetPath: base() + 'vendor/models/pose_landmarker_heavy.task', delegate },
      runningMode: mode, numPoses: n,
      minPoseDetectionConfidence: 0.35, minPosePresenceConfidence: 0.35, minTrackingConfidence: 0.4
    });
    const make = async (mode, n) => {
      try { return await vision.PoseLandmarker.createFromOptions(files, opts('GPU', mode, n)); }
      catch (e) { return vision.PoseLandmarker.createFromOptions(files, opts('CPU', mode, n)); }
    };
    landmarker = await make('VIDEO', 2);
    // zweite Erkennung nur für vergrößerte Ausschnitte (Einzelbilder, ohne Verfolgung – sonst stört der Wechsel
    // zwischen ganzem Bild und Ausschnitt die Verfolgung)
    try { zoomer = await make('IMAGE', 2); } catch (e) { zoomer = null; }
    return landmarker;
  })();
  try { return await loading; } catch (e) { loading = null; throw e; }
}

// Ein Bild auswerten → Liste von Personen, je 33 Punkte {x, y, v} (Anteile des Videobildes, v = Sichtbarkeit)
function run(src) {
  const ts = Math.max(lastTs + 1, Math.round(performance.now()));   // muss immer steigen, auch nach Zurückspulen
  lastTs = ts;
  const r = landmarker.detectForVideo(src, ts);
  return (r.landmarks || []).map((lm) => lm.map((p) => ({ x: p.x, y: p.y, v: p.visibility ?? 1 })));
}
function box(lm) {
  let x1 = 1, y1 = 1, x2 = 0, y2 = 0, n = 0;
  for (const p of lm) if (p.v > 0.3) { x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y); x2 = Math.max(x2, p.x); y2 = Math.max(y2, p.y); n++; }
  return n >= 6 ? { x1, y1, x2, y2 } : null;
}
// Ausschnitt um die Person vergrößert auswerten – kleine oder weiter entfernte Torwarte werden so viel besser
// erkannt (die Erkennung arbeitet intern mit einem kleinen Bild)
let crop = null, roi = null, roiAge = 0;
function zoomed(video, b) {
  const W = video.videoWidth, H = video.videoHeight;
  const cx = (b.x1 + b.x2) / 2 * W, cy = (b.y1 + b.y2) / 2 * H;
  const side = Math.min(Math.max(W, H), Math.max((b.x2 - b.x1) * W, (b.y2 - b.y1) * H) * 1.7, Math.max(W, H));
  const sx = Math.max(0, Math.min(W - side, cx - side / 2)), sy = Math.max(0, Math.min(H - side, cy - side / 2));
  const sw = Math.min(side, W), sh = Math.min(side, H);
  if (!crop) crop = document.createElement('canvas');
  const S = 512; crop.width = S; crop.height = Math.round(S * sh / sw);
  crop.getContext('2d').drawImage(video, sx, sy, sw, sh, 0, 0, crop.width, crop.height);
  const res = zoomer ? (zoomer.detect(crop).landmarks || []).map((lm) => lm.map((p) => ({ x: p.x, y: p.y, v: p.visibility ?? 1 }))) : run(crop);
  return res.map((lm) => lm.map((p) => ({ x: (sx + p.x * sw) / W, y: (sy + p.y * sh) / H, v: p.v })));
}
// Gewählte Person (angetippt): TAGGO bleibt bei ihr, auch wenn jemand Größeres (Trainer) im Bild ist
let target = null, last = null, lastMiss = 0;
// Ausschnitt um die angetippte Stelle: etwa so groß wie ein Torwart, der weiter hinten im Tor steht
// (aspect = Breite/Höhe des Videos – der Ausschnitt soll in Bildpunkten quadratisch sein)
export function setPoseTarget(x, y, aspect = 16 / 9) {
  const hy = 0.09, hx = hy / aspect;
  target = { x, y, h: hy * 2 }; roi = { x1: x - hx, y1: y - hy, x2: x + hx, y2: y + hy }; roiAge = 0;
}
const centerOf = (lm) => { const b = box(lm); return b ? { x: (b.x1 + b.x2) / 2, y: (b.y1 + b.y2) / 2, b } : null; };
function choose(poses) {
  const ok = poses.filter(plausible);
  if (!target) return biggest(ok)[0] || null;
  let best = null, bd = Infinity;
  for (const lm of ok) {
    const c = centerOf(lm); if (!c) continue;
    const inside = target.x >= c.b.x1 - 0.03 && target.x <= c.b.x2 + 0.03 && target.y >= c.b.y1 - 0.05 && target.y <= c.b.y2 + 0.05;
    // nicht auf eine viel größere/kleinere Person springen (Trainer im Vordergrund)
    const h = c.b.y2 - c.b.y1, size = target.sure ? Math.max(h / target.h, target.h / h) : 1;
    if (size > 1.8) continue;
    const d = Math.hypot(c.x - target.x, (c.y - target.y) * 0.6) - (inside ? 1 : 0);
    if (d < bd) { bd = d; best = lm; }
  }
  return best && bd < 0.15 ? best : null;
}
export function detectPose(video) {
  if (!landmarker || !video.videoWidth) return [];
  let poses = run(video);
  const big = choose(poses);
  let pick = big;
  const b = big ? box(big) : (roiAge < 8 || target ? roi : null);
  // nur zoomen, wenn die Person im ganzen Bild fehlt oder klein ist; den Ausschnitt nur nehmen, wenn er mehr erkennt
  const score = (lm) => lm ? [13, 14, 15, 16, 25, 26, 27, 28].reduce((a, j) => a + lm[j].v, 0) : -1;
  if (b && (!big || (b.y2 - b.y1) < 0.35)) {
    try {
      const z = biggest(zoomed(video, b))[0];
      if (z && box(z) && score(z) > score(big)) pick = z;
    } catch (e) { /* Ausschnitt geht nicht – dann ganzes Bild */ }
  }
  let nbox = pick && box(pick);
  if (nbox && target) {
    // bei der gewählten Person bleiben: nicht auf jemanden springen, der vorbeifährt (andere Größe, weit weg)
    const cx = (nbox.x1 + nbox.x2) / 2, cy = (nbox.y1 + nbox.y2) / 2, h = nbox.y2 - nbox.y1;
    // solange die Person noch nicht gefunden war, ist die Größe nur geschätzt: dann großzügiger
    const far = Math.hypot(cx - target.x, (cy - target.y) * 0.6) > (target.sure ? Math.max(0.06, target.h * 0.6) : 0.15);
    if (far || (target.sure && Math.max(h / target.h, target.h / h) > 1.8)) { pick = null; nbox = null; }
    else target = target.sure ? { x: target.x * 0.5 + cx * 0.5, y: target.y * 0.5 + cy * 0.5, h: target.h * 0.5 + h * 0.5, sure: true } : { x: cx, y: cy, h, sure: true };
  }
  if (nbox) { roi = nbox; roiAge = 0; }
  else {
    roiAge++;
    if (target) { const hy = target.h / 2 + 0.02, hx = hy * video.videoHeight / video.videoWidth; roi = { x1: target.x - hx, y1: target.y - hy, x2: target.x + hx, y2: target.y + hy }; }
  }
  // einzelne Aussetzer überbrücken: die letzte Erkennung bis zu 3 Bilder lang weiter zeigen
  if (pick) { last = pick; lastMiss = 0; return [pick]; }
  if (last && ++lastMiss <= 3) return [last];
  return [];
}
export function resetPose() { roi = null; roiAge = 0; target = null; last = null; lastMiss = 0; }

// ---- Torwart mit Rahmen markiert: Skelett NUR im Rahmen suchen
// B = { x, y, w, h } (Anteile des Videobildes, x/y = linke obere Ecke). Der Ausschnitt wird vergrößert ausgewertet,
// alles außerhalb des Rahmens wird grau übermalt – andere Spieler, Trainer, Zuschauer sieht die Erkennung nicht.
// Ergebnis: eine Person oder null (lieber nichts als etwas Falsches).
// Erst mit etwas Umgebung (so erkennt die Erkennung kleine Torwarte am besten), sonst mit ausgeblendeter Umgebung
// (wenn jemand direkt neben dem Torwart steht). Gezählt wird nur eine Person, deren Mitte im Rahmen liegt.
let maskCv = null;
export function detectInBox(video, B, o = {}) {
  if (o.pad === undefined && o.mask === undefined) {
    // kleine Torwarte: das Ergebnis hängt stark vom genauen Ausschnitt ab – mehrere probieren, der erste Treffer zählt
    for (const v of [{ pad: 0.4, mask: false }, { pad: 0.25, mask: false }, { pad: 0.6, mask: false }, { pad: 0.12, mask: true }]) {
      const r = detectInBox(video, B, { ...o, ...v });
      if (r) return r;
    }
    return null;
  }
  if (!landmarker || !video.videoWidth) return null;
  const W = video.videoWidth, H = video.videoHeight;
  const pad = o.pad ?? 0.12;
  const bx = B.x * W, by = B.y * H, bw = B.w * W, bh = B.h * H;
  const sx = Math.max(0, bx - bw * pad), sy = Math.max(0, by - bh * pad);
  const sw = Math.min(W, bx + bw * (1 + pad)) - sx, sh = Math.min(H, by + bh * (1 + pad)) - sy;
  if (sw < 8 || sh < 8) return null;
  if (!maskCv) maskCv = document.createElement('canvas');
  const S = 512, k = S / Math.max(sw, sh);
  maskCv.width = Math.round(sw * k); maskCv.height = Math.round(sh * k);
  const g = maskCv.getContext('2d');
  g.drawImage(video, sx, sy, sw, sh, 0, 0, maskCv.width, maskCv.height);
  // außerhalb des Rahmens ausblenden
  if (o.mask !== false) {
  g.fillStyle = '#7f7f7f';
  const rx = (bx - sx) * k, ry = (by - sy) * k, rw = bw * k, rh = bh * k;
  g.fillRect(0, 0, maskCv.width, Math.max(0, ry));
  g.fillRect(0, ry + rh, maskCv.width, maskCv.height);
  g.fillRect(0, 0, Math.max(0, rx), maskCv.height);
  g.fillRect(rx + rw, 0, maskCv.width, maskCv.height);
  }
  let res;
  try { res = zoomer ? (zoomer.detect(maskCv).landmarks || []) : (landmarker.detectForVideo(maskCv, (lastTs = Math.max(lastTs + 1, Math.round(performance.now())))).landmarks || []); }
  catch (e) { return null; }
  const poses = res.map((lm) => lm.map((p) => ({ x: (sx + p.x * maskCv.width / k) / W, y: (sy + p.y * maskCv.height / k) / H, v: p.visibility ?? 1 })));
  let best = null, bs = -1;
  for (const lm of poses) {
    if (!plausible(lm)) continue;
    const c = centerOf(lm); if (!c) continue;
    // Mitte muss im Rahmen liegen
    if (c.x < B.x || c.x > B.x + B.w || c.y < B.y || c.y > B.y + B.h) continue;
    // zusammengequetschte Fehlerkennungen weglassen: die Person muss einen guten Teil des Rahmens ausfüllen
    if (c.b.y2 - c.b.y1 < B.h * (o.minH ?? 0.55)) continue;
    const q = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26].reduce((a, j) => a + lm[j].v, 0) / 11;
    if (q > bs) { bs = q; best = lm; }
  }
  if (o.debug) return { best, bs, n: poses.length };
  return best && bs >= (o.minQ ?? 0.45) ? best : null;
}
// Rahmen um eine erkannte Person (für das Nachführen der Rahmengröße), Anteile des Videobildes
export function poseBox(lm) { const b = box(lm); return b ? { x: b.x1, y: b.y1, w: b.x2 - b.x1, h: b.y2 - b.y1 } : null; }
// Glätten: neue Punkte mit den vorigen mischen (a = Anteil neu), damit das Skelett nicht zappelt
export function smoothPose(prev, cur, a = 0.55) {
  if (!prev) return cur;
  return cur.map((p, i) => { const q = prev[i]; if (!q || p.v < 0.2 || q.v < 0.2) return p; return { x: q.x + (p.x - q.x) * a, y: q.y + (p.y - q.y) * a, v: p.v }; });
}

// Winkel der Linie a→b gegenüber der Waagerechten in Grad (im Videobild, mit Seitenverhältnis)
export function tilt(a, b, aspect) {
  const dx = (b.x - a.x) * aspect, dy = b.y - a.y;
  let deg = Math.atan2(dy, dx) * 180 / Math.PI;
  if (deg > 90) deg -= 180;
  if (deg < -90) deg += 180;
  return deg;
}

const vis = (p) => p && p.v > 0.35 && p.x > -0.05 && p.x < 1.05 && p.y > -0.05 && p.y < 1.05;
const visL = (p) => p && p.v > 0.15 && p.x > -0.1 && p.x < 1.1 && p.y > -0.1 && p.y < 1.1;   // lockerer (Ausrüstung verdeckt viel)

// Nur die größte Person (der Torwart steht vorne, Trainer und andere hinten sind kleiner)
// Plausibel? Schultern und Hüfte erkannt, Hüfte unter den Schultern, Kopf über den Schultern
export function plausible(lm) {
  const ok = (j) => lm[j] && lm[j].v > 0.5;
  if (!ok(11) || !ok(12) || !(ok(23) || ok(24))) return false;
  const shY = (lm[11].y + lm[12].y) / 2, hipY = ok(23) && ok(24) ? (lm[23].y + lm[24].y) / 2 : (ok(23) ? lm[23] : lm[24]).y;
  if (hipY <= shY) return false;
  if (lm[0] && lm[0].v > 0.5 && lm[0].y > shY + (hipY - shY) * 0.3) return false;
  return true;
}
export function biggest(poses) {
  let best = null, bs = -1;
  for (const lm of poses) {
    if (!plausible(lm)) continue;
    let x1 = 1, y1 = 1, x2 = 0, y2 = 0;
    for (const p of lm) if (visL(p)) { x1 = Math.min(x1, p.x); y1 = Math.min(y1, p.y); x2 = Math.max(x2, p.x); y2 = Math.max(y2, p.y); }
    const s = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
    if (s > bs) { bs = s; best = lm; }
  }
  return best ? [best] : [];
}

// Torwart-Teile aus den Punkten: Kopf, Schultern, Handschuhe, Schienen (alles in Anteilen des Videobildes)
// aspect = Breite/Höhe des Videos (für Abstände)
// Leere Person (alle Punkte unsichtbar) – wenn nur die markierten Teile (Kopf, Handschuhe) bekannt sind
const EMPTY = Array.from({ length: 33 }, () => ({ x: 0, y: 0, v: 0 }));
// parts = von Hand markierte und verfolgte Teile { head, gL, gR, unit } (Anteile des Videobildes) – ersetzen die
// geschätzten Positionen von Kopf und Handschuhen (die Verfolgung ist da zuverlässiger als die Skelett-Erkennung)
export function goalieParts(lm, aspect, parts = null) {
  const mean = (ids, f = visL) => { const ps = ids.map((j) => lm[j]).filter(f); if (!ps.length) return null; return { x: ps.reduce((a, p) => a + p.x, 0) / ps.length, y: ps.reduce((a, p) => a + p.y, 0) / ps.length }; };
  const dist = (a, b) => Math.hypot((b.x - a.x) * aspect, b.y - a.y);   // in Bildhöhen
  const sh = visL(lm[11]) && visL(lm[12]) ? dist(lm[11], lm[12]) : null;
  const unit = sh || (parts && parts.unit) || 0.12;                      // Schulterbreite als Maßstab
  const out = { unit };
  // Kopf: Mittelpunkt aus Nase, Augen, Ohren; Größe aus dem Ohrabstand oder der Schulterbreite
  const head = mean([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  if (head) {
    const ears = visL(lm[7]) && visL(lm[8]) ? dist(lm[7], lm[8]) : 0;
    out.head = { x: head.x, y: head.y, r: Math.max(ears * 0.75, unit * 0.38) };
  }
  if (sh) out.shoulders = [lm[11], lm[12]];
  // Handschuhe: Mitte aus Handgelenk, kleinem Finger, Zeigefinger und Daumen
  for (const [key, ids] of [['gloveL', [15, 17, 19, 21]], ['gloveR', [16, 18, 20, 22]]]) {
    const c = mean(ids);
    if (c) out[key] = { x: c.x, y: c.y, s: unit * 0.75 };
  }
  // Schienen: vom Knie (etwas darüber) bis zur Fußspitze, so breit wie gut die halbe Schulterbreite
  // Die Schienen verdecken die Beine: Knie und Knöchel werden oft zu hoch geschätzt – darum großzügig nach unten
  // verlängern. Eine Schiene ist etwa so breit wie eine halbe bis ganze Schulterbreite.
  const legOk = (p) => p && p.v > 0.03 && p.x > -0.1 && p.x < 1.1 && p.y > -0.1 && p.y < 1.2;
  for (const [key, kn, an, toe, hip] of [['padL', 25, 27, 31, 23], ['padR', 26, 28, 32, 24]]) {
    if (!legOk(lm[kn]) || !legOk(lm[an])) continue;
    const K = lm[kn], A = lm[an], T = legOk(lm[toe]) ? lm[toe] : A;
    const H = legOk(lm[hip]) ? lm[hip] : null;
    if (A.y - K.y < unit * 0.15) continue;                         // Unterschenkel nicht sinnvoll erkannt
    // oberes Ende: ein Stück über dem Knie Richtung Hüfte (Oberschenkelschutz der Schiene)
    const top = H ? { x: K.x + (H.x - K.x) * 0.35, y: K.y + (H.y - K.y) * 0.35 } : K;
    const low = { x: (A.x * 2 + T.x) / 3, y: Math.max(A.y, T.y) };
    const bottom = { x: low.x + (low.x - K.x) * 0.2, y: low.y + (low.y - K.y) * 0.22 };
    // unplausibel lange Schienen (Fehlerkennung) weglassen: eine Schiene ist höchstens ~2,6 Schulterbreiten lang
    if (Math.hypot((bottom.x - top.x) * aspect, bottom.y - top.y) > unit * 2.6) continue;
    out[key] = { top, knee: K, bottom, w: unit * 0.8 };
  }
  if (parts) {
    if (parts.head) out.head = { x: parts.head.x, y: parts.head.y, r: out.head ? out.head.r : unit * 0.38 };
    if (parts.gL) out.gloveL = { x: parts.gL.x, y: parts.gL.y, s: unit * 0.75 };
    if (parts.gR) out.gloveR = { x: parts.gR.x, y: parts.gR.y, s: unit * 0.75 };
  }
  return out;
}

// Umriss einer Schiene als Punkte (Viereck entlang des Beins) – in Anteilen des Videobildes
function padPoly(p, aspect) {
  const dx = (p.bottom.x - p.top.x) * aspect, dy = p.bottom.y - p.top.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len, ny = dx / len;                // Senkrechte (in Bildhöhen)
  const hw = p.w / 2;
  const off = (q, s) => ({ x: q.x + (nx * hw * s) / aspect, y: q.y + ny * hw * s });
  return [off(p.top, 1), off(p.bottom, 1), off(p.bottom, -1), off(p.top, -1)];
}

// Zeichnen. rect = Videobild in Pixeln.
// opts: { trails: Map, gloves, shoulders, goalie (Kopf, Handschuhe, Schienen als Formen), all (alle Personen) }
export function drawPose(ctx, rect, poses, opts = {}) {
  const X = (p) => rect.x + p.x * rect.w, Y = (p) => rect.y + p.y * rect.h;
  const k = Math.max(0.6, rect.w / 900);
  const aspect = rect.w / (rect.h || 1);
  let list = opts.all ? poses : biggest(poses);
  if (!list.length && opts.goalie && opts.parts) list = [EMPTY];
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  // Spuren (Bewegungsablauf von Händen und Füßen)
  if (opts.trails) {
    for (const [key, pts] of opts.trails) {
      if (pts.length < 2) continue;
      const col = key.endsWith('l') ? POSE_COLORS.l : POSE_COLORS.r;
      for (let i = 1; i < pts.length; i++) {
        ctx.strokeStyle = col;
        ctx.globalAlpha = 0.15 + 0.7 * (i / pts.length);
        ctx.lineWidth = 3 * k;
        ctx.beginPath(); ctx.moveTo(X(pts[i - 1]), Y(pts[i - 1])); ctx.lineTo(X(pts[i]), Y(pts[i])); ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }
  const label = (txt, x, y, color) => {
    const size = Math.round(14 * k);
    ctx.font = `700 ${size}px "Segoe UI", system-ui, sans-serif`;
    const tw = ctx.measureText(txt).width;
    ctx.fillStyle = 'rgba(8,10,14,0.75)';
    ctx.fillRect(x - tw / 2 - 5 * k, y - size - 3 * k, tw + 10 * k, size + 6 * k);
    ctx.fillStyle = color; ctx.textAlign = 'center'; ctx.textBaseline = 'bottom';
    ctx.fillText(txt, x, y + 2 * k);
    ctx.textAlign = 'start';
  };
  for (const lm of list) {
    // Knochen (bei Torwart-Ansicht dünner, die Ausrüstung steht im Vordergrund)
    const thin = opts.goalie ? 0.6 : 1;
    for (const [a, b, side] of BONES) {
      if (!vis(lm[a]) || !vis(lm[b])) continue;
      ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.lineWidth = 6 * k * thin;
      ctx.beginPath(); ctx.moveTo(X(lm[a]), Y(lm[a])); ctx.lineTo(X(lm[b]), Y(lm[b])); ctx.stroke();
      ctx.strokeStyle = POSE_COLORS[side]; ctx.lineWidth = 3.2 * k * thin;
      ctx.beginPath(); ctx.moveTo(X(lm[a]), Y(lm[a])); ctx.lineTo(X(lm[b]), Y(lm[b])); ctx.stroke();
    }
    for (const j of JOINTS) {
      const p = lm[j];
      if (!vis(p) || (opts.goalie && j <= 10)) continue;
      const r = (BIG.has(j) ? 6.5 : 4.5) * k * thin;
      ctx.fillStyle = j % 2 ? POSE_COLORS.l : POSE_COLORS.r;
      ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5 * k;
      ctx.beginPath(); ctx.arc(X(p), Y(p), r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    // Torwart: Kopf, Handschuhe, Schienen
    if (opts.goalie) {
      const g = goalieParts(lm, aspect, opts.parts);
      const H = rect.h;
      for (const key of ['padL', 'padR']) {
        const pd = g[key]; if (!pd) continue;
        const poly = padPoly(pd, aspect);
        const col = key === 'padL' ? POSE_COLORS.l : POSE_COLORS.r;
        ctx.fillStyle = col + '33'; ctx.strokeStyle = col; ctx.lineWidth = 3 * k;
        ctx.beginPath(); poly.forEach((q, i) => (i ? ctx.lineTo(X(q), Y(q)) : ctx.moveTo(X(q), Y(q)))); ctx.closePath(); ctx.fill(); ctx.stroke();
        // Knie-Punkt
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(X(pd.knee), Y(pd.knee), 4 * k, 0, Math.PI * 2); ctx.fill();
      }
      for (const key of ['gloveL', 'gloveR']) {
        const gl = g[key]; if (!gl) continue;
        const col = key === 'gloveL' ? POSE_COLORS.l : POSE_COLORS.r;
        const sz = gl.s * H;
        ctx.fillStyle = col + '40'; ctx.strokeStyle = col; ctx.lineWidth = 3.5 * k;
        ctx.beginPath(); ctx.roundRect ? ctx.roundRect(X(gl) - sz / 2, Y(gl) - sz / 2, sz, sz, sz * 0.18) : ctx.rect(X(gl) - sz / 2, Y(gl) - sz / 2, sz, sz);
        ctx.fill(); ctx.stroke();
      }
      if (g.head) {
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3 * k; ctx.fillStyle = 'rgba(255,255,255,0.15)';
        ctx.beginPath(); ctx.arc(X(g.head), Y(g.head), g.head.r * H, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }
      if (g.shoulders) {
        const [a, b] = g.shoulders;
        ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4 * k;
        ctx.beginPath(); ctx.moveTo(X(a), Y(a)); ctx.lineTo(X(b), Y(b)); ctx.stroke();
      }
      // Kopf über der Mitte zwischen den Schultern? (seitliche Neigung)
      if (g.head && g.shoulders && opts.headLine) {
        const m = { x: (g.shoulders[0].x + g.shoulders[1].x) / 2, y: (g.shoulders[0].y + g.shoulders[1].y) / 2 };
        ctx.setLineDash([6 * k, 5 * k]); ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2 * k;
        ctx.beginPath(); ctx.moveTo(X(m), Y(m)); ctx.lineTo(X(g.head), Y(g.head)); ctx.stroke(); ctx.setLineDash([]);
      }
    }
    // Hilfslinien mit Winkel: Handschuhe und Schultern
    const helper = (a, b, color, name) => {
      if (!a || !b) return;
      const deg = tilt(a, b, aspect);
      const ok = Math.abs(deg) <= 5;
      const col = opts.labels ? color : ok ? '#2ecc71' : Math.abs(deg) <= 12 ? '#f1c40f' : '#e74c3c';   // ohne Text: Farbe zeigt, ob gerade
      ctx.setLineDash([8 * k, 6 * k]);
      ctx.strokeStyle = col; ctx.lineWidth = 2.8 * k;
      const ax = X(a), ay = Y(a), bx = X(b), by = Y(b);
      const ex = (bx - ax) * 0.15, ey = (by - ay) * 0.15;
      ctx.beginPath(); ctx.moveTo(ax - ex, ay - ey); ctx.lineTo(bx + ex, by + ey); ctx.stroke();
      ctx.setLineDash([]);
      if (opts.labels) label(`${name} ${Math.abs(deg).toFixed(0)}°`, (ax + bx) / 2, Math.min(ay, by) - 14 * k, ok ? '#2ecc71' : Math.abs(deg) <= 12 ? '#f1c40f' : '#e74c3c');
    };
    const gp = opts.goalie ? goalieParts(lm, aspect, opts.parts) : null;
    const gL = gp ? gp.gloveL : vis(lm[P.lWr]) && lm[P.lWr], gR = gp ? gp.gloveR : vis(lm[P.rWr]) && lm[P.rWr];
    if (opts.gloves !== false) helper(gL, gR, '#f1c40f', 'Handschuhe');
    if (opts.shoulders) helper(vis(lm[P.lSh]) && lm[P.lSh], vis(lm[P.rSh]) && lm[P.rSh], '#e0e0e0', 'Schultern');
  }
  ctx.restore();
}

// Spuren fortschreiben: Hände (Handgelenke) und Füße (Knöchel) der ersten Person, bis zu `keep` Sekunden
export function addTrail(trails, poses, t, keep = 3) {
  const lm = biggest(poses)[0];
  const pts = { hl: P.lWr, hr: P.rWr, fl: P.lAn, fr: P.rAn };
  for (const [key, j] of Object.entries(pts)) {
    let arr = trails.get(key);
    if (!arr) { arr = []; trails.set(key, arr); }
    if (arr.length && t < arr[arr.length - 1].t) arr.length = 0;    // zurückgespult
    if (lm && vis(lm[j])) arr.push({ x: lm[j].x, y: lm[j].y, t });
    while (arr.length && t - arr[0].t > keep) arr.shift();
  }
}

// Skelett als normale Zeichnung (Linien, Punkte, Formen, Text) – damit es gespeichert, präsentiert und exportiert wird
export function poseToShapes(poses, aspect, opts = {}) {
  const shapes = [];
  let list = opts.all ? poses : biggest(poses);
  if (!list.length && opts.goalie && opts.parts) list = [EMPTY];
  for (const lm of list) {
    for (const [a, b, side] of BONES) {
      if (!vis(lm[a]) || !vis(lm[b])) continue;
      shapes.push({ type: 'line', pts: [{ x: lm[a].x, y: lm[a].y }, { x: lm[b].x, y: lm[b].y }], color: POSE_COLORS[side], w: opts.goalie ? 2 : 3, dash: false });
    }
    if (!opts.goalie) {
      for (const j of JOINTS) {
        const p = lm[j];
        if (!vis(p)) continue;
        const r = BIG.has(j) ? 0.008 : 0.006;
        shapes.push({ type: 'ellipse', pts: [{ x: p.x - r, y: p.y - r * aspect }, { x: p.x + r, y: p.y + r * aspect }], color: j % 2 ? POSE_COLORS.l : POSE_COLORS.r, w: 3, dash: false });
      }
    }
    let gL = vis(lm[P.lWr]) && lm[P.lWr], gR = vis(lm[P.rWr]) && lm[P.rWr];
    if (opts.goalie) {
      const g = goalieParts(lm, aspect, opts.parts);
      for (const key of ['padL', 'padR']) {
        const pd = g[key]; if (!pd) continue;
        const poly = padPoly(pd, aspect);
        shapes.push({ type: 'free', pts: [...poly, poly[0]].map((q) => ({ x: q.x, y: q.y })), color: key === 'padL' ? POSE_COLORS.l : POSE_COLORS.r, w: 3, dash: false });
      }
      for (const key of ['gloveL', 'gloveR']) {
        const gl = g[key]; if (!gl) continue;
        const hx = gl.s / 2 / aspect, hy = gl.s / 2;
        shapes.push({ type: 'rect', pts: [{ x: gl.x - hx, y: gl.y - hy }, { x: gl.x + hx, y: gl.y + hy }], color: key === 'gloveL' ? POSE_COLORS.l : POSE_COLORS.r, w: 4, dash: false });
      }
      if (g.head) shapes.push({ type: 'ellipse', pts: [{ x: g.head.x - g.head.r / aspect, y: g.head.y - g.head.r }, { x: g.head.x + g.head.r / aspect, y: g.head.y + g.head.r }], color: '#ffffff', w: 3, dash: false });
      if (g.shoulders) shapes.push({ type: 'line', pts: g.shoulders.map((q) => ({ x: q.x, y: q.y })), color: '#ffffff', w: 4, dash: false });
      gL = g.gloveL || null; gR = g.gloveR || null;
    }
    if (gL && gR) {
      const deg = Math.abs(tilt(gL, gR, aspect));
      shapes.push({ type: 'line', pts: [{ x: gL.x, y: gL.y }, { x: gR.x, y: gR.y }], color: deg <= 5 ? '#2ecc71' : deg <= 12 ? '#f1c40f' : '#e74c3c', w: 3, dash: true });
      if (opts.labels) shapes.push({ type: 'text', pts: [{ x: (gL.x + gR.x) / 2 - 0.05, y: Math.min(gL.y, gR.y) - 0.09 }], color: '#f1c40f', size: 24, style: 'dark', text: `Handschuhe ${deg.toFixed(0)}°` });
    }
  }
  return shapes;
}
