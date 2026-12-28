// TAGGO – Automatisch taggen (Beta)
//
// Erkennt in einem Spielvideo ohne Internet:
//   • wann das eigene Team offensiv (im Angriffsdrittel) oder defensiv (im eigenen Drittel) ist
//   • Bullys (Spiel steht still, dann geht es schlagartig los) – mit Ort (Mitte, Angriffs-, Verteidigungsdrittel …)
//   • Tor / Gegentor als VORSCHLAG: Mittelbully mitten im Drittel nach längerer Unterbrechung
//     (Achtung: auch nach einer Fehlentscheidung kann es ein Mittelbully geben – darum nur Vorschlag)
//
// So funktioniert es (vereinfacht):
//   • Das Video wird in kleinen Bildern (160×90) alle 0,4 s angesehen.
//   • Kameraschwenk: Wie weit sich das Bild verschiebt, ergibt die Kameraposition. Daraus und aus der Stelle,
//     an der sich im Bild am meisten bewegt, folgt, wo auf dem Eis gespielt wird (links … rechts).
//   • Spielrichtung: Der eigene Torwart steht (im Gegensatz zu den Feldspielern) meist still. Am Ende des Eises,
//     an dem viel stillstehende Farbe des eigenen Teams zu sehen ist, steht das eigene Tor. Das wird für jeden
//     Abschnitt (Drittel, getrennt durch lange Pausen) neu bestimmt – so ist der Seitenwechsel automatisch drin.
//
// Die Rechnungen (analyze…) sind reine Funktionen ohne Browser – sie lassen sich in Node testen.

import { sizeOf } from './scoreboard.js?v=my7pbrlx';

export const FW = 160, FH = 90;      // Größe der Analysebilder
export const STEP = 0.4;             // Abstand der Analysebilder in Sekunden

// ------------------------------------------------------------------ Farben
export function hexToRgb(hex) {
  const h = String(hex || '#2f8cff').replace('#', '');
  const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0');
  return [parseInt(f.slice(0, 2), 16), parseInt(f.slice(2, 4), 16), parseInt(f.slice(4, 6), 16)];
}
// Ähnlichkeit zur Trikotfarbe: Farbton zählt stärker als Helligkeit (Hallenlicht schwankt)
// Ohne genaue Farbe: „dunkles Trikot“ (Heimteam). Spielt das eigene Team hell, verfolgt TAGGO das dunkle
// Team (den Gegner) und dreht die Richtung um – weiße Trikots auf weißem Eis sind kaum zu unterscheiden.
function darkMatcher() {
  return (r, g, b) => (r * 77 + g * 151 + b * 28) >> 8 < 95;
}
function colorMatcher(rgb) {
  if (!rgb) return darkMatcher();
  const [R, G, B] = rgb;
  const sum = R + G + B + 1;
  const cr = R / sum, cg = G / sum;
  const bright = sum / 3;
  const grey = Math.max(R, G, B) - Math.min(R, G, B) < 40;   // Weiß, Schwarz, Grau: Helligkeit entscheidet
  return (r, g, b) => {
    const s = r + g + b + 1;
    if (grey) {
      const sat = Math.max(r, g, b) - Math.min(r, g, b);
      return sat < 45 && Math.abs(s / 3 - bright) < (bright > 170 ? 22 : 45);
    }
    const dr = r / s - cr, dg = g / s - cg;
    return dr * dr + dg * dg < 0.0028 && Math.abs(s / 3 - bright) < 90;
  };
}

// ------------------------------------------------------------------ ein Bild
// rgba: Uint8ClampedArray (FW×FH×4). Liefert Grauwerte und Maske der Trikotfarbe.
function prep(rgba, match, yMin = 0) {
  const n = FW * FH, i0 = yMin * FW;
  const gray = new Uint8Array(n), mine = new Uint8Array(n);
  for (let i = 0, o = 0; i < n; i++, o += 4) {
    const r = rgba[o], g = rgba[o + 1], b = rgba[o + 2];
    gray[i] = (r * 77 + g * 151 + b * 28) >> 8;
    mine[i] = i >= i0 && match(r, g, b) ? 1 : 0;
  }
  return { gray, mine };
}

// Verschiebung des Bildinhalts zwischen zwei Bildern (Kameraschwenk), grob auf halber Auflösung
// prev = Verschiebung beim letzten Bild: Die Kamera schwenkt gleichmäßig, große Sprünge sind unwahrscheinlich
function shift(a, b, prev = 0) {
  const sw = FW >> 1, sh = FH >> 1;
  const half = (g) => {
    const o = new Int16Array(sw * sh);
    for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
      const i = (y * 2) * FW + x * 2;
      o[y * sw + x] = (g[i] + g[i + 1] + g[i + FW] + g[i + FW + 1]) >> 2;
    }
    return o;
  };
  const A = half(a), B = half(b);
  let best = Infinity, bx = 0, by = 0;
  const MX = 40, MY = 4;
  for (let dy = -MY; dy <= MY; dy++) {
    for (let dx = -MX; dx <= MX; dx++) {
      let s = 0, c = 0;
      for (let y = 6; y < sh - 6; y += 2) {
        const yy = y + dy;
        if (yy < 0 || yy >= sh) continue;
        for (let x = 2; x < sw - 2; x += 2) {
          const xx = x + dx;
          if (xx < 0 || xx >= sw) continue;
          const d = Math.abs(A[y * sw + x] - B[yy * sw + xx]); s += d < 40 ? d : 40; c++;   // gedeckelt: Spieler stören weniger
        }
      }
      if (c > 120) { s = s / c + 0.03 * Math.max(0, Math.abs(dx - prev / 2) - 8) + 0.2 * Math.abs(dy); if (s < best) { best = s; bx = dx; by = dy; } }
    }
  }
  return { dx: bx * 2, dy: by * 2 };
}

// ------------------------------------------------------------------ Analyse über das ganze Video
// myColor = genaue Trikotfarbe oder leer → dunkles Team (oben im Bild sitzen oft dunkle Zuschauer: oberes Fünftel weglassen)
export function createAnalyzer({ myColor = null } = {}) {
  const match = colorMatcher(myColor ? hexToRgb(myColor) : null);
  const yMin = myColor ? 0 : Math.round(FH * 0.2);
  let prev = null, cam = 0, lastDx = 0;
  const frames = [];
  return {
    // ein Analysebild hinzufügen (Zeit t in Sekunden)
    push(t, rgba) {
      const cur = prep(rgba, match, yMin);
      let dx = 0, dy = 0, motion = 0, mx = FW / 2, myStatic = 0, myStaticX = 0, myCount = 0;
      for (let i = 0; i < cur.mine.length; i++) myCount += cur.mine[i];
      if (prev) {
        ({ dx, dy } = shift(prev.gray, cur.gray, lastDx));
        lastDx = dx;
        cam -= dx;                          // Inhalt wandert nach links = Kamera schwenkt nach rechts
        let moving = 0, sx = 0;
        for (let y = 4; y < FH - 4; y++) {
          const py = y - dy;
          if (py < 0 || py >= FH) continue;
          for (let x = 4; x < FW - 4; x++) {
            const px = x - dx;
            if (px < 0 || px >= FW) continue;
            const i = y * FW + x, j = py * FW + px;
            if (Math.abs(cur.gray[i] - prev.gray[j]) > 28) { moving++; sx += x; }
            if (cur.mine[i] && prev.mine[j]) { myStatic++; myStaticX += x; }
          }
        }
        motion = moving / (FW * FH);
        if (moving > 12) mx = sx / moving;
        if (myStatic) myStaticX /= myStatic;
      }
      // Ort des Spiels in „Eis-Koordinaten“ (Bildpunkte seit Beginn): Kamera + Bewegungsschwerpunkt
      // Teamfarbe je Bildspalte (für den Torwart: steht immer an derselben Stelle auf dem Eis)
      const cols = new Uint8Array(FW);
      for (let x = 0; x < FW; x++) { let c = 0; for (let y = 0; y < FH; y++) c += cur.mine[y * FW + x]; cols[x] = c > 255 ? 255 : c; }
      frames.push({ t, cam, pos: cam + (mx - FW / 2), motion, myCount, myStatic, myStaticPos: cam + (myStaticX - FW / 2), dx, cols });
      prev = cur;
    },
    frames: () => frames,
    finish: (opts) => evaluate(frames, opts)
  };
}

// Kennzahlen → Ereignisse
// opts.opponent = true: die verfolgte Farbe ist der Gegner (eigenes Team hell) → Richtung umdrehen
// opts.board = Ergebnis von evaluateBoard (Anzeigetafel): Tore und Bullys kommen dann von dort; opts.home = wir sind Heim
export function evaluate(frames, opts = {}) {
  const out = { offense: [], defense: [], faceoffs: [], goals: [], segments: [], goalie: [] };
  if (frames.length < 10) return out;
  const n = frames.length;
  const med = (arr) => { const s = arr.slice().sort((a, b) => a - b); return s.length ? s[s.length >> 1] : 0; };
  const pct = (arr, p) => { const s = arr.slice().sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))] : 0; };

  // geglättete Bewegung
  const mot = frames.map((f, i) => {
    let s = 0, c = 0;
    for (let k = Math.max(1, i - 2); k <= Math.min(n - 1, i + 2); k++) { s += frames[k].motion; c++; }
    return c ? s / c : 0;
  });
  const active = med(mot.filter((m) => m > 0));
  const still = (i) => mot[i] < active * 0.38;

  // ---- Abschnitte (Drittel): getrennt durch lange Ruhe (≥ 120 s, z. B. Drittelpause/Eisbereitung)
  const segs = [];
  let segStart = 0, quietFrom = -1;
  for (let i = 0; i < n; i++) {
    if (i > 0 && frames[i].t - frames[i - 1].t > 30) {   // hier wurde eine Pause weggeschnitten
      segs.push([segStart, quietFrom >= 0 ? Math.max(segStart, quietFrom - 1) : i - 1]);
      segStart = i; quietFrom = -1;
    }
    if (still(i)) { if (quietFrom < 0) quietFrom = i; }
    else {
      if (quietFrom >= 0 && frames[i].t - frames[quietFrom].t >= 120) {
        if (quietFrom > segStart) segs.push([segStart, quietFrom]);
        segStart = i;
      }
      quietFrom = -1;
    }
  }
  segs.push([segStart, quietFrom >= 0 && frames[n - 1].t - frames[quietFrom].t >= 120 ? quietFrom : n - 1]);

  for (const [a, b] of segs) {
    if (frames[b].t - frames[a].t < 60) continue;
    // ---- Ort 0 (links) … 1 (rechts), mit gleitendem Bereich (±90 s), damit Fehler beim Schwenk nicht wachsen
    const r = new Array(b - a + 1);
    for (let i = a; i <= b; i++) {
      let lo = i, hi = i;
      while (lo > a && frames[i].t - frames[lo - 1].t <= 90) lo--;
      while (hi < b && frames[hi + 1].t - frames[i].t <= 90) hi++;
      const win = []; for (let k = lo; k <= hi; k++) if (!still(k)) win.push(frames[k].pos);
      if (win.length < 8) { r[i - a] = 0.5; continue; }
      const L = pct(win, 0.03), R = pct(win, 0.97);
      r[i - a] = R - L < 20 ? 0.5 : Math.min(1, Math.max(0, (frames[i].pos - L) / (R - L)));
    }
    // ---- Spielrichtung über den eigenen Torwart: Er steht (anders als die Feldspieler) fast immer an derselben
    // Stelle auf dem Eis. Für jede Stelle wird gezählt, wie oft dort Teamfarbe zu sehen ist, wenn die Stelle im Bild ist.
    // Am Ende mit der „treuesten“ Teamfarbe steht das eigene Tor.
    const posAct = []; for (let i = a; i <= b; i++) if (!still(i)) posAct.push(frames[i].pos);
    const gL = pct(posAct, 0.03), gR = pct(posAct, 0.97);
    const BIN = 3, hits = new Map(), seen = new Map();
    for (let i = a; i <= b; i++) {
      const f = frames[i];
      if (still(i) || !f.cols) continue;
      for (let x = 0; x < FW; x += 1) {
        const k = Math.round((f.cam + x - FW / 2) / BIN);
        seen.set(k, (seen.get(k) || 0) + 1);
        if (f.cols[x] >= 2) hits.set(k, (hits.get(k) || 0) + 1);
      }
    }
    let left = 0, right = 0;
    for (const [k, nSeen] of seen) {
      if (nSeen < 15) continue;
      const ratio = (hits.get(k) || 0) / nSeen;
      const rr = gR - gL < 20 ? 0.5 : (k * BIN - gL) / (gR - gL);
      if (rr < 0.25) left = Math.max(left, ratio); else if (rr > 0.75) right = Math.max(right, ratio);
    }
    const sure = Math.abs(left - right) / Math.max(1, left + right);
    // Tor der verfolgten Farbe links → sie greift nach rechts an (beim Gegner umgekehrt)
    const attackRight = opts.attackRight != null ? opts.attackRight : (left >= right) !== !!opts.opponent;
    out.segments.push({ start: frames[a].t, end: frames[b].t, attackRight, sure });

    // ---- offensiv / defensiv: Spiel im Angriffs- bzw. Verteidigungsdrittel (geglättet, mindestens 4 s)
    const zoneOf = (rr) => (rr > 0.66 ? (attackRight ? 'off' : 'def') : rr < 0.34 ? (attackRight ? 'def' : 'off') : 'mid');
    const zones = [];
    for (let i = a; i <= b; i++) {
      const w = []; for (let k = Math.max(a, i - 3); k <= Math.min(b, i + 3); k++) w.push(r[k - a]);
      zones.push(still(i) ? 'stop' : zoneOf(med(w)));
    }
    let cur = null, from = 0;
    const close = (i) => {
      if (cur === 'off' || cur === 'def') {
        const s = frames[a + from].t, e = frames[a + i - 1].t;
        if (e - s >= 4) (cur === 'off' ? out.offense : out.defense).push({ start: s, end: e });
      }
    };
    for (let i = 0; i < zones.length; i++) {
      let z = zones[i];
      if (z === 'stop' && cur && cur !== 'stop') z = cur;           // kurze Ruhe unterbricht nicht
      if (z !== cur) { close(i); cur = z; from = i; }
    }
    close(zones.length);
    // kurze Lücken (< 3 s) zwischen gleichen Phasen zusammenfügen
    for (const list of [out.offense, out.defense]) {
      for (let k = list.length - 1; k > 0; k--) if (list[k].start - list[k - 1].end < 3) { list[k - 1].end = list[k].end; list.splice(k, 1); }
    }

    // ---- Torwart-Szenen: das Spiel ist ganz nah an einem Tor (äußerste ~13 % der Eisfläche) – Schüsse, Gedränge,
    // Torwart spielt den Puck oder ist hinter dem Tor. Steht das Spiel direkt danach (Pfiff), hat er den Puck
    // vermutlich festgehalten oder es fiel ein Tor. opts.goalie: 'mine' | 'theirs' | 'both'
    if (opts.goalie) {
      const ownLeft = !attackRight;   // eigenes Tor links, wenn wir nach rechts angreifen
      const want = (rr) => {
        const nearL = rr < 0.13, nearR = rr > 0.87;
        if (!nearL && !nearR) return null;
        const mine = nearL === ownLeft;
        if (opts.goalie === 'mine' && !mine) return null;
        if (opts.goalie === 'theirs' && mine) return null;
        return mine ? 'mine' : 'theirs';
      };
      let gs = -1, gw = null;
      const closeG = (i) => {
        if (gs < 0) return;
        const s = frames[a + gs].t, e = frames[a + i - 1].t;
        if (e - s >= 1.6) {
          // Spiel steht kurz danach still? → Puck festgehalten / Pfiff
          let stop = false;
          for (let k = a + i; k < Math.min(b, a + i + 5); k++) if (still(k)) { stop = true; break; }
          out.goalie.push({ start: s, end: e, who: gw, stop });
        }
        gs = -1; gw = null;
      };
      for (let i = 0; i <= b - a; i++) {
        const w = []; for (let k = Math.max(a, a + i - 2); k <= Math.min(b, a + i + 2); k++) w.push(r[k - a]);
        const g = still(a + i) ? null : want(med(w));
        if (g && g === gw) continue;
        closeG(i);
        if (g) { gs = i; gw = g; }
      }
      closeG(b - a + 1);
      // kurze Lücken (< 3 s) zwischen Szenen am selben Tor zusammenfügen
      for (let k = out.goalie.length - 1; k > 0; k--) {
        const p = out.goalie[k - 1], q = out.goalie[k];
        if (p.who === q.who && q.start - p.end < 3) { p.end = q.end; p.stop = q.stop; out.goalie.splice(k, 1); }
      }
    }

    const zoneAt = (rr) => (Math.abs(rr - 0.5) < 0.09 ? 'Mitte' : zoneOf(rr) === 'off' ? 'Angriffsdrittel' : zoneOf(rr) === 'def' ? 'Verteidigungsdrittel' : 'neutrale Zone');
    // ---- Mit Anzeigetafel: Bully = Spieluhr läuft wieder an (Ort aus dem Bild)
    if (opts.board) {
      for (const t of opts.board.faceoffs || []) {
        if (t < frames[a].t - 1 || t > frames[b].t + 1) continue;
        let i = a; while (i < b && frames[i + 1].t <= t + 0.6) i++;   // etwas nach dem Anpfiff: dort steht die Kamera
        const rr = r[i - a];
        out.faceoffs.push({ t, zone: zoneAt(rr), side: rr > 0.5 ? 'rechts' : 'links', board: true });
      }
      continue;
    }

    // ---- Bullys ohne Anzeigetafel: Vor dem Bully steht die Kamera auf dem Bullypunkt still und die Spieler bewegen
    // sich kaum (Aufstellen) – mindestens 2 s. Danach geht es los: mehr Bewegung oder die Kamera schwenkt wieder
    // (innerhalb von 4 s). Mindestens 15 s nach dem letzten Bully. (Abgestimmt mit getaggten Bullys eines Spiels.)
    const FO = { S: 2, M: 0.5, B: 1, W: 6, P: 2, ...(opts.foParams || {}) };
    const quietFo = (i) => Math.abs(frames[i].dx || 0) <= FO.P && mot[i] < active * FO.M;
    let first = true, qStart = -1, lastFo = -Infinity;
    for (let i = a; i <= b; i++) {
      if (quietFo(i)) { if (qStart < 0) qStart = i; continue; }
      if (qStart >= 0) {
        const pause = frames[i].t - frames[qStart].t;
        let burst = false;
        for (let j = i; j <= b && frames[j].t - frames[i].t <= FO.W; j++) if (mot[j] > active * FO.B || Math.abs(frames[j].dx || 0) > 4) { burst = true; break; }
        if (pause >= FO.S && burst && frames[i].t - lastFo >= 15) {
          lastFo = frames[i].t;
          const rr = r[i - a];
          const side = rr > 0.5 ? 'rechts' : 'links';
          const zone = zoneAt(rr);
          const fo = { t: frames[i].t, zone, side, pause };
          out.faceoffs.push(fo);
          // ---- Tor-Vorschlag: Mittelbully, das nicht das erste im Abschnitt (Drittelbeginn) ist.
          // Ein Mittelbully gibt es fast nur nach einem Tor (selten auch nach einer Fehlentscheidung) – darum Vorschlag.
          // Nach dem Tor wird oft gejubelt (Bewegung!), die Ruhe vor dem Bully kann also kurz sein.
          if (zone === 'Mitte' && !first) {
            // Wer war kurz vor der Unterbrechung im Angriff?
            let off = 0, def = 0;
            for (let k = Math.max(a, qStart - 40); k < qStart; k++) { const z = zones[k - a]; if (z === 'off') off++; else if (z === 'def') def++; }
            // Torzeitpunkt: letzte Spielphase vor der Unterbrechung (Jubel kann bis zu ~40 s dauern)
            let k = qStart - 1;
            while (k > a && frames[qStart].t - frames[k].t < 45 && zones[k - a] !== 'off' && zones[k - a] !== 'def') k--;
            const goalT = zones[k - a] === 'off' || zones[k - a] === 'def' ? frames[k].t : frames[qStart].t;
            out.goals.push({ t: goalT, mine: off >= def, sure: Math.abs(off - def) / Math.max(1, off + def), pause });
          }
          first = false;
        }
      }
      qStart = -1;
    }
  }
  // ---- Mit Anzeigetafel: Tore kommen von dort – und man weiß sicher, wer getroffen hat
  if (opts.board) {
    for (const g of opts.board.goals || []) out.goals.push({ t: g.t, mine: g.home === !!opts.home, sure: 1, board: true });
    // Bullys außerhalb der erkannten Abschnitte (z. B. Drittelbeginn) ohne Ort dazunehmen
    for (const t of opts.board.faceoffs || []) if (!out.faceoffs.some((f) => Math.abs(f.t - t) < 0.5)) out.faceoffs.push({ t, zone: '', side: '', board: true });
    out.faceoffs.sort((x, y) => x.t - y.t);
  }
  return out;
}

// ------------------------------------------------------------------ Bilder aus dem Video holen (Browser)
// Holt nacheinander kleine Bilder per Springen im Video. Funktioniert am PC und auf dem iPad.
// ranges = Teile, die angesehen werden sollen (ohne weggeschnittene Bereiche); ohne Angabe das ganze Video
// boxes = markierte Felder der Anzeigetafel { home, away, clock } (Anteile 0…1 des Bildes) → zusätzlich board-Graubilder
export async function* grabFrames(url, { ranges = null, step = STEP, signal, boxes = null } = {}) {
  const v = document.createElement('video');
  v.muted = true; v.preload = 'auto'; v.playsInline = true; v.crossOrigin = 'anonymous';   // sonst darf TAGGO die Bilder am PC nicht auslesen
  v.src = url;
  await new Promise((res, rej) => {
    v.addEventListener('loadeddata', res, { once: true });
    v.addEventListener('error', () => rej(new Error('Das Video lässt sich nicht öffnen.')), { once: true });
  });
  const c = document.createElement('canvas'); c.width = FW; c.height = FH;
  const g = c.getContext('2d', { willReadFrequently: true });
  const keys = boxes ? ['home', 'away', 'clock'].filter((k) => boxes[k]) : [];
  const sz = keys.map(sizeOf), offs = []; let bw = 0; for (const [w] of sz) { offs.push(bw); bw += w; }
  const bc = document.createElement('canvas'); bc.width = Math.max(1, bw); bc.height = Math.max(1, ...sz.map((x) => x[1]));
  const bg = bc.getContext('2d', { willReadFrequently: true });
  const stop = v.duration || 0;
  const list = (ranges && ranges.length ? ranges : [{ s: 0, e: stop }]).map((r) => ({ s: Math.max(0, r.s), e: Math.min(stop, r.e) }));
  try {
    for (const r of list) for (let t = r.s; t < r.e; t += step) {
      if (signal && signal.aborted) return;
      await new Promise((res) => {
        let done = false;
        const fin = () => { if (!done) { done = true; res(); } };
        v.addEventListener('seeked', fin, { once: true });
        setTimeout(fin, 4000);
        v.currentTime = t;
      });
      g.drawImage(v, 0, 0, FW, FH);
      let board = null;
      if (keys.length) {
        const vw = v.videoWidth, vh = v.videoHeight;
        keys.forEach((k, j) => { const b = boxes[k]; bg.drawImage(v, b.x * vw, b.y * vh, b.w * vw, b.h * vh, offs[j], 0, sz[j][0], sz[j][1]); });
        const d = bg.getImageData(0, 0, bc.width, bc.height).data;
        board = { t };
        keys.forEach((k, j) => {
          const [w, h] = sz[j], o = new Uint8Array(w * h);
          for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const q = (y * bc.width + offs[j] + x) * 4; o[y * w + x] = (d[q] * 77 + d[q + 1] * 151 + d[q + 2] * 28) >> 8; }
          board[k] = o;
        });
      }
      yield { t, data: g.getImageData(0, 0, FW, FH).data, board, duration: stop };
    }
  } finally {
    v.removeAttribute('src'); v.load();
  }
}

// Farbe an einer Stelle eines Bildes (für „Trikotfarbe im Video antippen“): Mittelwert 5×5
export function sampleColor(videoEl, nx, ny) {
  const c = document.createElement('canvas');
  c.width = videoEl.videoWidth; c.height = videoEl.videoHeight;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(videoEl, 0, 0);
  const x = Math.round(nx * c.width), y = Math.round(ny * c.height), r = Math.max(2, Math.round(c.width / 400));
  const d = g.getImageData(Math.max(0, x - r), Math.max(0, y - r), 2 * r + 1, 2 * r + 1).data;
  let R = 0, G = 0, B = 0, k = 0;
  for (let i = 0; i < d.length; i += 4) { R += d[i]; G += d[i + 1]; B += d[i + 2]; k++; }
  const h = (v) => Math.round(v / k).toString(16).padStart(2, '0');
  return '#' + h(R) + h(G) + h(B);
}
