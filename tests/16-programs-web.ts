// Apps in a real browser (Chrome has to be installed): the frame, what a hostile page can do, and our screens. With OUT, screenshots go there.
import { chromium } from "playwright-core";
import { execSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { APP, check, docker, environment, login, sql } from "./client.ts";
const out = process.env.OUT; if (out) mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const open = async (name: string) => {
  const who = await login(`${name}@example.test`);
  await who.api("me", "PATCH", { mode: "simple" });
  const context = await browser.newContext({ locale: "en-US", viewport: { width: 1280, height: 800 } });
  await context.addCookies([{ name: "ws_session", value: who.cookie.split("=")[1], domain: "localhost", path: "/", httpOnly: true }]);
  const page = await context.newPage(); page.setDefaultTimeout(45_000);
  page.on("dialog", (d) => d.accept());
  return { who, page, context };
};
const shot = (page, name: string) => out && page.screenshot({ path: `${out}/${name}.png` });
const { who, page, context } = await open("bruno");
const id = sql("select id from users where email = 'bruno@example.test'");
for (let n = 0; n < 20 && (await who.api("work/x.txt", "PUT", { x: 1 })).status >= 300; n++) await new Promise((r) => setTimeout(r, 3000));
execSync(`COPYFILE_DISABLE=1 tar -C tests/apps -cf - votes probe | docker exec -i ${environment(id)} tar -C /home/node/work -xf -`, { cwd: new URL("..", import.meta.url) });
const publish = (rest) => JSON.parse(docker("exec", environment(id), "sh", "-c", `cd /home/node/work && sh /catalog/publish ${rest}`));
const votes = publish('votes "Lunch votes"'), probe = publish('probe "Price watch"');
const its = probe.link.split("/").at(-1), app = page.frameLocator("iframe");
// The app in its frame.
await page.goto(votes.link);
await app.getByText("Hello,").waitFor(); // or its first list can come after the vote, without it
await app.getByRole("button", { name: "Soup" }).click();
check("an app works in the browser", await app.getByText("Soup: 1").waitFor().then(() => true));
await shot(page, "app");
// A page that tries to send things out.
const outside: string[] = [];
context.on("request", (r) => /example\.(com|org)/.test(r.url()) && outside.push(r.url()));
const arrived: string[] = []; context.on("response", (r) => /example\.(com|org)/.test(r.url()) && arrived.push(r.url()));
await page.goto(probe.link);
const frame = await (await page.waitForSelector("iframe")).contentFrame();
await frame!.waitForLoadState();
const tried = await frame!.evaluate(async (app) => {
  const t: Record<string, unknown> = {}; const on = async (name: string, f) => { try { t[name] = await f(); } catch (e) { t[name] = "no"; } };
  await on("fetch out", () => fetch("https://example.com/?a", { mode: "no-cors" }).then(() => "OUT"));
  await on("image out", () => new Promise<any>((r, x) => { const i = new Image(); i.onload = () => r("OUT"); i.onerror = x; i.src = "https://example.com/i.png"; }));
  await on("product", () => fetch(`${app}/company/me`, { credentials: "include" }).then((r) => r.text()).then((b) => "OUT " + b.slice(0, 50)));
  await on("parent", () => "OUT " + parent.document.title);
  await on("top", () => { top!.location.href = "https://example.com/?top"; return "asked"; });
  await on("popup", () => (window.open("https://example.com/?pop") ? "OUT" : "no"));
  await on("cookie", () => (document.cookie.includes("ws_") ? "OUT" : "no"));
  await on("own", () => fetch("/headers").then((r) => r.text()).then(() => "fine"));
  return t;
}, APP);
await page.waitForTimeout(1500);
check("a hostile page sends nothing out", !JSON.stringify(tried).includes("OUT") && tried.own === "fine" && page.url() === probe.link && arrived.length === 0, { tried, arrived, at: page.url() });
await frame!.evaluate(() => { location.href = "https://example.com/?self"; }).catch(() => {});
await page.waitForTimeout(1500);
check("nor by going there itself", arrived.length === 0, arrived);
// Our screens.
await page.goto(`${APP}/files#shared`); await page.reload();
await page.getByText("Needs your OK").first().waitFor();
await shot(page, "list");
await page.getByRole("button", { name: "Settings: Price watch" }).click();
await page.getByText("What may it use?").waitFor();
await page.waitForTimeout(500);
await shot(page, "settings");
await page.getByRole("switch", { name: "example.com" }).click();
check("a click allows what it asked for", await page.getByText("Saved").first().waitFor().then(() => true) && (await who.api(`programs/${its}`)).body.hosts.some((h) => h.allowed));
check("apps are never for people outside", await page.getByRole("dialog").getByText("Anyone").count() === 0);
const admin = await open("ana");
await admin.page.goto(`${APP}/admin#apps`);
await admin.page.getByText("Lunch votes").click();
await admin.page.waitForTimeout(500);
await shot(admin.page, "admin");
await admin.page.getByRole("button", { name: "Turn off" }).first().click();
check("an administrator turns one off", await admin.page.getByText("Off", { exact: true }).first().waitFor().then(() => true));
for (const one of [votes, probe]) await who.api(`shares/${one.link.split("/").at(-1)}`, "DELETE");
await browser.close(); process.exit();
