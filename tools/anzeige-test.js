// Test der Anzeigetafel-Erkennung (src/js/scoreboard.js):  npm test
// Ein künstliches Spiel: Tor-Zahlen und Spieluhr als Muster, dazu Wiederholungen (Anzeige verdeckt),
// eine Powerplay-Einblendung (Zahl verschoben) und eine wiederkehrende andere Einblendung.
'use strict';
const assert = require('assert');
const path = require('path');
const { pathToFileURL } = require('url');

(async () => {
  const { evaluateBoard, BOX, CLOCK_W, CLOCK_H } = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'js', 'scoreboard.js')).href);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  // „Ziffer“ = festes Muster auf grauem Grund; shift verschiebt sie (andere Einblendung, gleiche Zahl)
  const glyphs = Array.from({ length: 12 }, () => Array.from({ length: 12 * 16 }, () => (rnd() > 0.5 ? 1 : 0)));
  const digit = (d, shift = 0) => {
    const o = new Uint8Array(BOX * BOX).fill(60);
    for (let y = 0; y < 16; y++) for (let x = 0; x < 12; x++) if (glyphs[d][y * 12 + x]) o[(y + 4) * BOX + x + 6 + shift] = 230;
    return o;
  };
  const noise = (len = BOX * BOX) => Uint8Array.from({ length: len }, () => Math.floor(rnd() * 255));
  // Spieluhr-Streifen: ein Tick ändert nur die Sekunden-Ziffer (ein paar Dutzend Bildpunkte)
  const CL = CLOCK_W * CLOCK_H;
  const tickOf = (prev) => { const o = Uint8Array.from(prev); const x0 = 28 + Math.floor(rnd() * 6); for (let y = 3; y < 13; y++) for (let x = x0; x < x0 + 6; x++) o[y * CLOCK_W + x] = o[y * CLOCK_W + x] > 128 ? 30 : 230; return o; };
  const shiftClock = (c, dx) => { const o = new Uint8Array(CL).fill(60); for (let y = 0; y < CLOCK_H; y++) for (let x = 0; x < CLOCK_W; x++) if (x - dx >= 0 && x - dx < CLOCK_W) o[y * CLOCK_W + x] = c[y * CLOCK_W + x - dx]; return o; };
  const other = digit(11);   // andere Einblendung, die immer wieder erscheint
  const step = 0.4, n = Math.round(1800 / step);
  // Spielverlauf: Heim trifft bei 600 s, Gast bei 1210 s (Powerplay: Gast-Zahl ist 900–1000 s verschoben)
  const goalsAt = [{ t: 600, home: true }, { t: 1210, home: false }];
  const stopsAt = [[300, 330], [600, 660], [1000, 1040], [1210, 1250]];   // Uhr steht (Tore, Strafe, Abseits)
  const samples = [];
  let clockPat = Uint8Array.from({ length: CL }, () => (rnd() > 0.5 ? 220 : 50));   // Uhr-Kästchen (unregelmäßig, damit es eindeutig zu finden ist)
  for (let i = 0; i < n; i++) {
    const t = i * step;
    const hs = t >= 620 ? 1 : 0, as = t >= 1235 ? 1 : 0;          // Anzeige ändert sich ~20 s nach dem Tor
    const stopped = stopsAt.some(([a, b]) => t >= a && t < b);
    if (!stopped && Math.floor(t + 1e-6) !== Math.floor(t - step + 1e-6)) clockPat = tickOf(clockPat);   // Uhr springt jede Sekunde weiter
    let home = digit(hs), away = digit(as, t >= 900 && t < 1000 ? 3 : 0);
    let clock = t >= 900 && t < 1000 ? shiftClock(clockPat, 10) : clockPat;      // Powerplay-Logo schiebt die Uhr zur Seite
    if (t % 240 > 220) { home = noise(); away = noise(); clock = noise(CL); }    // Wiederholung: Anzeige verdeckt
    if (t % 400 > 380) { home = other; away = other; }                            // andere Einblendung
    samples.push({ t, home, away, clock });
  }
  const r = evaluateBoard(samples, { step });
  const ok = (name, fn) => { fn(); console.log('  ok  ' + name); };
  ok('zwei Tore erkannt, keine falschen (Einblendung, Verschiebung, Wiederholungen)', () => assert.strictEqual(r.goals.length, 2, JSON.stringify(r.goals)));
  ok('richtiges Team je Tor', () => assert.deepStrictEqual(r.goals.map((g) => g.home), goalsAt.map((g) => g.home)));
  ok('Torzeitpunkt = Uhr bleibt stehen (nicht erst, wenn die Anzeige wechselt)', () => r.goals.forEach((g, k) => assert.ok(Math.abs(g.t - goalsAt[k].t) < 3, `${g.t} statt ${goalsAt[k].t}`)));
  ok('Bully, wenn die Uhr nach einer Unterbrechung wieder läuft', () => {
    for (const [, b] of stopsAt) assert.ok(r.faceoffs.some((f) => Math.abs(f - b) < 3), `kein Bully bei ${b}: ${r.faceoffs.join(', ')}`);
  });
  ok('keine Bullys mitten im Spiel', () => assert.ok(r.faceoffs.length <= stopsAt.length + 3, r.faceoffs.join(', ')));
  console.log('  5 Anzeige-Tests bestanden.');
})().catch((e) => { console.error(e); process.exit(1); });
