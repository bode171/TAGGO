'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const call = (ch) => (...a) => ipcRenderer.invoke(ch, ...a);
contextBridge.exposeInMainWorld('kg', {
  state: call('kg:state'),
  checkDevice: call('kg:checkDevice'),
  issue: call('kg:issue'),
  copy: call('kg:copy'),
  csv: call('kg:csv'),
  backup: call('kg:backup'),
  loadBackup: call('kg:loadBackup'),
  chooseFolder: call('kg:chooseFolder'),
  openFolder: call('kg:openFolder'),
  remove: call('kg:delete'),
  undelete: call('kg:undelete'),
  onOnline: (fn) => ipcRenderer.on('kg:online', () => fn()),
  block: call('kg:block'),
  upload: call('kg:upload'),
  setToken: call('kg:setToken'),
  openUrl: call('kg:openUrl')
});
