// Vergleich: zwei Videos/Clips nebeneinander, synchron, Einzelbild-Schritte
import { $, $$, el, fmtTime, clamp } from './util.js?v=my7pbrlx';

export function initCompare(ctx) {
  const { S, api } = ctx;
  const panes = [0, 1].map((i) => makePane(i));
  let active = 0;

  function makePane(i) {
    const root = $(`.cmp-pane[data-pane="${i}"]`);
    const vSel = el('select', { title: 'Video wählen' });
    const cSel = el('select', { title: 'Clip wählen' });
    const video = el('video', { preload: 'auto', crossorigin: 'anonymous' });
    video.muted = true;
    const emptyMsg = el('div', { class: 'empty', text: 'Oben ein Video oder einen Clip wählen' });
    const stageEl = el('div', { class: 'cmp-stage' }, [video, emptyMsg]);
    const slider = el('input', { type: 'range', min: 0, max: 1000, value: 0, step: 1 });
    const time = el('span', { class: 'time small', text: '00:00.00' });
    const bPrev = el('button', { class: 'ctl', text: '◀︎|', title: '1 Bild zurück (nur dieses Video)' });
    const bPlay = el('button', { class: 'ctl', text: '▶︎', title: 'Nur dieses Video abspielen' });
    const bNext = el('button', { class: 'ctl', text: '|▶︎', title: '1 Bild vor (nur dieses Video)' });
    const bMark = el('button', { class: 'btn small ghost', text: 'Start = hier', title: 'Aktuelle Stelle als Synchron-Startpunkt merken' });
    const bGo = el('button', { class: 'btn small ghost', text: '⟲', title: 'Zum Startpunkt springen' });
    root.append(
      el('div', { class: 'cmp-head' }, [vSel, cSel]),
      stageEl,
      el('div', { class: 'cmp-ctl' }, [bPrev, bPlay, bNext, slider, time, bMark, bGo])
    );
    const pane = { i, root, vSel, cSel, video, emptyMsg, slider, time, bPlay, path: null, fps: 30, mark: 0, external: null };

    vSel.addEventListener('change', async () => {
      if (vSel.value === '__file') {
        const [p] = await api.openVideos({ multi: false });
        if (p) {
          const info = await api.probe(p);
          pane.external = { path: p, name: await api.basename(p), fps: info.fps || 30 };
          await loadPath(pane, p, info.fps || 30);
        }
        fillSelects(pane);
        return;
      }
      if (vSel.value === '__ext' && pane.external) {
        await loadPath(pane, pane.external.path, pane.external.fps);
        fillSelects(pane);
        return;
      }
      const v = ctx.vidById(vSel.value);
      if (v) await loadPath(pane, v.path, v.fps); else unload(pane);
      fillSelects(pane);
    });
    cSel.addEventListener('change', async () => {
      const ev = ctx.evById(cSel.value);
      if (!ev) return;
      const v = ctx.vidById(ev.videoId);
      if (v && pane.path !== v.path) await loadPath(pane, v.path, v.fps);
      pane.video.pause();
      pane.video.currentTime = ev.start;
      pane.mark = ev.start;
    });
    bPrev.addEventListener('click', () => { active = i; step(pane, -1); });
    bNext.addEventListener('click', () => { active = i; step(pane, 1); });
    bPlay.addEventListener('click', () => { active = i; if (pane.video.paused) pane.video.play().catch(() => {}); else pane.video.pause(); });
    bMark.addEventListener('click', () => { pane.mark = pane.video.currentTime; ctx.toast('Startpunkt gesetzt: ' + fmtTime(pane.mark), 1200); });
    bGo.addEventListener('click', () => { pane.video.pause(); pane.video.currentTime = pane.mark; });
    slider.addEventListener('input', () => {
      active = i;
      const d = pane.video.duration || 0;
      if (d) { pane.video.pause(); pane.video.currentTime = (slider.value / 1000) * d; }
    });
    stageEl.addEventListener('click', () => { active = i; root.style.borderColor = 'var(--orange)'; panes.forEach((p) => p !== pane && (p.root.style.borderColor = '')); });
    video.addEventListener('play', () => { bPlay.textContent = '❚❚'; });
    video.addEventListener('pause', () => { bPlay.textContent = '▶︎'; });
    return pane;
  }

  async function loadPath(pane, p, fps) {
    if (!(await api.exists(p))) { ctx.toast('Video nicht gefunden.'); return; }
    pane.path = p;
    pane.fps = fps || 30;
    pane.mark = 0;
    pane.video.src = await api.fileUrl(p);
    pane.video.playbackRate = +$('#cmpSpeed').value;
    pane.emptyMsg.classList.add('hidden');
  }
  function unload(pane) {
    pane.path = null;
    pane.video.removeAttribute('src');
    pane.video.load();
    pane.emptyMsg.classList.remove('hidden');
  }

  function fillSelects(pane) {
    const vids = S.project?.videos || [];
    const curVid = vids.find((v) => v.path === pane.path);
    pane.vSel.innerHTML = '';
    pane.vSel.appendChild(el('option', { value: '', text: '– Video wählen –' }));
    vids.forEach((v, k) => pane.vSel.appendChild(el('option', { value: v.id, text: `${k + 1}. ${v.name}`, selected: curVid && v.id === curVid.id })));
    if (pane.external) pane.vSel.appendChild(el('option', { value: '__ext', text: '📁 ' + pane.external.name, selected: !curVid && pane.path === pane.external.path }));
    pane.vSel.appendChild(el('option', { value: '__file', text: 'Andere Videodatei öffnen …' }));

    pane.cSel.innerHTML = '';
    pane.cSel.appendChild(el('option', { value: '', text: curVid ? '– Clip wählen –' : (vids.length ? '– Clip aus Projekt –' : 'keine Clips') }));
    const evs = (S.project?.events || []).filter((e) => !e.open && (!curVid || e.videoId === curVid.id)).sort((a, b) => a.start - b.start);
    for (const e of evs) {
      const vIdx = vids.findIndex((v) => v.id === e.videoId) + 1;
      pane.cSel.appendChild(el('option', { value: e.id, text: `${curVid ? '' : 'V' + vIdx + ' · '}${e.label} · ${fmtTime(e.t, false)}${(e.desc || []).length ? ' · ' + e.desc.map((d) => d.v).join(', ') : ''}` }));
    }
  }

  function step(pane, n) {
    if (!pane.path) return;
    pane.video.pause();
    pane.video.currentTime = clamp(pane.video.currentTime + n / pane.fps, 0, pane.video.duration || 0);
  }

  const synced = () => $('#cmpSync').checked;
  const loaded = () => panes.filter((p) => p.path);

  // Beide Videos gleichzeitig starten: erst warten, bis beide abspielbereit sind, dann im selben Moment starten
  let starting = false;
  async function playBoth() {
    const ps = loaded();
    if (!ps.length) { ctx.toast('Erst oben links und rechts ein Video oder einen Clip wählen.'); return; }
    if (ps.some((p) => !p.video.paused)) { ps.forEach((p) => p.video.pause()); return; }
    if (starting) return;
    starting = true;
    try {
      await Promise.all(ps.map((p) => (p.video.readyState >= 3 ? null : new Promise((res) => {
        const done = () => { clearTimeout(to); p.video.removeEventListener('canplay', done); res(); };
        const to = setTimeout(done, 3000);
        p.video.addEventListener('canplay', done);
      }))));
      ps.forEach((p) => p.video.play().catch(() => {}));
    } finally { starting = false; }
  }
  function stepBoth(n) {
    const ps = synced() ? loaded() : loaded().filter((p) => p.i === active);
    ps.forEach((p) => step(p, n));
  }
  function goMarks() { loaded().forEach((p) => { p.video.pause(); p.video.currentTime = p.mark; }); }

  $('#cmpPlay').addEventListener('click', playBoth);
  $('#cmpMarks').addEventListener('click', goMarks);
  $('#cmpBack').addEventListener('click', () => stepBoth(-1));
  $('#cmpFwd').addEventListener('click', () => stepBoth(1));
  $('#cmpSpeed').addEventListener('change', (e) => panes.forEach((p) => { p.video.playbackRate = +e.target.value; }));
  $$('input[name=cmpLayout]').forEach((r) => r.addEventListener('change', () => {
    $('#cmpPanes').classList.toggle('stack', $('input[name=cmpLayout]:checked').value === 'stack');
  }));
  $('#cmpSnap').addEventListener('click', async () => {
    const ps = loaded().filter((p) => p.video.videoWidth);
    if (!ps.length) { ctx.toast('Erst Videos laden.'); return; }
    const stackMode = $('input[name=cmpLayout]:checked').value === 'stack';
    const H = 720;
    const sizes = ps.map((p) => ({ w: Math.round(p.video.videoWidth * (H / p.video.videoHeight)), h: H }));
    const c = document.createElement('canvas');
    if (stackMode) { c.width = Math.max(...sizes.map((s) => s.w)); c.height = H * ps.length + 8 * (ps.length - 1); }
    else { c.width = sizes.reduce((s, x) => s + x.w, 0) + 8 * (ps.length - 1); c.height = H; }
    const g = c.getContext('2d');
    g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
    let off = 0;
    ps.forEach((p, k) => {
      if (stackMode) { g.drawImage(p.video, (c.width - sizes[k].w) / 2, off, sizes[k].w, H); off += H + 8; }
      else { g.drawImage(p.video, off, 0, sizes[k].w, H); off += sizes[k].w + 8; }
    });
    try {
      const r = await api.savePng({ defaultName: (S.project?.name || 'Vergleich') + ' Vergleich', dataUrl: c.toDataURL('image/png') });
      if (r) ctx.toast('Standbild gespeichert.');
    } catch (e) { ctx.toast('Standbild nicht möglich.'); }
  });

  ctx.compareKey = (e) => {
    switch (e.key) {
      case ' ': e.preventDefault(); playBoth(); break;
      case 'ArrowLeft': e.preventDefault(); stepBoth(e.shiftKey ? -10 : -1); break;
      case 'ArrowRight': e.preventDefault(); stepBoth(e.shiftKey ? 10 : 1); break;
      case 'Home': goMarks(); break;
      case '1': active = 0; break;
      case '2': active = 1; break;
    }
  };

  function loop() {
    if (S.view === 'compare') {
      for (const p of panes) {
        const d = p.video.duration || 0;
        p.time.textContent = fmtTime(p.video.currentTime || 0);
        if (d && document.activeElement !== p.slider) p.slider.value = String(Math.round(((p.video.currentTime || 0) / d) * 1000));
      }
      $('#cmpPlay').textContent = panes.some((p) => p.path && !p.video.paused) ? '❚❚ Beide anhalten' : '▶︎ Beide starten';
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);

  const prev = ctx.onViewChange;
  ctx.onViewChange = (name) => {
    prev && prev(name);
    if (name === 'compare') {
      panes.forEach(fillSelects);
      // Beim ersten Öffnen: markierten Clip links vorschlagen
      const ev = ctx.evById(S.selectedId);
      if (ev && !panes[0].path) {
        const v = ctx.vidById(ev.videoId);
        if (v) loadPath(panes[0], v.path, v.fps).then(() => {
          panes[0].video.currentTime = ev.start; panes[0].mark = ev.start; fillSelects(panes[0]);
        });
      }
    } else {
      panes.forEach((p) => p.video.pause());
    }
  };
  const prevProj = ctx.onProjectChanged;
  ctx.onProjectChanged = () => {
    prevProj && prevProj();
    panes.forEach((p) => { p.external = null; unload(p); fillSelects(p); });
  };
}
