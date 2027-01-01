const { contextBridge, ipcRenderer } = require("electron");
// Without the words that Electron puts before what went wrong.
const ask = (name, ...asked) =>
  ipcRenderer.invoke(name, ...asked).catch((error) => {
    throw new Error(error.message.replace(/^Error invoking remote method '[^']*': (Error: )?/, ""));
  });
const hear = (name) => (listener) => {
  const heard = (_event, what) => listener(what);
  ipcRenderer.on(name, heard);
  return () => ipcRenderer.removeListener(name, heard);
};
// `open` is for our page that asks for the company's address, and the others for the company's web. Each answers only to its own.
contextBridge.exposeInMainWorld("maloka", {
  start: (setup) => ask("start", setup),
  open: (address) => ask("open", address),
  // Its own key: a session made with it, one to keep, and what this computer is called.
  renew: () => ask("renew"),
  keep: (key) => ask("keep", key),
  name: () => ask("name"),
  // Whether the person's other computers may use this one.
  remote: (on) => ask("remote", on),
  // Answers when a new version waits for a restart, and restarts.
  downloaded: () => ask("downloaded"),
  restart: () => ask("restart"),
  // With the names that T3 Code's web uses.
  popouts: {
    allowThreadPopout: (name) => ask("popout-allow", name),
    revealThreadPopout: (name) => ask("popout-show", name),
    revealWindow: () => ask("window-show"),
  },
  ssh: {
    discoverSshHosts: () => ask("ssh-hosts"),
    resolveSshHost: (alias) => ask("ssh-resolve", alias),
    ensureSshEnvironment: (device, options) => ask("ssh-ensure", device, options),
    disconnectSshEnvironment: (device) => ask("ssh-disconnect", device),
    onSshPasswordPrompt: hear("ssh-password"),
    onSshPasswordPromptSettled: hear("ssh-password-settled"),
    resolveSshPasswordPrompt: (id, password) => ask("ssh-answer", id, password),
  },
});
