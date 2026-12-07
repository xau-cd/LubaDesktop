'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const call = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

// Seule passerelle exposée à la page : pas d'accès direct à Node.
contextBridge.exposeInMainWorld('lubaDesktop', {
  platform: 'windows',
  retry: () => ipcRenderer.send('luba:retry'),
  code: {
    runtimes: call('luba:code:runtimes'),
    pickFolder: call('luba:code:pickFolder'),
    restore: call('luba:code:restore'),
    closeFolder: call('luba:code:closeFolder'),
    list: call('luba:code:list'),
    read: call('luba:code:read'),
    write: call('luba:code:write'),
    create: call('luba:code:create'),
    run: call('luba:code:run'),
    stdin: call('luba:code:stdin'),
    stop: call('luba:code:stop'),
    onEvent: (cb) => {
      const h = (_e, m) => cb(m);
      ipcRenderer.on('luba:code:event', h);
      return () => ipcRenderer.removeListener('luba:code:event', h);
    }
  }
});
