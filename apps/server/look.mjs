// Takes a picture of a page or an app from a copy of its folder, in the environment of whoever published it, and writes it
// to the standard output. An app starts here with nothing saved and none of its permissions, so the picture shows nobody's data.
import { spawn } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

const [folder, temporary] = process.argv.slice(-2).map((one) => resolve(one));
const TYPES = { ".html": "text/html", ".htm": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp", ".gif": "image/gif", ".wasm": "application/wasm" };
const [browser] = globSync("/opt/browser/*/*/chrome-headless-shell");
if (!browser) process.exit(3); // the environment has an earlier image

const read = (name) => { try { return readFileSync(join(folder, name)); } catch { return undefined; } };
const manifest = read("app.json");
const VISITOR = { "X-User-Email": "you@example.com", "X-User-Name": "You" };
const listening = (server) => new Promise((done) => server.listen(0, "127.0.0.1", () => done(server.address().port)));
let app;
if (manifest) {
  const free = createServer();
  app = await listening(free);
  await new Promise((done) => free.close(done));
  spawn("sh", ["-c", JSON.parse(manifest).start], { cwd: folder, stdio: "ignore", env: { PATH: process.env.PATH, TZ: process.env.TZ ?? "UTC", HOME: temporary, DATA_DIR: temporary, NODE_ENV: "production", PORT: String(app) } });
  for (let n = 0; ; n++) {
    if (await fetch(`http://127.0.0.1:${app}/`, { headers: VISITOR }).then((answer) => answer.ok, () => false)) break;
    if (n === 40) process.exit(4);
    await wait(250);
  }
}

// As pages.go has it for a page that someone opens: nothing from another address, also not from a program of this environment.
let policy;
const server = createServer((asked, answer) => {
  if (app) {
    const { headers, method, url } = asked;
    const on = request({ host: "127.0.0.1", port: app, path: url, method, headers: { ...headers, ...VISITOR } }, (got) => {
      answer.writeHead(got.statusCode, got.headers);
      got.pipe(answer);
    });
    on.on("error", () => answer.destroy());
    asked.pipe(on);
    return;
  }
  let name = normalize(decodeURIComponent(new URL(asked.url, "http://page").pathname));
  if (name.endsWith("/")) name += "index.html";
  const content = read(name);
  answer.writeHead(content ? 200 : 404, { "Content-Type": TYPES[extname(name).toLowerCase()] ?? "application/octet-stream", "Content-Security-Policy": policy, "Access-Control-Allow-Origin": "*" });
  answer.end(content);
});
const at = `http://127.0.0.1:${await listening(server)}`;
policy = `sandbox allow-scripts allow-forms; default-src ${at} data: blob: 'unsafe-inline' 'unsafe-eval'; form-action 'none'; base-uri 'none'`;
const picture = join(temporary, "look.webp");
const shell = spawn(browser, ["--headless", "--no-sandbox", "--disable-gpu", "--hide-scrollbars", "--no-proxy-server", "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1", `--user-data-dir=${join(temporary, "profile")}`,
  "--window-size=1200,750", "--force-device-scale-factor=0.5", "--virtual-time-budget=4000", "--timeout=8000", `--screenshot=${picture}`, `${at}/`], { stdio: "ignore" });
await new Promise((done) => shell.on("exit", done));
process.stdout.write(readFileSync(picture), () => process.exit());
