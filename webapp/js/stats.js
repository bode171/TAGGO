// Statistik, CSV- und PDF-Export
import { $, esc, el, fmtTime, fmtDur, todayStr } from './util.js?v=my7pbrlx';

function countBy(evs, fn) {
  const m = new Map();
  for (const e of evs) { const k = fn(e); m.set(k, (m.get(k) || 0) + 1); }
  return m;
}

function tagRows(ctx, evs) {
  const colors = new Map();
  for (const e of evs) if (!colors.has(e.label)) colors.set(e.label, e.color);
  const order = (ctx.panel()?.buttons || []).map((b) => b.label);
  const counts = countBy(evs, (e) => e.label);
  return [...counts.entries()]
    .map(([label, n]) => ({ label, n, color: colors.get(label), dur: evs.filter((e) => e.label === label).reduce((s, e) => s + (e.end - e.start), 0) }))
    .sort((a, b) => {
      const ia = order.indexOf(a.label), ib = order.indexOf(b.label);
      if (ia >= 0 && ib >= 0) return ia - ib;
      if (ia >= 0) return -1;
      if (ib >= 0) return 1;
      return b.n - a.n;
    });
}

function groupNames(ctx, evs) {
  const names = [];
  for (const g of ctx.panel()?.groups || []) names.push(g.name);
  for (const e of evs) for (const d of e.desc || []) if (!names.includes(d.g)) names.push(d.g);
  return names;
}

function groupItems(ctx, evs, gname) {
  const items = [];
  const g = (ctx.panel()?.groups || []).find((x) => x.name === gname);
  if (g) for (const it of g.items) items.push(it.label);
  for (const e of evs) for (const d of e.desc || []) if (d.g === gname && !items.includes(d.v)) items.push(d.v);
  return items.filter((it) => evs.some((e) => (e.desc || []).some((d) => d.g === gname && d.v === it)));
}

function matrix(ctx, evs, gname) {
  const rows = tagRows(ctx, evs);
  const items = groupItems(ctx, evs, gname);
  const cell = (label, item) => evs.filter((e) => e.label === label && (e.desc || []).some((d) => d.g === gname && d.v === item)).length;
  return { rows, items, cell };
}

// ---------- CSV ----------
export function buildCsv(ctx, evs) {
  const num = (v) => v.toFixed(2).replace('.', ',');
  const q = (s) => '"' + String(s ?? '').replace(/"/g, '""') + '"';
  const head = ['Nr', 'Video', 'Tag', 'Zeitpunkt', 'Start', 'Ende', 'Dauer (s)', 'Zusätze', 'Notiz', 'Favorit'];
  const groups = groupNames(ctx, evs);
  const lines = [head.concat(groups).map(q).join(';')];
  evs.forEach((e, i) => {
    const v = ctx.vidById(e.videoId);
    const row = [e.no || i + 1, v ? v.name : '', e.label, fmtTime(e.t), fmtTime(e.start), fmtTime(e.end), num(e.end - e.start),
      (e.desc || []).map(ctx.descKey).join(', '), e.note || '', e.fav ? 'ja' : ''];
    for (const g of groups) row.push((e.desc || []).filter((d) => d.g === g).map((d) => d.v).join(', '));
    lines.push(row.map((x, j) => (j === 0 || j === 6 ? x : q(x))).join(';'));
  });
  return lines.join('\r\n');
}

// ---------- PDF-Bericht ----------
export function buildReportHtml(ctx, evs, subtitle) {
  const p = ctx.S.project;
  const rows = tagRows(ctx, evs);
  const max = Math.max(1, ...rows.map((r) => r.n));
  const groups = groupNames(ctx, evs);
  const total = evs.reduce((s, e) => s + (e.end - e.start), 0);
  const bars = rows.map((r) => `<tr><td>${esc(r.label)}</td><td class="bc"><div class="b"><i style="width:${(r.n / max) * 100}%;background:${esc(r.color)}"></i></div></td><td class="n">${r.n}</td><td class="n">${esc(fmtDur(r.dur))}</td></tr>`).join('');
  const mats = groups.map((g) => {
    const m = matrix(ctx, evs, g);
    if (!m.items.length) return '';
    return `<h2>${esc(g)}</h2><table class="grid"><tr><th>Tag</th>${m.items.map((it) => `<th>${esc(it)}</th>`).join('')}</tr>
      ${m.rows.map((r) => `<tr><td>${esc(r.label)}</td>${m.items.map((it) => { const c = m.cell(r.label, it); return `<td class="${c ? '' : 'z'}">${c || '–'}</td>`; }).join('')}</tr>`).join('')}</table>`;
  }).join('');
  const list = evs.map((e, i) => {
    const v = ctx.vidById(e.videoId);
    return `<tr><td>${e.no || i + 1}</td><td><span class="dot" style="background:${esc(e.color)}"></span>${esc(e.label)}</td><td>${esc(fmtTime(e.t, false))}</td><td>${esc(fmtDur(e.end - e.start))}</td><td>${esc((e.desc || []).map((d) => d.v).join(', '))}</td><td>${esc(e.note || '')}</td>${p.videos.length > 1 ? `<td>${esc(v ? v.name : '')}</td>` : ''}</tr>`;
  }).join('');
  return `<!DOCTYPE html><html lang="de"><head><meta charset="utf-8"><title>${esc(p.name)}</title><style>
    body{font-family:"Segoe UI",Arial,sans-serif;color:#1b1f26;margin:0;font-size:11pt}
    .head{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:4px solid #ff7a1a;padding-bottom:8px;margin-bottom:14px}
    h1{margin:0;font-size:20pt} .sub{color:#5b6472;font-size:10pt} .brand{font-weight:800;color:#ff7a1a;font-size:12pt}
    h2{font-size:13pt;margin:18px 0 6px;color:#2f8cff;page-break-after:avoid}
    .kpis{display:flex;gap:10px} .kpi{flex:1;border:1px solid #dde2ea;border-radius:8px;padding:8px 10px} .kpi b{display:block;font-size:17pt}
    .kpi span{color:#5b6472;font-size:9pt}
    table{border-collapse:collapse;width:100%;font-size:10pt} td,th{padding:4px 6px;border-bottom:1px solid #e3e7ee;text-align:left}
    th{color:#5b6472;font-weight:600} .n{text-align:right;width:70px} .bc{width:55%}
    .b{height:12px;background:#eef1f5;border-radius:3px;overflow:hidden} .b i{display:block;height:100%}
    table.grid td,table.grid th{text-align:center} table.grid td:first-child,table.grid th:first-child{text-align:left}
    td.z{color:#b7bec9} .dot{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px}
    tr{page-break-inside:avoid}
  </style></head><body>
    <div class="head"><div><h1>${esc(p.name)}</h1><div class="sub">${esc(subtitle || '')} Bericht vom ${esc(todayStr())}</div></div><div class="brand">TAGGO</div></div>
    <div class="kpis"><div class="kpi"><b>${evs.length}</b><span>Clips</span></div><div class="kpi"><b>${rows.length}</b><span>verschiedene Tags</span></div>
    <div class="kpi"><b>${esc(fmtDur(total))}</b><span>Clip-Dauer gesamt</span></div><div class="kpi"><b>${evs.filter((e) => e.fav).length}</b><span>Favoriten</span></div></div>
    <h2>Tags</h2><table><tr><th>Tag</th><th></th><th class="n">Anzahl</th><th class="n">Dauer</th></tr>${bars}</table>
    ${mats}
    <h2>Alle Clips</h2><table><tr><th>#</th><th>Tag</th><th>Zeit</th><th>Dauer</th><th>Zusätze</th><th>Notiz</th>${p.videos.length > 1 ? '<th>Video</th>' : ''}</tr>${list}</table>
  </body></html>`;
}

// ---------- Ansicht ----------
export function initStats(ctx) {
  const { S, api } = ctx;
  let group = '';

  function eventsForView() {
    const vid = $('#statsVideo').value;
    return (S.project?.events || []).filter((e) => !e.open && (!vid || e.videoId === vid)).sort((a, b) => a.start - b.start);
  }

  function render() {
    if (!S.project) return;
    // Auswahllisten
    const vsel = $('#statsVideo');
    const cur = vsel.value;
    vsel.innerHTML = '';
    vsel.appendChild(el('option', { value: '', text: 'Alle Videos im Projekt' }));
    S.project.videos.forEach((v, i) => vsel.appendChild(el('option', { value: v.id, text: `${i + 1}. ${v.name}`, selected: v.id === cur })));
    const evs = eventsForView();
    const groups = groupNames(ctx, evs);
    if (!groups.includes(group)) group = groups[0] || '';
    const gsel = $('#statsGroup');
    gsel.innerHTML = '';
    if (!groups.length) gsel.appendChild(el('option', { value: '', text: 'Keine Zusätze' }));
    groups.forEach((g) => gsel.appendChild(el('option', { value: g, text: 'Aufteilung nach: ' + g, selected: g === group })));

    const body = $('#statsBody');
    body.innerHTML = '';
    if (!evs.length) { body.appendChild(el('div', { class: 'card wide empty', text: 'Noch keine Clips – in der Analyse taggen, dann erscheinen hier die Zahlen.' })); return; }

    const rows = tagRows(ctx, evs);
    const total = evs.reduce((s, e) => s + (e.end - e.start), 0);
    body.appendChild(el('div', { class: 'card wide' }, [
      el('div', { class: 'kpis' }, [
        kpi(evs.length, 'Clips'), kpi(rows.length, 'verschiedene Tags'), kpi(fmtDur(total), 'Clip-Dauer gesamt'),
        kpi(evs.filter((e) => e.fav).length, 'Favoriten'), kpi(S.project.videos.length, 'Videos im Projekt')
      ])
    ]));

    const max = Math.max(1, ...rows.map((r) => r.n));
    body.appendChild(el('div', { class: 'card' }, [
      el('h3', { text: 'Anzahl pro Tag' }),
      ...rows.map((r) => el('div', { class: 'barrow' }, [
        el('span', { text: r.label }),
        el('div', { class: 'b' }, [el('i', { style: { width: (r.n / max) * 100 + '%', background: r.color } })]),
        el('span', { class: 'n', text: String(r.n) })
      ]))
    ]));

    if (group) {
      const m = matrix(ctx, evs, group);
      const card = el('div', { class: 'card' }, [el('h3', { text: group + ' je Tag' })]);
      if (!m.items.length) card.appendChild(el('div', { class: 'muted', text: 'Für diese Gruppe wurden noch keine Zusätze vergeben.' }));
      else {
        const tbl = el('table', { class: 'grid' });
        tbl.appendChild(el('tr', {}, [el('th', { text: 'Tag' }), ...m.items.map((it) => el('th', { text: it })), el('th', { text: 'ohne' })]));
        for (const r of m.rows) {
          const none = evs.filter((e) => e.label === r.label && !(e.desc || []).some((d) => d.g === group)).length;
          tbl.appendChild(el('tr', {}, [el('td', { text: r.label }), ...m.items.map((it) => { const c = m.cell(r.label, it); return el('td', { class: c ? '' : 'z', text: c ? String(c) : '–' }); }), el('td', { class: none ? '' : 'z', text: none ? String(none) : '–' })]));
        }
        card.appendChild(tbl);
      }
      body.appendChild(card);

      // Pro Eintrag der Gruppe (z. B. pro Spieler) die Tags
      if (m.items.length) {
        const card2 = el('div', { class: 'card wide' }, [el('h3', { text: 'Übersicht pro ' + group })]);
        const tbl = el('table', { class: 'grid' });
        tbl.appendChild(el('tr', {}, [el('th', { text: group }), ...m.rows.map((r) => el('th', { text: r.label })), el('th', { text: 'Summe' })]));
        for (const it of m.items) {
          let sum = 0;
          const cells = m.rows.map((r) => { const c = m.cell(r.label, it); sum += c; return el('td', { class: c ? '' : 'z', text: c ? String(c) : '–' }); });
          tbl.appendChild(el('tr', {}, [el('td', { text: it }), ...cells, el('td', { text: String(sum) })]));
        }
        card2.appendChild(tbl);
        body.appendChild(card2);
      }
    }

    if (S.project.videos.length > 1 && !$('#statsVideo').value) {
      const card = el('div', { class: 'card wide' }, [el('h3', { text: 'Pro Video' })]);
      const tbl = el('table', { class: 'grid' });
      tbl.appendChild(el('tr', {}, [el('th', { text: 'Video' }), ...rows.map((r) => el('th', { text: r.label })), el('th', { text: 'Summe' })]));
      for (const v of S.project.videos) {
        const ve = evs.filter((e) => e.videoId === v.id);
        tbl.appendChild(el('tr', {}, [el('td', { text: v.name }), ...rows.map((r) => { const c = ve.filter((e) => e.label === r.label).length; return el('td', { class: c ? '' : 'z', text: c ? String(c) : '–' }); }), el('td', { text: String(ve.length) })]));
      }
      card.appendChild(tbl);
      body.appendChild(card);
    }
  }

  function kpi(v, l) { return el('div', { class: 'kpi' }, [el('div', { class: 'v', text: String(v) }), el('div', { class: 'l', text: l })]); }

  $('#statsVideo').addEventListener('change', render);
  $('#statsGroup').addEventListener('change', (e) => { group = e.target.value; render(); });
  $('#statsCsv').addEventListener('click', async () => {
    const evs = eventsForView();
    if (!evs.length) { ctx.toast('Keine Clips vorhanden.'); return; }
    const r = await api.saveText({ defaultName: S.project.name + ' Statistik', ext: 'csv', content: buildCsv(ctx, evs), bom: true });
    if (r) ctx.toast('CSV gespeichert.');
  });
  $('#statsPdf').addEventListener('click', async () => {
    const evs = eventsForView();
    if (!evs.length) { ctx.toast('Keine Clips vorhanden.'); return; }
    const v = ctx.vidById($('#statsVideo').value);
    const r = await api.savePdf({ defaultName: S.project.name + ' Bericht', html: buildReportHtml(ctx, evs, v ? v.name + ' ·' : ''), landscape: false });
    if (r) ctx.toast(window.rp.web ? 'Bericht gespeichert – öffnen und über „Drucken“ als PDF sichern.' : 'PDF gespeichert.', 5000);
  });

  const prev = ctx.onViewChange;
  ctx.onViewChange = (name) => { prev && prev(name); if (name === 'stats') render(); };
}
