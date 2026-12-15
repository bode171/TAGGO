// TAGGO – Anzeigetafel lesen (für jede Liga und jede Kamera)
//
// Man markiert einmal im Bild, wo auf der eingeblendeten Anzeigetafel
//   • die Tore des Heimteams, • die Tore des Gastteams und (optional) • die Spieluhr stehen.
// TAGGO muss die Ziffern dafür nicht „lesen“ können – es reicht zu sehen, WANN sie sich ändern:
//   • Ändert sich die Tor-Zahl und bleibt dann so → Tor (und man weiß sofort, für wen).
//   • Die Spieluhr ändert sich jede Sekunde, solange gespielt wird. Bleibt sie stehen, ist Unterbrechung;
//     läuft sie wieder an, war das (fast immer) ein Bully. Der Torzeitpunkt ist, wann die Uhr vor dem Tor stehen blieb.
// Wiederholungen und Werbung, die die Anzeige verdecken, stören nicht: Gezählt wird nur, wenn die Tor-Felder
// so aussehen wie ein bekannter Spielstand.
//
// Reine Rechnungen ohne Browser – lassen sich in Node testen.

export const BOX = 24;   // jedes markierte Feld wird als 24×24 Graubild angesehen

// Standardgröße eines Feldes, wenn nur getippt (nicht gezogen) wird – Anteil an Bildbreite/-höhe
export const TAP_W = { score: 0.03, clock: 0.055 }, TAP_H = 0.05;

// Unterschied zweier Feld-Bilder = Zahl der Bildpunkte, die sich deutlich geändert haben (Ziffern sind kontrastreich)
const diff = (a, b) => { let s = 0; for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > 35) s++; return s; };
const median = (arr) => { const s = arr.slice().sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

// Folge von Feld-Bildern in lange gleichbleibende Zustände zerlegen (z. B. „Tor-Zahl 2“)
// Liefert pro Bild die Nummer des Zustands (oder -1 = nichts Festes, z. B. Wiederholung) und die Zustände.
function states(samples, T) {
  const n = samples.length;
  const id = new Int32Array(n).fill(-1);
  const st = [];          // { ref, frames, first }
  const find = (v) => { let best = -1, bd = T; for (let k = 0; k < st.length; k++) { const d = diff(v, st[k].ref); if (d < bd) { bd = d; best = k; } } return best; };
  // 1) Kandidaten: Stellen, an denen 8 Bilder hintereinander gleich aussehen
  const RUN = 8;
  let i = 0;
  while (i < n) {
    let j = i + 1;
    while (j < n && diff(samples[j], samples[i]) < T) j++;
    if (j - i >= RUN) {
      const ref = samples[i + ((j - i) >> 1)];
      let k = find(ref);
      if (k < 0) { k = st.length; st.push({ ref, frames: 0, first: i }); }
      for (let q = i; q < j; q++) id[q] = k;
      st[k].frames += j - i;
      i = j;
    } else i++;
  }
  // 2) Lücken: Bilder, die zu einem bekannten Zustand passen, zuordnen
  for (let q = 0; q < n; q++) if (id[q] < 0) { const k = find(samples[q]); if (k >= 0) { id[q] = k; st[k].frames++; } }
  return { id, st };
}

// Gleich bis auf eine kleine Verschiebung (bis 4 Bildpunkte)? – z. B. wenn neben der Zahl ein Logo eingeblendet wird
function sameShifted(a, b, T) {
  for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
    let s = 0, c = 0;
    for (let y = 4; y < BOX - 4; y++) for (let x = 4; x < BOX - 4; x++) { c++; if (Math.abs(a[y * BOX + x] - b[(y + dy) * BOX + x + dx]) > 35) s++; }
    if (s * (BOX * BOX) / c < T) return true;
  }
  return false;
}

// samples: [{ t, home, away, clock? }] – jeweils Uint8Array(BOX*BOX) oder null
// step: Abstand der Bilder in s. Liefert { goals:[{t,tScore,home}], faceoffs:[t], visible:boolean[], running:boolean[] }
export function evaluateBoard(samples, { step = 0.4 } = {}) {
  const out = { goals: [], faceoffs: [], stops: [], visible: [], running: [] };
  const n = samples.length;
  if (n < 50 || !samples[0].home || !samples[0].away) return out;
  // Rauschen (Videokompression) abschätzen → Schwelle für „hat sich geändert“
  // (unteres Fünftel der Unterschiede: die Spieluhr ändert sich oft, das darf die Schwelle nicht hochtreiben)
  const noise = (key) => { const d = []; for (let i = 1; i < n; i += 3) d.push(diff(samples[i][key], samples[i - 1][key])); d.sort((x, y) => x - y); return d.length ? d[Math.floor(d.length * 0.2)] : 0; };
  const T = Math.max(14, noise('home') * 4, noise('away') * 4);
  const minFrames = Math.round(30 / step);       // ein echter Spielstand ist mindestens 30 s zu sehen

  // Je Tor-Feld die Kette der Spielstände finden. Ein Spielstand ist eine Zeit lang zu sehen und kommt nach dem
  // nächsten Tor nie wieder – seine Zeitspanne überlappt sich also nicht mit der des nächsten Stands. Andere Einblendungen
  // (Logos, Strafen, Wiederholungen) tauchen dagegen über das ganze Spiel verteilt auf und überlappen alles.
  const RUN = Math.round(10 / step);              // nur Abschnitte ab 10 s zählen für die Zeitspanne
  const changes = [], chainOf = {};
  for (const key of ['home', 'away']) {
    const { id, st } = states(samples.map((s) => s[key]), T);
    // Zeitspanne eines Zustands: von dem Abschnitt, in dem die ersten 5 %, bis zu dem, in dem die letzten 5 % seiner Zeit liegen
    // (einzelne Ausreißer – eine ähnlich aussehende Einblendung – verlängern die Spanne so nicht)
    const runs = st.map(() => []);
    for (let i = 0; i < n;) {
      let j = i; while (j < n && id[j] === id[i]) j++;
      if (id[i] >= 0 && j - i >= RUN) runs[id[i]].push([i, j]);
      i = j;
    }
    const span = runs.map((rs, k) => {
      if (!rs.length) return null;
      const L = rs.reduce((x, r) => x + r[1] - r[0], 0);
      let acc = 0, ia = 0, ib = rs.length - 1, gotA = false;
      for (let q = 0; q < rs.length; q++) { acc += rs[q][1] - rs[q][0]; if (!gotA && acc >= L * 0.05) { ia = q; gotA = true; } if (acc >= L * 0.95) { ib = q; break; } }
      // zusammenhängende Abschnitte davor/danach (Lücke < 90 s) wieder dazunehmen – sonst wäre der Torzeitpunkt zu spät
      const GAP = 90 / step;
      while (ia > 0 && rs[ia][0] - rs[ia - 1][1] < GAP) ia--;
      while (ib < rs.length - 1 && rs[ib + 1][0] - rs[ib][1] < GAP) ib++;
      return { k, a: rs[ia][0], b: rs[ib][1] };
    });
    const cands = span.filter((sp) => sp && st[sp.k].frames >= minFrames).map((sp) => ({ ...sp, w: st[sp.k].frames }));
    cands.sort((x, y) => x.b - y.b);
    // gewichtete Intervallauswahl: möglichst viel Spielzeit, keine Überlappung (5 s Toleranz)
    const tol = Math.round(5 / step), best = [], pick = [];
    for (let c = 0; c < cands.length; c++) {
      let p = -1; for (let q = c - 1; q >= 0; q--) if (cands[q].b - tol <= cands[c].a) { p = q; break; }
      const take = cands[c].w + (p >= 0 ? best[p] : 0), skip = c ? best[c - 1] : 0;
      best[c] = Math.max(take, skip); pick[c] = take >= skip ? p : -2;
    }
    const chain = [];
    for (let c = cands.length - 1; c >= 0;) { if (pick[c] === -2) c--; else { chain.unshift(cands[c]); c = pick[c]; } }
    chainOf[key] = { id, chain: new Set(chain.map((x) => x.k)) };
    // Wechsel zum nächsten Stand = Tor – außer die Ziffer ist nur verschoben (andere Einblendung, gleiche Zahl)
    for (let c = 1; c < chain.length; c++) {
      if (sameShifted(st[chain[c - 1].k].ref, st[chain[c].k].ref, T)) continue;
      changes.push({ i: chain[c].a, t: samples[chain[c].a].t, home: key === 'home' });
    }
  }
  // sichtbar = beide Tor-Felder zeigen gerade einen Spielstand aus der Kette
  for (let i = 0; i < n; i++) out.visible[i] = ['home', 'away'].every((k) => chainOf[k].chain.has(chainOf[k].id[i]));

  // Ändern sich beide Felder gleichzeitig, war es eher eine andere Einblendung als ein Tor
  changes.sort((a, b) => a.i - b.i);
  const goals = changes.filter((c) => !changes.some((d) => d !== c && d.home !== c.home && Math.abs(d.t - c.t) < 3));

  // ---- Spieluhr: läuft sie oder steht sie?
  const hasClock = samples.every((s) => s.clock);
  if (hasClock) {
    const ch = new Uint8Array(n);
    const Tc = Math.max(8, noise('clock') * 3);
    for (let i = 1; i < n; i++) ch[i] = out.visible[i] && out.visible[i - 1] && diff(samples[i].clock, samples[i - 1].clock) > Tc ? 1 : 0;
    // läuft = in einem Fenster von ±2 s ändert sich die Uhr mindestens ein paar Mal
    const W = Math.round(2 / step);
    const run = new Array(n).fill(null);   // null = unbekannt (Anzeige nicht zu sehen)
    for (let i = 0; i < n; i++) {
      if (!out.visible[i]) continue;
      let c = 0, v = 0;
      for (let q = Math.max(1, i - W); q <= Math.min(n - 1, i + W); q++) if (out.visible[q] && out.visible[q - 1]) { v++; c += ch[q]; }
      run[i] = v >= 4 ? c >= Math.max(2, v * 0.2) : null;
    }
    // Unbekanntes mit dem letzten bekannten Zustand füllen
    let last = false;
    for (let i = 0; i < n; i++) { if (run[i] === null) run[i] = last; else last = run[i]; out.running[i] = run[i]; }
    // kurze Aussetzer (< 1,5 s) glätten
    const G = Math.round(1.5 / step);
    for (let i = 1; i < n; i++) if (run[i] !== run[i - 1]) {
      let j = i; while (j < n && run[j] === run[i]) j++;
      if (j - i < G && j < n) for (let q = i; q < j; q++) out.running[q] = run[i - 1];
    }
    // Uhr startet nach einer Unterbrechung von mindestens 5 s → Bully
    let stopFrom = -1;
    for (let i = 1; i < n; i++) {
      if (!out.running[i] && out.running[i - 1]) { stopFrom = i; out.stops.push(samples[i].t); }
      if (out.running[i] && !out.running[i - 1] && stopFrom >= 0 && samples[i].t - samples[stopFrom].t >= 5) {
        // erste echte Änderung der Uhr nach der Pause = gut 1 s nach dem Anpfiff
        let q = stopFrom + 1; while (q < n && !ch[q]) q++;
        // Die Uhr muss die ganze Zeit eingefroren gewesen sein: gleiches Bild am Anfang der Pause und kurz vor dem Anlaufen.
        // Sonst hat nur eine andere Einblendung die Uhr kurz verdeckt (z. B. Statistik, Torschützen).
        let a = stopFrom; while (a < q && !out.visible[a]) a++;
        let b = q - 1; while (b > a && !out.visible[b]) b--;
        const frozen = a < b && samples[b].t - samples[a].t >= 4 && diff(samples[a].clock, samples[b].clock) < Tc;
        if (frozen && q < n) out.faceoffs.push(Math.max(0, samples[q].t - 1.2));
      }
    }
  }
  // Zwei Änderungen für dasselbe Team kurz hintereinander, ohne dass die Uhr dazwischen stand
  // (z. B. Powerplay-Tor: erst ändert sich die Zahl, dann verschwindet die Powerplay-Einblendung) = ein Tor
  const merged = [];
  for (const g of goals) {
    const p = [...merged].reverse().find((x) => x.home === g.home);
    const stopBetween = p && out.stops.some((s) => s > p.t + 2 && s < g.t - 2 && !out.running[Math.min(n - 1, Math.round((s - samples[0].t) / step) + Math.round(5 / step))]);
    if (p && g.t - p.t < (hasClock ? 150 : 60) && !stopBetween) continue;
    merged.push(g);
  }
  // Torzeitpunkt: Die Uhr bleibt beim Tor stehen; die Anzeige ändert sich oft erst später
  for (const g of merged) {
    let t = g.t - 8;
    const st = out.stops.filter((s) => s <= g.t + 1 && s >= g.t - 60);   // die Anzeige ändert sich spätestens ~1 Min nach dem Tor
    if (st.length) t = st[st.length - 1] - 1;
    out.goals.push({ t: Math.max(0, t), tScore: g.t, home: g.home });
  }
  return out;
}

// Ein Feld aus einem Graubild (beliebige Größe) auf BOX×BOX verkleinern (Mittelwert) – für Tests in Node
export function cropBox(gray, W, H, box) {
  const o = new Uint8Array(BOX * BOX);
  const x0 = box.x * W, y0 = box.y * H, bw = box.w * W / BOX, bh = box.h * H / BOX;
  for (let y = 0; y < BOX; y++) for (let x = 0; x < BOX; x++) {
    let s = 0, c = 0;
    for (let yy = Math.floor(y0 + y * bh); yy < Math.max(Math.floor(y0 + y * bh) + 1, Math.floor(y0 + (y + 1) * bh)); yy++)
      for (let xx = Math.floor(x0 + x * bw); xx < Math.max(Math.floor(x0 + x * bw) + 1, Math.floor(x0 + (x + 1) * bw)); xx++) {
        if (xx >= 0 && yy >= 0 && xx < W && yy < H) { s += gray[yy * W + xx]; c++; }
      }
    o[y * BOX + x] = c ? s / c : 0;
  }
  return o;
}
