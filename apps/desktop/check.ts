// Opens a packed app with a home of its own and a stand-in for the company, writes the company's address as a person would, and sees
// that T3 Code starts beside it and goes off with it. Usage: check.ts [the program; by default the one in dist]
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { createWebSocketStream, WebSocketServer, type WebSocket as Socket } from "ws";

const packed: Partial<Record<NodeJS.Platform, string>> = { darwin: "mac-arm64/Maloka.app/Contents/MacOS/Maloka", linux: "linux-unpacked/maloka", win32: "win-unpacked/Maloka.exe" };
const program = path.resolve(process.argv[2] ?? path.join(import.meta.dirname, "dist", packed[process.platform]!));
const resources = path.join(path.dirname(program), process.platform === "darwin" ? "../Resources" : "resources");
const home = fs.mkdtempSync(path.join(os.tmpdir(), "maloka-check-"));
const debugPort = 48999;
fs.mkdirSync(path.join(home, ".ssh"));
fs.writeFileSync(path.join(home, ".ssh/config"), "Host devbox\n  HostName 127.0.0.1\n");

const opencode = execFileSync(path.join(resources, "bin", process.platform === "win32" ? "opencode.exe" : "opencode"), ["--version"], { encoding: "utf8" });
console.log("OpenCode runs:", opencode.trim());

const from = Date.now();
const ok = (...what: string[]) => console.log(`${((Date.now() - from) / 1000).toFixed(1).padStart(5)}s `, ...what);

const logo = "a".repeat(64);
type Started = { httpBaseUrl: string; error?: string };
const { promise: ready, resolve: started } = Promise.withResolvers<Started>();
const company = http.createServer(async (request, answer) => {
  if (request.url === "/started") {
    let text = "";
    for await (const piece of request) text += piece;
    started(JSON.parse(text));
  }
  if (request.url === "/desktop/renew") {
    answer.writeHead(request.headers.authorization === "Bearer its-key" ? 204 : 401, { "set-cookie": "ws_session=renewed; HttpOnly; Path=/" }).end();
    return;
  }
  if (request.url === "/cookie") {
    answer.end(request.headers.cookie ?? "none");
    return;
  }
  if (request.url === `/company/attached/${logo}`) {
    answer.end(Buffer.from([0, 255]));
    return;
  }
  answer.setHeader("content-type", "text/html");
  answer.end(`<script>/* /desktop/session */
    const start = (pass, settings, defaults = { threadGroupsEnabled: true }) => maloka.start({ pass, attached: { "skills/x/logo.png": "${logo}" }, files: { "opencode.json": JSON.stringify({ instructions: ["{catalog}/RULES.md", "{work}/.memory.md"] }) }, settings: { defaultRuntimeMode: "auto", ...settings }, defaults, remote: false });
    // Twice, as when someone signs in again while the app is open.
    maloka.keep("its-key").then(() => (maloka.remote(true), start("before"))).then(() => start("check")).catch((error) => ({ error: String(error) }))
      .then((it) => fetch("/started", { method: "POST", body: JSON.stringify(it) }))</script>`);
}).listen(0, "127.0.0.1");
await new Promise((good) => company.once("listening", good));

// The line on which this computer is reached from others, as the company has it.
const calls = new WebSocketServer({ noServer: true });
let line: Socket | undefined;
const said: Record<string, (what: any) => void> = {};
let signedOut = false;
company.on("upgrade", (request, socket, head) => {
  if (signedOut) return void socket.end("HTTP/1.1 401 Unauthorized\r\nconnection: close\r\ncontent-length: 0\r\n\r\n");
  calls.handleUpgrade(request, socket, head, (one) => {
    assert.equal(request.headers.authorization, "Bearer its-key");
    const id = request.url!.split("/")[3];
    if (id) return said[id]!(createWebSocketStream(one));
    line = one;
    one.on("message", (text) => {
      const { id, code } = JSON.parse(String(text));
      said[id]!(code);
    });
  });
});
const asked = <A>(what: "open" | "pair") =>
  new Promise<A>((good, bad) => {
    setTimeout(() => bad(new Error(`The app does not answer: ${what}`)), 20_000).unref();
    const id = crypto.randomUUID();
    said[id] = good;
    line!.send(JSON.stringify({ [what]: id }));
  });
/** What T3 Code answers to a request that comes on the line. */
async function throughLine(request: string, body = "") {
  const stream = await asked<import("node:stream").Duplex>("open");
  stream.write(`${request} HTTP/1.1\r\nhost: pc-x.example.com\r\nconnection: close\r\ncontent-type: application/x-www-form-urlencoded\r\ncontent-length: ${body.length}\r\n\r\n${body}`);
  setTimeout(() => stream.destroy(new Error(`No answer: ${request}`)), 20_000).unref();
  let text = "";
  for await (const piece of stream) text += piece;
  return text;
}

// A home of its own has no keychain, and macOS would ask the person about it.
const app = spawn(program, [`--user-data-dir=${path.join(home, "app")}`, `--remote-debugging-port=${debugPort}`, "--use-mock-keychain"], {
  env: { ...process.env, HOME: home, USERPROFILE: home }, stdio: ["ignore", "ignore", "inherit"],
});
try {
  await within(30, "the page that asks for the address", async () => {
    assert.equal(await inPage("document.querySelector('h1').textContent"), "Your company's address");
  });
  const write = (address: string) => inPage(`document.querySelector("input").value = ${JSON.stringify(address)}; document.querySelector("form").requestSubmit()`);
  await write("http://maloka.example.com");
  await within(20, "no address without https", async () => assert.match(await inPage("document.querySelector('p').textContent"), /no Maloka/));
  await write(`http://localhost:${(company.address() as AddressInfo).port}`);
  const it = await Promise.race([ready, new Promise<Started>((good) => setTimeout(good, 60_000, { httpBaseUrl: "", error: "T3 Code did not start in a minute" }).unref())]);
  assert.equal(it.error, undefined);
  assert.ok((await fetch(`${it.httpBaseUrl}.well-known/t3/environment`)).ok);
  assert.ok(fs.existsSync(path.join(home, "Maloka")));
  const [config] = fs.globSync(path.join(home, "app/computer/*/catalog/opencode.json").replaceAll("\\", "/"));
  const [, memory] = JSON.parse(fs.readFileSync(config!, "utf8")).instructions;
  assert.ok(fs.existsSync(memory), memory);
  assert.deepEqual([...fs.readFileSync(path.join(path.dirname(config!), "skills/x/logo.png"))], [0, 255]);
  ok("T3 Code answers beside the window");
  const settings = path.join(path.dirname(config!), "../t3/userdata/settings.json");
  const now = () => JSON.parse(fs.readFileSync(settings, "utf8"));
  assert.equal(now().defaultRuntimeMode, "auto");
  fs.writeFileSync(settings, JSON.stringify({ ...now(), defaultRuntimeMode: "full-access" })); // as T3 Code does when a person chooses
  await inPage(`start("check", { sidebarAutoSettleOnMerge: false }).then(() => "")`);
  assert.deepEqual([now().defaultRuntimeMode, now().sidebarAutoSettleOnMerge], ["full-access", false]);
  ok("what a person chose for new chats stays");
  const groups = (on: boolean) => inPage(`start("check", {}, { threadGroupsEnabled: ${on} }).then(() => "")`).then(() => now().threadGroupsEnabled);
  assert.equal(now().threadGroupsEnabled, true);
  const { threadGroupsEnabled: _, ...without } = now();
  fs.writeFileSync(settings, JSON.stringify(without)); // T3 Code leaves it out when a person turns it off
  assert.deepEqual([await groups(true), await groups(false), await groups(true)], [false, false, false]);
  await inPage(`start("check", { threadGroupsEnabled: true }, {}).then(() => "")`);
  assert.equal(now().threadGroupsEnabled, true); // locked
  assert.equal(await groups(true), false);
  ok("what is on for everyone stays off for whoever turned it off, also after a lock");
  assert.equal(await inPage("maloka.popouts.allowThreadPopout('one').then(() => { const all = [window.open('about:blank', 'one', 'popup'), window.open('about:blank', 'two', 'popup')]; all[0]?.close(); return all.map(Boolean).join(); })"), "true,false");
  ok("a chat gets a window of its own, and nothing else does");
  assert.match(await inPage("maloka.ssh.discoverSshHosts().then(JSON.stringify, String)"), /"alias":"devbox"/);
  ok("it knows the devices of ssh's settings");

  await inPage("maloka.renew()");
  assert.equal(await inPage("fetch('/cookie').then((answer) => answer.text())"), "ws_session=renewed");
  ok("its key gives the window a session");

  await within(20, "the line to the company", async () => assert.equal(line?.readyState, 1));
  assert.match(await throughLine("GET /.well-known/t3/environment"), /^HTTP\/1.1 200 [^]*environmentId/);
  const code = await asked<string>("pair");
  const kind = "urn:ietf:params:oauth";
  const form = new URLSearchParams({ grant_type: `${kind}:grant-type:token-exchange`, subject_token: code,
    subject_token_type: "urn:t3:params:oauth:token-type:environment-bootstrap", requested_token_type: `${kind}:token-type:access_token` });
  const got = await throughLine("POST /oauth/token", String(form));
  assert.match(got, /"access_token":"[^"]+"/, got);
  assert.doesNotMatch(got, /access:write|relay:/);
  ok("another computer gets in on the line, and cannot let others in");

  await inPage("window.close()").catch(() => {});
  await new Promise((next) => setTimeout(next, 1500));
  assert.match(await throughLine("GET /.well-known/t3/environment"), /^HTTP\/1.1 200 /);
  ok("it stays on without its window");
  line!.terminate();
  await within(20, "it calls again when the line breaks", async () => assert.equal(line?.readyState, 1));

  // Without its window only the line keeps it on.
  signedOut = true;
  line!.terminate();
  await within(20, "signed out from elsewhere, the app ends, and T3 Code with it", () => assert.rejects(fetch(it.httpBaseUrl)));
} catch (error) {
  for (const log of fs.globSync(path.join(home, "app/computer/*/t3.log"))) console.error(fs.readFileSync(log, "utf8").slice(-3000));
  throw error;
} finally {
  app.kill();
  company.close();
  company.closeAllConnections();
  await new Promise((next) => setTimeout(next, 1000));
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 1000 });
}

async function within(seconds: number, what: string, check: () => Promise<void>) {
  for (const until = Date.now() + seconds * 1000; ; await new Promise((next) => setTimeout(next, 250))) {
    try {
      await check();
      return ok(what);
    } catch (error) {
      if (Date.now() > until || app.exitCode) throw new Error(`Not seen: ${what}`, { cause: error });
    }
  }
}

/** Asks the window through Chromium's own debugging port. */
async function inPage(expression: string) {
  const { result } = await debug("Runtime.evaluate", { expression, userGesture: true, awaitPromise: true });
  return result.value;
}

async function debug(method: string, params = {}) {
  const pages = await fetch(`http://127.0.0.1:${debugPort}/json`).then((answer) => answer.json());
  const socket = new WebSocket(pages.find((one: { type: string }) => one.type === "page").webSocketDebuggerUrl);
  return new Promise<any>((good, bad) => {
    socket.onopen = () => socket.send(JSON.stringify({ id: 1, method, params }));
    socket.onmessage = ({ data }) => (good(JSON.parse(data).result), socket.close());
    socket.onclose = socket.onerror = () => bad(new Error("The window closed"));
  });
}
