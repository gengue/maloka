// A person's other computer: allowing it there, a chat that works on it from a browser, and everything that cuts it. The computer is a
// container with T3 Code and the desktop app's own line; only the window is Chrome with a stand-in for the app.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright-core";
import { APP, check, docker, login, pageFor, PREFIX, shot, sql, wait } from "./client.ts";

const desktop = path.join(import.meta.dirname, "../apps/desktop");
if (!fs.existsSync(path.join(desktop, "node_modules/ws"))) execFileSync("npm", ["ci", "--omit=dev", "--ignore-scripts", "--silent"], { cwd: desktop });
const { call } = await import("../apps/desktop/line.ts");

const PORT = Number(process.env.LAPTOP_PORT ?? 48199), TOKEN = "b".repeat(64), laptop = `${PREFIX}-laptop`;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "maloka-laptop-"));
const clean = () => { try { docker("rm", "-fv", laptop); } catch {} fs.rmSync(home, { recursive: true, force: true }); };
clean();
process.on("exit", clean);

const ana = await login("ana@example.test");
sql("delete from settings where key = 'own-computers'");
await ana.api("me", "PATCH", { mode: "simple" });
const browser = await chromium.launch({ channel: "chrome" });

// ---- The computer ----
const local = `http://127.0.0.1:${PORT}/`;
let line: ReturnType<typeof call> | undefined, key = "", refused: boolean | undefined;
const kind = "urn:ietf:params:oauth";
const exchange = (token: string) =>
  fetch(`${local}oauth/token`, { method: "POST", body: new URLSearchParams({ grant_type: `${kind}:grant-type:token-exchange`, subject_token: token,
    subject_token_type: "urn:t3:params:oauth:token-type:environment-bootstrap", requested_token_type: `${kind}:token-type:access_token` }) }).then((r) => r.json()).then((r) => r.access_token as string);
const mutate = (access: string, what: string, body: object) =>
  fetch(`${local}api/${what}`, { method: "POST", headers: { authorization: `Bearer ${access}`, "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());

const scopes = ["orchestration:read", "orchestration:operate", "settings:write", "terminal:read", "terminal:operate", "filesystem:read", "filesystem:write", "access:read", "diagnostics:read", "preview:operate", "providers:manage", "source-control:write"];

/** What apps/desktop/main.ts does with the same words, in a container. */
async function start({ pass, files, settings, remote }: { pass: string; files: Record<string, string>; settings: Record<string, unknown>; remote: boolean }) {
  const catalog = path.join(home, "catalog");
  const inside = (text: string) => text.replaceAll("{catalog}", "/catalog").replaceAll("{work}", "/home/node/Maloka").replaceAll(APP, "http://platform:8080");
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(catalog, name)), { recursive: true });
    fs.writeFileSync(path.join(catalog, name), inside(text));
  }
  if (!docker("ps", "-q", "--filter", `name=^${laptop}$`).trim()) {
    const t3: any = {};
    for (const [name, value] of Object.entries(settings)) {
      const steps = name.split("."), last = steps.pop()!;
      steps.reduce((at, step) => (at[step] ??= {}), t3)[last] = value;
    }
    const image = docker("inspect", "-f", "{{range .Config.Env}}{{println .}}{{end}}", `${PREFIX}-platform-1`).match(/^ENVIRONMENT_IMAGES=([^,\n]+)/m)![1]!;
    const child = spawn("docker", ["run", "-i", "--name", laptop, "--network", `${PREFIX}_main`, "-p", `127.0.0.1:${PORT}:${PORT}`, "-v", `${catalog}:/catalog:ro`,
      "-e", `OPENROUTER_API_KEY=${pass}`, "-e", "OPENCODE_CONFIG_DIR=/catalog", "-e", `SETTINGS=${JSON.stringify(t3)}`, image, "sh", "-c",
      'mkdir -p Maloka .t3/userdata && touch Maloka/.memory.md && printf %s "$SETTINGS" > .t3/userdata/settings.json && cd Maloka && exec t3 --bootstrap-fd 0'], { stdio: ["pipe", "ignore", "ignore"] });
    child.stdin.end(JSON.stringify({ mode: "desktop", noBrowser: true, port: PORT, t3Home: "/home/node/.t3", host: "0.0.0.0", desktopBootstrapToken: TOKEN, tailscaleServeEnabled: false, tailscaleServePort: 443 }) + "\n");
  }
  if (!(await wait(() => fetch(`${local}.well-known/t3/environment`).then((r) => r.ok, () => false)))) throw new Error("T3 Code did not start");
  const first = await exchange(TOKEN);
  await mutate(first, "projects/mutate", { type: "project.create", commandId: crypto.randomUUID(), projectId: "work", title: "Maloka", workspaceRoot: "/home/node/Maloka" });
  own = await exchange((await mutate(first, "auth/pairing-token", { scopes: [...scopes, "access:write"] })).credential); // the page trades the token again, which ends the first
  hasStarted();
  if (remote) await serve(true);
  return { id: "this-computer", label: "This computer", runningDistro: null, httpBaseUrl: local, wsBaseUrl: local.replace("http", "ws"), bootstrapToken: TOKEN };
}
let own: string | undefined;
let hasStarted = () => {};
const started = new Promise<void>((good) => (hasStarted = good));
async function serve(on: boolean) {
  line?.end();
  line = undefined;
  if (!on) return;
  await started; // the person can be faster than T3 Code
  const { environmentId } = await fetch(`${local}.well-known/t3/environment`).then((r) => r.json());
  refused = undefined;
  line = call({ company: APP, key, environment: environmentId, port: PORT, code: () => mutate(own!, "auth/pairing-token", { scopes }).then((r) => r.credential), refused: (out) => (refused = out) });
}

// ---- Signing in there ----
const there = await browser.newContext({ locale: "en-US", viewport: { width: 1100, height: 720 } });
await there.exposeFunction("appStart", start);
await there.exposeFunction("appRemote", serve);
let isDownloaded = () => {};
const downloaded = new Promise<void>((good) => (isDownloaded = good));
let restarts = 0;
await there.exposeFunction("appDownloaded", () => downloaded);
await there.exposeFunction("appRestart", () => void restarts++);
await there.exposeFunction("appKeep", (text: string) => void (key = text));
await there.addInitScript(() => {
  const w = window as any;
  if (window === top) w.maloka = { start: w.appStart, remote: w.appRemote, keep: w.appKeep, name: async () => "MacBook Air", renew: async () => {}, downloaded: w.appDownloaded, restart: w.appRestart };
});
const app = await there.newPage();
const here = await pageFor(browser, ana, { viewport: { width: 1100, height: 720 } });
for (const page of [app, here]) page.setDefaultTimeout(30_000);
const places = here.getByRole("group", { name: "Where it works" });
try {
  await here.goto(APP);
  await places.getByRole("button", { name: "Works in: Cloud" }).click();
  await shot(here, "computers-menu");
  await here.getByRole("menuitem", { name: "Add a computer" }).click();
  const adding = here.getByRole("dialog");
  check("it says what to do on the other computer", await adding.getByText("/get").waitFor().then(() => adding.innerText()).then((text) => /ana@example\.test/.test(text) && /Allow/.test(text)));
  await shot(here, "computers-add");

  await app.goto(`${APP}/desktop`);
  // The person agrees in the browser where they are signed in, so not in the window that this opens.
  await there.route("**/desktop/allow/**", (route) => route.abort());
  const [asked] = await Promise.all([app.waitForResponse("**/desktop/ask"), app.getByRole("button", { name: "Sign in" }).click()]);
  const { link } = await asked.json();
  await fetch(link, { method: "POST", headers: { cookie: ana.cookie, origin: APP } });
  await app.waitForURL(`${APP}/`);
  check("the app got a key of its own", key.startsWith("key_"));
  const question = app.getByRole("dialog").filter({ hasText: "Use this computer from your other devices?" });
  await question.waitFor();
  await shot(app, "computers-allow");
  check("it is not there before anyone allows it", (await ana.api("computers")).body.list.at(-1).remote === false);
  await question.getByRole("button", { name: "Allow" }).click();

  // ---- A new version of the app ----
  const update = app.getByRole("button", { name: "Restart to update" });
  check("nothing about a new version while there is none", (await update.count()) === 0);
  isDownloaded();
  await update.waitFor();
  await shot(app, "computers-update");
  await update.click();
  await app.waitForTimeout(500);
  check("the app restarts for its new version", restarts === 1);
  check("a browser says nothing about it", (await here.getByRole("button", { name: "Restart to update" }).count()) === 0);

  await adding.getByText("MacBook Air is ready").waitFor();
  check("the first browser notices", true);
  await shot(here, "computers-ready");
  await adding.getByRole("button", { name: "Start a chat" }).click();
  await places.getByRole("button", { name: "Works in: MacBook Air" }).waitFor();
  await here.locator("[contenteditable=true]").first().click();
  await here.keyboard.type("count my files");
  await here.keyboard.press("Enter");
  check("a chat works there, with the company's model", await here.getByText("ECHO count my files").waitFor().then(() => true));
  check("and says where", await here.getByRole("button", { name: "Works in: MacBook Air" }).waitFor().then(() => true));
  check("it is on that computer and not in the cloud", docker("exec", laptop, "sh", "-c", "cat .t3/userdata/*.sqlite* | grep -ac 'count my files'").trim() !== "0");
  await shot(here, "computers-chat");

  // ---- One name for each computer, also the one in front of the person ----
  await app.goto(APP);
  await app.getByRole("group", { name: "Where it works" }).getByRole("button", { name: /^Works in: / }).click();
  const own = app.getByRole("menuitemradio", { name: /MacBook Air/ });
  check("the app shows its computer once, by its name", await own.filter({ hasText: "This computer" }).waitFor().then(async () => (await own.count()) === 1));
  await shot(app, "computers-menu-app");
  await own.click();
  check("and it can be chosen there", await app.getByRole("button", { name: "Works in: MacBook Air" }).waitFor().then(() => true));
  await here.goto(APP);
  await places.getByRole("button", { name: /^Works in: / }).click();
  check("a browser shows it once too", await here.getByRole("menuitemradio", { name: /MacBook Air/ }).waitFor().then(async () => (await here.getByRole("menu").getByText(/MacBook Air|This computer/).count()) === 1));
  await shot(here, "computers-menu-browser");
  await here.keyboard.press("Escape");
  check("the use counts for the person", Number(sql("select count(*) from computers where used_at is not null")) > 0);

  await here.goto(`${APP}/you#devices`);
  await here.getByText("MacBook Air").first().waitFor();
  await shot(here, "computers-settings", { fullPage: true });

  // ---- Signing in again gives another address, and the page finds it ----
  const [computer] = (await ana.api("computers")).body.list.filter((one: any) => one.name === "MacBook Air");
  const again = await login("ana@example.test");
  await here.context().addCookies([{ name: "ws_session", value: again.cookie.split("=")[1]!, domain: "localhost", path: "/", httpOnly: true }]);
  await ana.api("logout", "POST");
  check("the old address ends with its session", await fetch(`${computer.address}/.well-known/t3/environment`).then((r) => r.status === 404));
  await here.goto(APP);
  await places.getByRole("button", { name: /^Works in: / }).click();
  await here.getByRole("menuitemradio", { name: /MacBook Air/ }).click();
  await places.locator("button[aria-busy=false]", { hasText: "MacBook Air" }).waitFor();
  await here.locator("[contenteditable=true]").first().click();
  await here.keyboard.type("hello again");
  await here.keyboard.press("Enter");
  check("after signing in again it still works", await here.getByText("ECHO hello again").waitFor().then(() => true));

  // ---- It goes away, comes back, and is turned off ----
  line!.end();
  await wait(async () => !(await again.api("computers")).body.list.at(-1).online);
  await here.goto(APP);
  await places.getByRole("button", { name: /^Works in: / }).click();
  check("off, it is there but cannot be chosen", await here.getByRole("menuitemradio", { name: /MacBook Air.*Offline/ }).waitFor().then(async () => here.getByRole("menuitemradio", { name: /MacBook Air/ }).isDisabled()));
  await shot(here, "computers-offline");
  await here.keyboard.press("Escape");
  await serve(true);
  check("it comes back", await wait(async () => (await again.api("computers")).body.list.at(-1).online));

  check("the company turns it off for everyone", (await again.api("admin/settings", "PUT", { ownComputers: false })).status === 204 && (await wait(() => refused !== undefined, 10)) && refused === false);
  check("and nothing leads there", !(await again.api("computers")).body.offered && (await again.api(`computers/${computer.id}/connect`, "POST")).status === 403);
  await again.api("admin/settings", "PUT", { ownComputers: true });
  await serve(true);
  await wait(async () => (await again.api("computers")).body.list.at(-1).online);
  check("signed out from the browser, the app loses its key", (await again.api(`computers/${computer.id}`, "DELETE")).status === 204 && (await wait(() => refused !== undefined, 10)) && refused === true);
  const audit = sql("select string_agg(action, ',') from audit where action like '%computer%'");
  check("all of it is in the record", ["sign-in on a computer", "use a computer from others", "connect to a computer", "sign out a computer"].every((one) => audit.includes(one)), audit);
} catch (error) {
  check("no error", false, error);
  if (process.env.OUT) { await here.screenshot({ path: `${process.env.OUT}/failed-here.png` }); await app.screenshot({ path: `${process.env.OUT}/failed-there.png` }); }
}
await browser.close();
line?.end();
process.exit();
