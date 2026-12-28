// Präsentation: links eine gut lesbare Liste aller Clips (nach Tags geordnet), rechts das Video so groß wie möglich.
// Benutzt denselben Videoplayer wie die Analyse (Zeichnungen, Anhalten an Zeichnungen, Playlist).
import { $, el, fmtTime, fmtDur, textOn } from './util.js?v=my7pbrlx';

export function initPresent(ctx) {
  const { S, video } = ctx;
  const view = $('#view-present');
  const list = $('#presList');
  const collapsed = new Set();
  const opts = { group: 'tag', desc: '', fav: false };
  let order = [];        // angezeigte Reihenfolge der Clip-IDs
  let lastActive = null;

  // ---------- Liste ----------
  function clips() {
    if (!S.project) return [];
    const vOrder = S.project.videos.map((v) => v.id);
    return S.project.events
      .filter((e) => !e.open
        && (!opts.fav || e.fav)
        && (!opts.desc || (e.desc || []).some((d) => ctx.descKey(d) === opts.desc)))
      .sort((a, b) => (vOrder.indexOf(a.videoId) - vOrder.indexOf(b.videoId)) || (a.start - b.start));
  }

  function groups(evs) {
    // Reihenfolge wie im Tag-Panel, danach alle übrigen Tags
    const p = ctx.panel();
    const map = new Map();
    for (const b of p?.buttons || []) map.set(b.label, { label: b.label, color: b.color, items: [] });
    for (const e of evs) {
      if (!map.has(e.label)) map.set(e.label, { label: e.label, color: e.color, items: [] });
      map.get(e.label).items.push(e);
    }
    return [...map.values()].filter((g) => g.items.length);
  }

  function clipRow(e, n, showLabel) {
    const multiVid = S.project.videos.length > 1;
    const vidIdx = S.project.videos.findIndex((v) => v.id === e.videoId) + 1;
    const hasDraw = (S.project.annotations || []).some((a) => a.videoId === e.videoId && a.shapes.length && a.t >= e.start && a.t < e.end);
    const row = el('div', { class: 'pres-clip', 'data-id': e.id }, [
      el('div', { class: 'pres-num', text: String(n) }),
      el('div', { class: 'pres-clip-body' }, [
        showLabel ? el('div', { class: 'pres-clip-label' }, [el('i', { style: { background: e.color } }), e.label]) : null,
        el('div', { class: 'pres-clip-time', text: `${multiVid ? 'Video ' + vidIdx + ' · ' : ''}${fmtTime(e.t, false)} · ${fmtDur(e.end - e.start)}${hasDraw ? ' · ✎ Zeichnung' : ''}${e.fav ? ' · ★' : ''}` }),
        (e.desc || []).length ? el('div', { class: 'pres-chips' }, e.desc.map((d) => el('span', { text: d.v, title: d.g }))) : null,
        e.note ? el('div', { class: 'pres-note', text: e.note }) : null
      ])
    ]);
    row.addEventListener('click', () => ctx.playClip(e.id));
    return row;
  }

  function render() {
    $('#presTitle').textContent = S.project?.name || '–';
    fillDescFilter();
    list.innerHTML = '';
    const evs = clips();
    order = [];
    if (!evs.length) {
      list.appendChild(el('div', { class: 'empty', html: S.project?.events.length
        ? 'Kein Clip passt zum Filter.'
        : 'Noch keine Clips.<br>Zuerst in der <b>Analyse</b> taggen und zeichnen,<br>dann hier präsentieren.' }));
      lastActive = null;
      return;
    }
    if (opts.group === 'time') {
      evs.forEach((e, i) => { order.push(e.id); list.appendChild(clipRow(e, i + 1, true)); });
    } else {
      for (const g of groups(evs)) {
        const isClosed = collapsed.has(g.label);
        const head = el('div', { class: 'pres-group' + (isClosed ? ' closed' : ''), style: { borderLeftColor: g.color } }, [
          el('span', { class: 'pres-caret', text: isClosed ? '▸' : '▾' }),
          el('span', { class: 'pres-group-name', text: g.label }),
          el('span', { class: 'pres-count', text: String(g.items.length), style: { background: g.color, color: textOn(g.color) } }),
          el('button', { class: 'pres-group-play', title: `Alle „${g.label}“ nacheinander abspielen`, text: '▶︎', onclick: (ev) => {
            ev.stopPropagation();
            const ids = g.items.map((x) => x.id);
            ctx.playClip(ids[0], ids);
          } })
        ]);
        head.addEventListener('click', () => { if (collapsed.has(g.label)) collapsed.delete(g.label); else collapsed.add(g.label); render(); });
        list.appendChild(head);
        g.items.forEach((e, i) => {
          order.push(e.id);
          if (!isClosed) list.appendChild(clipRow(e, i + 1, false));
        });
      }
    }
    lastActive = null;
    markActive();
  }

  function fillDescFilter() {
    const sel = $('#presDesc');
    const descs = [...new Set((S.project?.events || []).flatMap((e) => (e.desc || []).map(ctx.descKey)))].sort((a, b) => a.localeCompare(b, 'de'));
    sel.innerHTML = '';
    sel.appendChild(el('option', { value: '', text: 'Alle Zusätze' }));
    for (const d of descs) sel.appendChild(el('option', { value: d, text: d, selected: d === opts.desc }));
    if (opts.desc && !descs.includes(opts.desc)) { opts.desc = ''; sel.value = ''; }
  }

  function activeId() {
    return (S.playing && S.playing.queue[S.playing.idx]) || S.selectedId || null;
  }

  function markActive() {
    const id = activeId();
    if (id === lastActive) return;
    lastActive = id;
    list.querySelectorAll('.pres-clip.active').forEach((x) => x.classList.remove('active'));
    const row = id && list.querySelector(`.pres-clip[data-id="${id}"]`);
    if (row) { row.classList.add('active'); row.scrollIntoView({ block: 'nearest' }); }
  }

  function step(dir) {
    if (!order.length) return;
    const i = order.indexOf(activeId());
    const j = i < 0 ? (dir > 0 ? 0 : order.length - 1) : i + dir;
    if (j < 0 || j >= order.length) { ctx.toast(dir > 0 ? 'Das war der letzte Clip.' : 'Das ist der erste Clip.', 1200); return; }
    ctx.playClip(order[j]);
  }

  // ---------- Bedienung ----------
  $('#presGroup').addEventListener('change', (e) => { opts.group = e.target.value; render(); });
  $('#presDesc').addEventListener('change', (e) => { opts.desc = e.target.value; render(); });
  $('#presFav').addEventListener('click', (e) => { opts.fav = !opts.fav; e.currentTarget.classList.toggle('on', opts.fav); render(); });
  $('#presPlayAll').addEventListener('click', () => {
    if (!order.length) { ctx.toast('Keine Clips zum Abspielen.'); return; }
    ctx.playClip(order[0], order.slice());
  });
  $('#presPlay').addEventListener('click', () => ctx.togglePlay());
  $('#presPrev').addEventListener('click', () => step(-1));
  $('#presNext').addEventListener('click', () => step(1));
  $('#presBack').addEventListener('click', () => ctx.stepFrames(-1));
  $('#presFwd').addEventListener('click', () => ctx.stepFrames(1));
  $('#presSpeed').addEventListener('change', (e) => { video.playbackRate = +e.target.value; });
  $('#presLoop').addEventListener('click', () => $('#btnLoop').click());
  $('#presHold').addEventListener('click', () => $('#btnHoldDraw').click());
  $('#presSideToggle').addEventListener('click', toggleSide);
  $('#presFull').addEventListener('click', toggleFull);

  function toggleSide() { view.classList.toggle('noside'); }
  function toggleFull() {
    if (document.fullscreenElement) document.exitFullscreen();
    else view.requestFullscreen().catch(() => {});
  }
  ctx.presentFull = toggleFull;

  ctx.presentKey = (e) => {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    switch (k) {
      case ' ': e.preventDefault(); ctx.togglePlay(); break;
      case 'ArrowUp': e.preventDefault(); step(-1); break;
      case 'ArrowDown': e.preventDefault(); step(1); break;
      case 'ArrowLeft': e.preventDefault(); if (e.shiftKey) ctx.seek(video.currentTime - 5, true); else ctx.stepFrames(-1); break;
      case 'ArrowRight': e.preventDefault(); if (e.shiftKey) ctx.seek(video.currentTime + 5, true); else ctx.stepFrames(1); break;
      case 'Enter': { const id = activeId(); if (id) ctx.playClip(id); break; }
      case 'f': toggleFull(); break;
      case 'b': toggleSide(); break;
      case 'l': $('#btnLoop').click(); break;
      case 'm': $('#btnMute').click(); break;
    }
  };

  // Laufende Anzeige (Zeit, Play-Knopf, aktiver Clip)
  let lastLabel = '';
  function loop() {
    if (S.view === 'present') {
      const ev = ctx.evById(activeId());
      const t = video.currentTime || 0;
      const label = ev && ev.videoId === S.videoId
        ? `${fmtTime(Math.max(0, t - ev.start))} / ${fmtTime(ev.end - ev.start)}`
        : fmtTime(t);
      if (label !== lastLabel) { $('#presTime').textContent = label; lastLabel = label; }
      $('#presPlay').textContent = video.paused ? '▶︎' : '❚❚';
      $('#presLoop').classList.toggle('on', S.loop);
      $('#presHold').classList.toggle('on', S.holdDraw);
      const sp = $('#presSpeed');
      if (+sp.value !== video.playbackRate) {
        const o = Array.from(sp.options).find((x) => +x.value === video.playbackRate);
        if (o) sp.value = o.value;
      }
      markActive();
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  const prev = ctx.onViewChange;
  ctx.onViewChange = (name) => {
    prev && prev(name);
    if (name === 'present') render();
    else if (document.fullscreenElement === view) document.exitFullscreen();
  };
  const prevProj = ctx.onProjectChanged;
  ctx.onProjectChanged = () => { prevProj && prevProj(); collapsed.clear(); if (S.view === 'present') render(); };
}
