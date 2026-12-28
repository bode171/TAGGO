// TAGGO – Clips frei auswählen: per Nummer („2, 3, 5, 11, 104-107“), per Häkchen oder „Alle Clips von …“
// (z. B. alle Tore oder alle Clips mit Zusatz „Spieler: #4“). Daraus wird ein Video, einzelne Dateien oder eine Playlist.
import { el, fmtTime, fmtDur } from './util.js?v=my7pbrlx';

// ------------------------------------------------------------------ Helfer (auch ohne Browser nutzbar)
// Jeder Clip bekommt eine feste Nummer, die sich beim Löschen anderer Clips nicht ändert.
// Clips ohne Nummer werden in Spielreihenfolge hinten angehängt. Gibt true zurück, wenn etwas vergeben wurde.
export function ensureNos(p) {
  if (!p) return false;
  const evs = p.events || [];
  const miss = evs.filter((e) => !(e.no > 0));
  if (!miss.length) return false;
  let max = evs.reduce((m, e) => Math.max(m, e.no > 0 ? e.no : 0), 0);
  const order = (p.videos || []).map((v) => v.id);
  miss.sort((a, b) => (order.indexOf(a.videoId) - order.indexOf(b.videoId)) || (a.start - b.start));
  for (const e of miss) e.no = ++max;
  return true;
}

// „2, 3,5 11; 104-107“ → Set {2,3,5,11,104,105,106,107}
export function parseNos(text) {
  const out = new Set();
  for (const part of String(text || '').split(/[\s,;]+/)) {
    if (!part) continue;
    const m = part.match(/^#?(\d+)(?:\s*[-–]\s*#?(\d+))?$/);
    if (!m) continue;
    let a = +m[1], b = m[2] ? +m[2] : a;
    if (b < a) [a, b] = [b, a];
    if (b - a > 5000) b = a + 5000;
    for (let i = a; i <= b; i++) if (i > 0) out.add(i);
  }
  return out;
}

// Set {2,3,4,5,9} → „2-5, 9“
export function formatNos(nos) {
  const s = [...nos].sort((a, b) => a - b);
  const out = [];
  for (let i = 0; i < s.length;) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    out.push(j - i >= 2 ? `${s[i]}-${s[j]}` : s.slice(i, j + 1).join(', '));
    i = j + 1;
  }
  return out.join(', ');
}

// ------------------------------------------------------------------ Auswahl-Fenster
// Gibt { action: 'video' | 'folder' | 'play', events } zurück oder null bei Abbrechen.
// picked: Set mit Clip-IDs – wird mitgeändert, damit die Auswahl beim nächsten Öffnen noch da ist.
export function openPicker({ events, videos, shown, filterActive, picked, openModal, closeModal }) {
  return new Promise((resolve) => {
    const order = videos.map((v) => v.id);
    const all = events.filter((e) => !e.open)
      .sort((a, b) => (order.indexOf(a.videoId) - order.indexOf(b.videoId)) || (a.start - b.start));
    const byNo = new Map(all.map((e) => [e.no, e]));
    const multiVid = videos.length > 1;
    for (const id of [...picked]) if (!all.some((e) => e.id === id)) picked.delete(id);

    let done = false;
    const finish = (val) => { if (done) return; done = true; closeModal._onClose = null; closeModal(); resolve(val); };

    // Nummern-Feld
    const input = el('input', { type: 'text', placeholder: 'z. B. 2, 3, 5, 11, 104-107', class: 'pick-input' });
    const unknown = el('div', { class: 'pick-warn muted small' });
    input.addEventListener('input', () => {
      const nos = parseNos(input.value);
      picked.clear();
      const miss = [];
      for (const n of nos) { const e = byNo.get(n); if (e) picked.add(e.id); else miss.push(n); }
      unknown.textContent = miss.length ? `Nicht vorhanden: ${formatNos(miss)}` : '';
      refresh(false);
    });

    // „Alle Clips von …“
    const chipList = [];
    const chip = (label, evs, color) => {
      if (!evs.length) return null;
      const c = el('button', { class: 'chip pick-chip' }, [
        color ? el('span', { class: 'dot', style: { background: color } }) : null,
        label, el('span', { class: 'n', text: ' ' + evs.length })
      ]);
      c.addEventListener('click', () => {
        const allIn = evs.every((e) => picked.has(e.id));
        for (const e of evs) allIn ? picked.delete(e.id) : picked.add(e.id);
        refresh(true);
      });
      chipList.push({ c, evs });
      return c;
    };
    const tags = [...new Set(all.map((e) => e.label))].sort((a, b) => a.localeCompare(b, 'de'));
    const groups = new Map();
    for (const e of all) for (const d of e.desc || []) {
      if (!groups.has(d.g)) groups.set(d.g, new Set());
      groups.get(d.g).add(d.v);
    }
    const natural = (a, b) => a.localeCompare(b, 'de', { numeric: true });
    const sec = (title, chips) => {
      const cs = chips.filter(Boolean);
      return cs.length ? el('div', { class: 'pick-sec' }, [el('div', { class: 'pick-sec-t', text: title }), el('div', { class: 'chips' }, cs)]) : null;
    };
    const chipsBox = el('div', { class: 'pick-chips' }, [
      sec('Tag', tags.map((t) => chip(t, all.filter((e) => e.label === t), all.find((e) => e.label === t).color))),
      ...[...groups.keys()].sort(natural).map((g) => sec(g, [...groups.get(g)].sort(natural)
        .map((v) => chip(v, all.filter((e) => (e.desc || []).some((d) => d.g === g && d.v === v)))))),
      sec('Sonstiges', [
        chip('★ Favoriten', all.filter((e) => e.fav)),
        chip('✨ Automatisch', all.filter((e) => e.auto)),
        filterActive ? chip('Gerade angezeigt (Filter)', shown.filter((e) => !e.open)) : null,
        chip('Alle Clips', all)
      ])
    ]);

    // Liste mit Häkchen
    const list = el('div', { class: 'pick-list' });
    const boxes = new Map();
    for (const e of all) {
      const cb = el('input', { type: 'checkbox' });
      cb.addEventListener('change', () => { cb.checked ? picked.add(e.id) : picked.delete(e.id); refresh(true); });
      boxes.set(e.id, cb);
      const vidIdx = order.indexOf(e.videoId) + 1;
      list.appendChild(el('label', { class: 'pick-row' }, [
        cb,
        el('span', { class: 'no', text: 'Nr. ' + e.no }),
        el('span', { class: 'bar', style: { background: e.color } }),
        el('span', { class: 'lbl', text: e.label + ((e.desc || []).length ? ' · ' + e.desc.map((d) => d.v).join(', ') : '') }),
        el('span', { class: 'muted small', text: `${multiVid ? 'V' + vidIdx + ' · ' : ''}${fmtTime(e.t, false)} · ${fmtDur(e.end - e.start)}` })
      ]));
    }

    const sum = el('div', { class: 'pick-sum' });
    const bPlay = el('button', { class: 'btn', text: '▶︎ Abspielen', onclick: () => go('play') });
    const bFolder = el('button', { class: 'btn', text: 'Einzeln speichern', onclick: () => go('folder') });
    const bVideo = el('button', { class: 'btn primary', text: 'Als ein Video', onclick: () => go('video') });
    const go = (action) => { const evs = all.filter((e) => picked.has(e.id)); if (evs.length) finish({ action, events: evs }); };

    function refresh(writeInput) {
      const evs = all.filter((e) => picked.has(e.id));
      if (writeInput) { input.value = formatNos(evs.map((e) => e.no)); unknown.textContent = ''; }
      for (const [id, cb] of boxes) cb.checked = picked.has(id);
      for (const { c, evs: ce } of chipList) c.classList.toggle('on', ce.every((e) => picked.has(e.id)));
      const len = evs.reduce((s, e) => s + (e.end - e.start), 0);
      sum.textContent = evs.length ? `${evs.length} Clip${evs.length > 1 ? 's' : ''} ausgewählt · zusammen ${fmtDur(len)}` : 'Noch nichts ausgewählt';
      for (const b of [bPlay, bFolder, bVideo]) b.disabled = !evs.length;
    }

    openModal(el('div', { class: 'pick-dlg' }, [
      el('h2', { text: 'Clips auswählen' }),
      el('p', { class: 'muted small', text: 'Nummern eintippen (die „Nr.“ steht in der Clip-Liste) oder unten auf „Alle Clips von …“ tippen. Nochmal tippen nimmt sie wieder heraus.' }),
      el('div', { class: 'pick-top' }, [input, el('button', { class: 'btn small ghost', text: 'Leeren', onclick: () => { picked.clear(); refresh(true); } })]),
      unknown,
      el('div', { class: 'pick-sec-t', style: { marginTop: '10px' }, text: 'Alle Clips von …' }),
      chipsBox,
      list,
      sum,
      el('div', { class: 'actions' }, [
        el('button', { class: 'btn', text: 'Abbrechen', onclick: () => finish(null) }),
        el('span', { class: 'spacer' }), bPlay, bFolder, bVideo
      ])
    ]));
    const m = document.getElementById('modal');
    m.style.width = 'min(760px, 94vw)'; m.style.maxWidth = '94vw';
    refresh(true);
    closeModal._onClose = () => { if (!done) { done = true; resolve(null); } };
  });
}
