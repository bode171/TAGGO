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

export const BOX = 24;   // jede markierte Tor-Zahl wird als 24×24 Graubild angesehen
export const CLOCK_W = 64, CLOCK_H = 16;   // die Spieluhr als flacher, breiter Streifen
export const sizeOf = (key) => (key === 'clock' ? [CLOCK_W, CLOCK_H] : [BOX, BOX]);

// Standardgröße eines Feldes, wenn nur getippt (nicht gezogen) wird – Anteil an Bildbreite/-höhe
export const TAP_W = { score: 0.03, clock: 0.16 }, TAP_H = 0.05;   // Uhr breit: sie kann in der Anzeige verrutschen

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

  // ---- Spieluhr: Bully = die Uhr stand still und tickt wieder los.
  // Die Uhr wird als breiter Streifen angesehen: Fernsehanzeigen verschieben sie z. B. bei Strafen (Team-Logo kommt dazu).
  // Gezählt werden nur „Ticks“ (kleine Änderung irgendwo im Streifen); große Änderungen sind andere Einblendungen.
  const hasClock = samples.every((s) => s.clock);
  if (hasClock) {
    // Die Uhr im Streifen suchen. Zuerst: wo im Streifen tickt es am meisten? (Die Sekunden ändern sich ständig, kleine
    // Änderungen.) Dort ist die Uhr; ihr typisches Aussehen dort wird die Vorlage. In jedem Bild wird dann die Stelle gesucht,
    // die der Vorlage am meisten gleicht – so folgt TAGGO der Uhr, wenn sie verrutscht, egal wo im Rahmen sie steht.
    const SW = CLOCK_W, SH = samples[0].clock.length / SW;
    const WW = Math.max(8, Math.round(SW * 0.36)), WL = WW * SH, XM = SW - WW;
    const win = (c, x) => { const o = new Uint8Array(WL); for (let y = 0; y < SH; y++) for (let k = 0; k < WW; k++) o[y * WW + k] = c[y * SW + x + k]; return o; };
    // Typisch Uhr: ein Tick (kleine Änderung), davor stand das Bild still – im Sekundentakt. Laufendes Videobild ändert
    // sich dagegen fast immer ein bisschen. Gezählt wird für jede mögliche Stelle, wie oft dieses Muster vorkommt.
    const dWin = (a, b, x) => { let c = 0; for (let y = 0; y < SH; y++) for (let k = 0; k < WW; k++) { const p = y * SW + x + k; if (Math.abs(a[p] - b[p]) > 35) c++; } return c; };
    const score = new Float64Array(XM + 1), stepI = Math.max(1, Math.floor(n / 3000));
    for (let i = 2; i < n; i += stepI) {
      const a = samples[i].clock, b = samples[i - 1].clock, c = samples[i - 2].clock;
      for (let x = 0; x <= XM; x++) { const d = dWin(a, b, x); if (d >= 5 && d <= WL * 0.25 && dWin(b, c, x) <= 1) score[x]++; }
    }
    let x0 = Math.floor(XM / 2);
    for (let x = 0; x <= XM; x++) if (score[x] > score[x0] || (score[x] === score[x0] && Math.abs(x - XM / 2) < Math.abs(x0 - XM / 2))) x0 = x;
    // Vorlage: das häufigste Aussehen an dieser Stelle (die Uhr kann zeitweise woanders stehen, z. B. bei Strafen) –
    // das Bild mit den meisten ähnlichen Bildern, davon der Median.
    const ref = new Uint8Array(WL);
    {
      const pick = []; for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 300))) pick.push(win(samples[i].clock, x0));
      const near = WL * 0.2;
      let bestK = 0, bestC = -1;
      for (let k = 0; k < pick.length; k++) { let c = 0; for (let j = 0; j < pick.length; j++) if (diff(pick[k], pick[j]) < near) c++; if (c > bestC) { bestC = c; bestK = k; } }
      const grp = pick.filter((q) => diff(q, pick[bestK]) < near);
      const col = new Array(grp.length);
      for (let p = 0; p < WL; p++) { for (let k = 0; k < grp.length; k++) col[k] = grp[k][p]; ref[p] = median(col); }
    }
    const cw = new Array(n), cdx = new Int16Array(n), cvis = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      let best = Infinity, bx = x0;
      for (let x = 0; x <= XM; x++) { const d = diff(win(samples[i].clock, x), ref); if (d < best || (d === best && Math.abs(x - x0) < Math.abs(bx - x0))) { best = d; bx = x; } }
      // nicht um einen Bildpunkt hin- und herspringen: die vorige Stelle behalten, wenn sie fast genauso gut passt
      if (i && bx !== cdx[i - 1]) { const dp = diff(win(samples[i].clock, cdx[i - 1]), ref); if (dp <= best + Math.max(6, WL * 0.03)) { best = dp; bx = cdx[i - 1]; } }
      cdx[i] = bx; cw[i] = win(samples[i].clock, bx); cvis[i] = best < WL * 0.3 ? 1 : 0;
    }
    const Tc = 5, BIG = WL * 0.25;
    const tick = new Uint8Array(n);
    for (let i = 1; i < n; i++) {
      // verrutscht oder gerade nicht sicher zu sehen = keine Aussage (auch das Bild danach muss passen)
      if (!cvis[i] || !cvis[i - 1] || cdx[i] !== cdx[i - 1] || (i + 1 < n && (!cvis[i + 1] || cdx[i + 1] !== cdx[i]))) continue;
      const d = diff(cw[i], cw[i - 1]); tick[i] = d >= Tc && d <= BIG ? 1 : 0;
    }
    const ticks = []; for (let i = 1; i < n; i++) if (tick[i]) ticks.push(i);
    // „läuft“ zwischen zwei Ticks mit weniger als 2 s Abstand
    out.running = new Array(n).fill(false);
    for (let k = 1; k < ticks.length; k++) if (samples[ticks[k]].t - samples[ticks[k - 1]].t < 2) for (let q = ticks[k - 1]; q <= ticks[k]; q++) out.running[q] = true;
    for (let k = 1; k < ticks.length; k++) {
      const q1 = ticks[k - 1], q2 = ticks[k];
      const gap = samples[q2].t - samples[q1].t;
      if (gap < 2) continue;
      // Nachweis, dass die Uhr wirklich stand: Sie war mindestens 1,2 s am Stück gut zu sehen (gleiche Stelle) und hat nicht getickt.
      // Eine laufende Uhr tickt jede Sekunde. (Nur „nicht zu sehen“, z. B. weil etwas eingeblendet war, reicht nicht.)
      let longest = 0;
      for (let q = q1 + 1; q < q2;) {
        if (!cvis[q]) { q++; continue; }
        let r = q; while (r + 1 < q2 && cvis[r + 1] && cdx[r + 1] === cdx[q]) r++;
        longest = Math.max(longest, samples[r].t - samples[q].t); q = r + 1;
      }
      // oder: gleiches Uhr-Bild nach dem letzten und vor dem nächsten Tick (an derselben Stelle)
      let b = q2 - 1; while (b > q1 && !cvis[b]) b--;
      const same = cdx[b] === cdx[q1] && diff(cw[q1], cw[b]) <= Math.max(8, WL * 0.03);
      if (longest < 1.2 && !same) continue;
      // und sie läuft danach wirklich weiter: mindestens 2 weitere Ticks in 3 s
      let more = 0; for (let j = k + 1; j < ticks.length && samples[ticks[j]].t - samples[q2].t <= 3; j++) more++;
      if (more < 2) continue;
      out.stops.push(samples[q1].t + 0.5);
      const t = Math.max(0, samples[q2].t - 1.0);   // erster Tick kommt etwa 1 s nach dem Anpfiff
      if (!out.faceoffs.length || t - out.faceoffs[out.faceoffs.length - 1] > 4) out.faceoffs.push(t);
    }
  }
  // Zwei Änderungen für dasselbe Team kurz hintereinander, ohne dass die Uhr dazwischen stand
  // (z. B. Powerplay-Tor: erst ändert sich die Zahl, dann verschwindet die Powerplay-Einblendung) = ein Tor
  const merged = [];
  for (const g of goals) {
    const p = [...merged].reverse().find((x) => x.home === g.home);
    const stopBetween = p && out.stops.some((s) => s > p.t + 2 && s < g.t - 2);
    if (p && g.t - p.t < 60 && !stopBetween) continue;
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
export function cropBox(gray, W, H, box, OW = BOX, OH = BOX) {
  const o = new Uint8Array(OW * OH);
  const x0 = box.x * W, y0 = box.y * H, bw = box.w * W / OW, bh = box.h * H / OH;
  for (let y = 0; y < OH; y++) for (let x = 0; x < OW; x++) {
    let s = 0, c = 0;
    for (let yy = Math.floor(y0 + y * bh); yy < Math.max(Math.floor(y0 + y * bh) + 1, Math.floor(y0 + (y + 1) * bh)); yy++)
      for (let xx = Math.floor(x0 + x * bw); xx < Math.max(Math.floor(x0 + x * bw) + 1, Math.floor(x0 + (x + 1) * bw)); xx++) {
        if (xx >= 0 && yy >= 0 && xx < W && yy < H) { s += gray[yy * W + xx]; c++; }
      }
    o[y * OW + x] = c ? s / c : 0;
  }
  return o;
}
