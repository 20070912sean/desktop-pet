'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const on = (ch, cb) => {
  const h = (_e, d) => cb(d);
  ipcRenderer.on(ch, h);
  return () => ipcRenderer.removeListener(ch, h);
};

contextBridge.exposeInMainWorld('pet', {
  getConfig: () => ipcRenderer.invoke('cfg:get'),
  setConfig: (patch) => ipcRenderer.invoke('cfg:set', patch),
  onConfig: (cb) => on('cfg', cb),
  onRuntime: (cb) => on('runtime', cb),
  onCursor: (cb) => on('cursor', cb),
  onKey: (cb) => on('key', cb),
  onMove: (cb) => on('move', cb),
  onSleep: (cb) => on('sleep', cb),
  onTrigger: (cb) => on('trigger', cb),
  onDragEnded: (cb) => on('drag-ended', cb),
  dragStart: () => ipcRenderer.send('drag:start'),
  dragEnd: () => ipcRenderer.send('drag:end'),
  setIgnore: (v) => ipcRenderer.send('ignore', !!v),
  showMenu: () => ipcRenderer.send('menu'),
  trigger: (name) => ipcRenderer.send('trigger', name),
  live2dCore: () => ipcRenderer.invoke('live2d:core'),
  live2dStatus: (s) => ipcRenderer.send('runtime:live2d', s),
  pickImage: () => ipcRenderer.invoke('dialog:image'),
  pickModel: () => ipcRenderer.invoke('dialog:model'),
  captureKey: () => ipcRenderer.invoke('key:capture'),
  openSettings: () => ipcRenderer.send('open:settings'),
  resetPos: () => ipcRenderer.send('move:reset'),
  openData: () => ipcRenderer.send('open:data'),
});
