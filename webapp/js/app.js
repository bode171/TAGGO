// TAGGO – Hauptlogik der Oberfläche
import { $, $$, uid, esc, fmtTime, fmtDur, debounce, clamp, el, textOn, PALETTE, keyLabel, deepClone } from './util.js?v=my7pbrlx';
import { defaultPanels, goaliePanel } from './defaults.js?v=my7pbrlx';
import { loadPose, poseReady, detectPose, drawPose, addTrail, poseToShapes, resetPose, detectInBox, poseBox, smoothPose, goalieParts, plausible } from './pose.js?v=my7pbrlx';
import { Drawer, drawShapes, videoRect, FOLLOW_TOOLS, areaOrder } from './draw.js?v=my7pbrlx';
import { Tracker, drawTracks, trackVisible, trackAt, hitTrack, trimTrack, trackEnd } from './follow.js?v=my7pbrlx';
import { Timeline } from './timeline.js?v=my7pbrlx';
import { initCompare } from './compare.js?v=my7pbrlx';
import { initStats, buildCsv, buildReportHtml } from './stats.js?v=my7pbrlx';
import { initPanelEditor } from './panels.js?v=my7pbrlx';
import { initPresent } from './present.js?v=my7pbrlx';
import { createAnalyzer, evaluate, grabFrames, sampleColor, STEP } from './autotag.js?v=my7pbrlx';
import { evaluateBoard, TAP_W, TAP_H } from './scoreboard.js?v=my7pbrlx';
import { openTrimEditor, cutAt, keptRanges, normCuts } from './trim.js?v=my7pbrlx';
import { ensureNos, openPicker } from './pick.js?v=my7pbrlx';

const api = window.rp;
const WEB = !!api.web; // true = läuft als Web-App (iPad/Android), nicht als Windows-Programm
const video = $('#video');

// ------------------------------------------------------------------ Zustand
const S = {
  project: null,
  panels: [],
  settings: {},
  videoId: null,
  selectedId: null,
  filter: { tag: '', desc: '', video: '', fav: false, auto: false },
  playing: null,          // { queue: [eventIds], idx, busy }
  running: {},            // Dauer-Buttons: buttonId -> eventId
  undo: [],
  view: 'analyse',
  loop: false,
  holdDraw: true,
  holdSecs: 3,
  drawVisible: true,
  currentAnn: null,
  holdTimer: null,
  missing: false
};

const ctx = { S, api, video };

// ------------------------------------------------------------------ Hilfen
function toast(msg, ms = 2600) {
  const t = $('#toast');
  t.innerHTML = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._h);
  toast._h = setTimeout(() => t.classList.add('hidden'), ms);
}

function openModal(node, { wide = false } = {}) {
  const m = $('#modal');
  m.innerHTML = '';
  m.style.minWidth = wide ? '640px' : '';
  m.style.width = ''; m.style.maxWidth = '';
  m.appendChild(node);
  $('#modalBack').classList.remove('hidden');
  const f = m.querySelector('input[type=text]');
  if (f) setTimeout(() => { f.focus(); f.select(); }, 30);
}
function closeModal() {
  $('#modalBack').classList.add('hidden');
  $('#modal').innerHTML = '';
  if (closeModal._onClose) { const f = closeModal._onClose; closeModal._onClose = null; f(); }
}
function modalOpen() { return !$('#modalBack').classList.contains('hidden'); }
$('#modalBack').addEventListener('mousedown', (e) => { if (e.target.id === 'modalBack') closeModal(); });

function askText(title, value = '', placeholder = '') {
  return new Promise((resolve) => {
    const input = el('input', { type: 'text', value, placeholder });
    let done = false;
    const finish = (v) => { if (done) return; done = true; closeModal._onClose = null; closeModal(); resolve(v); };
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') finish(input.value.trim() || null);
      if (e.key === 'Escape') finish(null);
    });
    openModal(el('div', {}, [
      el('h2', { text: title }), input,
      el('div', { class: 'actions' }, [
        el('button', { class: 'btn', text: 'Abbrechen', onclick: () => finish(null) }),
        el('button', { class: 'btn primary', text: 'OK', onclick: () => finish(input.value.trim() || null) })
      ])
    ]));
    closeModal._onClose = () => { if (!done) { done = true; resolve(null); } };
  });
}

async function confirmBox(message, detail = '', ok = 'OK') {
  return (await api.confirm({ message, detail, buttons: [ok, 'Abbrechen'] })) === 0;
}

Object.assign(ctx, { toast, openModal, closeModal, askText, confirmBox });

// ------------------------------------------------------------------ Speichern
const saveProjectNow = async () => {
  if (!S.project) return;
  S.project.updated = Date.now();
  try { await api.saveProject(S.project); } catch (e) { toast('Speichern fehlgeschlagen: ' + esc(e.message)); }
};
const saveProject = debounce(saveProjectNow, 400);
const saveSettings = debounce(() => api.saveSettings(S.settings), 400);
const savePanels = debounce(() => api.savePanels(S.panels), 300);
window.addEventListener('beforeunload', () => { saveProject.flush(); });
window.taggoSichern = () => saveProject.flush();   // vor dem Wechsel zur Key-Seite (Key gesperrt)

function pushUndo() {
  if (!S.project) return;
  S.undo.push(JSON.stringify({ events: S.project.events, annotations: S.project.annotations, tracks: S.project.tracks }));
  if (S.undo.length > 40) S.undo.shift();
}
function doUndo() {
  const last = S.undo.pop();
  if (!last) { toast('Nichts zum Rückgängigmachen'); return; }
  const d = JSON.parse(last);
  finishFollow();
  S.project.events = d.events;
  S.project.annotations = d.annotations;
  if (d.tracks) S.project.tracks = d.tracks;
  renderTracks(true);
  S.running = {};
  if (!evById(S.selectedId)) S.selectedId = null;
  S.currentAnn = null; lastShowKey = '';
  saveProject();
  refreshAnalyse();
  toast('Rückgängig gemacht');
}

// ------------------------------------------------------------------ Zugriffe
const panel = () => S.panels.find((p) => p.id === S.project?.panelId) || S.panels[0];
const vidById = (id) => S.project?.videos.find((v) => v.id === id);
const currentVideo = () => vidById(S.videoId);
const evById = (id) => S.project?.events.find((e) => e.id === id);
const annsFor = (vid) => (S.project?.annotations || []).filter((a) => a.videoId === vid && a.shapes.length);
const fps = () => currentVideo()?.fps || 30;
const duration = () => (isFinite(video.duration) ? video.duration : 0) || currentVideo()?.duration || 0;

function descKey(d) { return d.g + ': ' + d.v; }

function filteredEvents() {
  if (!S.project) return [];
  const f = S.filter;
  const order = S.project.videos.map((v) => v.id);
  return S.project.events
    .filter((e) => (!f.tag || e.label === f.tag)
      && (!f.desc || (e.desc || []).some((d) => descKey(d) === f.desc))
      && (!f.video || f.video !== 'current' || e.videoId === S.videoId)
      && (!f.fav || e.fav)
      && (!f.auto || e.auto))
    .sort((a, b) => (order.indexOf(a.videoId) - order.indexOf(b.videoId)) || (a.start - b.start));
}

Object.assign(ctx, { panel, vidById, currentVideo, evById, filteredEvents, saveProject, savePanels, saveSettings, descKey });

// ------------------------------------------------------------------ Projekte
function normalizeProject(p) {
  p.videos = p.videos || [];
  p.events = p.events || [];
  p.annotations = p.annotations || [];
  p.tracks = p.tracks || [];
  if (!p.panelId || !S.panels.some((x) => x.id === p.panelId)) p.panelId = S.panels[0]?.id;
  return p;
}

function newProjectObj(name) {
  return { id: uid('pr'), name, created: Date.now(), updated: Date.now(), panelId: S.panels[0]?.id, videos: [], events: [], annotations: [], tracks: [] };
}

async function openProject(p) {
  finishFollow();
  if (S.project) await saveProject.flush();
  S.project = normalizeProject(p);
  S.selectedId = null;
  S.running = {};
  S.undo = [];
  S.playing = null;
  S.reviewing = !!S.project.resume;
  S.filter = { tag: '', desc: '', video: '', fav: false };
  S.settings.lastProject = p.id;
  saveSettings();
  $('#projectName').textContent = p.name;
  await saveProjectNow();
  const first = S.project.videos.find((v) => v.id === S.project.lastVideoId) || S.project.videos[0];
  await loadVideo(first ? first.id : null);
  refreshAnalyse();
  ctx.onProjectChanged && ctx.onProjectChanged();
}

async function showProjects() {
  const list = await api.listProjects();
  const box = el('div');
  const render = () => {
    box.innerHTML = '';
    box.appendChild(el('h2', { text: 'Projekte' }));
    if (!list.length) box.appendChild(el('div', { class: 'empty', text: 'Keine Projekte vorhanden.' }));
    for (const it of list) {
      const cur = S.project && it.id === S.project.id;
      box.appendChild(el('div', { class: 'proj-row' + (cur ? ' cur' : '') }, [
        el('span', { class: 'name', text: it.name }),
        el('span', { class: 'muted small', text: `${it.events} Clips · ${new Date(it.updated).toLocaleDateString('de-DE')}` }),
        el('button', { class: 'btn small', text: cur ? 'Geöffnet' : 'Öffnen', disabled: cur, onclick: async () => { closeModal(); await openProject(await api.loadProject(it.id)); } }),
        el('button', { class: 'btn small ghost', text: 'Umbenennen', onclick: async () => {
          const n = await askText('Projekt umbenennen', it.name);
          if (!n) { showProjects(); return; }
          const p = cur ? S.project : await api.loadProject(it.id);
          p.name = n;
          if (cur) { $('#projectName').textContent = n; await saveProjectNow(); } else await api.saveProject(p);
          showProjects();
        } }),
        el('button', { class: 'btn small ghost', text: 'Export', onclick: async () => exportProject(cur ? S.project : await api.loadProject(it.id)) }),
        el('button', { class: 'btn small danger', text: 'Löschen', disabled: cur, title: cur ? 'Das geöffnete Projekt kann nicht gelöscht werden' : '', onclick: async () => {
          if (!(await confirmBox(`Projekt „${it.name}“ löschen?`, 'Die Videodateien selbst bleiben erhalten. Nur die Analyse wird gelöscht.', 'Löschen'))) return;
          await api.deleteProject(it.id);
          list.splice(list.indexOf(it), 1);
          render();
        } })
      ]));
    }
    box.appendChild(el('div', { class: 'actions' }, [
      el('button', { class: 'btn', text: 'Projekt importieren …', onclick: importProject }),
      el('button', { class: 'btn primary', text: '+ Neues Projekt', onclick: async () => {
        const n = await askText('Neues Projekt', 'Spiel ' + new Date().toLocaleDateString('de-DE'), 'z. B. EV Weiden – Selb');
        if (!n) { showProjects(); return; }
        await openProject(newProjectObj(n));
        toast('Projekt angelegt – jetzt ein Video hinzufügen.');
      } }),
      el('button', { class: 'btn', text: 'Schließen', onclick: closeModal })
    ]));
  };
  render();
  openModal(box, { wide: true });
}

async function exportProject(p) {
  const data = deepClone(p);
  data.format = 'reifenplatzer-projekt';
  data.panel = S.panels.find((x) => x.id === p.panelId) || null;
  const r = await api.exportJson({ defaultName: p.name, data, ext: 'reifen' });
  if (r) toast('Projekt exportiert. Die Videos bitte separat mitkopieren.');
}

async function importProject() {
  const data = await api.importJson({ ext: 'reifen' });
  if (!data) return;
  if (!Array.isArray(data.events) || !Array.isArray(data.videos)) { toast('Das ist keine TAGGO-Projektdatei.'); return; }
  if (data.panel && !S.panels.some((x) => x.id === data.panel.id)) { S.panels.push(data.panel); savePanels(); refreshPanelSelect(); }
  const list = await api.listProjects();
  if (list.some((x) => x.id === data.id)) {
    const keep = await confirmBox(`Ein Projekt „${data.name}“ gibt es schon.`, 'Als Kopie importieren?', 'Als Kopie importieren');
    if (!keep) return;
    data.id = uid('pr');
    data.name += ' (Kopie)';
  }
  delete data.panel; delete data.format;
  closeModal();
  await openProject(data);
  let missing = 0;
  for (const v of S.project.videos) if (!(await api.exists(v.path))) missing++;
  toast(missing ? `Importiert. ${missing} Video(s) nicht gefunden – mit „Video suchen …“ neu zuordnen.` : 'Projekt importiert.', 5000);
}

// ------------------------------------------------------------------ Videos
async function addVideos(paths) {
  if (!paths || !paths.length || !S.project) return;
  let firstId = null;
  for (const p of paths) {
    const info = await api.probe(p);
    const v = { id: uid('v'), path: p, name: await api.basename(p), fps: info.fps || 30, duration: info.duration, width: info.width, height: info.height, hasAudio: info.hasAudio, codec: info.codec };
    S.project.videos.push(v);
    firstId = firstId || v.id;
  }
  saveProject();
  refreshVideoSelect();
  const ok = await loadVideo(firstId);
  refreshAnalyse();
  // Ein einzelnes Spielvideo: gleich anbieten, Warm-up und Ehrung wegzuschneiden
  if (ok && paths.length === 1 && (vidById(firstId)?.duration || 0) > 120) openTrim(vidById(firstId), true);
}

// ------------------------------------------------------------------ Zuschneiden
async function openTrim(v = currentVideo(), first = false) {
  if (!v || S.missing) { toast('Bitte zuerst ein Video laden.'); return; }
  pause();
  const cuts = await openTrimEditor({ v, url: await api.fileUrl(v.path), openModal, closeModal, first });
  if (!cuts) return;
  v.cuts = cuts;
  saveProject();
  timeline.resetZoom();
  if (v.id === S.videoId) {
    const c = cutAt(v.cuts, video.currentTime || 0);
    if (c) seek(c.e >= duration() - 0.1 ? Math.max(0, c.s - 0.1) : c.e);
  }
  renderVideoInfo();
  toast(cuts.length ? '✂ Zugeschnitten – ausgeblendete Teile werden übersprungen. Das Original bleibt unverändert.' : 'Nichts weggeschnitten – das ganze Video wird gezeigt.');
}
$('#btnTrim').addEventListener('click', () => openTrim());
const cutsOf = (v) => (v && v.cuts && v.cuts.length ? v.cuts : null);
// Beim Abspielen über weggeschnittene Teile springen (auch über timeupdate, falls die Anzeige gerade nicht neu zeichnet)
function skipCut() {
  const v = currentVideo();
  if (!v || video.paused || S.playing || !cutsOf(v)) return;
  const c = cutAt(v.cuts, video.currentTime || 0);
  if (!c) return;
  if (c.e >= duration() - 0.1) { video.pause(); toast('Ende des zugeschnittenen Spiels'); }
  else { video.currentTime = c.e; lastT = c.e; }
}
video.addEventListener('timeupdate', skipCut);

function waitLoaded() {
  return new Promise((resolve) => {
    if (video.readyState >= 1) { resolve(true); return; }
    const ok = () => { clean(); resolve(true); };
    const bad = () => { clean(); resolve(false); };
    const t = setTimeout(bad, 10000);
    function clean() { clearTimeout(t); video.removeEventListener('loadedmetadata', ok); video.removeEventListener('error', bad); }
    video.addEventListener('loadedmetadata', ok);
    video.addEventListener('error', bad);
  });
}

async function loadVideo(id) {
  finishFollow();
  S.videoId = id;
  S.playing = null;
  S.currentAnn = null; lastShowKey = '';
  clearTimeout(S.holdTimer);
  $('#stageMsg').classList.add('hidden');
  $('#btnRelink').classList.add('hidden');
  $('#btnConvert').classList.add('hidden');
  const v = currentVideo();
  if (S.project) S.project.lastVideoId = id;
  refreshVideoSelect();
  $('#stageEmpty').classList.toggle('hidden', !!v);
  if (!v) { video.removeAttribute('src'); video.load(); renderVideoInfo(); return false; }
  S.missing = !(await api.exists(v.path));
  if (S.missing) {
    video.removeAttribute('src'); video.load();
    showStageMsg(`Das Video <b>${esc(v.name)}</b> wurde nicht gefunden.<br><span class="muted small">${WEB ? 'Es ist auf diesem Gerät nicht gespeichert.' : esc(v.path)}</span><br><br>Bitte über <b>„Video suchen …“</b> die Datei neu zuordnen.`);
    $('#btnRelink').classList.remove('hidden');
    renderVideoInfo();
    return false;
  }
  video.src = await api.fileUrl(v.path);
  video.playbackRate = +$('#speedSelect').value;
  const ok = await waitLoaded();
  video.playbackRate = +$('#speedSelect').value;
  const c0 = cutAt(cutsOf(v), 0);
  if (ok && c0) { video.currentTime = c0.e; lastT = c0.e; }
  renderVideoInfo();
  timeline.resetZoom();
  return ok;
}

function showStageMsg(html) {
  const m = $('#stageMsg');
  m.innerHTML = html;
  m.classList.remove('hidden');
}

function renderVideoInfo() {
  const v = currentVideo();
  const kept = v && cutsOf(v) ? keptRanges(v.cuts, v.duration || duration()).reduce((a, r) => a + r.e - r.s, 0) : 0;
  $('#videoInfo').textContent = v ? `${v.width ? v.width + '×' + v.height + ' · ' : ''}${v.fps} fps · ${fmtTime(v.duration || duration(), false)}${kept ? ' · ✂ ' + fmtTime(kept, false) : ''}` : '';
}

video.addEventListener('error', () => {
  const v = currentVideo();
  if (!v || S.missing) return;
  showStageMsg(`Dieses Video kann nicht direkt abgespielt werden (Format: ${esc(v.codec || 'unbekannt')}).<br><br>Klicke oben auf <b>„In MP4 umwandeln“</b>. Dabei wird eine abspielbare Kopie neben dem Original gespeichert.`);
  $('#btnConvert').classList.remove('hidden');
});

function refreshVideoSelect() {
  const sel = $('#videoSelect');
  sel.innerHTML = '';
  const vids = S.project?.videos || [];
  if (!vids.length) sel.appendChild(el('option', { value: '', text: '– kein Video –' }));
  vids.forEach((v, i) => sel.appendChild(el('option', { value: v.id, text: `${i + 1}. ${v.name}`, selected: v.id === S.videoId })));
  $('#btnRemoveVideo').disabled = !vids.length;
}

$('#videoSelect').addEventListener('change', async (e) => { await loadVideo(e.target.value); refreshAnalyse(); });
$('#btnAddVideo').addEventListener('click', async () => addVideos(await api.openVideos({ multi: true })));
$('#btnAddVideo2').addEventListener('click', async () => addVideos(await api.openVideos({ multi: true })));
$('#btnRemoveVideo').addEventListener('click', async () => {
  const v = currentVideo();
  if (!v) return;
  const n = S.project.events.filter((e) => e.videoId === v.id).length;
  if (!(await confirmBox(`„${v.name}“ aus dem Projekt entfernen?`, n ? `Dabei werden auch ${n} Clip(s) und die Zeichnungen dieses Videos gelöscht. Die Videodatei selbst bleibt erhalten.` : 'Die Videodatei selbst bleibt erhalten.', 'Entfernen'))) return;
  pushUndo();
  S.project.videos = S.project.videos.filter((x) => x.id !== v.id);
  S.project.events = S.project.events.filter((x) => x.videoId !== v.id);
  S.project.annotations = S.project.annotations.filter((x) => x.videoId !== v.id);
  S.project.tracks = S.project.tracks.filter((x) => x.videoId !== v.id);
  S.undo = [];
  saveProject();
  await loadVideo(S.project.videos[0]?.id || null);
  refreshAnalyse();
});
$('#btnRelink').addEventListener('click', async () => {
  const v = currentVideo();
  if (!v) return;
  const [p] = await api.openVideos({ multi: false });
  if (!p) return;
  const info = await api.probe(p);
  if (v.duration && info.duration && Math.abs(v.duration - info.duration) > 2) {
    if (!(await confirmBox('Die Länge des Videos passt nicht zum Original.', `Original: ${fmtTime(v.duration, false)} – Gewählt: ${fmtTime(info.duration, false)}. Trotzdem verwenden?`, 'Trotzdem verwenden'))) return;
  }
  Object.assign(v, { path: p, name: await api.basename(p), fps: info.fps || v.fps, duration: info.duration || v.duration, width: info.width, height: info.height, hasAudio: info.hasAudio, codec: info.codec });
  saveProject();
  await loadVideo(v.id);
  refreshAnalyse();
  toast('Video neu zugeordnet.');
});
$('#btnConvert').addEventListener('click', async () => {
  const v = currentVideo();
  if (!v) return;
  $('#btnConvert').disabled = true;
  try {
    const out = await api.convert(v.path);
    const info = await api.probe(out);
    Object.assign(v, { path: out, name: await api.basename(out), fps: info.fps || v.fps, duration: info.duration || v.duration, width: info.width, height: info.height, hasAudio: info.hasAudio, codec: info.codec });
    saveProject();
    await loadVideo(v.id);
    refreshAnalyse();
    toast('Umgewandelt. Die Kopie liegt neben dem Original.');
  } catch (e) {
    toast('Umwandeln fehlgeschlagen.');
    console.error(e);
  } finally { $('#btnConvert').disabled = false; }
});

// Video per Drag & Drop
const stage = $('#stage');
stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('dragover'); });
stage.addEventListener('dragleave', () => stage.classList.remove('dragover'));
stage.addEventListener('drop', async (e) => {
  e.preventDefault();
  stage.classList.remove('dragover');
  const paths = Array.from(e.dataTransfer.files || []).map((f) => api.pathForFile(f)).filter(Boolean);
  if (paths.length) addVideos(paths);
});

// ------------------------------------------------------------------ Wiedergabe
function play() {
  if (!currentVideo() || S.missing) return;
  clearTimeout(S.holdTimer);
  const c = !S.playing && cutAt(cutsOf(currentVideo()), video.currentTime || 0);
  if (c && c.e < duration() - 0.1) { video.currentTime = c.e; lastT = c.e; }
  video.play().catch(() => {});
}
function pause() { clearTimeout(S.holdTimer); video.pause(); }
function togglePlay() { if (video.paused) { if (!F.running && F.pending.length) startFollow(); else play(); } else pause(); }
function seek(t, keepClip = false) {
  if (!currentVideo()) return;
  if (!keepClip) { S.playing = null; renderClipBadge(); }
  video.currentTime = clamp(t, 0, duration());
  lastT = video.currentTime;
}
function stepFrames(n) {
  pause();
  seek(video.currentTime + n / fps());
}
function setSpeed(dir) {
  const sel = $('#speedSelect');
  const i = clamp(sel.selectedIndex + dir, 0, sel.options.length - 1);
  sel.selectedIndex = i;
  video.playbackRate = +sel.value;
  toast('Tempo ' + sel.options[i].text, 900);
}

Object.assign(ctx, { seek, play, pause, togglePlay, stepFrames, playClip });

video.addEventListener('play', () => { $('#btnPlay').textContent = '❚❚'; });
video.addEventListener('pause', () => { $('#btnPlay').textContent = '▶︎'; });
video.addEventListener('seeked', () => { lastT = video.currentTime; });
video.addEventListener('ratechange', () => {
  const sel = $('#speedSelect');
  if (+sel.value !== video.playbackRate) {
    const o = Array.from(sel.options).find((x) => +x.value === video.playbackRate);
    if (o) sel.value = o.value;
  }
});

$('#btnPlay').addEventListener('click', togglePlay);
$('#btnPrevFrame').addEventListener('click', () => stepFrames(-1));
$('#btnNextFrame').addEventListener('click', () => stepFrames(1));
$('#btnBack5').addEventListener('click', () => seek(video.currentTime - 5));
$('#btnFwd5').addEventListener('click', () => seek(video.currentTime + 5));
$('#speedSelect').addEventListener('change', (e) => { video.playbackRate = +e.target.value; });
$('#btnLoop').addEventListener('click', (e) => { S.loop = !S.loop; e.currentTarget.classList.toggle('on', S.loop); });
$('#btnHoldDraw').addEventListener('click', (e) => { S.holdDraw = !S.holdDraw; e.currentTarget.classList.toggle('on', S.holdDraw); S.settings.holdDraw = S.holdDraw; saveSettings(); });
$('#holdSelect').addEventListener('change', (e) => { S.holdSecs = +e.target.value; S.settings.holdSecs = S.holdSecs; saveSettings(); });
$('#btnMute').addEventListener('click', toggleMute);
function toggleMute() { video.muted = !video.muted; $('#btnMute').textContent = video.muted ? '🔇' : '🔊'; }
$('#btnFull').addEventListener('click', toggleFull);
function toggleFull() {
  if (S.view === 'present' && ctx.presentFull) { ctx.presentFull(); return; }
  if (document.fullscreenElement) document.exitFullscreen();
  else $('.stage-wrap').requestFullscreen().catch(() => {});
}
stage.addEventListener('click', (e) => {
  if (PZ.ateClick) { PZ.ateClick = false; return; }     // Klick hat beim Skelett markiert
  if (drawer.tool !== 'none') return;
  if (e.target.closest('button') || !currentVideo()) return;
  togglePlay();
});
stage.addEventListener('dblclick', (e) => { if (drawer.tool === 'none' && currentVideo()) toggleFull(); });

// ------------------------------------------------------------------ Zeichnen
let lastShowKey = '';
const scratch = [];

function annAt(t) {
  const tol = Math.max(0.5 / fps(), 0.02);
  return (S.project?.annotations || []).find((a) => a.videoId === S.videoId && Math.abs(a.t - t) < tol) || null;
}
function showKey(ann) { return (video.paused ? 'p' : 'r') + (ann ? ann.id : '') + (S.drawVisible ? '1' : '0'); }

const drawer = new Drawer({
  canvas: $('#drawCanvas'),
  video,
  onBegin: () => {
    pause();
    let ann = annAt(video.currentTime);
    if (!ann) {
      pushUndo();
      S.project.annotations = S.project.annotations.filter((a) => a.shapes.length);
      ann = { id: uid('a'), videoId: S.videoId, t: video.currentTime, shapes: [] };
      S.project.annotations.push(ann);
    } else {
      pushUndo();
    }
    S.currentAnn = ann;
    if (!S.drawVisible) { S.drawVisible = true; $('#drawHide').classList.add('on'); }
    drawer.setShapes(ann.shapes, true);
    lastShowKey = showKey(ann);
  },
  onChange: () => {
    if (S.project) S.project.annotations = S.project.annotations.filter((a) => a.shapes.length || a === S.currentAnn);
    saveProject();
    timeline.render();
  },
  requestText: (init) => askTextBox(init),
  onFollow: (p, box) => followTap(p, box)
});

// Eingabefenster für Textfelder im Video (neu oder bearbeiten)
const TEXT_SIZES = [['Klein', 24], ['Mittel', 34], ['Groß', 48], ['Sehr groß', 66]];
const TEXT_STYLES = [['dark', 'Dunkler Kasten'], ['light', 'Heller Kasten'], ['color', 'Farbiger Kasten'], ['none', 'Nur Schrift'], ['custom', '🎨 Eigene Farben']];
const TEXT_COLORS = ['#ffffff', '#111418', '#e74c3c', '#2f8cff', '#f1c40f', '#2ecc71', '#ff7a1a', '#9b59b6'];
function askTextBox(init) {
  const o = Object.assign({ text: '', size: 34, style: 'dark', bg: '#ffffff', fg: '#e74c3c', op: 0.92 }, init || {});
  if (!o.bg) o.bg = '#ffffff';
  if (!o.fg) o.fg = '#e74c3c';
  if (o.op == null) o.op = 0.92;
  return new Promise((resolve) => {
    const ta = el('textarea', { rows: 3, placeholder: 'z. B. Lücke zwischen den Verteidigern!' });
    ta.value = o.text || '';
    ta.style.width = '100%';
    ta.style.resize = 'vertical';
    const sizeSel = el('select', {}, TEXT_SIZES.map(([n, v]) => el('option', { value: v, text: n, selected: v === +o.size })));
    if (!TEXT_SIZES.some(([, v]) => v === +o.size)) sizeSel.appendChild(el('option', { value: o.size, text: 'Bisherige Größe', selected: true }));
    let style = o.style, bg = o.bg, fg = o.fg, op = o.op;
    // Eigene Farben: Kasten (oder durchsichtig), Deckkraft, Schriftfarbe – mit Vorschau
    const preview = el('div', { class: 'tb-preview' });
    const showPreview = () => {
      const txt = (ta.value || 'Beispieltext').split('\n')[0];
      preview.textContent = txt;
      const a = bg === 'none' ? 0 : op;
      const h = (bg === 'none' ? '#000000' : bg).replace('#', '');
      preview.style.background = `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`;
      preview.style.color = fg;
    };
    const swatches = (get, set, withNone) => {
      const row = el('div', { class: 'tb-sw' });
      const draw = () => {
        row.innerHTML = '';
        if (withNone) row.appendChild(el('button', { class: 'tb-c none' + (get() === 'none' ? ' on' : ''), title: 'Durchsichtig (kein Kasten)', text: '⊘', onclick: () => { set('none'); draw(); showPreview(); } }));
        TEXT_COLORS.forEach((c) => row.appendChild(el('button', { class: 'tb-c' + (get() === c ? ' on' : ''), title: c, style: { background: c }, onclick: () => { set(c); draw(); showPreview(); } })));
        const pick = el('input', { type: 'color', class: 'tb-pick', title: 'Andere Farbe', value: get() === 'none' ? '#ffffff' : get() });
        pick.addEventListener('input', () => { set(pick.value); showPreview(); });
        pick.addEventListener('change', draw);
        row.appendChild(pick);
      };
      draw();
      return row;
    };
    const opIn = el('input', { type: 'range', min: 0, max: 100, step: 5, value: Math.round(op * 100), style: { flex: '1' } });
    const opLbl = el('span', { class: 'muted small', text: Math.round(op * 100) + ' %' });
    opIn.addEventListener('input', () => { op = +opIn.value / 100; opLbl.textContent = opIn.value + ' %'; showPreview(); });
    const customBox = el('div', { class: 'tb-custom' }, [
      el('div', { class: 'tb-row' }, [el('span', { class: 'muted', text: 'Kasten' }), swatches(() => bg, (c) => { bg = c; }, true)]),
      el('div', { class: 'tb-row' }, [el('span', { class: 'muted', text: 'Deckkraft' }), opIn, opLbl]),
      el('div', { class: 'tb-row' }, [el('span', { class: 'muted', text: 'Schrift' }), swatches(() => fg, (c) => { fg = c; }, false)]),
      preview
    ]);
    const showCustom = () => { customBox.style.display = style === 'custom' ? '' : 'none'; showPreview(); };
    ta.addEventListener('input', showPreview);
    const styleBtns = TEXT_STYLES.map(([v, n]) => {
      const b = el('button', { class: 'btn small' + (v === style ? ' primary' : ''), text: n, onclick: () => {
        style = v; styleBtns.forEach((x) => x.classList.toggle('primary', x === b)); showCustom();
      } });
      return b;
    });
    let done = false;
    const finish = (v) => { if (done) return; done = true; closeModal._onClose = null; closeModal(); resolve(v); };
    const ok = () => finish(ta.value.trim() ? { text: ta.value.replace(/\s+$/, ''), size: +sizeSel.value, style, bg, fg, op } : (o.edit ? { delete: true } : null));
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ok(); }
      if (e.key === 'Escape') finish(null);
    });
    openModal(el('div', {}, [
      el('h2', { text: o.edit ? 'Textfeld bearbeiten' : 'Textfeld ins Video einfügen' }),
      ta,
      el('p', { class: 'muted small', text: 'Enter = fertig · Umschalt + Enter = neue Zeile · Farbe = links gewählte Zeichenfarbe (oder „Eigene Farben“)' }),
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', margin: '8px 0' } }, [el('span', { class: 'muted', text: 'Größe' }), sizeSel]),
      el('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '6px', margin: '8px 0' } }, styleBtns),
      customBox,
      el('div', { class: 'actions' }, [
        o.edit ? el('button', { class: 'btn danger', text: 'Textfeld löschen', onclick: () => finish({ delete: true }) }) : null,
        el('button', { class: 'btn', text: 'Abbrechen', onclick: () => finish(null) }),
        el('button', { class: 'btn primary', text: 'OK', onclick: ok })
      ])
    ]));
    showCustom();
    setTimeout(() => { ta.focus(); ta.select(); }, 30);
    closeModal._onClose = () => { if (!done) { done = true; resolve(null); } };
  });
}
ctx.drawer = drawer;

function updateDrawingDisplay() {
  if (drawer.drag) return;
  const ann = video.paused ? annAt(video.currentTime) : null;
  const key = showKey(ann);
  if (key === lastShowKey) return;
  lastShowKey = key;
  S.currentAnn = ann;
  scratch.length = 0;
  drawer.setShapes(ann ? ann.shapes : scratch, S.drawVisible);
}

// Werkzeugleiste
PALETTE.slice(0, 8).forEach((c, i) => {
  const sw = el('i', { style: { background: c }, class: i === 0 ? 'on' : '', title: c });
  sw.addEventListener('click', () => {
    $$('#swatches i').forEach((x) => x.classList.remove('on'));
    sw.classList.add('on');
    drawer.color = c;
    if (drawer.selected >= 0) { drawer.shapes[drawer.selected].color = c; drawer.render(); drawer.onChange(); }
  });
  $('#swatches').appendChild(sw);
});
$$('#drawTools [data-tool]').forEach((b) => b.addEventListener('click', () => setTool(b.dataset.tool)));
function setTool(t) {
  // ▶︎ mit gewählten Spielern oder Raum-Ecken: loslaufen statt verwerfen
  if (t === 'none' && !F.running && F.pending.length) { startFollow(); return; }
  if (!FOLLOW_TOOLS.includes(t)) finishFollow();
  $$('#drawTools [data-tool]').forEach((x) => x.classList.toggle('active', x.dataset.tool === t));
  drawer.setTool(t);
  renderFollowBar();
  if (t !== 'none' && t !== 'select') pause();
}
$('#drawWidth').addEventListener('change', (e) => { drawer.width = +e.target.value; });
$('#drawDash').addEventListener('click', (e) => { drawer.dash = !drawer.dash; e.currentTarget.classList.toggle('on', drawer.dash); });

// ------------------------------------------------------------------ Skelett (Körperhaltung, Frontansicht)
const poseCanvas = $('#poseCanvas');
const pctx = poseCanvas.getContext('2d');
// Skelett. Torwart markieren: Rahmen ziehen, dann (freiwillig) Kopf, Fanghand, Stockhand antippen.
// Rahmen und Teile werden mit der Follow-Verfolgung festgehalten; das Skelett wird nur im Rahmen gesucht.
const PZ = { on: false, lastT: -1, retry: 0, retryT: -1, poses: [], trails: new Map(), opts: { goalie: true, gloves: true, shoulders: true, trails: false }, key: '',
  off: false, mark: null, box: null, parts: {}, lost: new Set(), trk: null, trkT: -1, drag: null, prev: null, miss: 0, ateClick: false };
const PART_STEPS = [['head', 'Kopf (Helm)'], ['gL', 'Fanghand'], ['gR', 'Stockhand']];
function renderPoseBar() {
  const bar = $('#poseBar');
  bar.classList.toggle('hidden', !PZ.on);
  if (!PZ.on) return;
  bar.innerHTML = '';
  const opt = (key, text, title) => el('button', { class: 'btn small' + (PZ.opts[key] ? ' primary' : ''), text, title, onclick: () => { PZ.opts[key] = !PZ.opts[key]; if (key === 'trails') PZ.trails.clear(); PZ.key = ''; renderPoseBar(); poseTick(true); } });
  if (PZ.mark) {
    // geführte Schritte beim Markieren
    const i = PART_STEPS.findIndex(([k]) => k === PZ.mark);
    bar.append(el('span', { class: 'small', html: PZ.mark === 'box'
      ? '<b>Schritt 1:</b> Mit gedrückter Maus einen <b>Rahmen um den Torwart</b> ziehen (etwas größer als er selbst).'
      : `<b>Schritt ${i + 2}:</b> <b>${PART_STEPS[i][1]}</b> antippen – oder überspringen.` }));
    if (PZ.mark !== 'box') bar.append(el('button', { class: 'btn small', text: 'Überspringen', onclick: () => nextPart() }));
    bar.append(el('button', { class: 'btn small ghost', text: '✕ Abbrechen', onclick: () => { PZ.mark = null; renderPoseBar(); poseTick(true); } }));
    return;
  }
  bar.append(
    el('span', { class: 'small', text: PZ.box ? (PZ.poses.length ? '🦴 Person ausgewählt' : '🦴 Person ausgewählt – Skelett gerade unsicher')
      : PZ.poses.length ? '🦴 Automatisch erkannt – andere Person einfach antippen' : '🦴 Person antippen oder Rahmen um sie ziehen' }),
    PZ.box || PZ.poses.length ? el('button', { class: 'btn small primary', text: '✕ Abwählen', title: 'Diese Person abwählen', onclick: () => deselectPose() }) : '',
    el('button', { class: 'btn small', text: '▭ Torwart markieren', title: 'Rahmen um den Torwart ziehen, dann Kopf und Handschuhe antippen – TAGGO verfolgt ihn und sucht das Skelett nur dort', onclick: () => { video.pause(); PZ.mark = 'box'; renderPoseBar(); } }),
    opt('goalie', '🥅 Torwart', 'Kopf, Schultern, Handschuhe und Schienen als Formen zeigen'),
    opt('gloves', 'Handschuhe', 'Linie zwischen den Handschuhen – grün = gerade, gelb = etwas schief, rot = schief'),
    opt('shoulders', 'Schultern', 'Linie zwischen den Schultern – grün = gerade'),
    opt('trails', 'Spuren', 'Bewegungsablauf von Händen und Füßen der letzten 3 Sekunden'),
    el('button', { class: 'btn small', text: '📌 Als Zeichnung', title: 'Das Skelett an dieser Stelle als Zeichnung speichern (wird mit dem Clip gezeigt und exportiert)', onclick: poseToDrawing }),
    el('button', { class: 'btn small ghost', text: '✕', title: 'Skelett ausschalten', onclick: () => togglePose(false) })
  );
}
// Abwählen: nichts mehr zeigen, bis jemand angetippt wird (auch die automatische Erkennung bleibt dann aus)
function deselectPose() { clearPoseMark(); PZ.trails.clear(); PZ.off = true; PZ.lastT = -1; renderPoseBar(); poseTick(true); }
// Person an der angetippten Stelle suchen: mehrere Größen probieren, die sicherste Erkennung zählt
function findPersonAt(p) {
  const va = (video.videoHeight || 9) / (video.videoWidth || 16);
  let best = null, bs = 0.45;
  for (const h of [0.13, 0.2, 0.3, 0.45, 0.65, 0.9]) {
    const w = h * 0.9 * va;
    let r = null;
    try { r = detectInBox(video, { x: p.x - w / 2, y: p.y - h * 0.45, w, h }, { pad: 0.4, mask: false, minH: 0.5, debug: true }); } catch (e) { r = null; }
    if (!r || !r.best || r.bs <= bs) continue;
    const b = poseBox(r.best);
    if (!b || p.x < b.x - b.w * 0.15 || p.x > b.x + b.w * 1.15 || p.y < b.y - b.h * 0.15 || p.y > b.y + b.h * 1.1) continue;
    bs = r.bs; best = b;
  }
  return best && { x: best.x - best.w * 0.15, y: best.y - best.h * 0.12, w: best.w * 1.3, h: best.h * 1.24 };
}
function selectPoseBox(B, step) {
  PZ.off = false; PZ.box = B; PZ.parts = {}; PZ.prev = null; PZ.poses = []; PZ.miss = 0; PZ.trails.clear();
  placeTracker();
  PZ.mark = step || null; PZ.lastT = -1; PZ.key = '';
  renderPoseBar(); poseTick(true); renderPoseBar();
}
// Antippen: die gezeigte Person = abwählen, sonst die Person an dieser Stelle auswählen
function tapPose(p) {
  const inB = (b, m) => b && p.x > b.x - m && p.x < b.x + b.w + m && p.y > b.y - m && p.y < b.y + b.h + m;
  const shown = PZ.box || (PZ.poses[0] && poseBox(PZ.poses[0]));
  if (inB(shown, 0)) { deselectPose(); return; }
  const B = findPersonAt(p);
  if (B) selectPoseBox(B);
  else toast('Hier erkenne ich niemanden sicher – zieh mit gedrückter Maus einen Rahmen um die Person.', 4000);
}
function clearPoseMark() { PZ.mark = null; PZ.box = null; PZ.parts = {}; PZ.lost.clear(); PZ.trk = null; PZ.prev = null; PZ.poses = []; PZ.key = ''; resetPose(); }
function nextPart() {
  const i = PART_STEPS.findIndex(([k]) => k === PZ.mark);
  PZ.mark = i >= 0 && i < PART_STEPS.length - 1 ? PART_STEPS[i + 1][0] : null;
  PZ.key = ''; PZ.lastT = -1;
  renderPoseBar(); poseTick(true);
}
// Maßstab für Kopf und Handschuhe ohne erkannte Schultern: etwa die halbe Rahmenbreite (in Bildhöhen)
const boxUnit = () => PZ.box ? 0.45 * PZ.box.w * (video.videoWidth || 16) / (video.videoHeight || 9) : 0.12;
function partsNow() {
  if (!PZ.box) return null;
  const o = { unit: boxUnit() };
  for (const [k] of PART_STEPS) if (PZ.parts[k] && !PZ.lost.has(k)) o[k] = PZ.parts[k];
  return o;
}
// Ein markiertes Teil neu auf die Verfolgung setzen (z. B. wenn das Skelett es sicher woanders sieht)
const partSize = (k) => ({ w: PZ.box.w * (k === 'head' ? 0.3 : 0.32), h: PZ.box.h * (k === 'head' ? 0.13 : 0.16) });
// Teile weit außerhalb des Rahmens gelten als verloren und werden nicht gezeigt; sieht das Skelett das Teil,
// wird die Verfolgung dort neu angesetzt.
function checkParts(p) {
  if (!PZ.trk) return;
  const aspect = (video.videoWidth || 16) / (video.videoHeight || 9);
  const B = PZ.box, mx = B.w * 0.15, my = B.h * 0.15;
  for (const [k] of PART_STEPS) {
    const q = PZ.parts[k]; if (!q) continue;
    if (q.x < B.x - mx || q.x > B.x + B.w + mx || q.y < B.y - my || q.y > B.y + B.h + my) PZ.lost.add(k);
  }
  if (!p) return;
  const g = goalieParts(p, aspect);
  const d = (a, b) => Math.hypot((a.x - b.x) * aspect, a.y - b.y);
  for (const [k] of PART_STEPS) {
    const q = PZ.parts[k]; if (!q) continue;
    const cands = k === 'head' ? [g.head] : [g.gloveL, g.gloveR];
    let best = null, bd = Infinity;
    for (const c of cands) if (c && d(c, q) < bd) { bd = d(c, q); best = c; }
    if (best && PZ.lost.has(k)) {
      PZ.parts[k] = { x: best.x, y: best.y };
      PZ.trk.place(k, PZ.parts[k], partSize(k));
      PZ.lost.delete(k);
      const c = { x: B.x + B.w / 2, y: B.y + B.h / 2 };
      if (PZ.offs) PZ.offs[k] = { x: c.x - best.x, y: c.y - best.y };
    }
  }
}
function placeTracker() {
  if (!PZ.trk) PZ.trk = new Tracker(video, true);
  const B = PZ.box;
  PZ.trk.start(true);
  PZ.trk.place('box', { x: B.x + B.w / 2, y: B.y + B.h / 2 }, { w: B.w, h: B.h });
  for (const [k] of PART_STEPS) if (PZ.parts[k]) PZ.trk.place(k, PZ.parts[k], partSize(k));
  PZ.trkT = video.currentTime || 0;
  PZ.lost.clear();
  // Abstand jedes Teils zur Rahmenmitte merken: der Rahmen läuft mit Kopf und Handschuhen mit
  const c = { x: B.x + B.w / 2, y: B.y + B.h / 2 };
  PZ.offs = {};
  for (const [k] of PART_STEPS) if (PZ.parts[k]) PZ.offs[k] = { x: c.x - PZ.parts[k].x, y: c.y - PZ.parts[k].y };
}
// Verfolgung einen Schritt weiter (nur beim normalen Abspielen; nach einem Sprung bleibt der Rahmen stehen)
function trackPoseMark(t) {
  if (!PZ.box || !PZ.trk) return false;
  const dt = t - PZ.trkT;
  PZ.trkT = t;
  if (dt <= 0 || dt > 0.7) { if (dt !== 0) { PZ.trk.resync(); } return false; }
  const res = PZ.trk.step(Math.max(1, Math.round(dt * fps())));
  for (const [k] of PART_STEPS) {
    const q = res[k]; if (!q) continue;
    PZ.parts[k] = { x: q.x, y: q.y };
    if (q.lost) PZ.lost.add(k); else PZ.lost.delete(k);
  }
  // Rahmenmitte: aus den markierten Teilen (zuverlässiger als der ganze Rahmen mit viel Hintergrund),
  // sonst aus der Verfolgung des Rahmens selbst
  const cs = PART_STEPS.map(([k]) => k).filter((k) => PZ.offs && PZ.offs[k] && res[k] && !PZ.lost.has(k))
    .map((k) => ({ x: PZ.parts[k].x + PZ.offs[k].x, y: PZ.parts[k].y + PZ.offs[k].y }));
  const r = res.box;
  let c = null;
  if (cs.length) {
    const med = (a) => { const q = a.slice().sort((x, y) => x - y); return q[q.length >> 1]; };
    c = { x: med(cs.map((p) => p.x)), y: med(cs.map((p) => p.y)) };
  } else if (r && !r.lost) c = r;
  if (c) { PZ.box.x = c.x - PZ.box.w / 2; PZ.box.y = c.y - PZ.box.h / 2; }
  return true;
}
function sizePoseCanvas() {
  const box = stage.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(box.width * dpr)), h = Math.max(1, Math.round(box.height * dpr));
  if (poseCanvas.width !== w || poseCanvas.height !== h) {
    poseCanvas.width = w; poseCanvas.height = h;
    poseCanvas.style.width = box.width + 'px'; poseCanvas.style.height = box.height + 'px';
    PZ.key = '';
  }
  return box;
}
function poseTick(force) {
  if (!PZ.on || !poseReady()) return;
  const t = video.currentTime || 0;
  if ((force || t !== PZ.lastT) && !video.seeking && video.readyState >= 2) {
    const had = PZ.poses.length > 0;
    PZ.lastT = t;
    if (PZ.box) {
      const cont = trackPoseMark(t);
      let p = null;
      try { p = detectInBox(video, PZ.box); } catch (e) { p = null; }
      if (p) {
        p = cont ? smoothPose(PZ.prev, p) : p;
        PZ.prev = p; PZ.miss = 0; PZ.poses = [p];
        const pb = poseBox(p);
        if (pb) {
          // Mitte langsam zur erkannten Person schieben
          const cx = PZ.box.x + PZ.box.w / 2 + ((pb.x + pb.w / 2) - (PZ.box.x + PZ.box.w / 2)) * 0.3;
          const cy = PZ.box.y + PZ.box.h / 2 + ((pb.y + pb.h / 2) - (PZ.box.y + PZ.box.h / 2)) * 0.3;
          const w = PZ.box.w, h = PZ.box.h;   // Größe bleibt, wie gezogen
          PZ.box = { x: cx - w / 2, y: cy - h / 2, w, h };
          for (const [k] of PART_STEPS) if (PZ.offs && PZ.offs[k] && PZ.parts[k] && !PZ.lost.has(k)) PZ.offs[k] = { x: cx - PZ.parts[k].x, y: cy - PZ.parts[k].y };
        }
      } else if (++PZ.miss > 3 || !cont) { PZ.poses = []; PZ.prev = null; }
      // nicht gleich nach dem Markieren korrigieren (da hat die Person gerade selbst getippt)
      if (cont) checkParts(p);
    } else if (PZ.off) PZ.poses = [];
    else {
      // automatisch nur zeigen, was sicher eine Person ist (keine einzelnen Beine auf dem Eis)
      try { PZ.poses = detectPose(video).filter((p) => plausible(p) && (poseBox(p) || { h: 0 }).h > 0.12); } catch (e) { PZ.poses = []; }
      // direkt nach dem Springen ist das Bild manchmal noch nicht fertig – dann noch ein paar Mal versuchen
      if (!PZ.poses.length && video.paused && (PZ.retry = (PZ.retryT === t ? PZ.retry + 1 : 1)) < 6) { PZ.retryT = t; PZ.lastT = -1; }
    }
    if (PZ.opts.trails) addTrail(PZ.trails, PZ.poses, t); else PZ.trails.clear();
    if (had !== PZ.poses.length > 0) renderPoseBar();
    PZ.key = '';
  }
  const box = sizePoseCanvas();
  if (PZ.key === 'ok') return;
  PZ.key = 'ok';
  const dpr = window.devicePixelRatio || 1;
  pctx.setTransform(1, 0, 0, 1, 0, 0);
  pctx.clearRect(0, 0, poseCanvas.width, poseCanvas.height);
  pctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const vr = videoRect(video, box.width, box.height);
  drawPose(pctx, vr, PZ.poses, { ...PZ.opts, parts: partsNow(), trails: PZ.opts.trails ? PZ.trails : null });
  // Rahmen (gestrichelt) bzw. der Rahmen, der gerade gezogen wird
  const R = PZ.drag ? { x: Math.min(PZ.drag.x0, PZ.drag.x1), y: Math.min(PZ.drag.y0, PZ.drag.y1), w: Math.abs(PZ.drag.x1 - PZ.drag.x0), h: Math.abs(PZ.drag.y1 - PZ.drag.y0) } : PZ.box;
  if (R) {
    pctx.save();
    pctx.setLineDash([7, 5]); pctx.lineWidth = 2; pctx.strokeStyle = PZ.drag ? '#f1c40f' : 'rgba(241,196,15,0.7)';
    pctx.strokeRect(vr.x + R.x * vr.w, vr.y + R.y * vr.h, R.w * vr.w, R.h * vr.h);
    pctx.restore();
  }
}
async function togglePose(on) {
  if (on && !currentVideo()) { toast('Bitte zuerst ein Video laden.'); return; }
  PZ.on = !!on;
  $('#drawPose').classList.toggle('on', PZ.on);
  if (PZ.on && !poseReady()) {
    toast('Skelett-Erkennung wird geladen …', 3000);
    try { await loadPose(); } catch (e) {
      PZ.on = false; $('#drawPose').classList.remove('on');
      toast('Skelett-Erkennung konnte nicht geladen werden: ' + esc(e.message || String(e)), 8000);
      return;
    }
  }
  PZ.trails.clear(); clearPoseMark(); PZ.off = false; PZ.lastT = -1;
  if (PZ.on && drawer.tool !== 'none') setTool('none');   // sonst landen die Klicks beim Zeichnen
  if (!PZ.on) { pctx.setTransform(1, 0, 0, 1, 0, 0); pctx.clearRect(0, 0, poseCanvas.width, poseCanvas.height); }
  renderPoseBar();
  poseTick(true);
}
function poseToDrawing() {
  const parts = partsNow();
  if (!PZ.poses.length && !(parts && (parts.head || parts.gL || parts.gR))) { toast('Hier ist keine Person erkannt – an eine andere Stelle gehen.'); return; }
  const aspect = (video.videoWidth || 16) / (video.videoHeight || 9);
  drawer.onBegin();
  const ann = S.currentAnn;
  ann.shapes.push(...poseToShapes(PZ.poses, aspect, { ...PZ.opts, parts }));
  drawer.setShapes(ann.shapes, true);
  drawer.onChange();
  toast('Skelett als Zeichnung gespeichert – mit „Bei Zeichnungen anhalten“ hält das Video hier an.', 5000);
}
$('#drawPose').addEventListener('click', () => togglePose(!PZ.on));
// Beim Anhalten das Standbild noch einmal genau auswerten (ohne die Glättung vom Abspielen)
// anderes Video: Auswahl gehört nicht mehr dazu
video.addEventListener('loadstart', () => { clearPoseMark(); PZ.off = false; PZ.trails.clear(); PZ.lastT = -1; renderPoseBar(); });
video.addEventListener('pause', () => { if (PZ.on && PZ.box) { PZ.prev = null; PZ.lastT = -1; } });
// Markieren: Rahmen ziehen bzw. Kopf/Handschuhe antippen (geht vor allen anderen Klicks ins Video)
const stagePos = (e) => {
  const box = stage.getBoundingClientRect(), r = videoRect(video, box.width, box.height);
  return { x: Math.max(0, Math.min(1, (e.clientX - box.left - r.x) / r.w)), y: Math.max(0, Math.min(1, (e.clientY - box.top - r.y) / r.h)) };
};
stage.addEventListener('pointerdown', (e) => {
  if (!PZ.on || e.button !== 0 || !poseReady() || e.target.closest('button, .follow-bar, .draw-selbar')) return;
  const marking = PZ.mark;
  if (!marking && drawer.tool !== 'none') return;   // gerade wird gezeichnet
  if (!video.paused) video.pause();
  e.preventDefault(); e.stopPropagation();
  PZ.ateClick = true;
  const p = stagePos(e);
  if (marking && marking !== 'box') { PZ.parts[PZ.mark] = p; placeTracker(); nextPart(); return; }
  PZ.drag = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
  stage.setPointerCapture(e.pointerId);
  const move = (ev) => { const q = stagePos(ev); PZ.drag.x1 = q.x; PZ.drag.y1 = q.y; PZ.key = ''; poseTick(); };
  const up = () => {
    stage.removeEventListener('pointermove', move); stage.removeEventListener('pointerup', up); stage.removeEventListener('pointercancel', up);
    const d = PZ.drag; PZ.drag = null;
    let B = { x: Math.min(d.x0, d.x1), y: Math.min(d.y0, d.y1), w: Math.abs(d.x1 - d.x0), h: Math.abs(d.y1 - d.y0) };
    if (B.w < 0.02 || B.h < 0.03) {
      // nur angetippt
      if (!marking) { PZ.key = ''; tapPose({ x: d.x0, y: d.y0 }); return; }
      const f = findPersonAt({ x: d.x0, y: d.y0 });
      if (f) { selectPoseBox(f, 'head'); return; }
      // niemand erkannt: Rahmen in typischer Torwart-Größe um die Stelle
      const h = 0.35, w = h * 0.9 * (video.videoHeight || 9) / (video.videoWidth || 16);
      B = { x: d.x0 - w / 2, y: d.y0 - h / 2, w, h };
    }
    selectPoseBox(B, marking ? 'head' : null);
  };
  stage.addEventListener('pointermove', move); stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
}, true);
$('#drawUndo').addEventListener('click', () => drawer.undo());
$('#drawClear').addEventListener('click', () => {
  if (!S.currentAnn) { toast('An dieser Stelle gibt es keine Zeichnung.'); return; }
  pushUndo();
  drawer.clear();
  S.project.annotations = S.project.annotations.filter((a) => a !== S.currentAnn);
  S.currentAnn = null; lastShowKey = '';
  saveProject();
  timeline.render();
});
$('#drawSnap').addEventListener('click', async () => {
  if (!currentVideo() || !video.videoWidth) return;
  try {
    const url = drawer.snapshot();
    const name = `${S.project.name} ${fmtTime(video.currentTime).replace(/[:.]/g, '-')}`;
    const r = await api.savePng({ defaultName: name, dataUrl: url });
    if (r) toast('Standbild gespeichert.');
  } catch (e) { toast('Standbild nicht möglich: ' + esc(e.message)); }
});
$('#drawHide').addEventListener('click', (e) => {
  S.drawVisible = !S.drawVisible;
  e.currentTarget.classList.toggle('on', S.drawVisible);
  lastShowKey = '';
  renderTracks(true);
});

// ------------------------------------------------------------------ Follow: Laufweg eines Spielers
// Ablauf: Video anhalten, einen oder mehrere Spieler antippen (je Spieler Name/Nummer/Farbe wählen),
// dann „Verfolgen starten“: alle gewählten Spieler werden im selben Durchlauf verfolgt.
const trackCanvas = $('#trackCanvas');
const tctx = trackCanvas.getContext('2d');
const FOLLOW_COLORS = ['#ff7a1a', '#2f8cff', '#f1c40f', '#2ecc71', '#e74c3c', '#9b59b6', '#00d2ff', '#e84393', '#ffffff', '#a3e635'];
const F = {
  running: false, items: [], pending: [], pendT: 0, tracker: null, cb: 0, ms: 0, slowed: false,
  lost: new Set(), sel: null, lastT: 0, startT: 0, catchUp: false, lastBar: '', ver: 0, oldRate: 1
};
let trackKey = '';
const tracksFor = (vid) => (S.project?.tracks || []).filter((t) => t.videoId === vid);
const pointNo = (t) => String(t.name || '').replace(/^\D+/, '');
const followLabel = (t) => t.area ? 'Punkt ' + pointNo(t) + (F.items.some((x) => x.area && x.areaNo !== t.areaNo) ? ` (Raum ${areaLetter(t.areaNo)})` : '') : (t.num ? '#' + t.num + (t.name ? ' ' + t.name : '') : t.name || 'Spieler');

function sizeTrackCanvas() {
  const box = stage.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(box.width * dpr)), h = Math.max(1, Math.round(box.height * dpr));
  if (trackCanvas.width !== w || trackCanvas.height !== h) {
    trackCanvas.width = w; trackCanvas.height = h;
    trackCanvas.style.width = box.width + 'px'; trackCanvas.style.height = box.height + 'px';
    trackKey = '';
  }
}
new ResizeObserver(() => { sizeTrackCanvas(); renderTracks(true); }).observe(stage);

// Spuren, die gerade verfolgt werden oder zum Start bereitstehen (immer sichtbar)
function activeIds() {
  return new Set(F.running ? F.items.map((t) => t.id) : F.pending.map((q) => q.tr.id));
}

function renderTracks(force) {
  const T = video.currentTime || 0;
  const list = S.drawVisible && video.videoWidth ? tracksFor(S.videoId) : [];
  const npts = F.items.reduce((s, t) => s + t.pts.length, 0);
  const key = `${T.toFixed(3)}|${list.length}|${npts}|${F.pending.length}|${F.ver}|${video.paused ? areaNo() : 0}|${trackCanvas.width}x${trackCanvas.height}`;
  if (!force && key === trackKey) return;
  trackKey = key;
  const dpr = window.devicePixelRatio || 1;
  tctx.setTransform(1, 0, 0, 1, 0, 0);
  tctx.clearRect(0, 0, trackCanvas.width, trackCanvas.height);
  if (!list.length) return;
  tctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const box = stage.getBoundingClientRect();
  drawTracks(tctx, list, T, videoRect(video, box.width, box.height), activeIds(), video.paused ? areaNo() : 0);
}
const redrawFollow = () => { F.ver++; F.lastBar = ''; renderTracks(true); renderFollowBar(); };

// Farbe vorschlagen, die gerade noch kein sichtbarer Laufweg hat
function suggestColor() {
  const T = video.currentTime || 0;
  const used = new Set([...tracksFor(S.videoId).filter((t) => trackVisible(t, T)), ...F.pending.map((q) => q.tr)].map((t) => String(t.color).toLowerCase()));
  return FOLLOW_COLORS.find((c) => !used.has(c)) || FOLLOW_COLORS[(F.pending.length + used.size) % FOLLOW_COLORS.length];
}

async function followTap(p, box) {
  if (!currentVideo() || !video.videoWidth) return;
  if (F.running) { correctFollow(p, box); return; }
  if (areaNo()) { areaTap(p, box); return; }
  pause();
  const T = video.currentTime;
  if (F.pending.length && Math.abs(T - F.pendT) > 0.02) clearPending();
  // schon gewählten Spieler angetippt: bearbeiten
  const pq = F.pending.find((q) => Math.hypot(q.p.x - p.x, (q.p.y - p.y) * 0.5625) < 0.035);
  if (pq) { editFollow(pq.tr); return; }
  // vorhandenen Laufweg angetippt: ab hier weiter verfolgen
  const hit = hitTrack(tracksFor(S.videoId), T, p);
  if (hit) {
    if (F.pending.some((q) => q.tr === hit)) return;
    if (!F.pending.length) pushUndo();
    F.pending.push({ tr: hit, p, box, cont: true });
    F.pendT = T;
    redrawFollow();
    return;
  }
  const o = await askFollow({ color: suggestColor() });
  if (!o) return;
  if (!F.pending.length) pushUndo();
  const tr = { id: uid('f'), videoId: S.videoId, name: o.name, num: o.num, color: o.color, style: o.style, cam: o.cam, w: drawer.width, pts: [{ t: T, x: p.x, y: p.y, cx: 0, cy: 0 }] };
  S.project.tracks.push(tr);
  F.pending.push({ tr, p, box, cont: false });
  F.pendT = T;
  redrawFollow();
  if (o.action === 'start') startFollow();
  else toast('Weiteren Spieler im Bild antippen – oder „Verfolgen starten“.', 3500);
}

// ---- Raum: 3 oder mehr Ecken antippen, die Fläche dazwischen wird gezeigt. Ecken auf Spielern laufen beim Abspielen mit,
// Ecken auf leerem Eis bleiben dort liegen. Zwei Räume (A, B) mit eigener Farbe.
const AREA_DEF = ['#ff7a1a', '#00d2ff'];
const areaNo = () => drawer.tool === 'area1' ? 1 : drawer.tool === 'area2' ? 2 : 0;
const areaLetter = (n) => (n === 2 ? 'B' : 'A');
const areaColor = (n) => (S.settings.areaColors || [])[n - 1] || AREA_DEF[n - 1];
function paintAreaTools() { for (const n of [1, 2]) document.documentElement.style.setProperty('--area' + n, areaColor(n)); }
const pendingArea = (n) => F.pending.filter((q) => q.tr.areaNo === n);
function areaTap(p, box) {
  pause();
  const T = video.currentTime, n = areaNo();
  if (F.pending.length && Math.abs(T - F.pendT) > 0.02) clearPending();
  const mine = pendingArea(n);
  // Ecke noch einmal angetippt = wieder weg
  const old = mine.find((q) => Math.hypot(q.p.x - p.x, (q.p.y - p.y) * 0.5625) < 0.015);
  if (old) { removePending(old.tr); return; }
  if (mine.length >= 8) { toast('Mehr als 8 Punkte gehen nicht.'); return; }
  if (!F.pending.length) pushUndo();
  const area = mine.length ? mine[0].tr.area : uid('r');
  let nr = 1; while (mine.some((q) => q.tr.name === areaLetter(n) + nr)) nr++;
  const tr = { id: uid('f'), videoId: S.videoId, area, areaNo: n, name: areaLetter(n) + nr, num: '', color: areaColor(n), style: 'tail', cam: true, w: drawer.width, pts: [{ t: T, x: p.x, y: p.y, cx: 0, cy: 0 }] };
  S.project.tracks.push(tr);
  F.pending.push({ tr, p, box, cont: false });
  F.pendT = T;
  redrawFollow();
}
// Gewählte Ecken als feste Zeichnung an dieser Stelle speichern (läuft nicht mit)
function areaToDrawing(n) {
  const list = pendingArea(n);
  if (list.length < 3) return;
  const pts = areaOrder(list.map((q) => ({ x: q.p.x, y: q.p.y })), video.videoWidth / video.videoHeight);
  for (const q of list) removePending(q.tr);
  drawer.onBegin();
  S.currentAnn.shapes.push({ type: 'area', pts, color: areaColor(n), w: drawer.width, dash: drawer.dash });
  drawer.setShapes(S.currentAnn.shapes, true);
  drawer.onChange();
  toast('Raum als feste Zeichnung gespeichert. Ecken kannst du mit ⬚ antippen und ziehen.', 4500);
}
function setAreaColor(n, c) {
  const list = S.settings.areaColors = [areaColor(1), areaColor(2)];
  list[n - 1] = c;
  saveSettings(); paintAreaTools();
  const T = video.currentTime;
  const act = activeIds();
  let changed = false;
  for (const t of tracksFor(S.videoId)) if (t.areaNo === n && (act.has(t.id) || trackVisible(t, T))) { t.color = c; changed = true; }
  if (changed) saveProject();
  redrawFollow();
}
const areaColorInput = (n) => {
  const i = el('input', { type: 'color', value: areaColor(n), title: 'Farbe von Raum ' + areaLetter(n), class: 'swatch-pick' });
  i.addEventListener('change', () => setAreaColor(n, i.value));
  return i;
};
// Ein Punkt eines Raums in der Leiste: „Punkt 1 ✕“ – die Zahl steht auch im Bild am Punkt
const pointChip = (t, fn) => el('span', { class: 'ft pt', style: { borderLeftColor: t.color } }, [
  el('b', { text: 'Punkt ' + pointNo(t) }),
  el('button', { class: 'btn small', text: '✕', title: `Punkt ${pointNo(t)} löschen`, onclick: (e) => { e.stopPropagation(); fn(); } })
]);
const byPoint = (a, b) => pointNo(a.tr || a) - pointNo(b.tr || b);
const NEED3 = 'Ein Raum braucht mindestens 3 Punkte.';
// Punkt aus einem gespeicherten Raum löschen
function removeAreaPoint(t) {
  if (tracksFor(S.videoId).filter((x) => x.area === t.area).length <= 3) { toast(NEED3 + ' Mit ✕ neben „Weiter“ löschst du den ganzen Raum.', 4500); return; }
  pushUndo();
  S.project.tracks = S.project.tracks.filter((x) => x !== t);
  saveProject(); redrawFollow();
}
// Leiste oben im Bild für das Raum-Werkzeug (wenn gerade nichts verfolgt wird)
function renderAreaBar(bar, n, T) {
  const L = 'Raum ' + areaLetter(n);
  const mine = pendingArea(n);
  if (F.pending.length) {
    const need = 3 - mine.length;
    bar.append(el('span', { html: `<b>${L}:</b> ${mine.length} ${mine.length === 1 ? 'Punkt' : 'Punkte'}${need > 0 ? ` – noch ${need} antippen` : ' – weitere antippen oder starten'}` }), areaColorInput(n));
    for (const q of [...mine].sort(byPoint)) bar.append(pointChip(q.tr, () => removePending(q.tr)));
    if (mine.length >= 3) bar.append(el('button', { class: 'btn small', text: '📌 Nur hier zeigen', title: 'Als feste Zeichnung an dieser Stelle speichern, ohne mitzulaufen', onclick: (e) => { e.stopPropagation(); areaToDrawing(n); } }));
    if (startable().length) bar.append(el('button', { class: 'btn small primary', text: '▶ Mitlaufen lassen', title: 'Abspielen – die Fläche läuft mit den Spielern mit', onclick: (e) => { e.stopPropagation(); startFollow(); } }));
    return;
  }
  bar.append(el('span', { html: video.paused ? `<b>${L}:</b> 3 bis 8 Spieler (oder Punkte auf dem Eis) antippen` : `<b>${L}:</b> Video anhalten, dann Spieler antippen` }), areaColorInput(n));
  // schon gespeicherte Räume an dieser Stelle
  const seen = new Set();
  for (const t of tracksFor(S.videoId)) {
    if (!t.area || seen.has(t.area) || !trackVisible(t, T)) continue;
    seen.add(t.area);
    const members = () => tracksFor(S.videoId).filter((x) => x.area === t.area);
    bar.append(el('span', { class: 'ft', style: { borderLeftColor: t.color } }, [
      el('b', { text: 'Raum ' + areaLetter(t.areaNo) }),
      el('button', { class: 'btn small', text: '▶ Weiter', title: 'Ab hier weiter mitlaufen lassen', onclick: (e) => {
        e.stopPropagation(); pause();
        const now = video.currentTime;
        pushUndo();
        for (const x of members()) if (trackVisible(x, now)) { const c = trackAt(x, now); F.pending.push({ tr: x, p: { x: c.x, y: c.y }, box: null, cont: true }); }
        F.pendT = now;
        startFollow();
      } }),
      el('button', { class: 'btn small', text: '✕', title: 'Diesen Raum löschen', onclick: (e) => {
        e.stopPropagation(); pushUndo();
        S.project.tracks = S.project.tracks.filter((x) => x.area !== t.area);
        saveProject(); redrawFollow();
      } })
    ]));
    if (video.paused) for (const x of members().sort(byPoint)) if (trackVisible(x, T)) bar.append(pointChip(x, () => removeAreaPoint(x)));
  }
}
// Was kann starten? Ein Raum erst ab 3 Ecken
const startable = () => F.pending.filter((q) => !q.tr.area || F.pending.filter((x) => x.tr.area === q.tr.area).length >= 3);

// Gewählte, noch nicht gestartete Spieler verwerfen
function clearPending() {
  for (const q of F.pending) if (!q.cont) S.project.tracks = S.project.tracks.filter((x) => x !== q.tr);
  F.pending = [];
  redrawFollow();
}

function startFollow() {
  if (F.running || !F.pending.length) return;
  pause();
  const T = video.currentTime;
  if (Math.abs(T - F.pendT) <= 0.02) {
    const ok = startable();
    if (!ok.length) { toast(NEED3); return; }
    for (const q of F.pending.filter((x) => !ok.includes(x))) removePending(q.tr);
  }
  if (Math.abs(T - F.pendT) > 0.02) { clearPending(); toast('Das Video wurde verschoben – bitte die Spieler neu antippen.'); return; }
  if (!F.tracker) F.tracker = new Tracker(video);
  const camOn = (S.settings.follow || {}).cam !== false;
  const items = [];
  try {
    F.tracker.start(camOn);
    for (const q of F.pending) {
      const tr = q.tr;
      const cam = q.cont ? trackAt(tr, T) : null;
      if (q.cont) trimTrack(tr, T); else tr.pts = [];
      tr.cam = camOn;
      const pt = F.tracker.place(tr.id, q.p, q.box, cam, false, !!tr.area);
      tr.pts.push({ t: T, x: pt.x, y: pt.y, cx: pt.cx, cy: pt.cy });
      items.push(tr);
    }
  } catch (e) {
    console.error(e);
    clearPending();
    toast('Follow ist mit diesem Video leider nicht möglich.');
    return;
  }
  F.pending = [];
  Object.assign(F, { running: true, items, lost: new Set(), sel: null, lastT: T, startT: T, ms: 0, slowed: false, catchUp: false, lastBar: '', oldRate: video.playbackRate || 1 });
  video.playbackRate = Math.min(F.oldRate, 0.5);
  redrawFollow();
  if (video.requestVideoFrameCallback) F.cb = video.requestVideoFrameCallback(onFollowFrame);
  play();
}

// Korrektur: Spieler neu antippen (auch nach „verloren“). Welcher? Der oben gewählte,
// sonst der verlorene, sonst der, dessen Kreuz am nächsten liegt.
function correctFollow(p, box) {
  let tr = F.items.find((t) => t.id === F.sel) || F.items.find((t) => F.lost.has(t.id));
  if (!tr) {
    let bd = Infinity;
    for (const t of F.items) {
      const q = F.tracker.pos(t.id);
      const d = q ? Math.hypot(q.x - p.x, (q.y - p.y) * 0.5625) : Infinity;
      if (d < bd) { bd = d; tr = t; }
    }
  }
  if (!tr) return;
  const T = video.currentTime;
  const cam = trackAt(tr, T) || { cx: 0, cy: 0 };
  trimTrack(tr, T);
  const pt = F.tracker.place(tr.id, p, box, cam, false, !!tr.area);
  tr.pts.push({ t: T, x: pt.x, y: pt.y, cx: pt.cx, cy: pt.cy });
  F.lost.delete(tr.id);
  F.sel = null;
  redrawFollow();
  if (video.paused && !F.lost.size) play();
}

function onFollowFrame(now, meta) {
  if (!F.running) return;
  if (!video.paused) followStep(meta.mediaTime);
  if (F.running) F.cb = video.requestVideoFrameCallback(onFollowFrame);
}

function followStep(t) {
  if (!F.running || F.catchUp || t <= F.lastT + 0.001) return;
  if (F.lost.size && F.lost.size >= F.items.length) return;
  if (t - F.lastT > 0.6) {
    // Gerät kam nicht hinterher (Bilder übersprungen): zurück zum letzten Bild, langsamer weiter
    pause();
    F.catchUp = true;
    if (video.playbackRate > 0.25) { video.playbackRate = 0.25; F.slowed = true; }
    video.currentTime = F.lastT;
    return;
  }
  const q = performance.now();
  let res;
  try { res = F.tracker.step((t - F.lastT) * fps(), F.lost); } catch (e) { console.error(e); finishFollow(); return; }
  const ms = performance.now() - q;
  F.ms = F.ms ? F.ms * 0.85 + ms * 0.15 : ms;
  F.lastT = t;
  const nowLost = [];
  for (const tr of F.items) {
    const r = res[tr.id];
    if (!r) continue;
    tr.pts.push({ t, x: r.x, y: r.y, cx: r.cx, cy: r.cy });
    if (r.lost) {
      tr.pts.splice(Math.max(1, tr.pts.length - Math.max(1, r.miss || 0))); // die letzten Bilder waren nur geschätzt
      F.lost.add(tr.id);
      nowLost.push(tr);
    }
  }
  if (nowLost.length) {
    pause();
    F.lastBar = '';
    renderFollowBar();
    const names = nowLost.map((x) => followLabel(x)).join(', ');
    toast(`${esc(names)} verloren – im Bild antippen, dann geht es weiter. Oder oben ✕: ohne ${nowLost.length > 1 ? 'sie' : 'ihn'} weiter.`, 5000);
  }
  // Gerät zu langsam für jedes Bild: noch langsamer abspielen
  const frameMs = 1000 / fps() / (video.playbackRate || 1);
  if (!F.slowed && F.ms > frameMs * 0.8 && video.playbackRate > 0.25) {
    F.slowed = true;
    video.playbackRate = 0.25;
    toast('Follow läuft jetzt mit 0,25×, damit kein Bild ausgelassen wird.', 3000);
  }
}

video.addEventListener('seeked', () => {
  const T = video.currentTime;
  if (!F.running) {
    if (F.pending.length && Math.abs(T - F.pendT) > 0.02) { clearPending(); toast('Auswahl verworfen – das Video wurde verschoben.', 2500); }
    return;
  }
  if (F.catchUp) { F.catchUp = false; if (Math.abs(T - F.lastT) < 0.05) { play(); return; } }
  if (T < F.lastT - 0.001) {
    // zurückgespult: ab hier neu verfolgen
    if (T < F.startT - 0.001) { finishFollow(); return; }
    F.tracker.resync();
    for (const tr of F.items) {
      const c = trackAt(tr, T);
      if (!c) continue;
      trimTrack(tr, T);
      F.tracker.place(tr.id, { x: c.x, y: c.y }, null, c, true);
      tr.pts.push({ t: T, x: c.x, y: c.y, cx: c.cx, cy: c.cy });
    }
    F.lastT = T;
    F.lost.clear();
    redrawFollow();
  } else if (T > F.lastT + 0.001) {
    if (T - F.lastT <= 0.3 && video.paused && !F.lost.size) followStep(T); // Bild für Bild weiter
    else if (T - F.lastT > 0.3) finishFollow();
  }
});
video.addEventListener('ended', () => finishFollow());
video.addEventListener('play', () => {
  // Abspielen mit gewählten Spielern = Verfolgen starten
  if (!F.running && F.pending.length) { video.pause(); startFollow(); }
});

// Einen Spieler nicht mehr verfolgen, die anderen laufen weiter
function stopFollowOne(tr) {
  const wasLost = F.lost.has(tr.id);
  if (tr.area) {
    if (F.items.filter((x) => x.area === tr.area).length <= 3) { toast(NEED3 + ' Tippe den Spieler neu an oder drücke „Fertig“.', 4500); return; }
    // Punkt gelöscht = ganz weg; war er verloren, bleibt er bis dorthin Teil der Fläche
    if (!F.lost.has(tr.id)) S.project.tracks = S.project.tracks.filter((x) => x !== tr);
  }
  F.items = F.items.filter((x) => x !== tr);
  F.tracker.remove(tr.id);
  F.lost.delete(tr.id);
  if (F.sel === tr.id) F.sel = null;
  if (tr.pts.length < 3) S.project.tracks = S.project.tracks.filter((x) => x !== tr);
  if (!F.items.length) { finishFollow(); return; }
  redrawFollow();
  if (wasLost && video.paused && !F.lost.size) play();   // nur weiterlaufen, wenn TAGGO selbst angehalten hat
}

function finishFollow() {
  if (!F.running) { if (F.pending.length) clearPending(); return; }
  F.running = false; F.lost.clear(); F.catchUp = false; F.sel = null;
  if (F.cb && video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(F.cb);
  F.cb = 0;
  video.playbackRate = F.oldRate || 1;
  const items = F.items;
  F.items = [];
  if (S.project) {
    let kept = items.filter((tr) => tr.pts.length >= 3);
    // Raum mit weniger als 3 übrigen Ecken ist keine Fläche mehr
    kept = kept.filter((tr) => !tr.area || kept.filter((x) => x.area === tr.area).length >= 3);
    S.project.tracks = S.project.tracks.filter((x) => !items.includes(x) || kept.includes(x));
    const rooms = new Set(kept.filter((t) => t.area).map((t) => t.area)).size;
    if (rooms) toast(rooms > 1 ? `${rooms} Räume gespeichert.` : 'Raum gespeichert.', 2500);
    else if (kept.length === 1) toast(`Laufweg „${esc(followLabel(kept[0]))}“ gespeichert.`, 2500);
    else if (kept.length > 1) toast(`${kept.length} Laufwege gespeichert.`, 2500);
    saveProject();
  }
  redrawFollow();
}

function renderFollowBar() {
  const bar = $('#followBar');
  const show = (FOLLOW_TOOLS.includes(drawer.tool) || F.running) && S.view === 'analyse';
  bar.classList.toggle('hidden', !show);
  if (!show) { F.lastBar = ''; return; }
  const T = video.currentTime;
  const vis = F.running || F.pending.length ? [] : tracksFor(S.videoId).filter((t) => trackVisible(t, T));
  const sig = (t) => t.id + t.style + t.color + (t.num || '') + (t.name || '');
  const key = drawer.tool + '|' + (F.running ? 'r' + F.items.map(sig).join(',') + '|' + [...F.lost].join(',') + '|' + F.sel
    : F.pending.length ? 'p' + F.pending.map((q) => sig(q.tr)).join(',')
      : 'i' + (video.paused ? 'p' : '') + vis.map(sig).join(','));
  if (key === F.lastBar) return;
  F.lastBar = key;
  bar.textContent = '';
  const chip = (t, extra = {}) => el('span', { class: 'ft' + (extra.cls || ''), style: { borderLeftColor: t.color }, title: extra.title || '', onclick: extra.onclick }, [
    el('i', { class: 'fdot', style: { background: t.color } }),
    el('b', { text: followLabel(t) }),
    ...(extra.buttons || [])
  ]);
  const xBtn = (title, fn) => el('button', { class: 'btn small', text: '✕', title, onclick: (e) => { e.stopPropagation(); fn(); } });

  if (F.running) {
    bar.append(el('span', { class: 'dot' }));
    const lost = F.items.filter((t) => F.lost.has(t.id));
    const selT = F.items.find((t) => t.id === F.sel);
    let text;
    if (selT) text = `<b>${esc(followLabel(selT))}</b>: jetzt im Bild auf den Spieler tippen`;
    else if (lost.length) text = `<b>${esc(lost.map(followLabel).join(', '))}</b> verloren – im Bild antippen`;
    else if (F.items.length > 1) text = 'Liegt ein Kreuz daneben: Spieler hier wählen, dann im Bild antippen';
    else text = `Follow <b>${esc(followLabel(F.items[0]))}</b> – liegt das Kreuz daneben, tippe auf den Spieler`;
    bar.append(el('span', { html: text }));
    const order = F.items.some((t) => t.area) ? [...F.items].sort((a, b) => (a.areaNo || 0) - (b.areaNo || 0) || byPoint(a, b)) : F.items;
    for (const t of order) {
      bar.append(chip(t, {
        cls: (F.lost.has(t.id) ? ' lost' : '') + (F.sel === t.id ? ' sel' : ''),
        title: 'Antippen, dann im Bild auf den Spieler tippen (Korrektur)',
        onclick: (e) => { e.stopPropagation(); F.sel = F.sel === t.id ? null : t.id; if (F.sel) pause(); F.lastBar = ''; renderFollowBar(); },
        buttons: F.items.length > 1 ? [xBtn(t.area ? 'Diesen Punkt löschen' : 'Diesen Spieler nicht mehr verfolgen', () => stopFollowOne(t))] : []
      }));
    }
    bar.append(el('button', { class: 'btn small primary', text: 'Fertig', onclick: (e) => { e.stopPropagation(); finishFollow(); } }));
    return;
  }

  if (areaNo()) { renderAreaBar(bar, areaNo(), T); return; }

  if (F.pending.length) {
    bar.append(el('span', { text: `${F.pending.length} Spieler gewählt – weitere antippen oder starten` }));
    for (const q of F.pending) {
      bar.append(chip(q.tr, {
        title: 'Name, Nummer, Farbe ändern',
        onclick: (e) => { e.stopPropagation(); if (!q.tr.area) editFollow(q.tr); },
        buttons: [xBtn('Nicht verfolgen', () => removePending(q.tr))]
      }));
    }
    bar.append(el('button', { class: 'btn small primary', text: '▶ Verfolgen starten', onclick: (e) => { e.stopPropagation(); startFollow(); } }));
    return;
  }

  bar.append(el('span', { text: vis.length ? 'Spieler antippen – oder ein Kreuz, um ab hier weiter zu verfolgen' : (video.paused ? 'Spieler antippen (oder Rahmen um ihn ziehen) – auch mehrere' : 'Video anhalten, dann Spieler antippen') }));
  for (const t of vis) {
    if (t.area) continue;
    bar.append(chip(t, {
      title: 'Name, Nummer, Farbe ändern',
      onclick: (e) => { e.stopPropagation(); editFollow(t); },
      buttons: [
        el('button', { class: 'btn small', text: t.style === 'tail' ? 'Schweif' : 'Ganzer Weg', title: 'Darstellung umschalten', onclick: (e) => {
          e.stopPropagation();
          t.style = t.style === 'tail' ? 'full' : 'tail';
          saveProject(); redrawFollow();
        } }),
        xBtn('Laufweg löschen', async () => {
          if (!(await confirmBox(`Laufweg „${followLabel(t)}“ löschen?`, '', 'Löschen'))) return;
          pushUndo();
          S.project.tracks = S.project.tracks.filter((x) => x !== t);
          saveProject(); redrawFollow();
        })
      ]
    }));
  }
}

function removePending(tr) {
  const q = F.pending.find((x) => x.tr === tr);
  if (!q) return;
  F.pending = F.pending.filter((x) => x !== q);
  if (!q.cont) S.project.tracks = S.project.tracks.filter((x) => x !== tr);
  redrawFollow();
}

// Name, Nummer, Farbe, Spur eines Laufwegs nachträglich ändern
async function editFollow(t) {
  const o = await askFollow({ tr: t });
  if (!o) return;
  if (o.action === 'delete') {
    if (F.pending.some((q) => q.tr === t)) { removePending(t); return; }
    if (!(await confirmBox(`Laufweg „${followLabel(t)}“ löschen?`, '', 'Löschen'))) return;
    pushUndo();
    S.project.tracks = S.project.tracks.filter((x) => x !== t);
  } else {
    Object.assign(t, { name: o.name, num: o.num, color: o.color, style: o.style });
  }
  saveProject();
  redrawFollow();
}

// "17 Müller", "#17", "Müller" -> Nummer und Name trennen
function splitPlayer(label) {
  const m = String(label || '').trim().match(/^#?(\d{1,3})\b[\s.,:-]*(.*)$/);
  return m ? { num: m[1], name: m[2].trim() } : { num: '', name: String(label || '').trim() };
}

// Fenster: Spieler (neu oder bearbeiten). opts.tr = vorhandener Laufweg, opts.color = Farbvorschlag
function askFollow(opts = {}) {
  return new Promise((resolve) => {
    const edit = !!opts.tr;
    const o = Object.assign({ style: 'full', cam: true }, S.settings.follow || {}, edit ? { style: opts.tr.style } : {});
    const numInp = el('input', { type: 'text', placeholder: '17', maxlength: '3', class: 'num' });
    const inp = el('input', { type: 'text', placeholder: 'Name (optional)' });
    inp.style.flex = '1';
    if (edit) { numInp.value = opts.tr.num || ''; inp.value = opts.tr.name || ''; }
    // Vorschläge: Spieler aus dem Panel, zuerst die vom markierten Clip
    const p = panel();
    const sel = evById(S.selectedId);
    const fromClip = (sel?.desc || []).filter((d) => /spieler/i.test(d.g)).map((d) => d.v);
    const players = [...new Set([...fromClip, ...(p?.groups || []).filter((g) => /spieler/i.test(g.name)).flatMap((g) => g.items.map((i) => i.label))])];
    const fill = (label) => { const s = splitPlayer(label); numInp.value = s.num; inp.value = s.name; };
    if (!edit && fromClip.length) fill(fromClip[0]);

    // Farbe: Farbfelder + freie Wahl
    let color = edit ? opts.tr.color : (opts.color || FOLLOW_COLORS[0]);
    const swatches = FOLLOW_COLORS.map((c) => el('button', { class: 'swatch', style: { background: c }, title: c, onclick: () => setColor(c) }));
    const picker = el('input', { type: 'color', value: color, title: 'Andere Farbe', class: 'swatch-pick' });
    picker.addEventListener('input', () => setColor(picker.value));
    function setColor(c) {
      color = c;
      swatches.forEach((b, i) => b.classList.toggle('on', FOLLOW_COLORS[i].toLowerCase() === String(c).toLowerCase()));
      if (picker.value !== c) picker.value = c;
    }
    setColor(color);

    let style = o.style;
    const styleBtns = [['full', 'Ganzer Weg bleibt stehen'], ['tail', 'Kurzer Schweif']].map(([v, n]) => {
      const b = el('button', { class: 'btn small' + (v === style ? ' primary' : ''), text: n, onclick: () => {
        style = v; styleBtns.forEach((x) => x.classList.toggle('primary', x === b));
      } });
      return b;
    });
    const cb = el('input', { type: 'checkbox', checked: o.cam !== false });
    let done = false;
    const finish = (v) => { if (done) return; done = true; closeModal._onClose = null; closeModal(); resolve(v); };
    const ok = (action) => {
      if (!edit) { S.settings.follow = { style, cam: cb.checked }; saveSettings(); }
      finish({ name: inp.value.trim(), num: numInp.value.trim().replace(/^#/, '').slice(0, 3), color, style, cam: cb.checked, action });
    };
    for (const x of [inp, numInp]) x.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); ok(edit ? 'save' : 'start'); }
      if (e.key === 'Escape') finish(null);
    });
    openModal(el('div', { class: 'follow-dlg' }, [
      el('h2', { text: edit ? '⌖ Laufweg bearbeiten' : '⌖ Follow: Spieler verfolgen' }),
      edit ? null : el('p', { class: 'muted small', text: 'Du kannst mehrere Spieler wählen: „+ Weiterer Spieler“ und den nächsten im Bild antippen. Mit „Verfolgen starten“ laufen alle gleichzeitig. Liegt ein Kreuz daneben: einfach auf den Spieler tippen.' }),
      el('div', { class: 'row' }, [el('span', { class: 'muted lbl', text: 'Nummer' }), numInp, el('span', { class: 'muted small', text: 'erscheint als Schild am Kreuz' })]),
      el('div', { class: 'row' }, [el('span', { class: 'muted lbl', text: 'Name' }), inp]),
      players.length ? el('div', { class: 'chips' }, players.map((n) => el('button', { class: 'chip', text: n, onclick: () => fill(n) }))) : null,
      el('div', { class: 'row' }, [el('span', { class: 'muted lbl', text: 'Farbe' }), ...swatches, picker]),
      el('div', { class: 'row' }, [el('span', { class: 'muted lbl', text: 'Spur' }), ...styleBtns]),
      edit ? null : el('label', { class: 'row' }, [cb, el('span', { text: 'Kamera schwenkt mit – Bewegung ausgleichen (bei fester Kamera ausschalten)' })]),
      el('div', { class: 'actions' }, edit ? [
        el('button', { class: 'btn danger', text: 'Löschen', onclick: () => finish({ action: 'delete' }) }),
        el('button', { class: 'btn', text: 'Abbrechen', onclick: () => finish(null) }),
        el('button', { class: 'btn primary', text: 'Speichern', onclick: () => ok('save') })
      ] : [
        el('button', { class: 'btn', text: 'Abbrechen', onclick: () => finish(null) }),
        el('button', { class: 'btn', text: '+ Weiterer Spieler', title: 'Diesen Spieler merken und den nächsten antippen', onclick: () => ok('add') }),
        el('button', { class: 'btn primary', text: F.pending.length ? `Alle ${F.pending.length + 1} verfolgen` : 'Verfolgen starten', onclick: () => ok('start') })
      ])
    ]));
    setTimeout(() => (edit ? inp : numInp).focus(), 30);
    closeModal._onClose = () => { if (!done) { done = true; resolve(null); } };
  });
}

// ------------------------------------------------------------------ Rücksprung-Marker
// Merkt sich automatisch, wo du warst, bevor du dir einen Clip ansiehst (R = zurück).
function rememberSpot() {
  if (!S.project || !currentVideo() || !video.videoWidth) return;
  if (S.reviewing && S.project.resume && vidById(S.project.resume.videoId)) return;
  S.project.resume = { videoId: S.videoId, t: video.currentTime };
  S.reviewing = true;
  saveProject();
  updateResumeBtn(true);
  timeline.render();
}
function setMarkerHere() {
  if (!S.project || !currentVideo()) return;
  S.project.resume = { videoId: S.videoId, t: video.currentTime };
  S.reviewing = true;
  saveProject();
  updateResumeBtn(true);
  timeline.render();
  toast(`📍 Marker gesetzt bei ${fmtTime(video.currentTime, false)} – mit R oder ↩ kommst du zurück.`, 2500);
}
async function goResume() {
  const r = S.project?.resume;
  if (!r || !vidById(r.videoId)) { toast('Noch kein Rücksprung-Marker gesetzt (Umschalt + R).'); return; }
  if (r.videoId !== S.videoId && !(await loadVideo(r.videoId))) return;
  pause();
  seek(r.t);
  S.reviewing = false;
  timeline.ensureVisible(r.t);
  timeline.render();
  updateResumeBtn(true);
  toast(`↩ Zurück bei ${fmtTime(r.t, false)}`, 1500);
}
let resumeKey = '';
function updateResumeBtn(force) {
  const b = $('#btnResume');
  const r = S.project?.resume;
  const show = !!(r && S.reviewing && vidById(r.videoId) && (r.videoId !== S.videoId || Math.abs((video.currentTime || 0) - r.t) > 1.5));
  const key = show ? r.videoId + '|' + r.t : '';
  if (!force && key === resumeKey) return;
  resumeKey = key;
  b.classList.toggle('hidden', !show);
  if (show) {
    b.textContent = '↩ ' + fmtTime(r.t, false);
    b.title = `Zurück zu ${fmtTime(r.t, false)}${r.videoId !== S.videoId ? ' (anderes Video)' : ''} – Taste R`;
  }
}
$('#btnResume').addEventListener('click', goResume);
$('#btnMarkHere').addEventListener('click', setMarkerHere);


// ------------------------------------------------------------------ Zeitleiste
function lanes() {
  const p = panel();
  const seen = new Map();
  const evs = (S.project?.events || []).filter((e) => e.videoId === S.videoId);
  for (const b of p?.buttons || []) {
    if (evs.some((e) => e.tagId === b.id && e.label === b.label)) seen.set(b.id + '|' + b.label, { key: b.id + '|' + b.label, label: b.label, color: b.color });
  }
  for (const e of evs) {
    const k = e.tagId + '|' + e.label;
    if (!seen.has(k)) seen.set(k, { key: k, label: e.label, color: e.color });
  }
  return [...seen.values()];
}

const timeline = new Timeline($('#timeline'), {
  getDuration: duration,
  getTime: () => video.currentTime || 0,
  getLanes: lanes,
  getEvents: () => (S.project?.events || []).filter((e) => e.videoId === S.videoId)
    .map((e) => (e.open ? { ...e, end: Math.max(e.start + 0.1, video.currentTime) } : e)),
  getMarks: () => annsFor(S.videoId).map((a) => a.t),
  getResume: () => (S.reviewing && S.project?.resume?.videoId === S.videoId ? S.project.resume.t : null),
  getSelectedId: () => S.selectedId,
  getCuts: () => cutsOf(currentVideo()) || [],
  onSeek: (t) => { pause(); seek(t); },
  onSelectEvent: (id) => { selectEvent(id, true); }
});
ctx.timeline = timeline;

// ------------------------------------------------------------------ Taggen
function refreshPanelSelect() {
  const sel = $('#panelSelect');
  sel.innerHTML = '';
  for (const p of S.panels) sel.appendChild(el('option', { value: p.id, text: p.name, selected: p.id === panel()?.id }));
}
$('#panelSelect').addEventListener('change', (e) => {
  S.project.panelId = e.target.value;
  S.running = {};
  saveProject();
  renderTagButtons();
  renderDescriptors();
  timeline.render();
});
$('#btnEditPanel').addEventListener('click', () => { setView('panels'); ctx.editPanel && ctx.editPanel(panel()?.id); });

function renderTagButtons() {
  const box = $('#tagButtons');
  box.innerHTML = '';
  const p = panel();
  if (!p || !p.buttons.length) { box.appendChild(el('div', { class: 'empty', text: 'Dieses Panel hat noch keine Buttons.' })); return; }
  for (const b of p.buttons) {
    const btn = el('button', {
      class: 'tag-btn' + (S.running[b.id] ? ' running' : ''),
      style: { background: b.color, color: textOn(b.color) },
      title: b.mode === 'dauer' ? 'Dauer: 1× drücken = Start, nochmal = Ende' : `Clip: ${b.lead}s davor bis ${b.lag}s danach`,
      onclick: () => tag(b, btn)
    }, [b.label, b.key ? el('span', { class: 'k', text: keyLabel(b.key) }) : null, b.mode === 'dauer' ? el('span', { class: 'm', text: '⏱' }) : null]);
    btn.dataset.id = b.id;
    box.appendChild(btn);
  }
}

function flash(text, color) {
  const f = el('div', { class: 'flash', text, style: { background: color, color: textOn(color) } });
  stage.appendChild(f);
  setTimeout(() => f.remove(), 1000);
}

function tag(b, btnEl) {
  const v = currentVideo();
  if (!v || S.missing || !duration()) { toast('Bitte zuerst ein Video laden.'); return; }
  const t = video.currentTime;
  const rs = S.project.resume;
  if (S.reviewing && rs && (rs.videoId !== v.id || t > rs.t + 1)) { S.reviewing = false; updateResumeBtn(true); }
  const node = btnEl || $(`#tagButtons [data-id="${b.id}"]`);
  if (node) { node.classList.add('hit'); setTimeout(() => node.classList.remove('hit'), 120); }
  pushUndo();
  if (b.mode === 'dauer') {
    const runId = S.running[b.id];
    const runEv = runId && evById(runId);
    if (runEv) {
      runEv.end = Math.max(runEv.start + 0.1, t);
      delete runEv.open;
      delete S.running[b.id];
      flash(b.label + ' – Ende', b.color);
      selectEvent(runEv.id);
    } else {
      const ev = { id: uid('e'), videoId: v.id, tagId: b.id, label: b.label, color: b.color, t, start: t, end: t, open: true, desc: [], note: '', fav: false };
      S.project.events.push(ev);
      S.running[b.id] = ev.id;
      flash(b.label + ' – Start', b.color);
      selectEvent(ev.id);
    }
  } else {
    const ev = {
      id: uid('e'), videoId: v.id, tagId: b.id, label: b.label, color: b.color, t,
      start: Math.max(0, t - (+b.lead || 0)), end: Math.min(duration(), t + (+b.lag || 0)),
      desc: [], note: '', fav: false
    };
    if (ev.end - ev.start < 0.2) ev.end = Math.min(duration(), ev.start + 0.5);
    S.project.events.push(ev);
    flash(b.label, b.color);
    selectEvent(ev.id);
  }
  saveProject();
  renderTagButtons();
  renderClipList();
  refreshFilters();
}

function renderDescriptors() {
  const box = $('#descriptors');
  box.innerHTML = '';
  const p = panel();
  const ev = evById(S.selectedId);
  const groups = p?.groups || [];
  $('#descHint').classList.toggle('hidden', !groups.length);
  for (const g of groups) {
    const row = el('div', { class: 'desc-group' }, [el('span', { class: 'gname', text: g.name })]);
    for (const it of g.items) {
      const on = ev && (ev.desc || []).some((d) => d.g === g.name && d.v === it.label);
      row.appendChild(el('button', {
        class: 'chip' + (on ? ' on' : '') + (ev ? '' : ' disabled'),
        text: it.label + (it.key ? ` (${keyLabel(it.key)})` : ''),
        onclick: () => toggleDesc(g.name, it.label)
      }));
    }
    box.appendChild(row);
  }
}

function toggleDesc(g, v) {
  const ev = evById(S.selectedId);
  if (!ev) { toast('Erst einen Clip taggen oder in der Liste auswählen.'); return; }
  pushUndo();
  ev.desc = ev.desc || [];
  const i = ev.desc.findIndex((d) => d.g === g && d.v === v);
  if (i >= 0) ev.desc.splice(i, 1); else ev.desc.push({ g, v });
  saveProject();
  renderDescriptors();
  renderClipList();
  refreshFilters();
}

// ------------------------------------------------------------------ Clips
function selectEvent(id, seekTo = false) {
  if (seekTo) rememberSpot();
  S.selectedId = id;
  const ev = evById(id);
  renderDescriptors();
  renderClipList();
  renderClipEdit();
  if (ev && seekTo) {
    const go = async () => {
      if (ev.videoId !== S.videoId) await loadVideo(ev.videoId);
      pause();
      seek(ev.start);
      timeline.ensureVisible(ev.start);
      timeline.render();
    };
    go();
  }
  timeline.render();
}

async function playClip(id, queue = null) {
  const ev = evById(id);
  if (!ev) return;
  rememberSpot();
  S.playing = { queue: queue || [id], idx: queue ? queue.indexOf(id) : 0, busy: true };
  if (ev.videoId !== S.videoId) {
    const ok = await loadVideo(ev.videoId);
    S.playing = { queue: queue || [id], idx: queue ? queue.indexOf(id) : 0, busy: true };
    if (!ok) { S.playing = null; renderClipBadge(); return; }
  }
  S.selectedId = id;
  seek(ev.start, true);
  timeline.ensureVisible(ev.start);
  renderDescriptors();
  renderClipList();
  renderClipEdit();
  renderClipBadge();
  S.playing.busy = false;
  play();
}

function renderClipBadge() {
  const b = $('#clipBadge');
  const ev = S.playing && evById(S.playing.queue[S.playing.idx]);
  if (!ev) { b.classList.add('hidden'); return; }
  b.classList.remove('hidden');
  b.style.borderLeftColor = ev.color;
  const n = S.playing.queue.length;
  b.textContent = (n > 1 ? `${S.playing.idx + 1}/${n} · ` : '') + ev.label + ((ev.desc || []).length ? ' · ' + ev.desc.map((d) => d.v).join(', ') : '');
}

function refreshFilters() {
  const evs = S.project?.events || [];
  const tags = [...new Set(evs.map((e) => e.label))].sort((a, b) => a.localeCompare(b, 'de'));
  const descs = [...new Set(evs.flatMap((e) => (e.desc || []).map(descKey)))].sort((a, b) => a.localeCompare(b, 'de'));
  const fill = (sel, first, items, val) => {
    sel.innerHTML = '';
    sel.appendChild(el('option', { value: '', text: first }));
    for (const it of items) sel.appendChild(el('option', { value: it, text: it, selected: it === val }));
    if (val && !items.includes(val)) { sel.value = ''; return ''; }
    return val;
  };
  S.filter.tag = fill($('#filterTag'), 'Alle Tags', tags, S.filter.tag);
  S.filter.desc = fill($('#filterDesc'), 'Alle Zusätze', descs, S.filter.desc);
  $('#filterVideo').value = S.filter.video;
  $('#filterFav').classList.toggle('on', S.filter.fav);
}
$('#filterTag').addEventListener('change', (e) => { S.filter.tag = e.target.value; renderClipList(); });
$('#filterDesc').addEventListener('change', (e) => { S.filter.desc = e.target.value; renderClipList(); });
$('#filterVideo').addEventListener('change', (e) => { S.filter.video = e.target.value; renderClipList(); });
$('#filterFav').addEventListener('click', () => { S.filter.fav = !S.filter.fav; $('#filterFav').classList.toggle('on', S.filter.fav); renderClipList(); });
$('#filterAuto').addEventListener('click', () => { S.filter.auto = !S.filter.auto; $('#filterAuto').classList.toggle('on', S.filter.auto); renderClipList(); });
// Alle gerade angezeigten (gefilterten) Clips löschen – z. B. alle automatischen Bullys
$('#btnDelShown').addEventListener('click', async () => {
  const evs = filteredEvents();
  if (!evs.length) return;
  const ok = await api.confirm({ message: `${evs.length} angezeigte Clips löschen?`, detail: 'Gelöscht werden genau die Clips, die gerade in der Liste stehen (nach Filter). Strg+Z macht es rückgängig.', buttons: ['Löschen', 'Abbrechen'] });
  if (ok !== 0) return;
  pushUndo();
  const ids = new Set(evs.map((e) => e.id));
  S.project.events = S.project.events.filter((e) => !ids.has(e.id));
  if (ids.has(S.selectedId)) S.selectedId = null;
  saveProject();
  refreshAnalyse();
  toast(`${ids.size} Clips gelöscht – Strg+Z macht es rückgängig.`);
});

function renderClipList() {
  const list = $('#clipList');
  if (ensureNos(S.project)) saveProject();
  const evs = filteredEvents();
  $('#clipCount').textContent = `(${evs.length}${evs.length !== (S.project?.events.length || 0) ? ' von ' + S.project.events.length : ''})`;
  const f = S.filter;
  $('#btnDelShown').classList.toggle('hidden', !(evs.length && (f.tag || f.desc || f.video || f.fav || f.auto)));
  $('#btnDelShown').title = `Alle ${evs.length} angezeigten Clips löschen`;
  list.innerHTML = '';
  if (!evs.length) {
    list.appendChild(el('div', { class: 'empty', html: S.project?.events.length ? 'Kein Clip passt zum Filter.' : 'Noch keine Clips.<br>Video abspielen und oben auf einen Tag-Button klicken.' }));
    return;
  }
  const multiVid = (S.project.videos.length > 1);
  const playingId = S.playing && S.playing.queue[S.playing.idx];
  const frag = document.createDocumentFragment();
  for (const e of evs) {
    const vidIdx = S.project.videos.findIndex((v) => v.id === e.videoId) + 1;
    const row = el('div', { class: 'clip-row' + (e.id === S.selectedId ? ' sel' : '') + (e.id === playingId ? ' playing' : '') }, [
      el('div', { class: 'bar', style: { background: e.color } }),
      el('div', {}, [
        el('div', { class: 't1' }, [e.auto ? el('span', { class: 'auto', title: 'Automatisch erzeugt', text: '✨' }) : null, e.label + (e.open ? ' (läuft …)' : ''),
          e.check ? el('span', { class: 'check', title: 'Von TAGGO vermutet – bitte kurz prüfen', text: 'Vorschlag' }) : null]),
        el('div', { class: 't2', text: `Nr. ${e.no} · ${multiVid ? 'Video ' + vidIdx + ' · ' : ''}${fmtTime(e.t, false)} · ${fmtDur(e.end - e.start)}${e.note ? ' · ✎ ' + e.note : ''}` }),
        (e.desc || []).length ? el('div', { class: 'tags' }, e.desc.map((d) => el('span', { text: d.v, title: d.g }))) : null
      ]),
      el('div', { class: 'acts' }, [
        el('button', { class: e.fav ? 'fav' : '', title: 'Favorit', text: e.fav ? '★' : '☆', onclick: (ev) => { ev.stopPropagation(); e.fav = !e.fav; saveProject(); renderClipList(); } }),
        el('button', { title: 'Abspielen', text: '▶', onclick: (ev) => { ev.stopPropagation(); playClip(e.id); } })
      ])
    ]);
    row.addEventListener('click', () => selectEvent(e.id, true));
    row.addEventListener('dblclick', () => playClip(e.id));
    frag.appendChild(row);
  }
  list.appendChild(frag);
  const sel = list.querySelector('.clip-row.sel');
  if (sel) sel.scrollIntoView({ block: 'nearest' });
}

function renderClipEdit() {
  const ev = evById(S.selectedId);
  $('#clipEdit').classList.toggle('hidden', !ev);
  if (ev && document.activeElement !== $('#ceNote')) $('#ceNote').value = ev.note || '';
}
function setClipStart() {
  const ev = evById(S.selectedId);
  if (!ev || ev.videoId !== S.videoId) return;
  pushUndo();
  ev.start = Math.min(video.currentTime, ev.end - 0.1);
  if (ev.t < ev.start) ev.t = ev.start;
  saveProject(); renderClipList(); timeline.render();
  toast('Start gesetzt: ' + fmtTime(ev.start), 1200);
}
function setClipEnd() {
  const ev = evById(S.selectedId);
  if (!ev || ev.videoId !== S.videoId) return;
  pushUndo();
  ev.end = Math.max(video.currentTime, ev.start + 0.1);
  if (ev.open) { delete ev.open; for (const k in S.running) if (S.running[k] === ev.id) delete S.running[k]; renderTagButtons(); }
  if (ev.t > ev.end) ev.t = ev.end;
  saveProject(); renderClipList(); timeline.render();
  toast('Ende gesetzt: ' + fmtTime(ev.end), 1200);
}
function deleteSelectedClip() {
  const ev = evById(S.selectedId);
  if (!ev) return;
  pushUndo();
  S.project.events = S.project.events.filter((x) => x !== ev);
  for (const k in S.running) if (S.running[k] === ev.id) delete S.running[k];
  S.selectedId = null;
  saveProject();
  refreshAnalyse();
  toast('Clip gelöscht – Strg+Z macht es rückgängig.');
}
$('#ceStart').addEventListener('click', setClipStart);
$('#ceEnd').addEventListener('click', setClipEnd);
$('#cePlay').addEventListener('click', () => S.selectedId && playClip(S.selectedId));
$('#ceDelete').addEventListener('click', deleteSelectedClip);
$('#ceNote').addEventListener('input', (e) => {
  const ev = evById(S.selectedId);
  if (!ev) return;
  ev.note = e.target.value;
  saveProject();
});
$('#ceNote').addEventListener('change', renderClipList);

$('#btnPlaylist').addEventListener('click', () => {
  const evs = filteredEvents().filter((e) => !e.open);
  if (!evs.length) { toast('Keine Clips zum Abspielen.'); return; }
  const ids = evs.map((e) => e.id);
  playClip(ids[0], ids);
});

// Export-Menü
$('#btnExportMenu').addEventListener('click', (e) => { e.stopPropagation(); $('#exportMenu').classList.toggle('hidden'); });
document.addEventListener('click', () => $('#exportMenu').classList.add('hidden'));
$$('#exportMenu button').forEach((b) => b.addEventListener('click', () => doExport(b.dataset.exp)));

// Clips frei auswählen (Nummern, Häkchen, „Alle Clips von …“) → Video, einzelne Dateien oder Playlist
S.picked = new Set();
$('#btnPick').addEventListener('click', async () => {
  if (!S.project) return;
  ensureNos(S.project);
  const f = S.filter;
  const r = await openPicker({
    events: S.project.events, videos: S.project.videos, shown: filteredEvents(),
    filterActive: !!(f.tag || f.desc || f.video || f.fav || f.auto), picked: S.picked, openModal, closeModal
  });
  if (!r) return;
  if (r.action === 'play') { const ids = r.events.map((e) => e.id); playClip(ids[0], ids); }
  else doExport(r.action, r.events);
});

async function doExport(kind, chosen = null) {
  $('#exportMenu').classList.add('hidden');
  const evs = (chosen || filteredEvents()).filter((e) => !e.open);
  if (!evs.length) { toast('Keine Clips zum Exportieren (Filter prüfen).'); return; }
  if (kind === 'csv') {
    const r = await api.saveText({ defaultName: S.project.name + ' Clips', ext: 'csv', content: buildCsv(ctx, evs), bom: true });
    if (r) toast('CSV gespeichert.');
    return;
  }
  if (kind === 'pdf') {
    const r = await api.savePdf({ defaultName: S.project.name + ' Bericht', html: buildReportHtml(ctx, evs, ''), landscape: false });
    if (r) toast(WEB ? 'Bericht gespeichert – öffnen und über „Drucken“ als PDF sichern.' : 'PDF gespeichert.', 5000);
    return;
  }
  const drawCount = evs.reduce((n, e) => n + annsFor(e.videoId).filter((a) => a.t >= e.start && a.t < e.end).length, 0);
  const opts = await askExportOptions(evs.length, drawCount, kind);
  if (!opts) return;
  const clips = [];
  for (const e of evs) {
    const v = vidById(e.videoId);
    if (!v || !(await api.exists(v.path))) { toast(`Video für „${esc(e.label)}“ fehlt – Export abgebrochen.`); return; }
    const descList = (e.desc || []).map((d) => d.v);
    const desc = descList.join(' ');
    const dims = videoDims(v);
    const title = opts.title ? { text: [e.label, ...descList].join(' · '), color: e.color } : null;
    const trks = opts.drawings ? tracksFor(e.videoId).filter((tr) => tr.pts.length > 1 && tr.pts[0].t < e.end && trackEnd(tr) > e.start) : [];
    const drawings = opts.drawings
      ? annsFor(e.videoId).filter((a) => a.t >= e.start && a.t < e.end).map((a) => ({ t: a.t, png: makeOverlay(dims, a.shapes, title, trks, a.t) }))
      : [];
    const extra = {};
    if (trks.length) {
      if (WEB) extra.drawTracks = (g, t, rect) => drawTracks(g, trks, t, rect);
      else {
        toast('Laufwege werden vorbereitet …', 2000);
        extra.trackFrames = await makeTrackFrames(dims, trks, e.start, e.end);
        extra.trackBlank = makeOverlay(dims, null, null);
      }
    }
    clips.push({ ...extra,
      path: v.path, hasAudio: !!v.hasAudio, start: e.start, end: e.end,
      label: `${e.no ? 'Nr' + String(e.no).padStart(3, '0') + ' ' : ''}${e.label}${desc ? ' ' + desc : ''} ${fmtTime(e.t, false).replace(/:/g, '-')}`,
      titlePng: title ? makeOverlay(dims, null, title) : null,
      drawings, hold: opts.hold,
      skip: cutsOf(v) ? normCuts(v.cuts, v.duration || Infinity).filter((c) => c.e > e.start && c.s < e.end) : null
    });
  }
  const total = clips.reduce((s, c) => s + (c.end - c.start) + c.drawings.length * c.hold, 0);
  if (kind === 'video' && total > 1800 && !(await confirmBox(`Die Playlist ist ${fmtTime(total, false)} lang.`, 'Das Erstellen kann einige Minuten dauern. Fortfahren?', 'Erstellen'))) return;
  try {
    const out = await api.exportClips({ clips, mode: kind === 'folder' ? 'folder' : 'single', defaultName: S.project.name + ' Playlist' });
    if (out && WEB) toast(`Fertig: ${clips.length} Clip(s) exportiert.`, 5000);
    else if (out) {
      toast(`Fertig: ${clips.length} Clip(s) exportiert. <button class="btn small" id="revealBtn">Im Ordner zeigen</button>`, 6000);
      const rb = $('#revealBtn');
      if (rb) rb.addEventListener('click', () => api.reveal(out));
    }
  } catch (err) {
    console.error(err);
    toast('Export fehlgeschlagen: ' + esc(String(err.message || err).split('\n')[0]), 6000);
  }
}

// ---------- Einblendungen für den Video-Export (1920×1080, transparent) ----------
const OUT_W = 1920, OUT_H = 1080;

function videoDims(v) {
  // Angezeigte Größe (inkl. Drehung) – beim geladenen Video direkt vom Player
  if (v.id === S.videoId && video.videoWidth) return { w: video.videoWidth, h: video.videoHeight };
  return { w: v.width || 1920, h: v.height || 1080 };
}

function outRect(d) {
  const s = Math.min(OUT_W / d.w, OUT_H / d.h);
  const w = d.w * s, h = d.h * s;
  return { x: (OUT_W - w) / 2, y: (OUT_H - h) / 2, w, h };
}

function drawTitle(g, r, title) {
  const size = 40;
  g.save();
  g.font = `700 ${size}px "Segoe UI", system-ui, sans-serif`;
  g.textBaseline = 'middle';
  const tw = g.measureText(title.text).width;
  const x = r.x + 28, y = r.y + 28, padX = 22, h = size + 26, bar = 12;
  g.fillStyle = 'rgba(10,12,16,0.78)';
  g.fillRect(x, y, bar + padX * 2 + tw, h);
  g.fillStyle = title.color || '#ff7a1a';
  g.fillRect(x, y, bar, h);
  g.fillStyle = '#ffffff';
  g.fillText(title.text, x + bar + padX, y + h / 2 + 1);
  g.restore();
}

function makeOverlay(dims, shapes, title, trks = null, t = 0) {
  const c = document.createElement('canvas');
  c.width = OUT_W; c.height = OUT_H;
  const g = c.getContext('2d');
  const r = outRect(dims);
  if (trks && trks.length) drawTracks(g, trks, t, r);
  if (shapes && shapes.length) drawShapes(g, shapes, r);
  if (title) drawTitle(g, r, title);
  return c.toDataURL('image/png');
}

// Laufwege als Bildfolge (30 Bilder/s, im Raster ab Clip-Start) für den Export mit ffmpeg
async function makeTrackFrames(dims, trks, start, end) {
  const t0 = Math.max(start, Math.min(...trks.map((t) => t.pts[0].t)));
  const t1 = Math.min(end, Math.max(...trks.map((t) => trackEnd(t))));
  const c = document.createElement('canvas');
  c.width = OUT_W; c.height = OUT_H;
  const g = c.getContext('2d');
  const r = outRect(dims);
  const out = [];
  const k0 = Math.max(0, Math.ceil((t0 - start) * 30 - 0.5)), k1 = Math.floor((t1 - start) * 30 + 0.5);
  for (let k = k0; k <= k1; k++) {
    const t = start + k / 30;
    g.clearRect(0, 0, OUT_W, OUT_H);
    drawTracks(g, trks, t, r);
    out.push({ t, png: c.toDataURL('image/png') });
    if (out.length % 15 === 0) await new Promise((res) => setTimeout(res, 0));
  }
  return out;
}

function askExportOptions(nClips, nDraw, kind) {
  return new Promise((resolve) => {
    const o = Object.assign({ drawings: true, hold: 3, title: false }, S.settings.exportOpts || {});
    const cbDraw = el('input', { type: 'checkbox', checked: o.drawings });
    const holdSel = el('select', {}, [2, 3, 4, 5, 8].map((s) => el('option', { value: s, text: s + ' Sekunden', selected: s === o.hold })));
    const cbTitle = el('input', { type: 'checkbox', checked: o.title });
    let done = false;
    const finish = (val) => {
      if (done) return; done = true; closeModal._onClose = null; closeModal();
      if (val) { S.settings.exportOpts = val; saveSettings(); }
      resolve(val);
    };
    openModal(el('div', {}, [
      el('h2', { text: kind === 'folder' ? 'Clips einzeln exportieren' : 'Playlist als Video exportieren' }),
      el('p', { class: 'muted', text: `${nClips} Clip(s) · ${nDraw} Zeichnung(en) in diesen Clips` }),
      el('label', { class: 'chk', style: { color: 'var(--text)', margin: '10px 0' } }, [cbDraw, ' Zeichnungen ins Video einbauen']),
      el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', margin: '0 0 12px 24px' } }, [
        el('span', { class: 'muted', text: 'Video hält an jeder Zeichnung an für' }), holdSel
      ]),
      el('label', { class: 'chk', style: { color: 'var(--text)', margin: '10px 0' } }, [cbTitle, ' Clip-Titel oben links einblenden (Tag + Zusätze)']),
      el('p', { class: 'muted small', text: 'Das Video wird in 1920×1080 (Full HD) erstellt. Je nach Länge dauert das einige Minuten.' }),
      el('div', { class: 'actions' }, [
        el('button', { class: 'btn', text: 'Abbrechen', onclick: () => finish(null) }),
        el('button', { class: 'btn primary', text: 'Exportieren', onclick: () => finish({ drawings: cbDraw.checked, hold: +holdSel.value, title: cbTitle.checked }) })
      ])
    ]));
    cbDraw.addEventListener('change', () => { holdSel.disabled = !cbDraw.checked; });
    holdSel.disabled = !cbDraw.checked;
    closeModal._onClose = () => { if (!done) { done = true; resolve(null); } };
  });
}

// Fortschrittsanzeige (Umwandeln / Export)
api.onProgress((p) => {
  const box = $('#progress');
  if (p.done) { box.classList.add('hidden'); return; }
  box.classList.remove('hidden');
  box.querySelector('.progress-label').textContent = p.label || '';
  box.querySelector('.progress-bar i').style.width = Math.round((p.value || 0) * 100) + '%';
});

// ------------------------------------------------------------------ Gesamtauffrischung
function refreshAnalyse() {
  refreshVideoSelect();
  refreshPanelSelect();
  renderTagButtons();
  renderDescriptors();
  refreshFilters();
  renderClipList();
  renderClipEdit();
  renderClipBadge();
  timeline.render();
  lastShowKey = '';
}
ctx.refreshAnalyse = refreshAnalyse;
ctx.refreshPanelSelect = refreshPanelSelect;
ctx.onPanelsChanged = () => {
  savePanels();
  if (S.project && !S.panels.some((p) => p.id === S.project.panelId)) { S.project.panelId = S.panels[0]?.id; saveProject(); }
  refreshPanelSelect();
  renderTagButtons();
  renderDescriptors();
};

// ------------------------------------------------------------------ Hauptschleife
let lastT = 0;
let lastLabel = '';
function tick() {
  const t = video.currentTime || 0;
  const v = currentVideo();
  skipCut();
  if (v && !video.paused) {
    // Bei Zeichnungen anhalten
    if (S.holdDraw && t > lastT && t - lastT < 1.5) {
      const a = annsFor(S.videoId).find((x) => x.t > lastT + 0.0005 && x.t <= t);
      if (a) {
        video.pause();
        video.currentTime = a.t;
        clearTimeout(S.holdTimer);
        if (S.holdSecs > 0) {
          S.holdTimer = setTimeout(() => {
            if (video.paused && Math.abs(video.currentTime - a.t) < 0.05 && !drawer.drag) video.play().catch(() => {});
          }, S.holdSecs * 1000);
        }
      }
    }
    // Clip-/Playlist-Ende
    if (S.playing && !S.playing.busy) {
      const ev = evById(S.playing.queue[S.playing.idx]);
      if (!ev || ev.videoId !== S.videoId) { S.playing = null; renderClipBadge(); }
      else if (ev.end > ev.start && video.currentTime >= ev.end - 0.03) {
        if (S.loop) seek(ev.start, true);
        else if (S.playing.idx < S.playing.queue.length - 1) {
          S.playing.idx++;
          S.playing.busy = true;
          playClip(S.playing.queue[S.playing.idx], S.playing.queue);
        } else {
          video.pause();
          S.playing = null;
          renderClipBadge();
          renderClipList();
        }
      }
    }
  }
  // Marker beim normalen Abspielen erreicht = Rücksprung nicht mehr nötig
  const rs = S.project?.resume;
  if (S.reviewing && rs && rs.videoId === S.videoId && !video.paused && !S.playing && lastT < rs.t && t >= rs.t && t - lastT < 1.5) S.reviewing = false;
  if (F.running && !video.requestVideoFrameCallback && !video.paused) followStep(video.currentTime);
  if (PZ.on) poseTick();
  lastT = video.currentTime || 0;

  if (S.view === 'present' || S.view === 'analyse') renderTracks();
  if (S.view === 'analyse') { updateResumeBtn(); if (FOLLOW_TOOLS.includes(drawer.tool)) renderFollowBar(); }
  if (S.view === 'present') updateDrawingDisplay();
  if (S.view === 'analyse') {
    updateDrawingDisplay();
    const label = `${fmtTime(video.currentTime || 0)} / ${fmtTime(duration())}  ·  Bild ${Math.round((video.currentTime || 0) * fps())}`;
    if (label !== lastLabel) { $('#timeLabel').textContent = label; lastLabel = label; }
    if (!video.paused) timeline.ensureVisible(video.currentTime);
    timeline.render();
  }
  requestAnimationFrame(tick);
}

// ------------------------------------------------------------------ Ansichten
function setView(name) {
  if (S.view === 'analyse' && name !== 'analyse') { finishFollow(); if (name === 'present') rememberSpot(); }
  // Präsentation und Analyse teilen sich denselben Videoplayer: Bühne umhängen
  if (name === 'present' && stage.parentElement !== $('#presStage')) { setTool('none'); $('#presStage').appendChild(stage); }
  if (name !== 'present' && stage.parentElement === $('#presStage')) $('.stage-wrap').appendChild(stage);
  if (S.view === 'present' && name !== 'present') { S.playing = null; renderClipBadge(); }
  S.view = name;
  $$('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  $$('.view').forEach((v) => v.classList.toggle('active', v.id === 'view-' + name));
  if (name !== 'analyse' && name !== 'present') pause();
  lastShowKey = '';
  if (name === 'analyse') { refreshAnalyse(); drawer.resize(); }
  ctx.onViewChange && ctx.onViewChange(name);
}
ctx.setView = setView;
$$('#tabs button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
$('#btnProjects').addEventListener('click', showProjects);

// ------------------------------------------------------------------ Tastatur
function isTyping(e) {
  const t = e.target;
  return t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
}

window.addEventListener('keydown', (e) => {
  if (modalOpen()) { if (e.key === 'Escape') closeModal(); return; }
  if (isTyping(e)) { if (e.key === 'Escape') e.target.blur(); return; }
  if (S.view === 'compare') { ctx.compareKey && ctx.compareKey(e); return; }
  if (S.view === 'present') { ctx.presentKey && ctx.presentKey(e); return; }
  if (S.view !== 'analyse') return;

  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); doUndo(); return; }
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  // Tag-Buttons und Zusätze aus dem Panel haben Vorrang
  const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
  const p = panel();
  if (k !== ' ' && p) {
    const b = p.buttons.find((x) => x.key && x.key.toLowerCase() === k);
    if (b) { e.preventDefault(); tag(b); return; }
    for (const g of p.groups || []) {
      const it = g.items.find((x) => x.key && x.key.toLowerCase() === k);
      if (it) { e.preventDefault(); toggleDesc(g.name, it.label); return; }
    }
  }

  switch (e.key) {
    case ' ': e.preventDefault(); togglePlay(); break;
    case 'ArrowLeft': e.preventDefault(); if (e.shiftKey) seek(video.currentTime - 5); else stepFrames(-1); break;
    case 'ArrowRight': e.preventDefault(); if (e.shiftKey) seek(video.currentTime + 5); else stepFrames(1); break;
    case 'ArrowUp': e.preventDefault(); navClip(-1); break;
    case 'ArrowDown': e.preventDefault(); navClip(1); break;
    case 'Home': seek(0); break;
    case 'End': seek(duration()); break;
    case '[': setSpeed(-1); break;
    case ']': setSpeed(1); break;
    case 'Enter': if (!F.running && F.pending.length) startFollow(); else if (S.selectedId) playClip(S.selectedId); break;
    case 'Delete':
      if (drawer.selected >= 0 && drawer.deleteSelected()) break;
      deleteSelectedClip();
      break;
    case 'Escape': if (F.pending.length) clearPending(); setTool('none'); break;
    default: {
      const kl = e.key.toLowerCase();
      if (kl === 'i') setClipStart();
      else if (kl === 'o') setClipEnd();
      else if (kl === 'm') toggleMute();
      else if (kl === 'r') { if (e.shiftKey) setMarkerHere(); else goResume(); }
      else if (kl === 'l') $('#btnLoop').click();
    }
  }
});

function navClip(dir) {
  const evs = filteredEvents();
  if (!evs.length) return;
  let i = evs.findIndex((e) => e.id === S.selectedId);
  i = i < 0 ? (dir > 0 ? 0 : evs.length - 1) : clamp(i + dir, 0, evs.length - 1);
  selectEvent(evs[i].id, true);
}

// ------------------------------------------------------------------ Neue Version
let newVersion = null;
async function lookUpdate() {
  const u = await api.update();
  if (!u) return;
  newVersion = u;
  const b = $('#btnUpdate');
  b.textContent = WEB ? '⟳ Neue Version laden' : `⬇ Neue Version ${u.version}`;
  b.title = 'Es gibt eine neue Version von TAGGO';
  b.classList.remove('hidden');
}
$('#btnUpdate').addEventListener('click', async () => {
  if (WEB) { pause(); await saveProjectNow(); api.updateGet(newVersion); return; }
  openModal(el('div', {}, [
    el('h2', { text: `Neue Version ${newVersion.version}` }),
    el('p', { html: '1. <b>Herunterladen</b> anklicken, die Datei wird im Browser geladen.<br>2. <b>TAGGO schließen.</b><br>3. Die geladene Datei öffnen und installieren.' }),
    el('p', { class: 'muted', text: 'Projekte und Lizenz-Key bleiben erhalten.' }),
    el('div', { class: 'actions' }, [
      el('button', { class: 'btn', text: 'Später', onclick: closeModal }),
      el('button', { class: 'btn primary', text: '⬇ Herunterladen', onclick: async () => { await saveProjectNow(); await api.updateGet(); closeModal(); toast('Der Download startet im Browser. Danach TAGGO schließen und die Datei öffnen.', 9000); } })
    ])
  ]));
});
// beim Start und dann alle 3 Stunden; Tablet zusätzlich beim Zurückkommen in die App
function watchUpdate() {
  lookUpdate();
  setInterval(lookUpdate, 3 * 3600 * 1000);
  if (WEB) document.addEventListener('visibilitychange', () => { if (!document.hidden) lookUpdate(); });
}

// ------------------------------------------------------------------ Hilfe
$('#btnHelp').addEventListener('click', async () => {
  const info = await api.info();
  const rows = [
    ['Leertaste', 'Abspielen / Pause'], ['← / →', '1 Bild zurück / vor'], ['Umschalt + ← / →', '5 Sekunden zurück / vor'],
    ['[ / ]', 'Langsamer / schneller'], ['↑ / ↓', 'Vorheriger / nächster Clip'], ['Enter', 'Markierten Clip abspielen'],
    ['I / O', 'Clip-Start / -Ende auf aktuelle Position'], ['Entf', 'Markierten Clip (oder Form) löschen'], ['Strg + Z', 'Rückgängig'],
    ['R', 'Zurück zur Stelle, an der du zuletzt warst (Rücksprung-Marker ↩)'], ['Umschalt + R', 'Rücksprung-Marker hier setzen (📍)'],
    ['L', 'Schleife an/aus'], ['M', 'Ton an/aus'], ['Esc', 'Zeichenwerkzeug beenden'], ['F11', 'Programm im Vollbild'],
    ['Doppelklick Video', 'Video im Vollbild'], ['Mausrad Zeitleiste', 'Zoomen (Umschalt = verschieben)'],
    ['Präsentation', 'Links die Clip-Liste nach Tags, rechts das Video. ↑/↓ = Clip wechseln, F = Vollbild, B = Liste ein/aus'],
    ['Vergleich', '▶︎ Beide starten = beide Videos gleichzeitig, ⟲ Startpunkte = beide zurück auf den Startpunkt'],
    ['⚙ Einstellungen', 'Hell oder Dunkel, Lizenz anzeigen und ändern'],
    ['Textfeld', 'Werkzeug T: ins Video klicken = neues Textfeld, auf ein Textfeld klicken = bearbeiten'],
    ['☑ Auswahl', 'Clips frei zusammenstellen: Nummern eintippen (z. B. 2, 3, 5, 104-107) oder „Alle Clips von …“ (alle Tore, Spieler #4 …) – dann als ein Video, einzeln oder als Playlist'],
    ['✂ Zuschneiden', 'Gelbe Griffe am Bildstreifen an Spielbeginn und -ende ziehen (Warm-up, Ehrung weg). „✂ Bereich entfernen“: Startmarker, Endmarker, Cut – z. B. für Werbung, Wiederholungen oder Pausen. Original bleibt unverändert'],
    ['✨ Auto-Tag', 'TAGGO taggt selbst: offensiv/defensiv, Bullys, Tore. Heim = dunkles, Auswärts = helles Trikot. 📋 Anzeigetafel markieren (Tore Heim, Tore Gast, Spieluhr) macht Tore und Bullys genau. ✨-Filter zeigt nur diese Clips, 🗑 löscht alle angezeigten (Strg+Z = zurück). „Vor-/Nachlauf …“ beim Clip ändert alle Clips dieses Tags'],
    ['Follow ⌖', 'Video anhalten, Spieler antippen (oder Rahmen ziehen), Nummer/Farbe wählen. Mehrere: „+ Weiterer Spieler“, dann Verfolgen starten (Enter). Kreuz daneben = Spieler oben wählen und antippen. Esc = fertig'],
    ['Raum A / Raum B', 'Video anhalten, 3 bis 8 Spieler antippen: TAGGO zeigt die Fläche dazwischen. „▶ Mitlaufen lassen“ (oder Leertaste): die Fläche bewegt sich mit den Spielern. Punkte auf leerem Eis bleiben liegen. „📌 Nur hier zeigen“ = feste Zeichnung. Farbe oben in der Leiste'],
    ['Skelett 🦴', 'Person im Bild antippen = auswählen, noch einmal antippen = abwählen. Oder einen Rahmen um sie ziehen'],
    ['Panel-Tasten', 'Jeder Tag-Button kann eine eigene Taste haben (Tag-Panels → Bearbeiten). Panel-Tasten haben Vorrang.']
  ];
  openModal(el('div', {}, [
    el('h2', { text: 'TAGGO – Hilfe' }),
    el('p', { class: 'muted', html: 'So geht’s: <b>Projekt</b> anlegen → <b>Video hinzufügen</b> → beim Abspielen auf die <b>Tag-Buttons</b> klicken. Jeder Klick erzeugt einen Clip (Zeit davor/danach je Button einstellbar). Danach Zusätze wie Spieler oder Bewertung anklicken. Zum Zeichnen das Video anhalten und links ein Werkzeug wählen. Zeichnungen werden an dieser Stelle gespeichert und beim Abspielen gezeigt. Vorhandene Elemente (Pfeile, Linien, Kreise, Highlights, Textfelder) einfach anfassen und ziehen; angetippt zeigt sich eine Leiste mit <b>Entfernen</b> und <b>Mittig</b>, bei Textfeldern auch <b>Text zentriert</b>.' }),
    el('div', { class: 'help-grid' }, rows.flatMap(([k, d]) => [el('div', {}, [el('kbd', { text: k })]), el('div', { text: d })])),
    el('p', { class: 'muted small', html: WEB ? `Web-App ${esc(info.version)} · Daten im Browser dieses Geräts – zur Sicherung Projekte über „Projekt → Export“ speichern.${api.layoutInfo ? '<br>' + esc(api.layoutInfo()) : ''}` : `Version ${esc(info.version)} · ffmpeg ${info.ffmpeg ? 'bereit' : '<b style="color:#ff8a80">fehlt</b>'} · Daten: ${esc(info.dataDir)}` }),
    el('div', { class: 'actions' }, [
      WEB ? null : el('button', { class: 'btn', text: 'Datenordner öffnen', onclick: () => api.openDataDir() }),
      el('button', { class: 'btn primary', text: 'Schließen', onclick: closeModal })
    ].filter(Boolean))
  ]), { wide: true });
});

// ------------------------------------------------------------------ Automatisch taggen (Beta)
// TAGGO sieht sich das Video in kleinen Bildern an und legt Clips an: offensiv/defensiv, Bullys, Tor-Vorschläge.
// Die Clips nutzen die Buttons des Panels (Vor- und Nachlauf dort einstellbar); fehlende Buttons werden angelegt.
const AUTO_COLORS = ['#2f8cff', '#e74c3c', '#f1c40f', '#2ecc71', '#111111', '#ffffff', '#ff7a1a', '#9b59b6'];
const AT = { run: null };

// Button im aktuellen Panel suchen (Name, Groß/klein egal) oder anlegen
function autoButton(label, color, lead, lag, alt = []) {
  const p = panel();
  const names = [label, ...alt].map((x) => x.toLowerCase());
  let b = p.buttons.find((x) => names.includes(String(x.label).toLowerCase()));
  if (!b) {
    b = { id: uid('b'), label, color, key: '', lead, lag, mode: 'fix' };
    p.buttons.push(b);
    savePanels();
    renderTagButtons();
  }
  return b;
}

// Farbe durch Antippen im Video wählen
function pickColorFromVideo() {
  return new Promise((resolve) => {
    if (!currentVideo() || !video.videoWidth) { resolve(null); return; }
    pause();
    document.body.classList.add('picking-color');
    toast('Tippe im Video auf das <b>Trikot eines Spielers deines Teams</b>.', 6000);
    const onDown = (e) => {
      e.preventDefault(); e.stopPropagation();
      stage.removeEventListener('pointerdown', onDown, true);
      document.body.classList.remove('picking-color');
      const box = stage.getBoundingClientRect();
      const vr = videoRect(video, box.width, box.height);
      const nx = (e.clientX - box.left - vr.x) / vr.w, ny = (e.clientY - box.top - vr.y) / vr.h;
      if (nx < 0 || nx > 1 || ny < 0 || ny > 1) { resolve(null); return; }
      try { resolve(sampleColor(video, nx, ny)); } catch (err) { resolve(null); }
    };
    stage.addEventListener('pointerdown', onDown, true);
  });
}

// Anzeigetafel markieren: auf einem Standbild die Felder für Heim-Tore, Gast-Tore und (optional) die Spieluhr antippen
// oder aufziehen. Liefert { home, away, clock } in Anteilen des Bildes (0…1) oder null.
const BOARD_STEPS = [
  { k: 'home', name: 'Tore Heimteam', color: '#2f8cff', help: 'Tippe auf die <b>Tor-Zahl des Heimteams</b> (oder zieh einen Rahmen darum).' },
  { k: 'away', name: 'Tore Gastteam', color: '#e74c3c', help: 'Tippe auf die <b>Tor-Zahl des Gastteams</b>.' },
  { k: 'clock', name: 'Spieluhr (optional)', color: '#f1c40f', help: 'Tippe auf die <b>Spieluhr</b> – am besten auf die Sekunden. Keine Uhr eingeblendet? Dann „Fertig“.' }
];
// Die Uhr wird in einem breiten Streifen gesucht (sie kann verrutschen): ein enger Rahmen um die Uhr wird nach links und
// rechts verbreitert, so dass die Uhr selbst etwa das mittlere Drittel ist. Gilt auch für früher gespeicherte, enge Rahmen.
function clockStrip(b) {
  if (!b || b.w >= TAP_W.clock * 0.9) return b;
  const w = Math.min(0.5, Math.max(TAP_W.clock, b.w * 2.8)), cx = b.x + b.w / 2;
  return { ...b, x: Math.max(0, cx - w / 2), w };
}
const BOARD_VIEWS = [['tl', 'Oben links'], ['tr', 'Oben rechts'], ['all', 'Ganzes Bild'], ['bl', 'Unten links'], ['br', 'Unten rechts']];
function markBoard(start = null) {
  return new Promise((resolve) => {
    pause();
    const boxes = { home: null, away: null, clock: null, ...(start || {}) };
    let step = BOARD_STEPS.findIndex((s) => !boxes[s.k]); if (step < 0) step = 0;
    let view = S.settings.boardView || 'tl';
    const snap = document.createElement('canvas');
    const cv = el('canvas', { class: 'board-cv' });
    const g = cv.getContext('2d');
    const help = el('p', { class: 'board-help' });
    const chips = el('div', { class: 'row' });
    const viewSel = el('select', {}, BOARD_VIEWS.map(([k, n]) => el('option', { value: k, text: n, selected: k === view })));
    const timeLbl = el('span', { class: 'muted small' });
    const okBtn = el('button', { class: 'btn primary', text: 'Fertig' });
    const region = () => ({ tl: [0, 0, 0.5, 0.5], tr: [0.5, 0, 0.5, 0.5], bl: [0, 0.5, 0.5, 0.5], br: [0.5, 0.5, 0.5, 0.5], all: [0, 0, 1, 1] }[view]);
    const takeSnap = () => {
      snap.width = video.videoWidth || 1280; snap.height = video.videoHeight || 720;
      snap.getContext('2d').drawImage(video, 0, 0, snap.width, snap.height);
      timeLbl.textContent = fmtTime(video.currentTime, false);
      draw();
    };
    function draw() {
      const [rx, ry, rw, rh] = region();
      const asp = (rh * snap.height) / (rw * snap.width);
      const W = Math.min(860, window.innerWidth * 0.86, (window.innerHeight * 0.5) / asp);   // Knöpfe darunter bleiben sichtbar
      cv.width = Math.round(W); cv.height = Math.round(W * asp);
      g.drawImage(snap, rx * snap.width, ry * snap.height, rw * snap.width, rh * snap.height, 0, 0, cv.width, cv.height);
      for (const st of BOARD_STEPS) {
        const b = boxes[st.k]; if (!b) continue;
        const x = (b.x - rx) / rw * cv.width, y = (b.y - ry) / rh * cv.height, w = b.w / rw * cv.width, h = b.h / rh * cv.height;
        g.lineWidth = 3; g.strokeStyle = st.color; g.strokeRect(x, y, w, h);
      }
      chips.innerHTML = '';
      BOARD_STEPS.forEach((st, i) => chips.appendChild(el('button', { class: 'chip' + (i === step ? ' on' : ''), style: { borderColor: st.color }, onclick: () => { step = i; draw(); } },
        [(boxes[st.k] ? '✓ ' : '') + st.name])));
      help.innerHTML = BOARD_STEPS[step].help;
      okBtn.disabled = !(boxes.home && boxes.away);
    }
    // Tippen = Feld in Standardgröße, Ziehen = eigener Rahmen
    let down = null;
    const toNorm = (e) => { const r = cv.getBoundingClientRect(); const [rx, ry, rw, rh] = region(); return { x: rx + (e.clientX - r.left) / r.width * rw, y: ry + (e.clientY - r.top) / r.height * rh, px: e.clientX, py: e.clientY }; };
    cv.addEventListener('pointerdown', (e) => { down = toNorm(e); cv.setPointerCapture(e.pointerId); });
    cv.addEventListener('pointerup', (e) => {
      if (!down) return;
      const up = toNorm(e), k = BOARD_STEPS[step].k;
      if (Math.hypot(up.px - down.px, up.py - down.py) > 10) {
        boxes[k] = { x: Math.min(down.x, up.x), y: Math.min(down.y, up.y), w: Math.abs(up.x - down.x), h: Math.abs(up.y - down.y) };
        if (k === 'clock') boxes[k] = clockStrip(boxes[k]);
      } else {
        const w = k === 'clock' ? TAP_W.clock : TAP_W.score;
        boxes[k] = { x: Math.max(0, up.x - w / 2), y: Math.max(0, up.y - TAP_H / 2), w, h: TAP_H };
      }
      down = null;
      const next = BOARD_STEPS.findIndex((s, i) => i > step && !boxes[s.k]);
      if (next >= 0) step = next;
      draw();
    });
    viewSel.addEventListener('change', () => { view = viewSel.value; S.settings.boardView = view; saveSettings(); draw(); });
    const jump = (d) => { seek(clamp(video.currentTime + d, 0, duration())); video.addEventListener('seeked', takeSnap, { once: true }); };
    let done = false;
    const finish = (val) => { if (done) return; done = true; closeModal._onClose = null; closeModal(); resolve(val); };
    okBtn.addEventListener('click', () => finish(boxes));
    openModal(el('div', { class: 'board-dlg' }, [
      el('h2', { text: '📋 Anzeigetafel markieren' }),
      el('p', { class: 'muted small', text: 'Damit erkennt TAGGO Tore (und für wen) sicher und Bullys an der Spieluhr. Ist die Anzeige gerade nicht zu sehen, mit „10 s“ weiterspringen. Wird bei derselben Übertragung für die nächsten Spiele gemerkt.' }),
      chips, help,
      el('div', { class: 'row' }, [
        el('button', { class: 'btn small', text: '◀ 10 s', onclick: () => jump(-10) }),
        el('button', { class: 'btn small', text: '10 s ▶', onclick: () => jump(10) }),
        el('button', { class: 'btn small', text: '1 Min ▶', onclick: () => jump(60) }),
        timeLbl, el('span', { class: 'spacer' }), el('span', { class: 'muted small', text: 'Ansicht' }), viewSel
      ]),
      cv,
      el('div', { class: 'actions' }, [
        el('button', { class: 'btn', text: 'Abbrechen', onclick: () => finish(null) }),
        el('button', { class: 'btn', text: 'Alles neu', onclick: () => { boxes.home = boxes.away = boxes.clock = null; step = 0; draw(); } }),
        okBtn
      ])
    ]));
    const m = $('#modal'); m.style.width = 'min(920px, 94vw)'; m.style.maxWidth = '94vw';
    takeSnap();
    closeModal._onClose = () => { if (!done) { done = true; resolve(null); } };
  });
}

function openAutoTag(preset = {}) {
  const v = currentVideo();
  if (!v || S.missing || !duration()) { toast('Bitte zuerst ein Video laden.'); return; }
  if (AT.run) { toast('Die automatische Analyse läuft schon.'); return; }
  const st = {
    color: preset.color || S.settings.autoColor || AUTO_COLORS[0],
    exact: preset.exact ?? !!S.settings.autoExact,
    home: preset.home ?? (S.settings.autoHome !== false),
    board: preset.board !== undefined ? preset.board : (v.board || S.settings.autoBoard || null),
  };
  if (st.board && st.board.clock) st.board = { ...st.board, clock: clockStrip(st.board.clock) };
  Object.assign(st, {
    phases: preset.phases ?? true, faceoffs: preset.faceoffs ?? true, goals: preset.goals ?? true,
    goalie: preset.goalie ?? !!S.settings.autoGoalie, goalieWho: preset.goalieWho || S.settings.autoGoalieWho || 'mine'
  });
  const reopen = (extra) => openAutoTag({ ...st, ...extra });
  // Heim / Auswärts
  const sideBtn = (home, text) => el('button', { class: 'btn' + (st.home === home ? ' primary' : ''), text, onclick: () => reopen({ home }) });
  // genaue Trikotfarbe (optional)
  const sw = el('div', { class: 'row' });
  const colorInp = el('input', { type: 'color', value: st.color, title: 'Eigene Farbe wählen' });
  const drawSw = () => {
    sw.innerHTML = '';
    for (const c of AUTO_COLORS) sw.appendChild(el('button', { class: 'swatch' + (c.toLowerCase() === st.color.toLowerCase() ? ' on' : ''), style: { background: c }, title: c, onclick: () => { st.color = c; colorInp.value = c; drawSw(); } }));
    sw.appendChild(colorInp);
    sw.appendChild(el('button', { class: 'btn small', text: '🎯 Im Video antippen', onclick: async () => {
      closeModal();
      const c = await pickColorFromVideo();
      openAutoTag({ ...st, color: c || st.color });
    } }));
  };
  colorInp.addEventListener('input', () => { st.color = colorInp.value; drawSw(); });
  drawSw();
  sw.style.display = st.exact ? '' : 'none';
  const exactChk = el('input', { type: 'checkbox', checked: st.exact, onchange: (e) => { st.exact = e.target.checked; sw.style.display = st.exact ? '' : 'none'; } });
  const b = st.board;
  const chk = (key, text) => el('label', { class: 'chk' }, [el('input', { type: 'checkbox', checked: st[key], onchange: (e) => { st[key] = e.target.checked; } }), text]);
  openModal(el('div', { class: 'auto-dlg' }, [
    el('h2', { text: '✨ Automatisch taggen (Beta)' }),
    el('p', { class: 'muted', html: `TAGGO sieht sich <b>${esc(v.name)}</b> an und legt die Clips selbst an. Du kannst danach jeden Clip prüfen, löschen oder Vor-/Nachlauf ändern.` }),
    el('div', { class: 'row' }, [el('span', { class: 'lbl', text: 'Wir spielen' }), sideBtn(true, '🏠 Heim – dunkles Trikot'), sideBtn(false, '🚌 Auswärts – helles Trikot')]),
    el('label', { class: 'chk muted small' }, [exactChk, 'Trikotfarbe genau angeben (nur nötig, wenn hell/dunkel nicht passt)']),
    sw,
    el('div', { class: 'row' }, [
      el('span', { class: 'lbl', text: 'Anzeigetafel' }),
      el('span', { html: b ? `✓ markiert${b.clock ? ' (mit Spieluhr)' : ' (ohne Spieluhr)'}` : '<span class="muted">nicht markiert</span>' }),
      el('button', { class: 'btn small', text: b ? 'Ändern' : '📋 Markieren', onclick: async () => {
        closeModal();
        const nb = await markBoard(b);
        reopen({ board: nb || b });
      } }),
      b ? el('button', { class: 'btn small ghost', text: 'Entfernen', onclick: () => reopen({ board: null }) }) : null
    ]),
    el('p', { class: 'muted small', text: b
      ? 'Tore kommen von der Anzeige (sicher, mit Team). Bullys: ' + (b.clock ? 'wenn die Spieluhr wieder anläuft.' : 'aus dem Bild (ohne Uhr ungenauer).')
      : 'Tipp: Mit markierter Anzeigetafel (Spielstand, Spieluhr) erkennt TAGGO Tore und Bullys viel genauer. Ohne sind Tore nur grobe Vorschläge.' }),
    el('div', {}, [
      chk('phases', 'Mein Team offensiv / defensiv'),
      chk('faceoffs', 'Alle Bullys (mit Ort)'),
      chk('goals', 'Tor und Gegentor'),
      el('div', { class: 'row' }, [
        el('label', { class: 'chk' }, [el('input', { type: 'checkbox', checked: st.goalie, onchange: (e) => { st.goalie = e.target.checked; } }), '🥅 Torwart-Szenen (Spiel direkt am Tor)']),
        el('select', { onchange: (e) => { st.goalieWho = e.target.value; } }, [['mine', 'unser Torwart'], ['theirs', 'gegnerischer Torwart'], ['both', 'beide']].map(([v2, n]) => el('option', { value: v2, text: n, selected: st.goalieWho === v2 })))
      ]),
      el('p', { class: 'muted small', text: 'Torwart-Szenen sind Vorschläge: Schüsse, Gedränge vor dem Tor, Torwart spielt den Puck oder ist hinter dem Tor. Mit „Pfiff“ markiert, wenn das Spiel danach stand (Puck festgehalten oder Tor).' })
    ]),
    el('p', { class: 'muted small', text: `Dauer etwa ${WEB ? '15–40' : '5–15'} Minuten pro Spiel. Du siehst den Fortschritt unten und kannst jederzeit abbrechen – Gefundenes bleibt erhalten.${WEB ? ' TAGGO dabei geöffnet und den Bildschirm an lassen.' : ''}` }),
    el('div', { class: 'actions' }, [
      el('button', { class: 'btn', text: 'Abbrechen', onclick: closeModal }),
      el('button', { class: 'btn primary', text: '✨ Starten', onclick: () => {
        if (!st.phases && !st.faceoffs && !st.goals && !st.goalie) { toast('Bitte mindestens eine Sache auswählen.'); return; }
        closeModal();
        Object.assign(S.settings, { autoColor: st.color, autoExact: st.exact, autoHome: st.home, autoBoard: st.board, autoGoalie: st.goalie, autoGoalieWho: st.goalieWho }); saveSettings();
        v.board = st.board || undefined; saveProject();
        runAutoTag(v, st);
      } })
    ])
  ]));
}
$('#btnAutoTag').addEventListener('click', () => openAutoTag());

function autoProgressBox(onCancel) {
  const fill = el('div', { class: 'fill' });
  const pctEl = el('b', { text: '0 %' });
  const info = el('div', { class: 'info', text: 'Video wird geöffnet …' });
  const box = el('div', { class: 'auto-prog' }, [
    el('div', { class: 'ttl' }, ['✨ Automatisch taggen … ', pctEl]),
    el('button', { class: 'btn small', text: 'Abbrechen', onclick: onCancel }),
    el('div', { class: 'track' }, [fill]),
    info
  ]);
  document.body.appendChild(box);
  return {
    set(p, text) { const v = Math.max(0, Math.min(100, Math.round(p * 100))); fill.style.width = v + '%'; pctEl.textContent = v + ' %'; if (text) info.textContent = text; },
    remove() { box.remove(); }
  };
}

async function runAutoTag(v, st) {
  const ctl = new AbortController();
  const runId = uid('auto');
  AT.run = { ctl, runId };
  const bar = autoProgressBox(() => ctl.abort());
  pushUndo();   // Strg+Z entfernt alles, was dieser Lauf angelegt hat
  const btns = {
    off: st.phases && autoButton('Offensiv', '#16a085', 2, 2, ['Offensive']),
    def: st.phases && autoButton('Defensiv', '#8e44ad', 2, 2, ['Defensive']),
    fo: st.faceoffs && autoButton('Bully', '#2f8cff', 3, 6),
    goal: st.goals && autoButton('Tor', '#2ecc71', 15, 5),
    against: st.goals && autoButton('Gegentor', '#e74c3c', 15, 5),
    goalie: st.goalie && autoButton('Torwart-Szene', '#00d2ff', 4, 3, ['Torwart'])
  };
  const dur = v.duration || duration();
  // genaue Farbe → eigenes Team verfolgen; sonst das dunkle Team (bei Auswärts = Gegner, Richtung wird umgedreht)
  const az = createAnalyzer({ myColor: st.exact ? st.color : null });
  const evalOpts = { opponent: !st.exact && !st.home, home: st.home, goalie: st.goalie ? st.goalieWho : null };
  const boardSamples = [];
  const evalAll = () => evaluate(az.frames(), { ...evalOpts, board: st.board && boardSamples.length ? evaluateBoard(boardSamples, { step: STEP }) : null });
  const t0 = performance.now();
  let found = { fo: 0, goals: 0, off: 0, def: 0 };

  // Ergebnisse (neu) in die Clip-Liste schreiben – passiert zwischendurch und am Ende
  const apply = (res) => {
    S.project.events = S.project.events.filter((e) => e.autoRun !== runId);
    const mk = (b, t, start, end, extra = {}) => {
      const ev = { id: uid('e'), videoId: v.id, tagId: b.id, label: b.label, color: b.color, t,
        start: Math.max(0, start - (+b.lead || 0)), end: Math.min(dur, end + (+b.lag || 0)),
        desc: [], note: '', fav: false, auto: true, autoRun: runId, tEnd: end, ...extra };
      if (ev.end - ev.start < 0.5) ev.end = Math.min(dur, ev.start + 0.5);
      S.project.events.push(ev);
    };
    if (btns.off) for (const p of res.offense) mk(btns.off, p.start, p.start, p.end);
    if (btns.def) for (const p of res.defense) mk(btns.def, p.start, p.start, p.end);
    if (btns.fo) for (const f of res.faceoffs) mk(btns.fo, f.t, f.t, f.t, { desc: f.zone ? [{ g: 'Bully-Ort', v: f.zone }] : [] });
    if (btns.goal) for (const g of res.goals) mk(g.mine ? btns.goal : btns.against, g.t, g.t, g.t, g.board ? {} : { check: true, note: 'Vorschlag – bitte prüfen' });
    if (btns.goalie) for (const g of res.goalie) {
      const desc = [];
      if (st.goalieWho === 'both') desc.push({ g: 'Torwart', v: g.who === 'mine' ? 'Unser Torwart' : 'Gegnerischer Torwart' });
      if (g.stop) desc.push({ g: 'Torwart', v: 'Pfiff (Puck fest / Tor)' });
      mk(btns.goalie, g.start, g.start, g.end, { desc, check: true });
    }
    found = { fo: res.faceoffs.length, goals: res.goals.length, off: res.offense.length, def: res.defense.length, gk: res.goalie.length };
    renderClipList(); refreshFilters(); timeline.render();
  };
  const summary = () => [st.goalie ? `${found.gk || 0} Torwart-Szenen` : '', st.faceoffs ? `${found.fo} Bullys` : '', st.goals ? `${found.goals} ${st.board ? 'Tore' : 'Tor-Vorschläge'}` : '', st.phases ? `${found.off} offensiv, ${found.def} defensiv` : ''].filter(Boolean).join(' · ');

  let lastEval = 0, error = null;
  try {
    const url = await api.fileUrl(v.path);
    const ranges = cutsOf(v) ? keptRanges(v.cuts, dur) : [{ s: 0, e: dur }];
    const total = ranges.reduce((a, r) => a + r.e - r.s, 0) || dur;
    const doneBefore = (t) => ranges.reduce((a, r) => a + Math.max(0, Math.min(t, r.e) - r.s), 0);
    for await (const fr of grabFrames(url, { ranges, step: STEP, signal: ctl.signal, boxes: st.board })) {
      az.push(fr.t, fr.data);
      if (fr.board) boardSamples.push(fr.board);
      const p = doneBefore(fr.t) / total;
      const el2 = (performance.now() - t0) / 1000;
      const rest = p > 0.02 ? Math.max(0, el2 / p - el2) : 0;
      const restTxt = p > 0.02 ? (rest > 90 ? `noch ca. ${Math.round(rest / 60)} Min` : `noch ca. ${Math.max(5, Math.round(rest / 5) * 5)} s`) : 'Restzeit wird berechnet …';
      // alle ~3 Spielminuten Zwischenstand auswerten (Clips erscheinen schon während der Analyse)
      if (fr.t - lastEval > 180) { lastEval = fr.t; apply(evalAll()); }
      bar.set(p, `Bei ${fmtTime(fr.t, false)} von ${fmtTime(dur, false)} · ${summary() || 'sucht …'} · ${restTxt}`);
    }
  } catch (e) { error = e; }
  try { apply(evalAll()); } catch (e) { error = error || e; }
  bar.remove();
  AT.run = null;
  saveProject();
  refreshAnalyse();
  if (error) toast('Automatisch taggen abgebrochen: ' + esc(error.message), 8000);
  else toast(`✨ ${ctl.signal.aborted ? 'Abgebrochen – bis dahin gefunden' : 'Fertig'}: ${summary()}. Mit dem ✨-Filter siehst du nur diese Clips.`, 9000);
}

// Vor- und Nachlauf für alle Clips eines Tags auf einmal ändern
function editLeadLag() {
  const ev = evById(S.selectedId);
  if (!ev) return;
  const btn = S.panels.flatMap((p) => p.buttons).find((b) => b.id === ev.tagId) || S.panels.flatMap((p) => p.buttons).find((b) => b.label === ev.label);
  const same = S.project.events.filter((e) => e.label === ev.label && !e.open);
  const lead = el('input', { type: 'number', min: 0, max: 120, step: 1, value: btn ? +btn.lead || 0 : Math.round(ev.t - ev.start) });
  const lag = el('input', { type: 'number', min: 0, max: 120, step: 1, value: btn ? +btn.lag || 0 : Math.round(ev.end - (ev.tEnd ?? ev.t)) });
  const doIt = () => {
    const a = Math.max(0, +lead.value || 0), b = Math.max(0, +lag.value || 0);
    pushUndo();
    for (const e of same) {
      const d = vidById(e.videoId)?.duration || Infinity;
      e.start = Math.max(0, e.t - a);
      e.end = Math.min(d, (e.tEnd ?? e.t) + b);
      if (e.end - e.start < 0.5) e.end = e.start + 0.5;
    }
    if (btn) { btn.lead = a; btn.lag = b; savePanels(); renderTagButtons(); }
    closeModal();
    saveProject(); renderClipList(); timeline.render();
    toast(`Vor-/Nachlauf für ${same.length} „${esc(ev.label)}“-Clips geändert – Strg+Z macht es rückgängig.`);
  };
  openModal(el('div', { class: 'auto-dlg' }, [
    el('h2', { text: `Vor- und Nachlauf: ${ev.label}` }),
    el('p', { class: 'muted', text: `Gilt für alle ${same.length} Clips „${ev.label}“ und für künftige Clips dieses Buttons. Mehr Vorlauf = man sieht, wie die Situation entstanden ist.` }),
    el('div', { class: 'row' }, [el('span', { class: 'lbl', text: 'Vorlauf (Sekunden davor)' }), lead]),
    el('div', { class: 'row' }, [el('span', { class: 'lbl', text: 'Nachlauf (Sekunden danach)' }), lag]),
    el('div', { class: 'actions' }, [el('button', { class: 'btn', text: 'Abbrechen', onclick: closeModal }), el('button', { class: 'btn primary', text: 'Für alle übernehmen', onclick: doIt })])
  ]));
}
$('#ceLeadLag').addEventListener('click', editLeadLag);

// ------------------------------------------------------------------ Einstellungen
function applyTheme() {
  document.body.classList.toggle('light', S.settings.theme === 'light');
  timeline.render();
  drawer.render();
}

async function showSettings() {
  const lic = await api.licenseStatus();
  const fmtD = (iso) => { const [y, m, d] = String(iso || '').split('-'); return d ? `${d}.${m}.${y}` : '–'; };
  const pick = (val, cls, label) => {
    const b = el('button', { class: cls + (S.settings.theme === val || (!S.settings.theme && val === 'dark') ? ' on' : ''), onclick: () => {
      S.settings.theme = val; saveSettings(); applyTheme();
      box.querySelectorAll('.theme-pick button').forEach((x) => x.classList.toggle('on', x === b));
    } }, [label, el('i')]);
    return b;
  };
  const box = el('div', {}, [
    el('h2', { text: 'Einstellungen' }),
    el('div', { class: 'set-row' }, [
      el('span', { text: 'Darstellung' }),
      el('div', { class: 'theme-pick' }, [pick('dark', 'tp-dark', '🌙 Dunkel'), pick('light', 'tp-light', '☀ Hell')])
    ]),
    el('p', { class: 'muted small', text: 'Dunkel schont die Augen in dunklen Räumen, Hell ist besser bei Tageslicht und auf dem Beamer. Das Video selbst bleibt immer auf schwarzem Grund.' }),
    WEB ? el('p', { class: 'muted small', text: 'Web-App: Projekte, Panels und Videos werden im Browser dieses Geräts gespeichert. Zur Sicherung oder für den PC ein Projekt über „Projekt → Export“ speichern.' }) : null,
    el('div', { class: 'set-row' }, [
        el('span', { text: 'Lizenz' }),
        el('div', {}, [
          el('div', { style: { fontWeight: '600' }, text: lic.ok ? `${lic.name || '–'}` : 'keine gültige Lizenz' }),
          el('div', { class: 'muted small', text: lic.ok ? (lic.expires ? `gültig bis ${fmtD(lic.expires)} (noch ${lic.daysLeft} Tage)` : 'unbegrenzt gültig') : '' })
        ])
      ]),
    el('div', { class: 'actions' }, [
      el('button', { class: 'btn', text: 'Lizenz-Key ändern …', onclick: async () => { closeModal(); await saveProject.flush(); api.licenseChange(); } }),
      WEB ? null : el('button', { class: 'btn', text: 'Datenordner öffnen', onclick: () => api.openDataDir() }),
      el('button', { class: 'btn primary', text: 'Schließen', onclick: closeModal })
    ].filter(Boolean))
  ]);
  openModal(box);
}
$('#btnSettings').addEventListener('click', showSettings);

// ------------------------------------------------------------------ Start
async function start() {
  if (WEB) {
    document.body.classList.add('web');
    window.__taggoToast = (t) => toast(esc(t), 6000);
    const pdf = $('#exportMenu [data-exp="pdf"]'); if (pdf) pdf.textContent = 'Bericht zum Drucken / als PDF';
    if ($('#statsPdf')) $('#statsPdf').textContent = 'Bericht (Drucken/PDF)';
    $('#btnSettings').title = 'Einstellungen (Hell/Dunkel, Lizenz)';
    // Web-App: ohne gültigen Key geht es nicht weiter
    if (api.licenseGate) await api.licenseGate();
  }
  S.settings = (await api.loadSettings()) || {};
  paintAreaTools();
  applyTheme();
  S.holdDraw = S.settings.holdDraw !== false;
  S.holdSecs = S.settings.holdSecs ?? 3;
  $('#btnHoldDraw').classList.toggle('on', S.holdDraw);
  $('#holdSelect').value = String(S.holdSecs);

  let panels = await api.loadPanels();
  if (!Array.isArray(panels) || !panels.length) { panels = defaultPanels(); await api.savePanels(panels); }
  // Torwart-Panel einmalig auch bei bestehenden Installationen dazulegen (danach frei änderbar oder löschbar)
  if (!S.settings.goaliePanel) {
    if (!panels.some((p) => /torwart|goalie/i.test(p.name))) { panels.push(goaliePanel()); await api.savePanels(panels); }
    S.settings.goaliePanel = true; saveSettings();
  }
  S.panels = panels;

  initCompare(ctx);
  initStats(ctx);
  initPanelEditor(ctx);
  initPresent(ctx);

  const list = await api.listProjects();
  let p = null;
  if (S.settings.lastProject && list.some((x) => x.id === S.settings.lastProject)) p = await api.loadProject(S.settings.lastProject);
  else if (list.length) p = await api.loadProject(list[0].id);
  if (!p) p = newProjectObj('Mein erstes Projekt');
  await openProject(p);
  requestAnimationFrame(tick);
  watchUpdate();

  // Hinweis kurz vor Ablauf der Lizenz
  const lic = await api.licenseStatus();
  if (lic.ok && lic.expires && lic.daysLeft <= 14) {
    const [y, m, d] = lic.expires.split('-');
    toast(`Die Lizenz läuft am <b>${d}.${m}.${y}</b> ab (noch ${lic.daysLeft} Tage). Bitte rechtzeitig einen neuen Key besorgen (⚙ → Lizenz-Key ändern).`, 9000);
  }
}

start().catch((e) => { console.error(e); toast('Startfehler: ' + esc(e.message), 10000); });
