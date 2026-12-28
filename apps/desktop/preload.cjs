const { contextBridge, ipcRenderer } = require("electron");
// `start` is for the company's web and `open` for our page that asks for its address. Each answers only to its own.
contextBridge.exposeInMainWorld("maloka", {
  start: (setup) => ipcRenderer.invoke("start", setup),
  open: (address) => ipcRenderer.invoke("open", address),
});
