// A window on the company's Maloka, and an unmodified T3 Code server beside it for work on this computer.
import { app, autoUpdater as squirrel, BrowserWindow, dialog, ipcMain, Menu, nativeImage, net as web, powerMonitor, safeStorage, session, shell, Tray, type MenuItemConstructorOptions } from "electron";
import { execFile, execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import net, { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { Writable } from "node:stream";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

import type { AppUpdater } from "electron-updater";

import type { Line } from "./line.ts";

// The company's address: from an app that was made for one company, or what the person wrote the first time.
const chosen = path.join(app.getPath("userData"), "company.json");
const packed = path.join(process.resourcesPath, "maloka.json");
const fixed = fs.existsSync(packed) ? packed : undefined;
let company = fs.existsSync(fixed ?? chosen) ? new URL(JSON.parse(fs.readFileSync(fixed ?? chosen, "utf8")).url).origin : undefined;

const work = path.join(os.homedir(), "Maloka");
const t3 = path.join(process.resourcesPath, "t3", process.platform === "win32" ? "t3.exe" : "t3");
/** What this computer keeps for a company. Another company's web does not see its chats. */
const own = (...names: string[]) => path.join(app.getPath("userData"), "computer", new URL(company!).host.replace(/[^\w.-]/g, "_"), ...names);

/** What the company's page sends: the person's own pass for the models, the files of the catalog (and the
 *  hashes of those that are not texts), T3 Code's settings, those that the person may change, and whether this computer may be used
 *  from the person's others. */
type Setup = { pass: string; files: Record<string, string>; attached?: Record<string, string>; settings: Record<string, unknown>; defaults?: Record<string, boolean>; remote?: boolean };
/** `ready` becomes what the page needs to reach it, and an access of the app's own. */
let server: { child: ChildProcess; pass: string; said: string; ready: ReturnType<typeof opened> } | undefined;

/** What starts and ends T3 Code, one after the other: two of them cannot use the same chats at once. */
let turn: Promise<unknown> = Promise.resolve();
function inTurn<A>(does: () => Promise<A>) {
  const mine = turn.then(does);
  turn = mine.catch(() => {});
  return mine;
}

/** Ends T3 Code, and waits until it is gone. */
async function stop() {
  const child = server?.child;
  server = undefined;
  if (!child || !runs(child)) return;
  const gone = new Promise((next) => child.once("exit", next));
  child.kill();
  const late = setTimeout(() => child.kill("SIGKILL"), 5000);
  await gone;
  clearTimeout(late);
}

/** Writes what the company says and starts T3 Code with it. Asked again, it only renews the files. */
async function start({ pass, files, attached = {}, settings, defaults = {} }: Setup) {
  const catalog = own("catalog");
  fs.rmSync(path.join(catalog, "skills"), { recursive: true, force: true });
  fs.mkdirSync(work, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    const to = path.resolve(catalog, name);
    if (!to.startsWith(catalog + path.sep)) throw new Error(`Not a name for a file: ${name}`);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    // Rewritten in place: a running OpenCode watches the file.
    fs.writeFileSync(to, text.replaceAll("{catalog}", plain(catalog)).replaceAll("{work}", plain(work)));
  }
  await place(attached, catalog);
  fs.closeSync(fs.openSync(path.join(work, ".memory.md"), "a"));
  const said = JSON.stringify({ settings, defaults });
  const on = server?.pass === pass && runs(server.child) ? server : undefined;
  // T3 Code reads them again by itself. What the person changed there meanwhile stays, unless the company says something new.
  if (on && on.said !== said) keep(own("t3/userdata/settings.json"), settings, defaults);
  if (on) return Object.assign(on, { said });
  await stop();
  keep(own("t3/userdata/settings.json"), settings, defaults);

  const port = await freePort();
  const token = randomBytes(32).toString("hex");
  const log = fs.openSync(own("t3.log"), "w");
  const child = spawn(t3, ["--bootstrap-fd", "3"], {
    cwd: work,
    windowsHide: true,
    stdio: ["ignore", log, log, "pipe"],
    env: {
      ...process.env,
      // The assistant follows the company's settings, not those of the person's own OpenCode.
      OPENCODE_CONFIG_DIR: catalog,
      XDG_DATA_HOME: own("data"),
      OPENROUTER_API_KEY: pass,
      PAGES_URL: `${company}/computer/pages`,
      PATH: `${path.join(process.resourcesPath, "bin")}${path.delimiter}${programs()}`,
    },
  });
  fs.closeSync(log);
  child.on("error", () => {}); // it then never answers, which is noticed below
  const setup = child.stdio[3] as Writable;
  setup.on("error", () => {});
  setup.end(
    JSON.stringify({ mode: "desktop", noBrowser: true, port, t3Home: own("t3"), host: "127.0.0.1",
      desktopBootstrapToken: token, tailscaleServeEnabled: false, tailscaleServePort: 443 }) + "\n",
  );
  // Known from now on, so that it goes off with the app also if it never gets ready.
  const ready = opened(child, port, token);
  server = { child, pass, said, ready };
  ready.catch(() => child.kill());
  return server;
}

/** Puts the logos, fonts and templates of skills in the catalog. Each is asked for once. Without one, the rest still works. */
async function place(attached: Record<string, string>, catalog: string) {
  const kept = own("attached");
  fs.mkdirSync(kept, { recursive: true });
  for (const [name, hash] of Object.entries(attached)) {
    const to = path.resolve(catalog, name);
    if (!to.startsWith(catalog + path.sep) || !/^[0-9a-f]{64}$/.test(hash)) throw new Error(`Not a name for a file: ${name}`);
    const from = path.join(kept, hash);
    try {
      if (!fs.existsSync(from)) {
        const answer = await web.fetch(`${company}/company/attached/${hash}`, { signal: AbortSignal.timeout(60_000) });
        if (!answer.ok) throw new Error(`${answer.status}`);
        fs.writeFileSync(`${from}.part`, Buffer.from(await answer.arrayBuffer()));
        fs.renameSync(`${from}.part`, from);
      }
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(from, to);
    } catch (error) {
      console.error(name, error);
    }
  }
  const used = new Set(Object.values(attached));
  for (const file of fs.readdirSync(kept)) if (!used.has(file)) fs.rmSync(path.join(kept, file));
}

/** A path with no backslashes, which mean something else in JSON. Windows takes both. */
const plain = (name: string) => (process.platform === "win32" ? name.replaceAll("\\", "/") : name);

const runs = (child: ChildProcess) => child.pid !== undefined && child.exitCode === null && child.signalCode === null;

/** Waits until T3 Code answers, and says how to reach it. The first time can take a minute, while the system looks for viruses. */
async function opened(child: ChildProcess, port: number, token: string) {
  const address = `http://127.0.0.1:${port}/`;
  for (let tries = 0; !(await fetch(`${address}.well-known/t3/environment`).then((r) => r.ok, () => false)); tries++) {
    if (!runs(child) || tries > 480) throw new Error("T3 Code did not start");
    await new Promise((next) => setTimeout(next, 250));
  }
  const first = await exchange(address, token);
  await makeFolder(address, first);
  // Of the app's own, and before the page has the token: the page trades it again, and T3 Code then ends what it gave before.
  const access = await exchange(address, await invite(address, first, [...scopes, "access:write"]));
  const page = { id: "this-computer", label: "This computer", runningDistro: null, httpBaseUrl: address,
    wsBaseUrl: address.replace("http", "ws"), bootstrapToken: token };
  return { page, access };
}

/** Where the person's programs are. An app opened from the Finder does not know what their terminal knows. */
function programs() {
  if (process.platform !== "darwin") return process.env.PATH;
  try {
    const said = execFileSync(process.env.SHELL || "/bin/zsh", ["-ilc", 'printf "<<%s>>" "$PATH"'], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
    return /<<(.*)>>/s.exec(said)![1];
  } catch {
    return process.env.PATH;
  }
}

/** What T3 Code gives for a token of the kind that starts it, or for a code that lets someone in. */
async function exchange(address: string, token: string): Promise<string> {
  const kind = "urn:ietf:params:oauth";
  const access = await fetch(`${address}oauth/token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: `${kind}:grant-type:token-exchange`, subject_token: token,
      subject_token_type: "urn:t3:params:oauth:token-type:environment-bootstrap", requested_token_type: `${kind}:token-type:access_token` }),
  }).then((r) => r.json());
  return access.access_token;
}

const change = (address: string, access: string, what: string, body: unknown) =>
  fetch(`${address}api/${what}`, { method: "POST", headers: { authorization: `Bearer ${access}`, "content-type": "application/json" }, body: JSON.stringify(body) });

/** T3 Code's chats belong to a folder. Here there is one, and nobody has to know. */
const makeFolder = (address: string, access: string) =>
  change(address, access, "projects/mutate", { type: "project.create", commandId: crypto.randomUUID(), projectId: "work", title: "Maloka", workspaceRoot: work }); // refused if it is there already

/** Puts settings with names like "a.b" in T3 Code's file, and leaves the others as they are. */
function keep(file: string, settings: Setup["settings"], defaults: Record<string, boolean>) {
  const read = (from: string) => (fs.existsSync(from) ? JSON.parse(fs.readFileSync(from, "utf8")) : {});
  const all = read(file), before = `${file}.said`, { own = {}, ...said } = read(before);
  // What the person chose, kept apart: the company may change its mind, or lock it for a while. T3 Code leaves out of its file what is off.
  for (const [name, value] of Object.entries({ ...settings, ...defaults }))
    if (typeof value === "boolean" && (name in said ? (all[name] ?? false) !== said[name] : name in all)) own[name] = all[name] ?? false;
  for (const [name, value] of Object.entries(settings)) {
    // Told already, or never by us: what the person chose stays. Up to 0.6.0 the app did not note what it told, which was one of the other two.
    if (name === "defaultRuntimeMode" && (name in said ? said[name] === value : ["auto-accept-edits", "full-access"].includes(all[name]))) continue;
    const steps = name.split(".");
    const last = steps.pop()!;
    steps.reduce((at, step) => (at[step] ??= {}), all)[last] = value;
  }
  const chosen = Object.fromEntries(Object.entries(defaults).map(([name, value]) => [name, own[name] ?? value]));
  Object.assign(all, chosen);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(all, null, 2));
  fs.writeFileSync(before, JSON.stringify({ ...settings, ...chosen, own }));
}

const freePort = () =>
  new Promise<number>((good) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => good(port));
    });
  });

/** Something that only the company's page may ask for. */
const answer = <A extends unknown[]>(name: string, does: (...asked: A) => unknown) =>
  ipcMain.handle(name, ({ senderFrame, sender }, ...asked) => {
    if (!senderFrame || senderFrame !== sender.mainFrame || new URL(senderFrame.url).origin !== company) throw new Error("Not allowed");
    return does(...(asked as A));
  });
answer("start", async (setup: Setup) => {
  const { child, ready: getting } = await inTurn(() => start(setup));
  const { page } = await getting;
  // The person may have allowed it while T3 Code was starting, after the page asked for this.
  reach(wanted || setup.remote === true).catch((error) => runs(child) && console.error("Not reachable from other computers:", error.message));
  return page;
});

// ---- This computer's own key, with which it stays signed in ----

/** Kept by the system for this person. Without a safe place it lasts until the app closes, and then the person signs in again. */
let key: { company: string; text: string } | undefined;
// On a Mac without a real signature, each new version would ask for the password of the keychain.
const safe = async () => JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "package.json"), "utf8")).keepsKeys !== false
  && (await safeStorage.isAsyncEncryptionAvailable()) && (process.platform !== "linux" || safeStorage.getSelectedStorageBackend() !== "basic_text");

async function readKey() {
  const from = company!;
  const file = own("key");
  if (key?.company !== from && fs.existsSync(file) && (await safe())) {
    const text = await safeStorage.decryptStringAsync(fs.readFileSync(file)).then(({ result }) => result, () => ""); // or of another person here
    if (text && company === from) key = { company: from, text };
  }
  return key?.company === from ? key.text : undefined;
}

async function keepKey(text: string) {
  const file = own("key");
  key = text ? { company: company!, text } : undefined;
  fs.rmSync(file, { force: true });
  if (!text || !(await safe())) return;
  const locked = await safeStorage.encryptStringAsync(text);
  if (key?.text !== text) return;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, locked, { mode: 0o600 });
}

/** Gives the window a session, if this computer has a key that works. */
async function renew() {
  const to = company;
  const text = await readKey();
  if (!text || company !== to) return; // a key is only for its own company
  const { status } = await session.defaultSession.fetch(`${to}/desktop/renew`, { method: "POST", credentials: "include", redirect: "error",
    headers: { authorization: `Bearer ${text}` }, signal: AbortSignal.timeout(20_000) });
  if (status === 401 && key?.text === text) await keepKey("");
}

answer("renew", renew);
answer("keep", keepKey);
answer("name", async () => {
  if (process.platform === "darwin") {
    const said = await promisify(execFile)("/usr/sbin/scutil", ["--get", "ComputerName"]).catch(() => undefined);
    if (said?.stdout.trim()) return said.stdout.trim();
  }
  return os.hostname().replace(/\.local$/, "");
});

// ---- Used from the person's other computers, if they allowed it here ----

let line: (Line & { to: typeof server }) | undefined;
let tray: Tray | undefined;
let wanted = false;

/** Starts or ends the line. While it is on, the app stays without its window. */
async function reach(on: boolean) {
  wanted = on;
  const mine = server;
  const to = company;
  if (on && line && line.to === mine) return;
  line?.end();
  line = undefined;
  const text = await readKey();
  if (on && text && mine) {
    const { page: { httpBaseUrl: address }, access } = await mine.ready;
    const { environmentId } = await fetch(`${address}.well-known/t3/environment`).then((r) => r.json());
    const { call } = await import("./line.ts");
    if (!wanted || mine !== server || company !== to || line) return;
    const refused = (signedOut: boolean) => {
      line = undefined;
      wanted = false;
      showTray();
      if (!signedOut) return;
      void keepKey("").then(() => { if (!window.isDestroyed()) void openCompany(); });
    };
    const code = () => invite(address, access, scopes);
    line = { to: mine, ...call({ company: to!, key: text, environment: environmentId, port: Number(new URL(address).port), code, refused }) };
  }
  showTray();
}
answer("remote", (on: boolean) => reach(on));

/** What another computer's page needs. Not to let others in, nor to change T3 Code itself. */
const scopes = ["orchestration:read", "orchestration:operate", "settings:write", "providers:manage", "preview:operate", "diagnostics:read",
  "terminal:read", "terminal:operate", "source-control:write", "filesystem:read", "filesystem:write", "access:read"];

/** A code of T3 Code that lets someone in once. */
async function invite(address: string, access: string, scopes: string[]) {
  const { credential } = await change(address, access, "auth/pairing-token", { label: app.name, scopes }).then((r) => r.json());
  if (!credential) throw new Error("T3 Code gave no code");
  return credential as string;
}

function show() {
  void app.dock?.show();
  if (window.isDestroyed()) return void openWindow();
  if (window.isMinimized()) window.restore();
  window.focus();
}

/** The sign that the app is on while it has no window, and the way to stop it. */
function showTray() {
  if (!line) {
    tray?.destroy();
    tray = undefined;
    if (window.isDestroyed()) app.quit(); // nothing keeps it on any more
    return;
  }
  if (tray) return;
  const mac = process.platform === "darwin";
  const icon = nativeImage.createFromPath(path.join(import.meta.dirname, mac ? "icons/trayTemplate.png" : "icons/icon.png"));
  tray = new Tray(mac ? icon : icon.resize({ width: 32, height: 32 }));
  tray.setToolTip(app.name);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Used from your other computers", enabled: false }, { type: "separator" },
    { label: `Open ${app.name}`, click: show }, { label: `Quit ${app.name}`, click: () => app.quit() }]));
  if (!mac) tray.on("click", show);
}

type Device = { alias: string; hostname: string; username: string | null; port: number | null };
/** What ssh.ts makes. */
type Ssh = {
  hosts(): Promise<(Device & { source: string })[]>;
  resolve(alias: string): Promise<Device>;
  ensure(device: Device, options?: object): Promise<unknown>;
  disconnect(device: Device): Promise<void>;
  close(): Promise<void>;
  check(): Promise<void>;
};
let ssh: Promise<Ssh> | undefined;

/** The person's other devices. Loaded only when someone has one or looks for one. */
const devices = () =>
  (ssh ??= (async () => {
    process.env.PATH = programs(); // ssh's own settings may name a program of the person's
    const code = path.join(import.meta.dirname, ".run/ssh.cjs");
    const { connect }: { connect(options: object): Ssh } = await import(pathToFileURL(code).href);
    const file = path.join(app.getPath("userData"), "launcher-id");
    if (!fs.existsSync(file)) fs.writeFileSync(file, randomBytes(16).toString("hex"));
    const version = /^\/\/ T3 Code ([^,]+),/.exec(fs.readFileSync(code, "utf8"))![1];
    return connect({ version, launcher: fs.readFileSync(file, "utf8"), t3, password: askPassword });
  })());

answer("ssh-hosts", async () => {
  const [known, tailnet] = await Promise.all([(await devices()).hosts(), tailscale()]);
  const written = known.filter(({ source }) => source === "ssh-config");
  const names = new Set(written.flatMap((one) => [one.alias, one.hostname]));
  const on = tailnet.filter((one) => !one.names.some((name) => names.has(name)));
  // By name and not by address, and those that are on before what ssh once visited.
  const seen = new Set(tailnet.flatMap((one) => one.names));
  return [...written, ...on.map((one) => one.device), ...known.filter((one) => one.source !== "ssh-config" && !seen.has(one.alias))];
});
answer("ssh-resolve", async (alias: string) => (await devices()).resolve(alias));
answer("ssh-ensure", async (device: Device, options?: object) => (await devices()).ensure(device, options));
answer("ssh-disconnect", async (device: Device) => (await devices()).disconnect(device));

let leaving: Promise<unknown> | undefined;
/** Closes them all. Whoever looks for one afterwards starts anew. */
function leaveDevices() {
  for (const answered of asked.values()) answered(null);
  if (ssh) leaving = Promise.all([leaving, ssh.then((it) => it.close()).catch(() => {})]);
  ssh = undefined;
}

/** The computers of the person's Tailscale network that are on now. Nothing if they do not use it. */
async function tailscale() {
  const inside = "/Applications/Tailscale.app/Contents/MacOS/Tailscale";
  for (const program of ["tailscale", ...(process.platform === "darwin" ? [inside] : [])]) {
    try {
      const { stdout } = await promisify(execFile)(program, ["status", "--json"], { timeout: 3000, maxBuffer: 1e8, windowsHide: true, env: { ...process.env, TAILSCALE_BE_CLI: "1" } });
      const peers: { DNSName: string; TailscaleIPs?: string[]; OS: string; Online: boolean }[] = Object.values(JSON.parse(stdout).Peer ?? {});
      return peers.filter(({ Online, OS, DNSName }) => Online && DNSName && /^(linux|macOS|windows)$/.test(OS)).map(({ DNSName, TailscaleIPs = [] }) => {
        const name = DNSName.replace(/\.$/, "");
        return { names: [name, name.split(".")[0]!, ...TailscaleIPs], device: { alias: name, hostname: name, username: null, port: null, source: "tailscale" } };
      });
    } catch {}
  }
  return [];
}

/** What waits for a password, by its name. */
const asked = new Map<string, (password: string | null) => void>();
/** Asks in the window, as T3 Code does, and takes no answer for a no. */
function askPassword({ destination, username, prompt }: { destination: string; username: string | null; prompt: string }) {
  const requestId = crypto.randomUUID();
  const most = 3 * 60_000;
  return new Promise<string | null>((good) => {
    asked.set(requestId, good);
    setTimeout(good, most, null);
    if (window.isDestroyed()) return good(null);
    window.webContents.send("ssh-password", { requestId, destination, username, prompt, expiresAt: new Date(Date.now() + most).toISOString() });
  }).finally(() => {
    asked.delete(requestId);
    if (!window.isDestroyed()) window.webContents.send("ssh-password-settled", requestId);
  });
}
answer("ssh-answer", (requestId: string, password: string | null) => {
  if (!asked.has(requestId)) throw new Error("This question is no longer pending.");
  asked.get(requestId)!(password);
});

const addressPage = path.join(import.meta.dirname, "address.html");
ipcMain.handle("open", async ({ senderFrame }, address: string) => {
  if (senderFrame?.url.split("?")[0] !== pathToFileURL(addressPage).href) throw new Error("Not allowed");
  if (!fixed) {
    const found = await companyAt(address);
    if (!found) return "There is no Maloka at this address.";
    company = found;
    fs.writeFileSync(chosen, JSON.stringify({ url: company }));
  }
  void openCompany();
});

/** The origin of a Maloka, from what a person writes. Without https only on this computer. */
async function companyAt(address: string) {
  try {
    const { origin, protocol, hostname } = new URL(/^https?:\/\//i.test(address.trim()) ? address.trim() : `https://${address.trim()}`);
    if (protocol !== "https:" && !/^(localhost|127\.0\.0\.1|.+\.localhost)$/.test(hostname)) return;
    // The window's own way out, which also knows the system's proxy.
    const page = await web.fetch(`${origin}/desktop`, { redirect: "error", signal: AbortSignal.timeout(15_000) });
    return page.ok && (await page.text()).includes("/desktop/session") ? origin : undefined;
  } catch {}
}

const browse = (link: string) => /^https?:/.test(link) && void shell.openExternal(link);
let window: BrowserWindow;

const openCompany = () => window.loadURL(`${company}/desktop`).catch(() => {}); // said by did-fail-load
const askAddress = (say = "") => window.loadFile(addressPage, { query: { url: company ?? "", say, ...(fixed && { fixed: "yes" }) } });

function changeCompany() {
  void reach(false);
  void inTurn(stop);
  leaveDevices();
  void askAddress();
}

function menu() {
  const change: MenuItemConstructorOptions[] = fixed ? [] : [{ label: "Change company…", click: changeCompany }, { type: "separator" }];
  const look: MenuItemConstructorOptions[] = updates ? [{ label: "Check for updates…", click: () => void lookNow() }] : [];
  const first: MenuItemConstructorOptions = process.platform === "darwin"
    ? { role: "appMenu", submenu: [{ role: "about" }, ...look, { type: "separator" }, ...change, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { role: "quit" }] }
    : { label: "Maloka", submenu: [...look, ...change, { role: "quit" }] };
  return Menu.buildFromTemplate([first, { role: "editMenu" }, { role: "viewMenu" }, { role: "windowMenu" }]);
}

// ---- New versions ----

/** Only an app that was made with a place to get them from has the file. */
const updates = fs.existsSync(path.join(process.resourcesPath, "app-update.yml"));
let updater: AppUpdater | undefined;
/** The version that waits for the app to close. */
let newer: string | undefined;
let restarting = false;
const { promise: downloaded, resolve: isDownloaded } = Promise.withResolvers<void>();

/** Gets them by itself. They install when the app closes, or when the person restarts it. */
async function keepUpdated() {
  if (!updates) return;
  ({ default: { autoUpdater: updater } } = await import("electron-updater"));
  updater.on("error", (error) => console.error("No update:", error.message));
  let version = "";
  updater.on("update-downloaded", (one) => {
    version = one.version;
    if (process.platform !== "darwin") ready();
  });
  // On a Mac the system's own part still has to take it.
  squirrel.on("update-downloaded", ready);
  function ready() {
    newer = version;
    isDownloaded();
  }
  const look = () => updater!.checkForUpdates().catch(() => {});
  look();
  setInterval(look, 4 * 60 * 60 * 1000);
}

/** What the menu does: it always says something. */
async function lookNow() {
  const say = (message: string, detail = "", buttons = ["OK"]) => dialog.showMessageBox({ message, detail, buttons, defaultId: 0, cancelId: buttons.length - 1 });
  if (!newer) {
    const found = await updater?.checkForUpdates().catch(() => {});
    if (!found) return void say("Could not check for updates", "Check your connection.");
    if (!found.isUpdateAvailable) return void say("You have the latest version", `${app.name} ${app.getVersion()}`);
    if (!newer) return void say(`Downloading ${app.name} ${found.updateInfo.version}`, "You can keep working.");
  }
  const { response } = await say(`${app.name} ${newer} is ready`, "Work in progress on this computer will stop.", ["Restart to update", "Later"]);
  if (response === 0) await restart();
}

/** Closes what is open, puts the new version in its place and opens it. */
async function restart() {
  if (!newer || restarting) return;
  restarting = true;
  if (!(await closed())) {
    restarting = false;
    return dialog.showErrorBox("Could not update", "A file is not saved yet.");
  }
  updater!.once("error", (error) => {
    restarting = false;
    dialog.showErrorBox("Could not update", error.message);
    if (!app.requestSingleInstanceLock()) return app.exit();
    openWindow(); // which starts T3 Code again
  });
  leaveDevices();
  await Promise.race([Promise.all([leaving, inTurn(stop)]), new Promise((done) => setTimeout(done, 15_000))]);
  leaving = undefined;
  if (process.env.APPIMAGE) app.releaseSingleInstanceLock(); // there the new one opens before this one has gone
  updater!.quitAndInstall(); // on Windows with its progress in sight, as it can take a minute
}

/** Closes the window while T3 Code is still there, as the page may have something to save. Not if that takes longer. */
function closed() {
  if (window.isDestroyed()) return true;
  return new Promise<boolean>((good) => {
    window.once("closed", () => good(true));
    window.webContents.once("will-prevent-unload", () => good(false));
    window.close();
  });
}
answer("downloaded", () => downloaded);
answer("restart", restart);

if (!app.requestSingleInstanceLock()) app.exit();
app.on("second-instance", () => window && show());
app.on("activate", () => window && show());
// Without its window it still has to put a new version in its place.
app.on("window-all-closed", () => restarting || (line ? app.dock?.hide() : app.quit()));
app.whenReady().then(() => {
  Menu.setApplicationMenu(menu());
  openWindow();
  const stay = () => company && void renew().catch(() => {});
  setInterval(stay, 4 * 60 * 60 * 1000);
  powerMonitor.on("resume", () => (stay(), line?.again(), void ssh?.then((it) => it.check()).catch(() => {})));
  void keepUpdated();
});

function openWindow() {
  window = new BrowserWindow({ width: 1200, height: 800, title: app.name, autoHideMenuBar: true,
    ...(process.platform === "linux" && { icon: path.join(import.meta.dirname, "icons/icon.png") }),
    webPreferences: { preload: path.join(import.meta.dirname, "preload.cjs"), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  window.webContents.setWindowOpenHandler(({ url: link, frameName }) => {
    if (link === "about:blank" && allowed.delete(frameName)) return { action: "allow", overrideBrowserWindowOptions: { width: 1080, height: 800, autoHideMenuBar: true } };
    browse(link);
    return { action: "deny" };
  });
  watchPopouts(window);
  window.webContents.on("will-navigate", (event, link) => {
    if (new URL(link).origin === company) return;
    event.preventDefault();
    browse(link);
  });
  // The company's sign-in page does not open here: when the session ends, ours does.
  window.webContents.on("will-redirect", (event, link) => {
    if (!event.isMainFrame || new URL(link).origin === company) return;
    event.preventDefault();
    void openCompany();
  });
  window.webContents.on("did-fail-load", (_event, code, _why, _link, isMainFrame) => {
    const stopped = -3; // by another page that opens instead
    if (isMainFrame && code !== stopped) void askAddress("Could not reach it. Check your connection.");
  });
  void (company ? openCompany() : askAddress());
}

/** Chats in a window of their own, by the name that the page gives it. The page draws them, so they go when it does. */
const popouts = new Map<string, BrowserWindow>();
/** Each name opens one window. */
const allowed = new Set<string>();
answer("popout-allow", (name: string) => void allowed.add(name));
answer("popout-show", (name: string) => popouts.get(name)?.show());
answer("window-show", show);

function watchPopouts(main: BrowserWindow) {
  const close = () => popouts.forEach((one) => one.destroy());
  main.on("closed", close);
  main.webContents.on("did-navigate", close);
  main.webContents.on("did-create-window", (popout, { frameName }) => {
    popouts.set(frameName, popout);
    main.webContents.setBackgroundThrottling(false); // or they stand still while the main window is covered
    popout.on("closed", () => {
      popouts.delete(frameName);
      if (popouts.size === 0 && !main.isDestroyed()) main.webContents.setBackgroundThrottling(true);
    });
    popout.webContents.setWindowOpenHandler(({ url: link }) => (browse(link), { action: "deny" }));
    popout.webContents.on("will-navigate", (event, link) => {
      event.preventDefault();
      browse(link);
    });
  });
}
app.on("will-quit", (event) => {
  line?.end();
  server?.child.kill();
  leaveDevices();
  if (!leaving) return;
  // What the app started on other devices goes off too, if they answer soon.
  event.preventDefault();
  const left = leaving;
  leaving = undefined;
  void Promise.race([left, new Promise((next) => setTimeout(next, 15_000))]).then(() => app.quit());
});
