'use strict';
// The one bridge between the page and the desktop shell: text recognition with
// the OCR built into Windows. The page sees a single function, nothing else.
const { contextBridge, ipcRenderer } = require('electron');

if (process.platform === 'win32') {
  contextBridge.exposeInMainWorld('dtpDesktop', {
    /** @param {ArrayBuffer} image PNG or JPEG bytes */
    ocr: (image) => ipcRenderer.invoke('dtp:ocr', image),
  });
}
