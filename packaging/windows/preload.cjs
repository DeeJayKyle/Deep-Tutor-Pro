'use strict';
// The bridge between the page and the desktop shell: fetching a document from
// the web, the buttons of the window, and text recognition with the OCR built
// into Windows. The page sees
// these functions, nothing else.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dtpDesktop', {
  /** @param {string} url an https address */
  download: (url) => ipcRenderer.invoke('dtp:download', url),
  /** @param {'state' | 'minimise' | 'full-screen' | 'close'} action @returns {Promise<boolean>} whether the window is full screen */
  window: (action) => ipcRenderer.invoke('dtp:window', action),
  /** @param {(full: boolean) => void} listener */
  onFullScreen: (listener) => {
    const on = (_event, full) => listener(Boolean(full));
    ipcRenderer.on('dtp:full-screen', on);
    return () => ipcRenderer.removeListener('dtp:full-screen', on);
  },
  ...(process.platform === 'win32'
    ? {
        /** @param {ArrayBuffer} image PNG or JPEG bytes */
        ocr: (image) => ipcRenderer.invoke('dtp:ocr', image),
      }
    : {}),
});
