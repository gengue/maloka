// A window on the company's Maloka, and an unmodified T3 Code server beside it for work on this computer.
const { app, BrowserWindow, ipcMain, shell } = require("electron");
const { execFileSync, spawn } = require("node:child_process");
const { randomBytes } = require("node:crypto");
const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");

// The only thing that a company sets. Its installer writes it.
const { url } = JSON.parse(fs.readFileSync(process.env.MALOKA_CONFIG ?? path.join(process.resourcesPath, "maloka.json"), "utf8"));
const company = new URL(url).origin;
const own = path.join(app.getPath("userData"), "computer");
const work = path.join(os.homedir(), "Maloka");
const t3 = path.join(process.resourcesPath, "t3.asar/apps/server/dist/bin.mjs");

let server; // { child, pass, ready }, where ready becomes what the page needs to reach it

/** Writes what the company says and starts T3 Code with it. Asked again, it only renews the files. */
async function start({ pass, files, settings }) {
  const catalog = path.join(own, "catalog");
  fs.rmSync(path.join(catalog, "skills"), { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    const to = path.resolve(catalog, name);
    if (!to.startsWith(catalog + path.sep)) throw new Error(`Not a name for a file: ${name}`);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    // Rewritten in place: a running OpenCode watches the file.
    fs.writeFileSync(to, text.replaceAll("{catalog}", catalog).replaceAll("{work}", work));
  }
  fs.closeSync(fs.openSync(path.join(work, ".memory.md"), "a"));
  if (server?.pass === pass && runs(server.child)) return server.ready;
  server?.child.kill();
  keep(path.join(own, "t3/userdata/settings.json"), settings);

  const port = await freePort();
  const token = randomBytes(32).toString("hex");
  const child = spawn(process.execPath, [t3, "--bootstrap-fd", "3"], {
    cwd: work,
    stdio: ["ignore", fs.openSync(path.join(own, "t3.log"), "w"), "inherit", "pipe"],
    env: {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      // The assistant follows the company's settings, not those of the person's own OpenCode.
      OPENCODE_CONFIG_DIR: catalog,
      XDG_DATA_HOME: path.join(own, "data"),
      OPENROUTER_API_KEY: pass,
      PAGES_URL: `${company}/computer/pages`,
      PATH: `${path.join(process.resourcesPath, "bin")}${path.delimiter}${programs()}`,
    },
  });
  child.stdio[3].end(
    JSON.stringify({ mode: "desktop", noBrowser: true, port, t3Home: path.join(own, "t3"), host: "127.0.0.1",
      desktopBootstrapToken: token, tailscaleServeEnabled: false, tailscaleServePort: 443 }) + "\n",
  );
  // Known from now on, so that it goes off with the app also if it never gets ready.
  const ready = opened(child, port, token);
  server = { child, pass, ready };
  ready.catch(() => child.kill());
  return ready;
}

const runs = (child) => child.exitCode === null && child.signalCode === null;

/** Waits until T3 Code answers, and says how to reach it. */
async function opened(child, port, token) {
  const address = `http://127.0.0.1:${port}/`;
  for (let tries = 0; !(await fetch(`${address}.well-known/t3/environment`).then((r) => r.ok, () => false)); tries++) {
    if (!runs(child) || tries > 120) throw new Error("T3 Code did not start");
    await new Promise((next) => setTimeout(next, 250));
  }
  await makeFolder(address, token);
  return { id: "this-computer", label: "This computer", runningDistro: null, httpBaseUrl: address,
    wsBaseUrl: address.replace("http", "ws"), bootstrapToken: token };
}

/** Where the person's programs are. An app opened from the Finder does not know what their terminal knows. */
function programs() {
  if (process.platform !== "darwin") return process.env.PATH;
  try {
    const said = execFileSync(process.env.SHELL || "/bin/zsh", ["-ilc", 'printf "<<%s>>" "$PATH"'], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
    return /<<(.*)>>/s.exec(said)[1];
  } catch {
    return process.env.PATH;
  }
}

/** T3 Code's chats belong to a folder. Here there is one, and nobody has to know. */
async function makeFolder(address, token) {
  const kind = "urn:ietf:params:oauth";
  const access = await fetch(`${address}oauth/token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: `${kind}:grant-type:token-exchange`, subject_token: token,
      subject_token_type: "urn:t3:params:oauth:token-type:environment-bootstrap", requested_token_type: `${kind}:token-type:access_token` }),
  }).then((r) => r.json());
  await fetch(`${address}api/projects/mutate`, {
    method: "POST",
    headers: { authorization: `Bearer ${access.access_token}`, "content-type": "application/json" },
    body: JSON.stringify({ type: "project.create", commandId: crypto.randomUUID(), projectId: "work", title: "Maloka", workspaceRoot: work }),
  }); // refused if it is there already
}

/** Puts settings with names like "a.b" in T3 Code's file, and leaves the others as they are. */
function keep(file, settings) {
  const all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : { onboardingCompletedAt: null };
  delete all.onboardingCompletedAt;
  for (const [name, value] of Object.entries(settings)) {
    const steps = name.split(".");
    const last = steps.pop();
    steps.reduce((at, step) => (at[step] ??= {}), all)[last] = value;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(all, null, 2));
}

const freePort = () =>
  new Promise((good) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => good(port));
    });
  });

ipcMain.handle("start", (event, setup) => {
  const { senderFrame, sender } = event;
  if (senderFrame !== sender.mainFrame || new URL(senderFrame.url).origin !== company) throw new Error("Not allowed");
  return start(setup);
});

const web = (link) => /^https?:/.test(link) && void shell.openExternal(link);
let window;
if (!app.requestSingleInstanceLock()) app.exit();
app.on("second-instance", () => (window?.restore(), window?.focus()));
app.whenReady().then(() => {
  window = new BrowserWindow({ width: 1200, height: 800, title: app.name,
    webPreferences: { preload: path.join(__dirname, "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  window.webContents.setWindowOpenHandler(({ url: link }) => (web(link), { action: "deny" }));
  window.webContents.on("will-navigate", (event, link) => {
    if (new URL(link).origin === company) return;
    event.preventDefault();
    web(link);
  });
  // The company's sign-in page does not open here: when the session ends, ours does.
  window.webContents.on("will-redirect", (event, link) => {
    if (!event.isMainFrame || new URL(link).origin === company) return;
    event.preventDefault();
    void window.loadURL(`${company}/desktop`);
  });
  void window.loadURL(`${company}/desktop`);
});
app.on("window-all-closed", () => app.quit());
app.on("will-quit", () => server?.child.kill());
