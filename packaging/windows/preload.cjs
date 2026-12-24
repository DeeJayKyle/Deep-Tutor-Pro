'use strict';
// The bridge between the page and the desktop shell: fetching a document from
// the web, and text recognition with the OCR built into Windows. The page sees
// these functions, nothing else.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dtpDesktop', {
  /** @param {string} url an https address */
  download: (url) => ipcRenderer.invoke('dtp:download', url),
  ...(process.platform === 'win32'
    ? {
        /** @param {ArrayBuffer} image PNG or JPEG bytes */
        ocr: (image) => ipcRenderer.invoke('dtp:ocr', image),
      }
    : {}),
});
