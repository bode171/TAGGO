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

let landmarker = null, loading = null, lastTs = 0;

// Programmordner (funktioniert im Windows-Programm und in der Web-App)
const base = () => new URL('../', import.meta.url).href;

export function poseReady() { return !!landmarker; }

export async function loadPose() {
  if (landmarker) return landmarker;
  if (loading) return loading;
  loading = (async () => {
    const vision = await import(base() + 'vendor/mediapipe/vision_bundle.mjs');
    const files = await vision.FilesetResolver.forVisionTasks(base() + 'vendor/mediapipe/wasm');
    const opts = (delegate) => ({
      baseOptions: { modelAssetPath: base() + 'vendor/models/pose_landmarker_full.task', delegate },
      runningMode: 'VIDEO', numPoses: 2,
      minPoseDetectionConfidence: 0.4, minPosePresenceConfidence: 0.4, minTrackingConfidence: 0.4
    });
    try { landmarker = await vision.PoseLandmarker.createFromOptions(files, opts('GPU')); }
    catch (e) { landmarker = await vision.PoseLandmarker.createFromOptions(files, opts('CPU')); }
    return landmarker;
  })();
  try { return await loading; } catch (e) { loading = null; throw e; }
}

// Ein Bild auswerten → Liste von Personen, je 33 Punkte {x, y, v} (Anteile des Videobildes, v = Sichtbarkeit)
export function detectPose(video) {
  if (!landmarker || !video.videoWidth) return [];
  const ts = Math.max(lastTs + 1, Math.round(performance.now()));   // muss immer steigen, auch nach Zurückspulen
  lastTs = ts;
  const r = landmarker.detectForVideo(video, ts);
  return (r.landmarks || []).map((lm) => lm.map((p) => ({ x: p.x, y: p.y, v: p.visibility ?? 1 })));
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

// Zeichnen. rect = Videobild in Pixeln. opts: { trails: Map, gloves: true, shoulders: true }
export function drawPose(ctx, rect, poses, opts = {}) {
  const X = (p) => rect.x + p.x * rect.w, Y = (p) => rect.y + p.y * rect.h;
  const k = Math.max(0.6, rect.w / 900);
  const aspect = rect.w / (rect.h || 1);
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
  for (const lm of poses) {
    // Knochen
    for (const [a, b, side] of BONES) {
      if (!vis(lm[a]) || !vis(lm[b])) continue;
      ctx.strokeStyle = 'rgba(0,0,0,0.55)'; ctx.lineWidth = 6 * k;
      ctx.beginPath(); ctx.moveTo(X(lm[a]), Y(lm[a])); ctx.lineTo(X(lm[b]), Y(lm[b])); ctx.stroke();
      ctx.strokeStyle = POSE_COLORS[side]; ctx.lineWidth = 3.2 * k;
      ctx.beginPath(); ctx.moveTo(X(lm[a]), Y(lm[a])); ctx.lineTo(X(lm[b]), Y(lm[b])); ctx.stroke();
    }
    // Gelenke
    for (const j of JOINTS) {
      const p = lm[j];
      if (!vis(p)) continue;
      const r = (BIG.has(j) ? 6.5 : 4.5) * k;
      ctx.fillStyle = j === 0 ? '#ffffff' : j % 2 ? POSE_COLORS.l : POSE_COLORS.r;
      ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5 * k;
      ctx.beginPath(); ctx.arc(X(p), Y(p), r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    }
    // Hilfslinien mit Winkel: Handschuhe und Schultern
    const helper = (a, b, color, label) => {
      if (!vis(lm[a]) || !vis(lm[b])) return;
      const deg = tilt(lm[a], lm[b], aspect);
      ctx.setLineDash([8 * k, 6 * k]);
      ctx.strokeStyle = color; ctx.lineWidth = 2.4 * k;
      // etwas über die Punkte hinaus verlängern
      const ax = X(lm[a]), ay = Y(lm[a]), bx = X(lm[b]), by = Y(lm[b]);
      const ex = (bx - ax) * 0.15, ey = (by - ay) * 0.15;
      ctx.beginPath(); ctx.moveTo(ax - ex, ay - ey); ctx.lineTo(bx + ex, by + ey); ctx.stroke();
      ctx.setLineDash([]);
      const txt = `${label} ${Math.abs(deg).toFixed(0)}°`;
      const size = Math.round(15 * k);
      ctx.font = `700 ${size}px "Segoe UI", system-ui, sans-serif`;
      const tw = ctx.measureText(txt).width;
      const mx = (ax + bx) / 2, my = Math.min(ay, by) - 12 * k;
      const ok = Math.abs(deg) <= 5;
      ctx.fillStyle = 'rgba(8,10,14,0.78)';
      ctx.fillRect(mx - tw / 2 - 6 * k, my - size - 4 * k, tw + 12 * k, size + 8 * k);
      ctx.fillStyle = ok ? '#2ecc71' : Math.abs(deg) <= 12 ? '#f1c40f' : '#e74c3c';
      ctx.textBaseline = 'bottom'; ctx.textAlign = 'center';
      ctx.fillText(txt, mx, my + 2 * k);
      ctx.textAlign = 'start';
    };
    if (opts.gloves !== false) helper(P.lWr, P.rWr, '#f1c40f', 'Handschuhe');
    if (opts.shoulders) helper(P.lSh, P.rSh, '#e0e0e0', 'Schultern');
  }
  ctx.restore();
}

// Spuren fortschreiben: Hände (Handgelenke) und Füße (Knöchel) der ersten Person, bis zu `keep` Sekunden
export function addTrail(trails, poses, t, keep = 3) {
  const lm = poses[0];
  const pts = { hl: P.lWr, hr: P.rWr, fl: P.lAn, fr: P.rAn };
  for (const [key, j] of Object.entries(pts)) {
    let arr = trails.get(key);
    if (!arr) { arr = []; trails.set(key, arr); }
    if (arr.length && t < arr[arr.length - 1].t) arr.length = 0;    // zurückgespult
    if (lm && vis(lm[j])) arr.push({ x: lm[j].x, y: lm[j].y, t });
    while (arr.length && t - arr[0].t > keep) arr.shift();
  }
}

// Skelett als normale Zeichnung (Linien, Punkte, Text) – damit es gespeichert, präsentiert und exportiert wird
export function poseToShapes(poses, aspect) {
  const shapes = [];
  for (const lm of poses) {
    for (const [a, b, side] of BONES) {
      if (!vis(lm[a]) || !vis(lm[b])) continue;
      shapes.push({ type: 'line', pts: [{ x: lm[a].x, y: lm[a].y }, { x: lm[b].x, y: lm[b].y }], color: POSE_COLORS[side], w: 3, dash: false });
    }
    for (const j of JOINTS) {
      const p = lm[j];
      if (!vis(p)) continue;
      const r = BIG.has(j) ? 0.008 : 0.006;
      shapes.push({ type: 'ellipse', pts: [{ x: p.x - r, y: p.y - r * aspect }, { x: p.x + r, y: p.y + r * aspect }], color: j % 2 ? POSE_COLORS.l : POSE_COLORS.r, w: 3, dash: false });
    }
    if (vis(lm[P.lWr]) && vis(lm[P.rWr])) {
      const a = lm[P.lWr], b = lm[P.rWr];
      shapes.push({ type: 'line', pts: [{ x: a.x, y: a.y }, { x: b.x, y: b.y }], color: '#f1c40f', w: 3, dash: true });
      const deg = Math.abs(tilt(a, b, aspect));
      shapes.push({ type: 'text', pts: [{ x: (a.x + b.x) / 2 - 0.05, y: Math.min(a.y, b.y) - 0.07 }], color: '#f1c40f', size: 24, style: 'dark', text: `Handschuhe ${deg.toFixed(0)}°` });
    }
  }
  return shapes;
}
