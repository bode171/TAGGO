// TAGGO – Video zuschneiden (wie in Apple „Fotos“): Warm-up vorne, Ehrung hinten und Pausen dazwischen ausblenden.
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
    const xOf = (t) => (t / (dur || 1)) * W();
    const tOf = (x) => clamp((x / W()) * dur, 0, dur);
    const setTime = (t) => { prev.currentTime = clamp(t, 0, Math.max(0, dur - 0.05)); };

    // ---- Bild-Streifen (Vorschaubilder)
    async function drawThumbs() {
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
        for (let i = 0; i < n && !done; i++) {
          const t = ((i + 0.5) / n) * dur;
          await new Promise((res) => { let ok = false; const f = () => { if (!ok) { ok = true; res(); } }; tv.addEventListener('seeked', f, { once: true }); setTimeout(f, 3000); tv.currentTime = Math.min(t, dur - 0.1); });
          g.drawImage(tv, i * tw, 0, tw, thumbs.height);
        }
      } catch (e) { /* ohne Vorschaubilder geht es auch */ }
      tv.removeAttribute('src'); tv.load();
    }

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
        box.appendChild(el('button', { class: 'trim-x', title: 'Diese Pause doch behalten', text: '✕', onclick: (e) => { e.stopPropagation(); mids.splice(i, 1); render(); } }));
        layer.appendChild(box);
      });
      const cuts = result();
      sumLbl.innerHTML = `Spiel von <b>${fmtTime(start, false)}</b> bis <b>${fmtTime(end, false)}</b>`
        + (mids.length ? ` · ${mids.length} Pause${mids.length > 1 ? 'n' : ''} weggeschnitten` : '')
        + ` · bleibt: <b>${fmtTime(keptLength(cuts, dur), false)}</b> von ${fmtTime(dur, false)}`;
      moveHead();
    }
    function handle(kind, get, set) {
      const h = el('div', { class: 'trim-h ' + kind, title: 'Ziehen' });
      h.addEventListener('pointerdown', (e) => {
        e.preventDefault(); e.stopPropagation();
        h.setPointerCapture(e.pointerId);
        prev.pause();
        const r = strip.getBoundingClientRect();
        const move = (ev) => { set(tOf(ev.clientX - r.left)); setTime(get()); render(); };
        const up = () => { h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); h.removeEventListener('pointercancel', up); };
        h.addEventListener('pointermove', move); h.addEventListener('pointerup', up); h.addEventListener('pointercancel', up);
      });
      return h;
    }
    function moveHead() {
      const t = prev.currentTime || 0;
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

    const node = el('div', { class: 'trim-dlg' }, [
      el('h2', { text: '✂ Video zuschneiden' }),
      el('p', { class: 'muted small', html: (first ? 'Gleich zu Beginn: ' : '') + 'Zieh die <b>gelben Griffe</b> an den Anfang und das Ende des Spiels – Warm-up und Ehrung werden ausgeblendet. '
        + 'Drittelpausen: an die Stelle tippen und <b>„Pause hier wegschneiden“</b>. Das Original bleibt unverändert, du kannst es jederzeit wieder ändern.' }),
      prev,
      el('div', { class: 'trim-ctrl' }, [
        el('button', { class: 'btn small', text: '−1 Min', onclick: () => jump(-60) }),
        el('button', { class: 'btn small', text: '−5 s', onclick: () => jump(-5) }),
        playBtn,
        el('button', { class: 'btn small', text: '+5 s', onclick: () => jump(5) }),
        el('button', { class: 'btn small', text: '+1 Min', onclick: () => jump(60) }),
        timeLbl,
        el('span', { class: 'spacer' }),
        el('button', { class: 'btn small', text: 'Spiel beginnt hier', title: 'Linken Griff an diese Stelle setzen', onclick: () => { start = clamp(prev.currentTime || 0, 0, end - 5); render(); } }),
        el('button', { class: 'btn small', text: 'Spiel endet hier', title: 'Rechten Griff an diese Stelle setzen', onclick: () => { end = clamp(prev.currentTime || 0, start + 5, dur); render(); } })
      ]),
      strip,
      sumLbl,
      el('div', { class: 'actions' }, [
        el('button', { class: 'btn', text: '✂ Pause hier wegschneiden', title: 'Schneidet ab dieser Stelle 15 Minuten weg – mit den Griffen genau anpassen', onclick: () => {
          const t = clamp(prev.currentTime || 0, start, end - 2);
          mids.push({ s: t, e: Math.min(end, t + 15 * 60) });
          render();
        } }),
        el('button', { class: 'btn ghost', text: 'Zurücksetzen', onclick: () => { start = 0; end = dur; mids.length = 0; render(); } }),
        el('span', { class: 'spacer' }),
        el('button', { class: 'btn', text: first ? 'Überspringen' : 'Abbrechen', onclick: () => finish(null) }),
        el('button', { class: 'btn primary', text: 'Übernehmen', onclick: () => finish(result()) })
      ])
    ]);
    openModal(node, { wide: true });
    { const m = node.parentElement; if (m) { m.style.width = 'min(940px, 94vw)'; m.style.maxWidth = '94vw'; } }
    closeModal._onClose = () => { if (!done) { done = true; prev.pause(); prev.removeAttribute('src'); prev.load(); resolve(null); } };
    prev.addEventListener('loadedmetadata', () => { setTime(start > 0 ? start : 0); }, { once: true });
    requestAnimationFrame(() => { render(); drawThumbs(); });
  });
}
