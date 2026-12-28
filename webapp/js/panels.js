// Editor für Tag-Panels (Buttons, Farben, Tasten, Zeiten, Zusatz-Gruppen)
import { $, el, uid, deepClone, PALETTE, textOn, keyLabel } from './util.js?v=my7pbrlx';

const RESERVED = [' ', 'i', 'o', 'm', 'l', '[', ']'];

export function initPanelEditor(ctx) {
  const { S, api } = ctx;
  let selId = null;

  const sel = () => S.panels.find((p) => p.id === selId) || S.panels[0];
  const changed = () => ctx.onPanelsChanged();

  function renderList() {
    const box = $('#panelList');
    box.innerHTML = '';
    for (const p of S.panels) {
      const inUse = S.project && S.project.panelId === p.id;
      box.appendChild(el('div', {
        class: 'pl-item' + (p.id === sel()?.id ? ' sel' : ''),
        onclick: () => { selId = p.id; renderAll(); }
      }, [
        el('div', { text: p.name }),
        el('div', { class: 'muted small', text: `${p.buttons.length} Buttons · ${(p.groups || []).length} Gruppen${inUse ? ' · im Projekt aktiv' : ''}` })
      ]));
    }
  }

  function keyUsage(p) {
    const m = new Map();
    const add = (k, what) => { if (!k) return; const kk = k.toLowerCase(); m.set(kk, (m.get(kk) || []).concat(what)); };
    p.buttons.forEach((b) => add(b.key, b.label));
    (p.groups || []).forEach((g) => g.items.forEach((it) => add(it.key, it.label)));
    return m;
  }

  function keyInput(obj, p) {
    const inp = el('input', { type: 'text', value: obj.key ? keyLabel(obj.key) : '', maxlength: 1, title: 'Taste (Buchstabe oder Ziffer)', class: 'key' });
    const check = () => {
      const k = (obj.key || '').toLowerCase();
      const dup = k && (keyUsage(p).get(k) || []).length > 1;
      const res = k && RESERVED.includes(k);
      inp.style.borderColor = dup || res ? 'var(--red)' : '';
      inp.title = dup ? 'Taste ist doppelt vergeben' : res ? 'Taste ist schon belegt (Programm-Kürzel) – Panel hat Vorrang' : 'Taste (Buchstabe oder Ziffer)';
    };
    inp.addEventListener('input', () => {
      const v = inp.value.trim().toLowerCase().slice(0, 1);
      obj.key = v;
      inp.value = keyLabel(v);
      changed();
      check();
    });
    setTimeout(check, 0);
    return inp;
  }

  function syncEvents(b) {
    // Laufende Projekt-Clips mit diesem Button an Name/Farbe anpassen
    if (!S.project) return;
    let n = 0;
    for (const e of S.project.events) if (e.tagId === b.id && (e.label !== b.label || e.color !== b.color)) { e.label = b.label; e.color = b.color; n++; }
    if (n) ctx.saveProject();
  }

  function renderEditor() {
    const box = $('#panelEditor');
    box.innerHTML = '';
    const p = sel();
    if (!p) { box.appendChild(el('div', { class: 'empty', text: 'Kein Panel vorhanden.' })); return; }
    selId = p.id;

    const name = el('input', { type: 'text', value: p.name, style: { fontSize: '18px', fontWeight: '700', width: '100%' } });
    name.addEventListener('input', () => { p.name = name.value || 'Panel'; changed(); renderList(); });
    box.appendChild(name);

    const useBtn = el('button', { class: 'btn small primary', text: 'Im aktuellen Projekt verwenden', onclick: () => {
      if (!S.project) return;
      S.project.panelId = p.id; ctx.saveProject(); ctx.refreshAnalyse(); renderList(); ctx.toast('Panel ist jetzt aktiv.');
    } });
    box.appendChild(el('div', { style: { margin: '8px 0 0', display: 'flex', gap: '8px', alignItems: 'center' } }, [
      useBtn, el('span', { class: 'muted small', text: 'Änderungen werden sofort gespeichert. Wird ein Button umbenannt, werden die Clips im geöffneten Projekt mit umbenannt.' })
    ]));

    // Buttons
    box.appendChild(el('h3', { text: 'Tag-Buttons' }));
    box.appendChild(el('div', { class: 'pe-row head' }, ['', 'Name', 'Farbe', 'Taste', 'Art', 'Sek. davor', 'Sek. danach', ''].map((t) => el('div', { text: t }))));
    p.buttons.forEach((b, i) => {
      const label = el('input', { type: 'text', value: b.label });
      label.addEventListener('input', () => { b.label = label.value || 'Tag'; changed(); });
      label.addEventListener('change', () => { syncEvents(b); ctx.refreshAnalyse(); });
      const color = el('input', { type: 'color', value: b.color });
      color.addEventListener('input', () => { b.color = color.value; changed(); });
      color.addEventListener('change', () => { syncEvents(b); ctx.refreshAnalyse(); });
      const mode = el('select', {}, [
        el('option', { value: 'fix', text: 'Clip', selected: b.mode !== 'dauer' }),
        el('option', { value: 'dauer', text: 'Dauer', selected: b.mode === 'dauer' })
      ]);
      const lead = el('input', { type: 'number', min: 0, max: 120, step: 0.5, value: b.lead, disabled: b.mode === 'dauer' });
      const lag = el('input', { type: 'number', min: 0, max: 120, step: 0.5, value: b.lag, disabled: b.mode === 'dauer' });
      mode.addEventListener('change', () => { b.mode = mode.value; lead.disabled = lag.disabled = b.mode === 'dauer'; changed(); });
      lead.addEventListener('input', () => { b.lead = Math.max(0, +lead.value || 0); changed(); });
      lag.addEventListener('input', () => { b.lag = Math.max(0, +lag.value || 0); changed(); });
      box.appendChild(el('div', { class: 'pe-row' }, [
        el('div', { class: 'drag', text: String(i + 1) }),
        label, color, keyInput(b, p), mode, lead, lag,
        el('div', {}, [
          el('button', { class: 'mini', text: '↑', title: 'Nach oben', disabled: i === 0, onclick: () => { move(p.buttons, i, -1); } }),
          el('button', { class: 'mini', text: '↓', title: 'Nach unten', disabled: i === p.buttons.length - 1, onclick: () => { move(p.buttons, i, 1); } }),
          el('button', { class: 'mini', text: '✕', title: 'Button löschen', onclick: () => { p.buttons.splice(i, 1); changed(); renderAll(); } })
        ])
      ]));
    });
    box.appendChild(el('button', { class: 'btn small', text: '+ Button hinzufügen', onclick: () => {
      const used = p.buttons.map((b) => b.color);
      const color = PALETTE.find((c) => !used.includes(c)) || PALETTE[p.buttons.length % PALETTE.length];
      p.buttons.push({ id: uid('b'), label: 'Neuer Tag', color, key: '', lead: 4, lag: 2, mode: 'fix' });
      changed(); renderAll();
      const inputs = $('#panelEditor').querySelectorAll('.pe-row:not(.head) input[type=text]');
      const last = Array.from(inputs).filter((x) => !x.classList.contains('key')).pop();
      if (last) { last.focus(); last.select(); }
    } }));
    box.appendChild(el('div', { class: 'muted small', style: { marginTop: '6px' }, html: '<b>Clip</b>: ein Klick erzeugt einen Clip von „Sek. davor“ bis „Sek. danach“. <b>Dauer</b>: erster Klick = Start, zweiter Klick = Ende (z. B. Powerplay, Wechsel).' }));

    // Gruppen
    box.appendChild(el('h3', { text: 'Zusätze (z. B. Spieler, Bewertung, Drittel)' }));
    (p.groups = p.groups || []).forEach((g, gi) => {
      const gname = el('input', { type: 'text', value: g.name });
      gname.addEventListener('input', () => { g.name = gname.value || 'Gruppe'; changed(); });
      const items = el('div', { class: 'pe-items' });
      g.items.forEach((it, ii) => {
        const lab = el('input', { type: 'text', value: it.label });
        lab.addEventListener('input', () => { it.label = lab.value || '?'; changed(); });
        items.appendChild(el('div', { class: 'pe-item' }, [
          lab, keyInput(it, p),
          el('button', { class: 'mini', text: '✕', title: 'Eintrag löschen', onclick: () => { g.items.splice(ii, 1); changed(); renderAll(); } })
        ]));
      });
      items.appendChild(el('button', { class: 'btn small', text: '+ Eintrag', onclick: () => { g.items.push({ id: uid('d'), label: 'Neu', key: '' }); changed(); renderAll(); } }));
      items.appendChild(el('button', { class: 'btn small ghost', text: '+ mehrere …', title: 'Mehrere Einträge auf einmal, z. B. Rückennummern', onclick: async () => {
        const t = await ctx.askText('Mehrere Einträge (mit Komma trennen)', '', 'z. B. #4, #7, #9, #10, #12');
        if (!t) return;
        t.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean).forEach((label) => g.items.push({ id: uid('d'), label, key: '' }));
        changed(); renderAll();
      } }));
      box.appendChild(el('div', { class: 'pe-group' }, [
        el('div', { class: 'pe-group-head' }, [
          gname,
          el('button', { class: 'mini', text: '↑', disabled: gi === 0, onclick: () => move(p.groups, gi, -1) }),
          el('button', { class: 'mini', text: '↓', disabled: gi === p.groups.length - 1, onclick: () => move(p.groups, gi, 1) }),
          el('button', { class: 'btn small danger', text: 'Gruppe löschen', onclick: () => { p.groups.splice(gi, 1); changed(); renderAll(); } })
        ]),
        items
      ]));
    });
    box.appendChild(el('button', { class: 'btn small', text: '+ Gruppe hinzufügen', onclick: () => {
      p.groups.push({ id: uid('g'), name: 'Neue Gruppe', items: [] }); changed(); renderAll();
    } }));

    // Vorschau
    box.appendChild(el('h3', { text: 'Vorschau' }));
    const prev = el('div', { class: 'tag-grid preview-grid' });
    p.buttons.forEach((b) => prev.appendChild(el('div', { class: 'tag-btn', style: { background: b.color, color: textOn(b.color) } }, [b.label, b.key ? el('span', { class: 'k', text: keyLabel(b.key) }) : null])));
    box.appendChild(prev);
  }

  function move(arr, i, d) {
    const j = i + d;
    if (j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    changed();
    renderAll();
  }

  function renderAll() { renderList(); renderEditor(); }

  $('#pnNew').addEventListener('click', async () => {
    const n = await ctx.askText('Neues Tag-Panel', 'Mein Panel');
    if (!n) return;
    const p = { id: uid('p'), name: n, buttons: [], groups: [] };
    S.panels.push(p); selId = p.id; changed(); renderAll();
  });
  $('#pnDup').addEventListener('click', () => {
    const src = sel(); if (!src) return;
    const p = deepClone(src);
    p.id = uid('p'); p.name = src.name + ' (Kopie)';
    p.buttons.forEach((b) => { b.id = uid('b'); });
    p.groups.forEach((g) => { g.id = uid('g'); g.items.forEach((it) => { it.id = uid('d'); }); });
    S.panels.push(p); selId = p.id; changed(); renderAll();
  });
  $('#pnDelete').addEventListener('click', async () => {
    const p = sel(); if (!p) return;
    if (S.panels.length <= 1) { ctx.toast('Das letzte Panel kann nicht gelöscht werden.'); return; }
    if (!(await ctx.confirmBox(`Panel „${p.name}“ löschen?`, 'Bereits getaggte Clips bleiben erhalten.', 'Löschen'))) return;
    S.panels = S.panels.filter((x) => x !== p);
    selId = S.panels[0].id;
    changed(); renderAll();
  });
  $('#pnExport').addEventListener('click', async () => {
    const p = sel(); if (!p) return;
    const r = await api.exportJson({ defaultName: p.name, data: { ...deepClone(p), format: 'reifenplatzer-panel' }, ext: 'rpanel' });
    if (r) ctx.toast('Panel exportiert – auf dem anderen PC über „Import“ laden.');
  });
  $('#pnImport').addEventListener('click', async () => {
    const d = await api.importJson({ ext: 'rpanel' });
    if (!d) return;
    if (!Array.isArray(d.buttons)) { ctx.toast('Das ist keine Panel-Datei.'); return; }
    delete d.format;
    d.groups = d.groups || [];
    const existing = S.panels.find((x) => x.id === d.id);
    if (existing) {
      const replace = await ctx.confirmBox(`Panel „${existing.name}“ ist schon vorhanden.`, 'Vorhandenes Panel ersetzen? (Sonst wird es als Kopie hinzugefügt.)', 'Ersetzen');
      if (replace) S.panels[S.panels.indexOf(existing)] = d;
      else { d.id = uid('p'); d.name += ' (Import)'; S.panels.push(d); }
    } else S.panels.push(d);
    selId = d.id; changed(); renderAll();
    ctx.toast('Panel importiert.');
  });

  ctx.editPanel = (id) => { selId = id; renderAll(); };
  const prev = ctx.onViewChange;
  ctx.onViewChange = (name) => { prev && prev(name); if (name === 'panels') renderAll(); };
}
