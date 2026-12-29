// Opens a packed app with a home of its own and a stand-in for the company, writes the company's address as a person would, and sees
// that T3 Code starts beside it and goes off with it. Usage: check.ts [the program; by default the one in dist]
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";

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

type Started = { httpBaseUrl: string; error?: string };
const { promise: ready, resolve: started } = Promise.withResolvers<Started>();
const company = http.createServer(async (request, answer) => {
  if (request.url === "/started") {
    let text = "";
    for await (const piece of request) text += piece;
    started(JSON.parse(text));
  }
  answer.setHeader("content-type", "text/html");
  answer.end(`<script>/* /desktop/session */
    const start = (pass) => maloka.start({ pass, files: { "opencode.json": JSON.stringify({ instructions: ["{catalog}/RULES.md", "{work}/.memory.md"] }) }, settings: {} });
    // Twice, as when someone signs in again while the app is open.
    start("before").then(() => start("check")).catch((error) => ({ error: String(error) }))
      .then((it) => fetch("/started", { method: "POST", body: JSON.stringify(it) }))</script>`);
}).listen(0, "127.0.0.1");
await new Promise((good) => company.once("listening", good));

// A home of its own has no keychain, and macOS would ask the person about it.
const app = spawn(program, [`--user-data-dir=${path.join(home, "app")}`, `--remote-debugging-port=${debugPort}`, "--use-mock-keychain", ...(process.env.CHECK_FLAGS?.split(" ") ?? [])], {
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
  ok("T3 Code answers beside the window");
  assert.match(await inPage("maloka.ssh.discoverSshHosts().then(JSON.stringify, String)"), /"alias":"devbox"/);
  ok("it knows the devices of ssh's settings");

  await quit();
  await within(20, "T3 Code goes off with the app", () => assert.rejects(fetch(it.httpBaseUrl)));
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

async function quit() {
  await debug("Browser.close").catch(() => {});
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
