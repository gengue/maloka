const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("maloka", { start: (setup) => ipcRenderer.invoke("start", setup) });
