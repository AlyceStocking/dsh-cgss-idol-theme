'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('yukimiDesktop', Object.freeze({
  mode: process.argv.includes('--idol-settings') ? 'settings' : 'pet',
  panelDrag: (action, origin) => ipcRenderer.send('yukimi:panel-drag', action, origin),
  panel: open => ipcRenderer.send('yukimi:panel', open),
  ready: () => ipcRenderer.invoke('yukimi:ready'),
  onPetRequest: listener => {
    const handler = (_event, action) => listener(action);
    ipcRenderer.on('yukimi:pet-request', handler);
    return () => ipcRenderer.removeListener('yukimi:pet-request', handler);
  },
  onRoom: listener => {
    const handler = (_event, key) => listener(key);
    ipcRenderer.on('yukimi:room', handler);
    return () => ipcRenderer.removeListener('yukimi:room', handler);
  },
  onState: listener => {
    if (typeof listener !== 'function') throw new TypeError('A state listener is required');
    const handler = (_event, value) => listener(value);
    ipcRenderer.on('yukimi:state', handler);
    return () => ipcRenderer.removeListener('yukimi:state', handler);
  },
  onLayout: listener => {
    if (typeof listener !== 'function') throw new TypeError('A layout listener is required');
    const handler = (_event, value) => listener(value);
    ipcRenderer.on('yukimi:layout', handler);
    return () => ipcRenderer.removeListener('yukimi:layout', handler);
  },
  setRegions: regions => ipcRenderer.send('yukimi:regions', regions),
  openSession: sessionId => ipcRenderer.send('yukimi:open-session', sessionId),
  shown: ids => ipcRenderer.send('yukimi:shown', ids),
  idleDialogue: line => ipcRenderer.send('yukimi:idle-dialogue', line),
  clickDialogue: line => ipcRenderer.send('yukimi:click-dialogue', line),
  setPreferences: preferences => ipcRenderer.send('yukimi:preferences', preferences),
  drag: (action, origin) => ipcRenderer.send('yukimi:drag', action, origin),
}));
