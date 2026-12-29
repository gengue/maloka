// Feedback in Chrome: what goes with it, its screenshots, and the app of docs/develop/feedback that makes an issue of it. With OUT, screenshots go there.
import { chromium, type Page } from "playwright-core";
import { execSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { APP, PREFIX, check, docker, environment, login, sql } from "./client.ts";
const version = readFileSync(new URL("../compose.yaml", import.meta.url), "utf8").match(/T3_VERSION: *([^ }]+)/)![1];
const out = process.env.OUT; if (out) mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const open = async (name: string) => {
  const who = await login(`${name}@example.test`);
  await who.api("me", "PATCH", { mode: "simple" });
  const context = await browser.newContext({ locale: "en-US", viewport: { width: 1280, height: 800 }, permissions: ["clipboard-read", "clipboard-write"] });
  await context.addCookies([{ name: "ws_session", value: who.cookie.split("=")[1]!, domain: "localhost", path: "/", httpOnly: true }]);
  const page = await context.newPage(); page.setDefaultTimeout(45_000);
  return { who, page };
};
const shot = async (page: Page, name: string) => { if (out) { await page.waitForTimeout(400); await page.screenshot({ path: `${out}/${name}.png` }); } };
const until = async (is: () => Promise<boolean> | boolean, ms = 60_000) => { for (const end = Date.now() + ms; Date.now() < end; await new Promise((r) => setTimeout(r, 500))) if (await is()) return true; return false; };
sql("delete from feedback; delete from settings where key = 'feedback-app'; delete from connectors where slug = 'tracker'");
const [ana, bruno] = await Promise.all([open("ana"), open("bruno")]);

// Each writes an app. The administrator's is the one of the documentation, as it is.
const add = await ana.who.api("admin/connectors", "POST", { groupId: null, title: "Tracker", url: "http://llm:8090/mcp", access: "company", header: "Authorization", key: "the-key", kind: "mcp" });
const publish = async (who: typeof ana, email: string, from: string, folder: string, title: string) => {
  const id = sql(`select id from users where email = '${email}'`);
  await ana.who.api(`admin/people/${id}/stop`, "POST"); // it starts again when its integrations change, so now and not later
  for (let n = 0; n < 20 && (await who.who.api("work/x.txt", "PUT", { x: 1 })).status >= 300; n++) await new Promise((r) => setTimeout(r, 3000));
  await until(() => !docker("ps", "--filter", `name=^${environment(id)}$`, "--format", "{{.Status}}").includes("Paused")); // while its files are copied
  execSync(`COPYFILE_DISABLE=1 tar -C ${from} -cf - ${folder} | docker exec -i ${environment(id)} tar -C /home/node/work -xf -`, { cwd: new URL("..", import.meta.url) });
  const said = docker("exec", environment(id), "sh", "-c", `cd /home/node/work && sh /catalog/publish ${folder} "${title}"`);
  return JSON.parse(said).link.split("/").at(-1) as string;
};
const [tracker, votes] = await Promise.all([
  publish(ana, "ana@example.test", "docs/develop", "feedback", "Issues"),
  publish(bruno, "bruno@example.test", "tests/apps", "votes", "Lunch votes"),
]);
await ana.who.api(`programs/${tracker}`, "PATCH", { allowed: { hosts: [], integrations: ["tracker"], ai: false, alwaysOn: false } });

// Who gets it.
const list = async () => (await ana.who.api("admin/feedback")).body;
const offered = await list();
check("only an administrator's app can get feedback", offered.app === "" && offered.apps.some((a) => a.id === tracker) && !offered.apps.some((a) => a.id === votes), offered);
check("nobody else's is taken", (await ana.who.api("admin/feedback/app", "PUT", { app: votes })).status === 409 && (await bruno.who.api("admin/feedback/app", "PUT", { app: votes })).status === 403);
await ana.page.goto(`${APP}/admin#reviews`);
await ana.page.getByRole("combobox", { name: "Send to" }).click();
await ana.page.getByRole("option", { name: "Issues" }).click();
check("an administrator chooses where it goes", await until(async () => (await list()).app === tracker));

// Writing it, with a picture from the clipboard.
const page = bruno.page;
await page.goto(`${APP}/files`);
const write = async () => { await page.getByRole("button", { name: /^Account: / }).click(); await page.getByRole("menuitem", { name: "Send feedback" }).click(); };
await write();
const dialog = page.getByRole("dialog", { name: "Send feedback" });
await dialog.getByRole("textbox", { name: "Feedback" }).fill("The table is cut off");
const copy = (color: string) => page.evaluate(async (fill) => {
  const canvas = Object.assign(document.createElement("canvas"), { width: 3000, height: 2000 }), draw = canvas.getContext("2d")!;
  draw.fillStyle = fill; draw.fillRect(0, 0, 3000, 2000);
  draw.fillStyle = "black"; draw.font = "40px sans-serif";
  for (let y = 60; y < 2000; y += 50) draw.fillText("The quick brown fox jumps over the lazy dog. ".repeat(4), 20, y);
  const picture = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), "image/png"));
  await navigator.clipboard.write([new ClipboardItem({ "image/png": picture })]);
}, color);
for (const color of ["white", "gold"]) { await copy(color); await page.keyboard.press("ControlOrMeta+v"); await dialog.getByRole("img", { name: color === "white" ? "Screenshot 1" : "Screenshot 2" }).waitFor(); }
await copy("pink"); await page.keyboard.press("ControlOrMeta+v");
await dialog.getByRole("button", { name: "Remove screenshot 3" }).click();
check("screenshots are pasted, and taken out again", await until(async () => (await dialog.getByRole("img").count()) === 2) && (await dialog.getByRole("textbox").inputValue()) === "The table is cut off");
await shot(page, "dialog");
await dialog.getByRole("button", { name: "With your name, page and device" }).click();
const details = await dialog.locator("dl").innerText();
check("what goes with it is in sight", ["Administrators, Issues", "bruno", "Files, Personal", "Chrome", `T3 Code ${version}`].every((one) => details.includes(one)), details);
await shot(page, "details");
await dialog.getByRole("button", { name: "Send" }).click();
await page.getByText("Sent. Thank you!").first().waitFor();

await page.setViewportSize({ width: 390, height: 844 });
await page.getByRole("button", { name: /sidebar/i }).first().click();
await write();
await dialog.getByRole("button", { name: "With your name, page and device" }).click();
check("it fits on a phone", await dialog.getByText("390 × 844").waitFor().then(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)));
await shot(page, "phone");
await page.setViewportSize({ width: 1280, height: 800 });

// What came of it.
await until(async () => (await list()).list[0]?.state === "sent");
const [sent] = (await list()).list;
check("the app makes an issue, and its address comes back", sent?.state === "sent" && /^https:\/\/tracker\.example\.test\/issues\/\d+$/.test(sent.url), sent);
check("with where the person was", sent.context.page === "Files" && sent.context.device.startsWith("Chrome ") && sent.images === 2, sent);
const issues = () => JSON.parse(docker("exec", `${PREFIX}-llm-1`, "node", "-e", "fetch('http://localhost:8090/issues').then((r) => r.text()).then((t) => console.log(t))"));
const [issue] = issues().slice(-1);
check("the issue has the text, the name and the pictures' addresses", issue.title === "The table is cut off" && issue.body.includes("bruno") && issue.body.includes(`/company/admin/feedback/${sent.id}/images/1`), issue);
check("but not the person's address", !JSON.stringify(issue).includes("bruno@example.test"), issue);
const pictures = sql(`select type || ' ' || length(content) from feedback_images where feedback_id = ${sent.id}`).split("\n");
check("pictures are small enough for a tracker", pictures.length === 2 && pictures.every((p) => /^image\/(webp|jpeg) /.test(p) && Number(p.split(" ")[1]) <= 190_000), pictures);
const picture = (who: typeof ana) => who.page.request.get(`${APP}/company/admin/feedback/${sent.id}/images/0`);
const seen = await picture(ana);
check("administrators see the pictures", seen.status() === 200 && seen.headers()["content-type"]!.startsWith("image/") && seen.headers()["content-security-policy"]!.includes("sandbox"));
check("nobody else does", (await picture(bruno)).status() === 403);
await ana.page.reload();
const row = ana.page.getByRole("listitem").filter({ hasText: "The table is cut off" });
check("the list goes to the issue", (await row.getByRole("link", { name: "Open the issue" }).getAttribute("href")) === sent.url);
await shot(ana.page, "admin");
await row.getByRole("button", { name: "2 screenshots" }).click();
check("and opens the pictures", await ana.page.getByRole("dialog").getByRole("img").first().waitFor().then(() => true));
await shot(ana.page, "picture");
await ana.page.keyboard.press("Escape");

const once = `REFUSED ${Date.now()}`; // the tracker refuses each title one time
// Trackers that fail, and an app that is asked twice.
await bruno.who.api("feedback", "POST", { text: once });
await until(async () => (await list()).list.some((f) => f.problem));
const refused = (await list()).list.at(-1);
check("a tracker that refuses says why, and it waits for another try", refused.state === "waiting" && refused.problem.includes("The app answered 502: Not today"), refused);
await ana.page.reload();
const again = ana.page.getByRole("listitem").filter({ hasText: once });
await again.getByRole("button", { name: "Try again" }).waitFor();
await shot(ana.page, "failed");
await again.getByRole("button", { name: "Try again" }).click();
check("an administrator sends it again", await until(async () => (await list()).list.at(-1).state === "sent"), (await list()).list.at(-1));
const before = issues().length;
sql(`update feedback set state = 'waiting', url = '', next_at = now() where id = ${sent.id}`);
check("the same one twice makes one issue", await until(async () => (await list()).list[0].state === "sent") && issues().length === before && (await list()).list[0].url === sent.url);

// Who can pretend.
await ana.page.goto(`${APP}/shared/${tracker}`);
const frame = (await (await ana.page.waitForSelector("iframe")).contentFrame())!;
await frame.waitForLoadState();
const faked = await frame.evaluate(() => fetch("/", { method: "POST", headers: { "X-Platform-Event": "feedback", X_Platform_Event: "feedback" }, body: '{"id":"9","text":"FAKE","images":[],"context":{}}' }).then((r) => r.text()));
check("a visitor of the app cannot send it feedback", faked === "This app passes feedback on." && !JSON.stringify(issues()).includes("FAKE"), faked);

// What is not taken.
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const send = async (more: object) => (await bruno.who.api("feedback", "POST", { text: "x", ...more })).status;
check("only pictures are taken, and up to four", (await send({ images: [btoa("<svg onload=alert(1)>")] })) === 400 && (await send({ images: Array(5).fill(png) })) === 400 && (await send({ context: { page: "x".repeat(300) } })) === 400);
await ana.who.api("admin/feedback/app", "PUT", { app: "" });
check("with no app it stays here", (await send({ images: [png] })) === 204 && (await list()).list.at(-1).state === "kept" && (await list()).app === "");
await ana.who.api("admin/feedback/app", "PUT", { app: tracker });
await ana.who.api(`programs/${tracker}`, "PATCH", { off: true });
check("a turned off app gets nothing", (await send({})) === 204 && await until(async () => (await list()).list.at(-1).problem === "The app is turned off."), (await list()).list.at(-1));
let last = 204; for (let n = 0; n < 20 && last === 204; n++) last = await send({});
check("nobody floods it", last === 429, last);

for (const share of [[ana, tracker], [bruno, votes]] as const) await share[0].who.api(`shares/${share[1]}`, "DELETE");
sql("delete from feedback; delete from settings where key = 'feedback-app'");
if (add.body?.id) await ana.who.api(`admin/connectors/${add.body.id}`, "DELETE");
sql("delete from connectors where slug = 'tracker'");
await browser.close();
process.exit();
