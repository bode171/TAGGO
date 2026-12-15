// TAGGO – Video zuschneiden (wie in Apple „Fotos“): Warm-up vorne, Ehrung hinten und Bereiche dazwischen
// (Werbung, Wiederholungen, Pausen) ausblenden.
// Die Originaldatei bleibt unverändert. Gespeichert werden nur die weggeschnittenen Bereiche (video.cuts = [{s, e}]).
// Beim Abspielen springt TAGGO darüber, die Zeitleiste zeigt sie abgedunkelt, Auto-Tag sieht sie sich nicht an.
import { el, fmtTime, clamp } from './util.js';

// ------------------------------------------------------------------ Helfer (auch ohne Browser nutzbar)
export function normCuts(cuts, dur) {
  const list = (cuts || [])
    .map((c) => ({ s: clamp(+c.s || 0, 0, dur || Infinity), e: clamp(+c.e || 0, 0, dur || Infinity) }))
    .filter((c) => c.e - c.s >= 0.5)
    .sort((a, b) => a.s - b.s);
  const out = [];
  for (const c of list) {
    const last = out[out.length - 1];
    if (last && c.s <= last.e + 0.05) last.e = Math.max(last.e, c.e);
    else out.push({ ...c });
  }
  return out;
}
// Liegt t in einem weggeschnittenen Bereich? Liefert den Bereich oder null
export function cutAt(cuts, t) {
  for (const c of cuts || []) if (t >= c.s && t < c.e - 0.02) return c;
  return null;
}
// Die übrig bleibenden Teile [{s, e}]
export function keptRanges(cuts, dur) {
  const out = [];
  let t = 0;
  for (const c of normCuts(cuts, dur)) { if (c.s > t) out.push({ s: t, e: c.s }); t = Math.max(t, c.e); }
  if (dur > t) out.push({ s: t, e: dur });
  return out;
}
export const keptLength = (cuts, dur) => keptRanges(cuts, dur).reduce((a, r) => a + r.e - r.s, 0);

// ------------------------------------------------------------------ Editor
// v = Video aus dem Projekt, url = abspielbare Adresse. Liefert die neuen cuts (oder null bei Abbrechen).
export function openTrimEditor({ v, url, openModal, closeModal, first = false }) {
  return new Promise((resolve) => {
    const dur = v.duration || 0;
    // Bearbeitet werden: Spielbeginn, Spielende und Pausen dazwischen
    const init = normCuts(v.cuts, dur);
    let start = 0, end = dur;
    const mids = [];
    for (const c of init) {
      if (c.s <= 0.05) start = c.e;
      else if (c.e >= dur - 0.05) end = c.s;
      else mids.push({ ...c });
    }
    let done = false;
    const finish = (val) => { if (done) return; done = true; closeModal._onClose = null; prev.pause(); prev.removeAttribute('src'); prev.load(); closeModal(); resolve(val); };

    const prev = el('video', { class: 'trim-video', preload: 'auto', playsinline: '', muted: '', crossorigin: 'anonymous' });
    prev.muted = true; prev.playsInline = true; prev.src = url;
    const timeLbl = el('span', { class: 'trim-time' });
    const sumLbl = el('div', { class: 'trim-sum muted small' });
    const strip = el('div', { class: 'trim-strip' });
    const thumbs = el('canvas', { class: 'trim-thumbs' });
    const layer = el('div', { class: 'trim-layer' });
    const head = el('div', { class: 'trim-head' });
    strip.append(thumbs, layer, head);

    const W = () => strip.clientWidth || 1;
    // Sichtbarer Ausschnitt des Streifens: ganzes Video oder mit der Lupe 3 Minuten rund um die aktuelle Stelle
    const ZOOM = 180;
    let va = 0, vb = dur || 1, zoom = false;
    // „Bereich entfernen“: rng = { a, b } (Anfang/Ende, noch nicht gesetzt = null) solange markiert wird
    let rng = null;
    // Rückgängig: Zustand vor jeder Änderung merken
    const hist = [];
    const snap = () => { hist.push({ start, end, mids: mids.map((m) => ({ ...m })) }); if (hist.length > 50) hist.shift(); };
    const undo = () => { const h = hist.pop(); if (!h) return; start = h.start; end = h.end; mids.length = 0; mids.push(...h.mids); rng = null; render(); pop('Letzte Änderung rückgängig gemacht.'); };
    const xOf = (t) => clamp(((t - va) / ((vb - va) || 1)) * W(), -18, W() + 18);   // mit Lupe: außerhalb = am Rand
    const tOf = (x) => clamp(va + (x / W()) * (vb - va), 0, dur);
    function setView(center) {
      if (!zoom || dur <= ZOOM) { va = 0; vb = dur || 1; return; }
      va = clamp(center - ZOOM / 2, 0, dur - ZOOM); vb = va + ZOOM;
    }
    const setTime = (t) => { prev.currentTime = clamp(t, 0, Math.max(0, dur - 0.05)); };

    // ---- Bild-Streifen (Vorschaubilder)
    async function drawThumbs(stale = () => false) {
      const w = strip.clientWidth, h = strip.clientHeight;
      if (!w || !h) return;
      const dpr = window.devicePixelRatio || 1;
      thumbs.width = Math.round(w * dpr); thumbs.height = Math.round(h * dpr);
      const g = thumbs.getContext('2d');
      g.fillStyle = '#0c0e12'; g.fillRect(0, 0, thumbs.width, thumbs.height);
      const tv = document.createElement('video');
      tv.muted = true; tv.playsInline = true; tv.preload = 'auto'; tv.crossOrigin = 'anonymous'; tv.src = url;
      try {
        await new Promise((res, rej) => { tv.addEventListener('loadeddata', res, { once: true }); tv.addEventListener('error', rej, { once: true }); setTimeout(rej, 15000); });
        const ar = (tv.videoWidth || 16) / (tv.videoHeight || 9);
        const tw = Math.max(20, h * ar * dpr), n = Math.ceil(thumbs.width / tw);
        for (let i = 0; i < n && !done && !stale(); i++) {
          const t = va + ((i + 0.5) / n) * (vb - va);
          await new Promise((res) => { let ok = false; const f = () => { if (!ok) { ok = true; res(); } }; tv.addEventListener('seeked', f, { once: true }); setTimeout(f, 3000); tv.currentTime = Math.min(t, dur - 0.1); });
          g.drawImage(tv, i * tw, 0, tw, thumbs.height);
        }
      } catch (e) { /* ohne Vorschaubilder geht es auch */ }
      tv.removeAttribute('src'); tv.load();
    }
    let thumbJob = 0;
    const redrawThumbs = () => { const my = ++thumbJob; drawThumbs(() => my !== thumbJob); };

    // ---- Griffe und abgedunkelte Bereiche
    function render() {
      layer.innerHTML = '';
      const shade = (s, e, extra) => layer.appendChild(el('div', { class: 'trim-cut' + (extra || ''), style: { left: xOf(s) + 'px', width: Math.max(0, xOf(e) - xOf(s)) + 'px' } }));
      shade(0, start); shade(end, dur);
      // gelber Rahmen um den Spielbereich (wie in Fotos)
      const frame = el('div', { class: 'trim-frame', style: { left: xOf(start) + 'px', width: Math.max(0, xOf(end) - xOf(start)) + 'px' } });
      layer.appendChild(frame);
      frame.appendChild(handle('l', () => start, (t) => { start = clamp(t, 0, end - 5); }));
      frame.appendChild(handle('r', () => end, (t) => { end = clamp(t, start + 5, dur); }));
      mids.forEach((m, i) => {
        const box = el('div', { class: 'trim-cut mid', style: { left: xOf(m.s) + 'px', width: Math.max(6, xOf(m.e) - xOf(m.s)) + 'px' } });
        box.appendChild(handle('ml', () => m.s, (t) => { m.s = clamp(t, start, m.e - 1); }));
        box.appendChild(handle('mr', () => m.e, (t) => { m.e = clamp(t, m.s + 1, end); }));
        box.appendChild(el('button', { class: 'trim-x', title: 'Diesen Bereich doch behalten', text: '✕', onclick: (e) => { e.stopPropagation(); snap(); mids.splice(i, 1); render(); } }));
        layer.appendChild(box);
      });
      if (rng && (rng.a != null || rng.b != null)) {
        const [a, b] = rngSpan();
        layer.appendChild(el('div', { class: 'trim-cut mark', style: { left: xOf(a) + 'px', width: Math.max(2, xOf(b) - xOf(a)) + 'px' } }));
      }
      rangeBtn.classList.toggle('primary', !rng);
      rangeBtn.textContent = rng ? '✕ Abbrechen' : '✂ Bereich entfernen';
      rngBox.style.display = rng ? '' : 'none';
      if (rng) {
        // immer nur der nächste Schritt: Startmarker → Endmarker → Cut
        const step = rng.a == null ? 1 : rng.b == null ? 2 : 3;
        rngHint.innerHTML = step === 1 ? '<b>Schritt 1:</b> Zur Stelle gehen, wo der Bereich anfängt (z. B. Werbung), dann <b>„Startmarker setzen“</b>.'
          : step === 2 ? `<b>Schritt 2:</b> Start bei <b>${fmtTime(rng.a, false)}</b>. Jetzt zur Stelle gehen, wo es weitergehen soll, dann <b>„Endmarker setzen“</b>.`
          : `<b>Schritt 3:</b> Markiert von <b>${fmtTime(Math.min(rng.a, rng.b), false)}</b> bis <b>${fmtTime(Math.max(rng.a, rng.b), false)}</b> (rot). Jetzt <b>„Cut“</b> drücken.`;
        aBtn.style.display = step === 1 ? '' : 'none';
        bBtn.style.display = step === 2 ? '' : 'none';
        cutBtn.style.display = step === 3 ? '' : 'none';
      }
      undoBtn.disabled = !hist.length;
      zoomBtn.classList.toggle('on', zoom);
      const cuts = result();
      sumLbl.innerHTML = `Spiel von <b>${fmtTime(start, false)}</b> bis <b>${fmtTime(end, false)}</b>`
        + (mids.length ? ` · ${mids.length} Bereich${mids.length > 1 ? 'e' : ''} dazwischen weggeschnitten` : '')
        + ` · bleibt: <b>${fmtTime(keptLength(cuts, dur), false)}</b> von ${fmtTime(dur, false)}`;
      moveHead();
    }
    function handle(kind, get, set) {
      const h = el('div', { class: 'trim-h ' + kind, title: 'Ziehen' });
      h.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation();
        h.setPointerCapture(e.pointerId);
        prev.pause();
        snap();
        const r = strip.getBoundingClientRect();
        const move = (ev) => { set(tOf(ev.clientX - r.left)); setTime(get()); render(); };
        const up = () => { h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up); };
        h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
      });
      return h;
    }
    function moveHead() {
      const t = prev.currentTime || 0;
      if (zoom && (t < va || t > vb)) { setView(t); render(); redrawThumbs(); return; }
      if (rng && (rng.a == null) !== (rng.b == null)) { const m = layer.querySelector('.trim-cut.mark'); if (m) { const [a, b] = rngSpan(); m.style.left = xOf(a) + 'px'; m.style.width = Math.max(2, xOf(b) - xOf(a)) + 'px'; } }
      head.style.left = xOf(t) + 'px';
      timeLbl.textContent = fmtTime(t, false) + ' / ' + fmtTime(dur, false);
    }
    // Klick/Ziehen im Streifen = Stelle ansehen
    strip.addEventListener('pointerdown', (e) => {
      if (e.target.closest('.trim-h, .trim-x')) return;
      strip.setPointerCapture(e.pointerId);
      prev.pause();
      const r = strip.getBoundingClientRect();
      const go = (ev) => { setTime(tOf(ev.clientX - r.left)); moveHead(); };
      go(e);
      const up = () => { strip.removeEventListener('pointermove', go); strip.removeEventListener('pointerup', up); };
      strip.addEventListener('pointermove', go); strip.addEventListener('pointerup', up);
    });
    prev.addEventListener('timeupdate', moveHead);
    prev.addEventListener('seeked', moveHead);

    const result = () => normCuts([{ s: 0, e: start }, { s: end, e: dur }, ...mids], dur);
    const playBtn = el('button', { class: 'btn small', text: '▶︎', title: 'Abspielen / Pause', onclick: () => { if (prev.paused) prev.play().catch(() => {}); else prev.pause(); } });
    prev.addEventListener('play', () => { playBtn.textContent = '❚❚'; });
    prev.addEventListener('pause', () => { playBtn.textContent = '▶︎'; });
    const jump = (d) => { prev.pause(); setTime((prev.currentTime || 0) + d); };
    // markierter Bereich (ein gesetzter Punkt + aktuelle Stelle, oder beide Punkte)
    function rngSpan() {
      const t = prev.currentTime || 0;
      const a = rng.a != null ? rng.a : t, b = rng.b != null ? rng.b : t;
      return [Math.min(a, b), Math.max(a, b)];
    }
    const here = () => clamp(prev.currentTime || 0, start, end);
    const rangeBtn = el('button', { class: 'btn primary', text: '✂ Bereich entfernen', title: 'Einen Bereich mitten im Video herausschneiden (z. B. Werbung oder Wiederholung)', onclick: () => { prev.pause(); rng = rng ? null : { a: null, b: null }; render(); } });
    const aBtn = el('button', { class: 'btn primary', text: '▶ Startmarker setzen', title: 'Anfang des Bereichs, der weg soll, an die aktuelle Stelle setzen', onclick: () => { prev.pause(); rng.a = here(); render(); } });
    const bBtn = el('button', { class: 'btn primary', text: '■ Endmarker setzen', title: 'Ende des Bereichs, der weg soll, an die aktuelle Stelle setzen', onclick: () => {
      prev.pause();
      const t = here();
      if (Math.abs(t - rng.a) < 0.5) { pop('Start und Ende sind gleich – erst zur Stelle gehen, wo es weitergehen soll (abspielen oder springen).'); return; }
      rng.b = t; render();
    } });
    const cutBtn = el('button', { class: 'btn primary', text: '✂ Cut', title: 'Den markierten Bereich herausschneiden', onclick: () => {
      const [a, b] = rngSpan();
      snap(); mids.push({ s: a, e: b }); rng = null; render();
      pop(`Bereich von ${fmtTime(a, false)} bis ${fmtTime(b, false)} entfernt.`);
    } });
    const rngHint = el('span', { class: 'trim-rng-hint' });
    const rngBox = el('div', { class: 'trim-rng' }, [rngHint, aBtn, bBtn, cutBtn]);
    // kurze Meldung über dem Video
    const popEl = el('div', { class: 'trim-pop' });
    let popT = 0;
    function pop(msg) { popEl.textContent = msg; popEl.classList.add('on'); clearTimeout(popT); popT = setTimeout(() => popEl.classList.remove('on'), 3000); }
    const undoBtn = el('button', { class: 'btn', text: '↶ Rückgängig', title: 'Den letzten Schnitt oder die letzte Änderung zurücknehmen', onclick: undo });
    const zoomBtn = el('button', { class: 'btn small', text: '🔍 Lupe', title: 'Streifen vergrößern: zeigt 3 Minuten rund um die aktuelle Stelle', onclick: () => {
      zoom = !zoom; setView(prev.currentTime || 0); render(); redrawThumbs();
    } });

    const node = el('div', { class: 'trim-dlg' }, [
      el('h2', { text: '✂ Video zuschneiden' }),
      el('p', { class: 'muted small', html: (first ? 'Gleich zu Beginn: ' : '') + 'Zieh die <b>gelben Griffe</b> an den Anfang und das Ende des Spiels – Warm-up und Ehrung werden ausgeblendet. '
        + 'Werbung, Wiederholungen oder Pausen mittendrin: <b>„✂ Bereich entfernen“</b> – dann führt TAGGO dich: <b>Startmarker</b>, <b>Endmarker</b>, <b>Cut</b>. Vertan? <b>„↶ Rückgängig“</b>. '
        + 'Mit der <b>🔍 Lupe</b> geht es sekundengenau. Das Original bleibt unverändert, du kannst es jederzeit wieder ändern.' }),
      el('div', { class: 'trim-prev' }, [prev, popEl]),
      el('div', { class: 'trim-ctrl' }, [
        el('button', { class: 'btn small', text: '−1 Min', onclick: () => jump(-60) }),
        el('button', { class: 'btn small', text: '−5 s', onclick: () => jump(-5) }),
        el('button', { class: 'btn small', text: '−1 s', onclick: () => jump(-1) }),
        playBtn,
        el('button', { class: 'btn small', text: '+1 s', onclick: () => jump(1) }),
        el('button', { class: 'btn small', text: '+5 s', onclick: () => jump(5) }),
        el('button', { class: 'btn small', text: '+1 Min', onclick: () => jump(60) }),
        timeLbl,
        zoomBtn,
        el('span', { class: 'spacer' }),
        el('button', { class: 'btn small', text: 'Spiel beginnt hier', title: 'Linken Griff an diese Stelle setzen', onclick: () => { snap(); start = clamp(prev.currentTime || 0, 0, end - 5); render(); } }),
        el('button', { class: 'btn small', text: 'Spiel endet hier', title: 'Rechten Griff an diese Stelle setzen', onclick: () => { snap(); end = clamp(prev.currentTime || 0, start + 5, dur); render(); } })
      ]),
      strip,
      sumLbl,
      rngBox,
      el('div', { class: 'actions' }, [
        rangeBtn,
        undoBtn,
        el('button', { class: 'btn ghost', text: 'Drittelpause', title: 'Schneidet ab dieser Stelle 15 Minuten weg – mit den Griffen genau anpassen', onclick: () => {
          const t = clamp(prev.currentTime || 0, start, end - 2);
          snap(); mids.push({ s: t, e: Math.min(end, t + 15 * 60) });
          render();
        } }),
        el('button', { class: 'btn ghost', text: 'Zurücksetzen', onclick: () => { snap(); start = 0; end = dur; mids.length = 0; rng = null; render(); } }),
        el('span', { class: 'spacer' }),
        el('button', { class: 'btn', text: first ? 'Überspringen' : 'Abbrechen', onclick: () => finish(null) }),
        el('button', { class: 'btn primary', text: 'Übernehmen', onclick: () => finish(result()) })
      ])
    ]);
    openModal(node, { wide: true });
    { const m = node.parentElement; if (m) { m.style.width = 'min(940px, 94vw)'; m.style.maxWidth = '94vw'; } }
    closeModal._onClose = () => { if (!done) { done = true; prev.pause(); prev.removeAttribute('src'); prev.load(); resolve(null); } };
    prev.addEventListener('loadedmetadata', () => { setTime(start > 0 ? start : 0); }, { once: true });
    requestAnimationFrame(() => { render(); redrawThumbs(); });
  });
}
