// Runs inside the image: docker run --rm -v "$PWD/apps/environment/screen/screen.test.ts:/opt/screen/screen.test.ts:ro" -e SCREEN_TURN_MS=3000 <image>-screen node --test /opt/screen/screen.test.ts
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import WebSocket from "ws";
import { Filter } from "./screen.ts";

const TOKEN = "/handoff/screen", WORK = "/home/node/work";
let service: ChildProcess;
const token = () => readFileSync(TOKEN, "utf8");

function begin(chat: string, tool: string, args = {}) {
  const socket = connect("/tmp/screen/tools");
  socket.write(JSON.stringify({ chat, tool, arguments: args }) + "\n");
  let text = "";
  const answer = new Promise<any>((ok) => socket.on("data", (d) => (text += d)).on("close", () => ok(text ? JSON.parse(text) : null)).on("error", () => ok(null)));
  return { answer, leave: () => socket.destroy() };
}
const ask = (...all: Parameters<typeof begin>) => begin(...all).answer;
const display = (command: string, ...args: string[]) => execFileSync(command, args, { env: { ...process.env, DISPLAY: ":101" }, encoding: "utf8" });

function look(authorization = `Bearer ${token()}`, path = "/screen") {
  const socket = new WebSocket(`ws://127.0.0.1:6080${path}`, { headers: { authorization } });
  const states: { control: "me" | "other" | null; chat: string | null }[] = [], picture: unknown[] = [];
  socket.on("message", (d, binary) => (binary ? picture.push(d) : states.push(JSON.parse(String(d)))));
  const open = new Promise((ok, no) => socket.on("open", ok).on("error", no));
  return { socket, open, states, picture, state: () => states.at(-1)!, control: (control: boolean) => socket.send(JSON.stringify({ control })) };
}
/** Goes through the greeting that a viewer's page does. */
async function see(...all: Parameters<typeof look>) {
  const viewer = look(...all);
  await viewer.open;
  for (const part of [Buffer.from("RFB 003.008\n"), Buffer.from([1]), Buffer.from([1])]) {
    await sleep(80);
    viewer.socket.send(part);
  }
  await sleep(200);
  return viewer;
}
const mouse = (x: number, y: number, buttons = 0) => { const m = Buffer.from([5, buttons, 0, 0, 0, 0]); m.writeUInt16BE(x, 2); m.writeUInt16BE(y, 4); return m; };
const key = (sym: number, down: number) => { const m = Buffer.from([4, down, 0, 0, 0, 0, 0, 0]); m.writeUInt32BE(sym, 4); return m; };
const pointer = () => display("xdotool", "getmouselocation").match(/x:(\d+) y:(\d+)/)!.slice(1).map(Number);

before(async () => {
  mkdirSync(WORK, { recursive: true });
  service = spawn("node", ["/opt/screen/screen.ts"], { stdio: "inherit" });
  for (let i = 0; !existsSync(TOKEN) && i < 100; i++) await sleep(100);
});
after(() => service.kill());

test("turning on ends nothing but an old display", async () => {
  const other = spawn("sleep", ["60"]);
  writeFileSync("/tmp/.X101-lock", String(other.pid).padStart(10) + "\n");
  assert.ok((await ask("a", "screenshot")).image);
  assert.equal(other.signalCode, null);
  other.kill();
  await ask("a", "finish");
});

test("only its token opens it, and no display port is open", async () => {
  assert.equal(statSync(TOKEN).mode & 0o777, 0o600);
  for (const wrong of ["", "Bearer x", `Bearer ${"0".repeat(64)}`]) await assert.rejects(look(wrong).open, /401/);
  await assert.rejects(look(undefined, "/other").open, /404/);
  await ask("a", "screenshot");
  const listening = readFileSync("/proc/net/tcp", "utf8").split("\n").slice(1).map((l) => l.trim().split(/\s+/)).filter((l) => l[3] === "0A").map((l) => parseInt(l[1]!.split(":")[1]!, 16));
  assert.deepEqual([...new Set(listening)].filter((port) => port !== 6080 && port < 32768), []);
  assert.equal(statSync("/tmp/screen/vnc").mode & 0o777, 0o600);
  await ask("a", "finish");
});

test("one chat at a time, until it finishes or does nothing for a while", async () => {
  assert.ok((await ask("a", "screenshot")).image);
  assert.match((await ask("b", "click", { x: 1, y: 1 })).error, /Another chat/);
  assert.match((await ask("b", "screenshot")).error, /Another chat/);
  const waiting = ask("b", "wait");
  await ask("a", "finish");
  assert.match((await waiting).text, /free for you/);
  assert.ok((await ask("b", "screenshot")).image);
  await sleep(3200);
  assert.ok((await ask("a", "screenshot")).image);
  await ask("a", "finish");
});

test("a chat that comes after another looks before it acts", async () => {
  await ask("a", "screenshot");
  await sleep(3200);
  assert.match((await ask("b", "click", { x: 1, y: 1 })).error, /Take a screenshot first/);
  await ask("b", "screenshot");
  assert.equal((await ask("b", "click", { x: 700, y: 300 })).text, "ok");
  await ask("b", "finish");
  assert.match((await ask("a", "click", { x: 1, y: 1 })).error, /Take a screenshot first/);
  await ask("a", "finish");
});

test("a chat stopped in the middle of its turn stops acting, and lets go after the timeout", async () => {
  await ask("a", "screenshot");
  await ask("a", "launch", { program: "writer" });
  await ask("a", "screenshot");
  const typing = begin("a", "type_text", { text: "x".repeat(4000) });
  await sleep(1500);
  assert.match((await ask("b", "screenshot")).error, /Another chat/);
  typing.leave();
  await sleep(1000);
  const first = (await ask("a", "screenshot")).image;
  await sleep(500);
  assert.equal(execFileSync("sh", ["-c", "pgrep -c xdotool || true"], { encoding: "utf8" }).trim(), "0");
  assert.equal(service.exitCode, null);
  assert.ok(first);
  await sleep(3200);
  assert.ok((await ask("b", "screenshot")).image);
  await ask("b", "finish");
});

test("who watches cannot act, who has control can, and the assistant waits", async () => {
  await ask("a", "screenshot");
  display("xdotool", "mousemove", "10", "10");
  const viewer = await see();
  assert.deepEqual(viewer.state(), { control: null, chat: "a" });
  viewer.socket.send(mouse(300, 200));
  await sleep(200);
  assert.deepEqual(pointer(), [10, 10]);
  viewer.control(true);
  await sleep(100);
  assert.equal(viewer.state().control, "me");
  viewer.socket.send(mouse(300, 200));
  await sleep(200);
  assert.deepEqual(pointer(), [300, 200]);
  assert.match((await ask("a", "click", { x: 1, y: 1 })).error, /A person has control/);
  assert.ok((await ask("a", "screenshot")).image);
  const waiting = ask("a", "wait");
  // A key left down by the person must not stay down.
  viewer.socket.send(key(0xffe1, 1));
  await sleep(100);
  viewer.control(false);
  assert.match((await waiting).text, /free for you/);
  await sleep(100);
  assert.equal(viewer.state().control, null);
  viewer.socket.send(mouse(5, 5));
  await sleep(200);
  assert.deepEqual(pointer(), [300, 200]);
  assert.match((await ask("b", "screenshot")).error, /Another chat/); // the one interrupted goes first
  assert.match((await ask("a", "click", { x: 1, y: 1 })).error, /Take a screenshot first/);
  viewer.socket.close();
  await ask("a", "finish");
});

test("control ends when the person leaves, and another window takes it over", async () => {
  const one = await see(), two = await see();
  one.control(true);
  await sleep(100);
  assert.equal(two.state().control, "other");
  two.control(true);
  await sleep(100);
  assert.equal(one.state().control, "other");
  assert.equal(two.state().control, "me");
  two.socket.terminate();
  await sleep(200);
  assert.equal(one.state().control, null);
  assert.ok((await ask("a", "screenshot")).image);
  assert.equal((await ask("a", "click", { x: 700, y: 300 })).text, "ok");
  one.socket.close();
  await ask("a", "finish");
});

test("taking control stops what the assistant was typing", async () => {
  await ask("a", "screenshot");
  const viewer = await see();
  const typing = ask("a", "type_text", { text: "y".repeat(4000) });
  await sleep(800);
  viewer.control(true);
  assert.match((await typing).error, /took control/);
  viewer.socket.close();
  await sleep(200);
  await ask("a", "finish");
});

test("a message it does not know ends the connection", async () => {
  const viewer = await see();
  const closed = new Promise((ok) => viewer.socket.on("close", ok));
  viewer.socket.send(Buffer.from([99, 1, 2, 3]));
  await closed;
});

test("the filter drops the clipboard and survives messages in pieces", () => {
  let act = true;
  const filter = new Filter(() => act);
  const all = Buffer.concat([Buffer.from("RFB 003.008\n"), Buffer.from([1, 1]), mouse(1, 2, 1), Buffer.from([6, 0, 0, 0, 0, 0, 0, 2, 65, 66]), key(97, 1), Buffer.from([251, 0, 0, 1, 0, 1, 1, 0, ...Array(16).fill(0)]), Buffer.from([3, 0, 0, 0, 0, 0, 0, 1, 0, 1])]);
  const out = Buffer.concat([...all].map((byte) => filter.pass(Buffer.from([byte]))));
  assert.deepEqual(out, Buffer.concat([Buffer.from("RFB 003.008\n"), Buffer.from([1, 1]), mouse(1, 2, 1), key(97, 1), Buffer.from([3, 0, 0, 0, 0, 0, 0, 1, 0, 1])]));
  assert.deepEqual(filter.letGo(), Buffer.concat([key(97, 0), mouse(1, 2, 0)]));
  act = false;
  assert.equal(filter.pass(Buffer.concat([mouse(3, 3), key(98, 1)])).length, 0);
});

test("text with accents is saved from an office document into the work folder", { timeout: 60_000 }, async () => {
  const text = "El niño comió piña, ¿qué más? Café: 5 €.";
  execFileSync("sh", ["-c", "pkill -f [s]office; sleep 1; rm -rf /home/node/.config/libreoffice"]);
  await ask("a", "screenshot");
  const opened = await ask("a", "launch", { program: "LibreOffice Writer" });
  assert.match(opened.text, /Writer/);
  await ask("a", "type_text", { text });
  await ask("a", "key", { keys: "ctrl+s" });
  await sleep(2000);
  await ask("a", "key", { keys: "ctrl+a" });
  await ask("a", "type_text", { text: `${WORK}/note.odt` });
  await sleep(500);
  await ask("a", "key", { keys: "Return" });
  for (let i = 0; !existsSync(`${WORK}/note.odt`) && i < 40; i++) await sleep(250);
  await sleep(500);
  const saved = execFileSync("python3", ["-c", `import zipfile,re;print(re.sub('<[^>]+>','',zipfile.ZipFile('${WORK}/note.odt').read('content.xml').decode()))`], { encoding: "utf8" });
  assert.ok(saved.includes(text), saved);
  await ask("a", "finish");
});

test("the tools reach it through mcp.py, each chat with its own name", async () => {
  const mcp = spawn("python3", ["/opt/screen/mcp.py"], { env: { ...process.env, T3CODE_THREAD_ID: "" } });
  const answers = new Map<number, (result: any) => void>();
  let text = "";
  mcp.stdout.on("data", (d) => { text += d; const lines = text.split("\n"); text = lines.pop()!; for (const l of lines) { const m = JSON.parse(l); answers.get(m.id)!(m.result); } });
  let last = 0;
  const say = (method: string, params: object) => new Promise<any>((ok) => { answers.set(++last, ok); mcp.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: last, method, params }) + "\n"); });
  await say("initialize", {});
  const { tools } = await say("tools/list", {});
  assert.ok(tools.find((t: { name: string }) => t.name === "launch").description.includes("Chromium"));
  const as = (session: string, name: string, args = {}) => say("tools/call", { name, arguments: args, _meta: { "ai.opencode/sessionID": session } });
  assert.equal((await as("ses_1", "screenshot")).content[0].type, "image");
  assert.equal((await as("ses_2", "screenshot")).isError, true);
  await as("ses_1", "finish");
  assert.equal((await as("ses_2", "screenshot")).isError, false);
  await as("ses_2", "finish");
  mcp.kill();
});
