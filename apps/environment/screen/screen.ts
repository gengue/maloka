// The one screen of an environment. Chats use it in turns, and a person can watch it and take control.
//
// Assistants come through a unix socket (mcp.py) and people through Maloka, which brings the token written at the start.
// The display itself only listens on a unix socket. Whoever runs commands in the environment could still reach it: the
// turn and the control are there so that nobody gets in another's way, and are not a barrier.
import { execFile, spawn, type ChildProcess } from "node:child_process";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, globSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { connect, createServer as createSocket, type Socket } from "node:net";
import { basename } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { RawData, WebSocket } from "ws";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const DIR = process.env.SCREEN_DIR ?? "/tmp/screen";
const TOKEN = process.env.SCREEN_TOKEN_FILE ?? "/handoff/screen";
const PORT = Number(process.env.SCREEN_PORT ?? 6080);
const TURN = Number(process.env.SCREEN_TURN_MS ?? 60_000); // a chat that does nothing for this long loses its turn
const WORK = process.env.SCREEN_WORK ?? "/home/node/work";
const NUMBER = process.env.SCREEN_NUMBER ?? "101";
const ENV = { ...process.env, DISPLAY: `:${NUMBER}`, LANG: "C.UTF-8", NO_AT_BRIDGE: "1", XDG_CURRENT_DESKTOP: "GTK" };

// ---- The display ----

let display: Promise<void> | undefined; // a promise while it is on

function turnOn() {
  display ??= start().catch((error) => {
    display = undefined;
    throw error;
  });
  return display;
}

async function start() {
  const lock = `/tmp/.X${NUMBER}-lock`;
  if (existsSync(lock)) {
    // Left by a service that ended before its display did.
    // After the container starts again, another program may have its number.
    try {
      const old = Number(readFileSync(lock, "utf8"));
      if (readFileSync(`/proc/${old}/comm`, "utf8").trim() === "Xvnc") {
        process.kill(old);
        await sleep(500);
      }
    } catch {}
  }
  for (const left of [lock, `/tmp/.X11-unix/X${NUMBER}`, `${DIR}/vnc`]) rmSync(left, { force: true });
  const quiet = { env: ENV, stdio: "ignore", cwd: WORK } as const;
  const x = spawn("Xvnc", [`:${NUMBER}`, "-geometry", "1280x800", "-depth", "24", "-nolisten", "tcp", "-rfbport", "-1", "-rfbunixpath", `${DIR}/vnc`,
    "-rfbunixmode", "0600", "-SecurityTypes", "None", "-AlwaysShared", "-AcceptCutText=0", "-SendCutText=0", "-AcceptSetDesktopSize=0"], quiet);
  const beside: ChildProcess[] = [];
  x.on("error", () => {});
  x.on("exit", () => {
    display = undefined;
    for (const one of beside) one.kill();
    for (const viewer of viewers) viewer.socket.close();
  });
  process.on("exit", () => x.kill());
  for (let tries = 0; ; tries++) {
    if (x.exitCode !== null || tries > 500) throw new Error("The screen did not turn on.");
    try {
      await run("xdpyinfo", []);
      break;
    } catch {
      await sleep(20);
    }
  }
  await run("setxkbmap", ["us", "altgr-intl"]); // or most accents that a person types get lost
  await run("xsetroot", ["-solid", "#2e3440"]);
  for (const [command, ...args] of [["openbox", "--config-file", `${HERE}openbox.xml`], ["tint2", "-c", `${HERE}tint2rc`]] as const) {
    const one = spawn(command, args, quiet);
    one.on("error", () => {});
    beside.push(one);
  }
  // The bar with the programs, so that the first look already has it.
  for (let tries = 0; tries < 20 && !(await run("xdotool", ["search", "--onlyvisible", "--class", "tint2"]).catch(() => "")).length; tries++) await sleep(100);
}

type How = { signal?: AbortSignal; timeout?: number };

function run(command: string, args: string[], { signal, timeout = 30_000 }: How = {}) {
  return new Promise<Buffer>((resolve, reject) =>
    execFile(command, args, { env: ENV, encoding: "buffer", maxBuffer: 64 << 20, signal, timeout }, (error, out, wrong) => {
      if (error) reject(new Error(wrong.toString().trim().slice(0, 300) || `${command} failed`));
      else if (wrong.includes("No such key name")) reject(new Error(wrong.toString().trim().slice(0, 300)));
      else resolve(out);
    }));
}

// ---- What an assistant can do ----

/** Programs with a menu entry: its file, the name people know, and the command. */
export function programs() {
  return globSync("/usr/share/applications/*.desktop").sort().flatMap((file) => {
    const text = readFileSync(file, "utf8").split(/^\[Desktop Action/m)[0]!;
    const get = (key: string) => text.match(new RegExp(`^${key}=(.*)$`, "m"))?.[1]!.trim();
    if (get("NoDisplay") === "true" || get("Terminal") === "true" || get("Type") !== "Application" || /Settings|WindowManager/.test(get("Categories") ?? "")) return [];
    if (["libreoffice-startcenter.desktop", "tint2.desktop", "tint2conf.desktop", "pcmanfm-desktop-pref.desktop"].includes(basename(file))) return [];
    const [command, ...args] = (get("Exec") ?? "").split(/\s+/).filter((word) => !word.startsWith("%"));
    const name = get("Name");
    return name && command ? [{ file, name, command, args }] : [];
  });
}

const button: Record<string, string> = { left: "1", middle: "2", right: "3" };
const point = { x: { type: "integer" }, y: { type: "integer" } };

type Said = { text: string } | { image: string };
type Tool = {
  about: string | (() => string);
  takes?: Record<string, { type: string; enum?: string[] }>;
  needs?: string[];
  looks?: boolean; // it only looks, so it may while a person has control
  blind?: boolean; // it does not need to have seen the screen
  /** The arguments come from a model and are not checked: what is no number becomes 0, and the rest fails. */
  do?: (args: any, how: { signal: AbortSignal }) => Promise<Said | Buffer | void>;
};

const TOOLS: Record<string, Tool> = {
  screenshot: {
    about: "See the screen, 1280x800. The other tools use its pixel coordinates.",
    looks: true,
    do: async (_, how) => ({ image: (await run("maim", ["-u"], how)).toString("base64") }),
  },
  launch: {
    about: () => `Open a program on the screen: ${programs().map((p) => p.name).join(", ")}. "open" is a file or a web address to open with it.`,
    takes: { program: { type: "string" }, open: { type: "string" } },
    needs: ["program"],
    blind: true,
    do: async ({ program, open }, { signal }) => {
      const wanted = program.toLowerCase();
      const all = programs();
      const known = all.find((p) => p.name.toLowerCase() === wanted) ?? all.find((p) => p.name.toLowerCase().includes(wanted) || p.command === program);
      if (!known) throw new Error(`There is no ${program}. There is: ${all.map((p) => p.name).join(", ")}.`);
      const before = await windows();
      const child = spawn(known.command, [...known.args, ...(open ? [open] : [])], { env: ENV, cwd: WORK, detached: true, stdio: "ignore" });
      child.on("error", () => {});
      child.unref();
      for (let tries = 0; tries < 60; tries++) {
        await sleep(250, undefined, { signal });
        if ((await windows()) !== before) {
          await sleep(700, undefined, { signal });
          break;
        }
      }
      return { text: `Open now: ${await windows()}` };
    },
  },
  windows: { about: "The titles of the open windows.", looks: true, do: async () => ({ text: await windows() }) },
  click: {
    about: "Click at a point. button: left, middle or right. count: 2 for a double click.",
    takes: { ...point, button: { type: "string", enum: Object.keys(button) }, count: { type: "integer" } },
    needs: ["x", "y"],
    do: ({ x, y, button: which = "left", count = 1 }) =>
      run("xdotool", ["mousemove", whole(x), whole(y), "click", "--repeat", whole(count, 1, 3), "--delay", "80", button[which] ?? "1"]),
  },
  drag: {
    about: "Press the left button at (x, y), move to (to_x, to_y) and let go.",
    takes: { ...point, to_x: { type: "integer" }, to_y: { type: "integer" } },
    needs: ["x", "y", "to_x", "to_y"],
    do: ({ x, y, to_x, to_y }) =>
      run("xdotool", ["mousemove", whole(x), whole(y), "mousedown", "1", "mousemove", whole(to_x), whole(to_y), "mouseup", "1"]),
  },
  scroll: {
    about: "Turn the wheel at a point. amount: steps down, or up if it is negative.",
    takes: { ...point, amount: { type: "integer" } },
    needs: ["x", "y", "amount"],
    do: ({ x, y, amount }) =>
      run("xdotool", ["mousemove", whole(x), whole(y), "click", "--repeat", whole(Math.abs(amount), 1, 50), "--delay", "15", amount < 0 ? "4" : "5"]),
  },
  type_text: { about: "Type text where the cursor is.", takes: { text: { type: "string" } }, needs: ["text"], do: ({ text }, how) => type(text, how) },
  key: {
    about: 'Press keys: "Return", "ctrl+s", or several in order, "ctrl+a BackSpace".',
    takes: { keys: { type: "string" } },
    needs: ["keys"],
    do: ({ keys }) => run("xdotool", ["key", "--delay", "30", "--", ...keys.split(/\s+/).filter(Boolean)]),
  },
  wait: { about: "Wait up to 25 seconds, or until the screen is free for you.", takes: { seconds: { type: "integer" } } },
  finish: { about: "Let other chats use the screen. Call it when you are done with it." },
};

const whole = (value: unknown, low = 0, high = 10_000) => String(Math.min(high, Math.max(low, Math.trunc(Number(value) || 0))));

async function windows() {
  // xdotool fails when there is none.
  const out = await run("xdotool", ["search", "--onlyvisible", "--name", ".+", "getwindowname", "%@"]).catch(() => "");
  const names = out.toString().split("\n").filter((name) => name && !["Openbox", "tint2"].includes(name));
  return [...new Set(names)].join("; ") || "nothing";
}

/** xdotool gives a letter that the keyboard lacks to a spare key while it types it, and programs often read the key too
 *  late. So the letters of the whole text get their keys first. */
async function type(text: string, { signal }: { signal: AbortSignal }) {
  // In short pieces: ending xdotool in the middle of a key would leave it down.
  const send = async (part: string) => {
    for (const piece of part.match(/.{1,25}/gsu) ?? []) {
      signal.throwIfAborted();
      await run("xdotool", ["type", "--delay", "12", "--", piece]);
    }
  };
  // eslint-disable-next-line no-control-regex
  if (/^[\x00-\x7f]*$/.test(text)) return send(text);
  const spare = [...(await run("xmodmap", ["-pke"])).toString().matchAll(/^keycode +(\d+) =\s*$/gm)].map(([, code]) => code!);
  const put = (names: string[]) => run("xmodmap", spare.slice(0, names.length).flatMap((code, i) => ["-e", `keycode ${code} = ${names[i]}`]));
  let last = { letters: new Set<string>(), text: "" };
  const parts = [last];
  for (const letter of text) {
    if (letter > "\x9f" && !last.letters.has(letter) && last.letters.size === spare.length) parts.push((last = { letters: new Set<string>(), text: "" }));
    if (letter > "\x9f") last.letters.add(letter);
    last.text += letter;
  }
  try {
    for (const part of parts) {
      if (part.letters.size) await put([...part.letters].map((letter) => `U${letter.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}`));
      await sleep(200, undefined, { signal });
      await send(part.text);
      await sleep(200, undefined, { signal });
    }
  } finally {
    await put(spare.map(() => "")).catch(() => {});
  }
}

// ---- Whose turn it is ----

const turn: { chat: string | null; until: number } = { chat: null, until: 0 };
let unseen = false; // the screen changed since the chat with the turn last saw it
let person: Viewer | null = null; // the viewer that has control
let acting: Promise<void> = Promise.resolve(); // one action at a time
let stopAction: AbortController | null = null; // ends the one in progress
let changed = Promise.withResolvers<void>(); // done at each change of what is above
let expires: NodeJS.Timeout | undefined;

function changes() {
  changed.resolve();
  changed = Promise.withResolvers<void>();
  for (const viewer of viewers) viewer.tell();
}

const holder = () => (Date.now() < turn.until ? turn.chat : null);
const others = (chat: string) => ![null, chat].includes(holder());
const freeFor = (chat: string) => !person && !others(chat);

function keepTurn(chat: string | null) {
  const before = holder();
  Object.assign(turn, { chat, until: chat ? Date.now() + TURN : 0 });
  clearTimeout(expires);
  if (chat) expires = setTimeout(changes, TURN + 10).unref();
  if (before !== chat) changes();
}

class Refused extends Error {}

function check(chat: string, tool: Tool) {
  if (person && !tool.looks) throw new Refused("A person has control of the screen now. Nothing was done. Call wait until it is free, then take a screenshot and go on with your task.");
  if (others(chat)) throw new Refused("Another chat is using the screen. Nothing was done. Call wait until it is free, then try again.");
}

async function call(chat: string, name: string, args: Record<string, unknown>, signal: AbortSignal): Promise<Said> {
  if (name === "finish") {
    if (turn.chat === chat) keepTurn(null);
    return { text: "ok" };
  }
  if (name === "wait") return wait(chat, args, signal);
  const tool = Object.hasOwn(TOOLS, name) ? TOOLS[name] : undefined;
  if (!tool?.do) throw new Error(`There is no ${name}.`);
  for (const needed of tool.needs ?? []) if (args[needed] === undefined) throw new Error(`"${needed}" is missing.`);
  check(chat, tool);
  const mine = Promise.withResolvers<void>();
  const before = acting;
  acting = mine.promise;
  const stop = new AbortController();
  try {
    await before;
    signal.throwIfAborted();
    check(chat, tool);
    if (turn.chat !== chat) unseen = true; // also after a chat that finished
    if (unseen && !tool.looks && !tool.blind) {
      keepTurn(chat);
      throw new Refused("The screen changed since you last saw it. Nothing was done. Take a screenshot first.");
    }
    keepTurn(chat);
    stopAction = tool.looks ? null : stop;
    await turnOn();
    const got = await tool.do(args, { signal: AbortSignal.any([signal, stop.signal]) });
    if (name === "screenshot" && !person) unseen = false;
    return !got || Buffer.isBuffer(got) ? { text: "ok" } : got;
  } catch (error) {
    if (stop.signal.aborted) throw new Refused("A person took control of the screen before this was finished. Call wait until it is free, then take a screenshot and go on with your task.");
    throw error;
  } finally {
    if (stopAction === stop) stopAction = null;
    if (turn.chat === chat && !signal.aborted) keepTurn(chat);
    mine.resolve();
  }
}

async function wait(chat: string, { seconds = 25 }: { seconds?: unknown }, signal: AbortSignal) {
  const end = Date.now() + Math.min(Math.max(Number(seconds) || 0, 0), 25) * 1000;
  const mine = holder() === chat && !person;
  while (!signal.aborted && Date.now() < end && (mine || !freeFor(chat))) {
    // A turn that ends by itself is also announced.
    await Promise.race([changed.promise, sleep(Math.min(end - Date.now(), 1000), undefined, { signal }).catch(() => {})]);
  }
  if (!freeFor(chat)) return { text: "It is still not free. Wait again." };
  return { text: mine ? "ok" : "The screen is free for you. Take a screenshot before you go on." };
}

function serveTools() {
  rmSync(`${DIR}/tools`, { force: true });
  createSocket((socket) => {
    const gone = new AbortController();
    socket.on("close", () => gone.abort());
    socket.on("error", () => {});
    createInterface({ input: socket }).on("line", async (line) => {
      let answer;
      try {
        const ask = JSON.parse(line);
        answer = ask.list
          ? { tools: Object.entries(TOOLS).map(([name, { about, takes = {}, needs = [] }]) => ({ name, description: typeof about === "string" ? about : about(), inputSchema: { type: "object", properties: takes, required: needs } })) }
          : await call(String(ask.chat), String(ask.tool), ask.arguments ?? {}, gone.signal);
      } catch (error) {
        answer = { error: (error as Error).message };
      }
      if (!socket.destroyed) socket.end(JSON.stringify(answer) + "\n");
    }).on("error", () => {});
  }).listen(`${DIR}/tools`);
}

// ---- People who look at it ----

type Viewer = { socket: WebSocket; display: Socket; filter: Filter; tell: () => void };
const viewers = new Set<Viewer>();

/** Lets a viewer's messages through to the display. Those of the mouse and the keyboard only while they have control, and
 *  those of the clipboard never. What it does not know ends the connection. */
export class Filter {
  #rest = Buffer.alloc(0);
  #greeting = [12, 1, 1]; // version, no password, "shared"
  #keys = new Map<string, Buffer>();
  #pointer: Buffer | null = null;
  #mayAct: () => boolean;
  constructor(mayAct: () => boolean) {
    this.#mayAct = mayAct;
  }

  pass(data: Uint8Array) {
    this.#rest = Buffer.concat([this.#rest, data]);
    const out: Buffer[] = [];
    for (;;) {
      const size = this.#greeting[0] ?? this.#size();
      if (size === undefined || this.#rest.length < size) break;
      const message = this.#rest.subarray(0, size);
      this.#rest = this.#rest.subarray(size);
      if (this.#greeting.length) {
        this.#greeting.shift();
        out.push(message);
      } else if (this.#allows(message)) out.push(message);
    }
    return Buffer.concat(out);
  }

  #size() {
    const m = this.#rest;
    if (m.length < 1) return undefined;
    switch (m[0]) {
      case 0: return 20; // pixel format
      case 2: return m.length < 4 ? undefined : 4 + 4 * m.readUInt16BE(2); // encodings
      case 3: return 10; // asks for the picture
      case 4: return 8; // key
      case 5: return 6; // mouse
      case 6: { // clipboard. The longer form counts its size below zero
        if (m.length < 8) return undefined;
        const size = Math.abs(m.readInt32BE(4));
        if (size > 1 << 20) throw new Error("too long");
        return 8 + size;
      }
      case 150: return 10; // continuous updates
      case 248: return m.length < 9 ? undefined : 9 + m[8]!; // fence
      case 251: return m.length < 8 ? undefined : 8 + 16 * m[6]!; // screen size
      case 255: return 12; // key, with its place on the keyboard
      default: throw new Error(`unknown message ${m[0]}`);
    }
  }

  #allows(m: Buffer) {
    if (m[0] === 6 || m[0] === 251) return false;
    if (![4, 5, 255].includes(m[0]!)) return true;
    if (!this.#mayAct()) return false;
    if (m[0] === 5) this.#pointer = Buffer.from(m);
    else {
      const id = m.subarray(4).toString("hex");
      if (m[0] === 4 ? m[1] : m.readUInt16BE(2)) this.#keys.set(id, Buffer.from(m));
      else this.#keys.delete(id);
    }
    return true;
  }

  /** What lets go of the keys and buttons that were still down. */
  letGo() {
    const out = [...this.#keys.values()].map((m) => {
      if (m[0] === 4) m[1] = 0;
      else m.writeUInt16BE(0, 2);
      return m;
    });
    if (this.#pointer?.[1]) {
      this.#pointer[1] = 0;
      out.push(this.#pointer);
    }
    this.#keys.clear();
    this.#pointer = null;
    return Buffer.concat(out);
  }
}

function takeControl(viewer: Viewer) {
  if (person === viewer) return;
  // The last one to ask has it: it is the same person in another window.
  if (person) release(person);
  person = viewer;
  stopAction?.abort();
  changes();
}

function release(viewer: Viewer) {
  if (person !== viewer) return;
  viewer.display.write(viewer.filter.letGo());
  person = null;
  unseen = true;
  if (holder()) keepTurn(turn.chat); // whoever was interrupted goes on first
  changes();
}

function watch(socket: WebSocket) {
  let told = "";
  const tell = () => {
    const state = JSON.stringify({ control: person === viewer ? "me" : person ? "other" : null, chat: holder() });
    if (state !== told && socket.readyState === 1) socket.send((told = state));
  };
  const viewer: Viewer = { socket, tell, display: connect(`${DIR}/vnc`), filter: new Filter(() => person === viewer) };
  viewers.add(viewer);
  let here = true;
  const alive = setInterval(() => {
    if (!here) return socket.terminate();
    here = false;
    socket.ping();
  }, 15_000);
  const end = () => {
    clearInterval(alive);
    viewers.delete(viewer);
    release(viewer);
    viewer.display.destroy();
    socket.close();
  };
  socket.on("pong", () => (here = true));
  socket.on("close", end);
  socket.on("error", end);
  socket.on("message", (data: RawData, binary) => {
    try {
      if (binary) return void viewer.display.write(viewer.filter.pass(data as Buffer));
      if (JSON.parse(String(data)).control) takeControl(viewer);
      else release(viewer);
    } catch {
      end();
    }
  });
  viewer.display.on("data", (data) => {
    socket.send(data, () => socket.bufferedAmount < 1 << 20 && viewer.display.resume());
    if (socket.bufferedAmount > 4 << 20) viewer.display.pause();
  });
  viewer.display.on("close", end);
  viewer.display.on("error", end);
  viewer.tell();
}

async function serveViewers() {
  const { WebSocketServer } = await import("ws");
  const token = randomBytes(32).toString("hex");
  const allowed = Buffer.from(`Bearer ${token}`);
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 2 << 20, perMessageDeflate: false });
  const server = createServer((_, response) => response.writeHead(404).end());
  server.on("upgrade", async (request, socket, head) => {
    const refuse = (status: string) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    socket.on("error", () => {});
    const sent = Buffer.from(request.headers.authorization ?? "");
    if (sent.length !== allowed.length || !timingSafeEqual(sent, allowed)) return refuse("401 Unauthorized");
    if (request.url !== "/screen") return refuse("404 Not Found");
    try {
      await turnOn();
    } catch {
      return refuse("503 Service Unavailable");
    }
    sockets.handleUpgrade(request, socket, head, watch);
  });
  server.listen(PORT, "0.0.0.0", () => {
    writeFileSync(`${TOKEN}.tmp`, token, { mode: 0o600 });
    renameSync(`${TOKEN}.tmp`, TOKEN);
  });
}

if (process.argv[2] === "programs") for (const { file } of programs()) console.log(file);
else if (process.argv[1] === fileURLToPath(import.meta.url)) {
  mkdirSync(DIR, { recursive: true, mode: 0o700 });
  for (const signal of ["SIGTERM", "SIGINT"]) process.on(signal, () => process.exit(0));
  serveTools();
  await serveViewers();
}
