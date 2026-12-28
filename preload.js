// TAGGO – sichere Brücke zwischen Oberfläche und Hauptprozess
'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = (ch) => (arg) => ipcRenderer.invoke(ch, arg);

contextBridge.exposeInMainWorld('rp', {
  listProjects: call('store:list'),
  loadProject: call('project:load'),
  saveProject: call('project:save'),
  deleteProject: call('project:delete'),
  loadPanels: call('panels:load'),
  savePanels: call('panels:save'),
  loadSettings: call('settings:load'),
  saveSettings: call('settings:save'),
  exportJson: call('json:export'),
  importJson: call('json:import'),
  openVideos: call('video:open'),
  probe: call('video:probe'),
  convert: call('video:convert'),
  fileUrl: call('file:url'),
  exists: call('file:exists'),
  basename: call('file:basename'),
  reveal: call('file:reveal'),
  exportClips: call('clips:export'),
  saveText: call('file:saveText'),
  savePng: call('file:savePng'),
  savePdf: call('report:pdf'),
  info: call('app:info'),
  update: call('app:update'),
  updateGet: call('app:updateGet'),
  openDataDir: call('app:openDataDir'),
  confirm: call('dialog:confirm'),
  licenseStatus: call('license:status'),
  licenseActivate: call('license:activate'),
  licenseChange: call('license:change'),
  licenseCopyDevice: call('license:copyDevice'),
  licenseOpen: call('license:open'),
  quit: call('app:quit'),
  pathForFile: (file) => { try { return webUtils.getPathForFile(file); } catch (e) { return ''; } },
  onProgress: (fn) => {
    const h = (e, p) => fn(p);
    ipcRenderer.on('progress', h);
    return () => ipcRenderer.removeListener('progress', h);
  }
});
