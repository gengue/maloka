// The assistant's screen: who can open it, who has control, that an open one keeps the environment on, and the viewer in Chrome (it has to be installed). Needs
// tests/compose.yaml and an image from scripts/images.sh screen. Takes about four minutes. With OUT, screenshots go there.
import { mkdirSync } from "node:fs";
import { APP, check, docker, environment, login, RealSocket, sql, t3For, type Person } from "./client.ts";

const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
const [ana, bruno, carla] = await Promise.all(["ana", "bruno", "carla"].map((n) => login(`${n}@example.test`)));
const id = Object.fromEntries((await ana.api("admin/people")).body.people.map((p) => [p.email.split("@")[0], p.id]));
const on = (who: string) => docker("ps", "--format", "{{.Names}}").split("\n").includes(environment(id[who]));
const inside = (who: string, cmd: string) => docker("exec", environment(id[who]), "sh", "-c", cmd);
const turn = (who: string, yes, as = ana) => as.api(`admin/people/${id[who]}/screen`, "PUT", { on: yes });

/** Opens the screen like a page would, or says how it was refused. */
async function look(who: Person | null, { origin = APP, query = "" } = {}) {
  const socket = new RealSocket(`${APP.replace("http", "ws")}/company/screen${query}`, { headers: { ...(who && { cookie: who.cookie }), origin } } as never);
  const states: any[] = [];
  socket.binaryType = "arraybuffer";
  let closed = false;
  socket.onmessage = ({ data }) => typeof data === "string" && states.push(JSON.parse(data));
  socket.onclose = () => (closed = true);
  const opened = await new Promise<any>((r) => { socket.onopen = () => r(true); socket.onerror = () => r(false); });
  for (let i = 0; opened && !states.length && i < 100; i++) await sleep(0.05);
  return { opened, state: () => states.at(-1), closed: () => closed, control: (yes) => socket.send(JSON.stringify({ control: yes })), close: () => socket.close() };
}

// ---- Permissions ----
check("an administrator is offered it, as the server has its programs", (await ana.api("admin/people")).body.screens === true);
await turn("bruno", false); // left on by a run that did not end
check("off at first", (await bruno.api("me")).body.screen === false && !(await look(bruno)).opened);
check("only an administrator turns it on", (await turn("bruno", true, bruno)).status === 403 && (await fetch(`${APP}/company/admin/people/${id.bruno}/screen`, { method: "PUT", body: '{"on":true}' })).status === 401);
const made = await ana.api("spaces", "POST", { name: "Lighthouse" });
const space = made.body?.id ?? Number(sql("select id from users where space order by id desc limit 1"));
const refused = await ana.api(`admin/people/${space}/screen`, "PUT", { on: true });
check("a team space cannot have one", refused.status === 400 && /Team spaces/.test(refused.body.error), refused);
check("and is not offered one even if the data says so", (sql(`update environments set screen = true where user_id = ${space}`), (await ana.api("me", "GET", undefined, space)).body.screen === false && !(await look(ana, { query: `?space=${space}` })).opened));
sql(`update environments set screen = false where user_id = ${space}`);

check("turned on", (await turn("bruno", true)).status === 204 && (await bruno.api("me")).body.screen === true);
await ana.api(`admin/people/${id.bruno}/stop`, "POST"); // one left on by another suite would only change once it has nothing to do
const b = t3For(bruno.cookie);
await b.online;
for (let i = 0; i < 40 && !docker("inspect", "-f", "{{.Config.Image}} {{.HostConfig.Memory}}", environment(id.bruno)).startsWith("workspace-env"); i++) await sleep(1);
const made1 = docker("inspect", "-f", "{{.Config.Image}} {{.HostConfig.Memory}}", environment(id.bruno));
check("its environment has the programs and more memory", /-screen 4294967296$/.test(made1), made1);
const files = ["opencode.json", "codex.toml", "claude-mcp.json", "RULES.md"].map((f) => inside("bruno", `cat /catalog/${f}`));
check("the three harnesses get the tools", files.slice(0, 3).every((f) => f.includes("/opt/screen/mcp.py")) && files[3].includes("You have a screen"));
const other = t3For(ana.cookie);
await other.online;
check("nobody else does", !docker("inspect", "-f", "{{.Config.Image}} {{.HostConfig.Memory}}", environment(id.ana)).includes("-screen") && inside("ana", "grep -rl /opt/screen /catalog || true") === "" && !(await look(ana)).opened);
other.client.close();
check("without a session it does not open", !(await look(null)).opened);
check("nor from another site", !(await look(bruno, { origin: "https://evil.test" })).opened && !(await look(bruno, { origin: "" })).opened);
const direct = await fetch(`${APP}/company/screen`, { headers: { cookie: bruno.cookie, origin: APP } });
check("a plain request gets nothing from it", direct.status >= 400, direct.status);
const token = inside("bruno", "cat /handoff/screen");
const answers = JSON.stringify([(await bruno.api("me")).body, (await ana.api("admin/people")).body]);
check("its password stays inside", token.length === 64 && !answers.includes(token));
const from = (name: string, at) => { try { return docker("exec", environment(id[name]), "node", "-e", `require("net").connect({host:"${at}",port:6080,timeout:2000}).on("connect",()=>{console.log("OPEN");process.exit()}).on("timeout",()=>process.exit()).on("error",()=>process.exit())`); } catch { return ""; } };
const address = docker("inspect", "-f", "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}", environment(id.bruno));
check("another environment does not reach it", from("ana", address) === "");

// ---- Watching, control and the chat that uses it ----
const watching = await look(bruno);
check("its owner watches it", watching.opened && watching.state()!.control === null, watching.state());
const use = (tool: string, args = {}) => `CALL execute ${JSON.stringify({ code: `return JSON.stringify(await tools.screen.${tool}(${JSON.stringify(args)})).slice(0, 300)` })}`;
const first = await b.ask(use("windows"));
check("the assistant uses it", !first.error && /nothing/.test(first.text), first);
await sleep(0.5);
const name = watching.state()!.chat;
const chat = await bruno.api(`screen/chat/${encodeURIComponent(name)}`);
check("one knows which chat has it", chat.body.id === first.id, [name, chat, first.id]);
check("a chat that does not exist is not found", (await bruno.api("screen/chat/ses_none")).status === 404);
check("nor someone else's", (await carla.api(`screen/chat/${encodeURIComponent(name)}`)).status === 404);
watching.control(true);
for (let i = 0; watching.state()!.control !== "me" && i < 30; i++) await sleep(0.1);
check("the person takes control", watching.state()!.control === "me", watching.state());
const held = await b.ask(use("click", { x: 5, y: 5 }), first.id);
check("then the assistant's tools are refused", /person has control/i.test(held.text), held);
watching.close();
await sleep(0.5);
const back = await look(bruno);
check("closing the page gives it back", back.state()!.control === null, back.state());

// ---- It counts as activity ----
b.client.close();
const started = docker("inspect", "-f", "{{.State.StartedAt}}", environment(id.bruno));
await ana.api("catalog", "POST", { everyone: true, groupId: null, kind: "context", slug: "", description: "", body: `Changed at ${Date.now()}.`, publish: true });
await sleep(130);
check("an open screen keeps it on, and is not cut to start again", on("bruno") && !back.closed() && docker("inspect", "-f", "{{.State.StartedAt}}", environment(id.bruno)) === started);

// ---- The viewer, in a real browser ----
const { chromium } = await import("playwright-core");
const out = process.env.OUT;
if (out) mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const place = (await (await fetch(`${APP}/.well-known/t3/environment`, { headers: { cookie: bruno.cookie } })).json()).environmentId;
for (const [mode, width, from] of [["simple", 1440, "Details"], ["advanced", 1440, "Side panel"], ["simple", 390, "Side panel"], ["advanced", 390, "Side panel"]] as const) {
  const label = `${mode} ${width}`;
  await bruno.api("me", "PATCH", { mode });
  const context = await browser.newContext({ locale: "en-US", viewport: { width, height: 860 }, hasTouch: width < 500, isMobile: width < 500 });
  await context.addCookies([{ name: "ws_session", value: bruno.cookie.split("=")[1], domain: "localhost", path: "/", httpOnly: true }]);
  const page = await context.newPage();
  page.setDefaultTimeout(45_000);
  const troubles: string[] = [];
  page.on("pageerror", (e) => troubles.push(String(e)));
  await page.goto(`${APP}/${place}/${first.id}`);
  try {
    if (from === "Details") {
      const details = page.locator("[data-thread-details-panel]").first();
      await page.getByRole("button", { name: "Details", exact: true }).waitFor();
      if (!(await details.isVisible())) await page.getByRole("button", { name: "Details", exact: true }).click();
      await details.getByRole("button", { name: "More" }).click();
      await page.getByRole("menuitem", { name: "Screen" }).click();
    } else {
      await page.getByRole("button", { name: "Side panel", exact: true }).or(page.getByRole("button", { name: /right panel/i })).first().click();
      await page.getByRole("button", { name: /^Screen/ }).or(page.getByRole("menuitem", { name: /^Screen/ })).first().click();
    }
    await page.getByRole("button", { name: "Take control" }).waitFor();
  } catch (error) {
    check(`${label}: the screen opens from ${from}`, false, String(error).slice(0, 400));
    if (out) await page.screenshot({ path: `${out}/screen-${mode}-${width}.png` });
    await context.close();
    continue;
  }
  const take = page.getByRole("button", { name: "Take control" });
  await take.waitFor();
  await page.waitForFunction(() => document.querySelector<HTMLCanvasElement>("section[aria-label=\"Assistant's screen\"] canvas")?.width === 1280);
  inside("bruno", "DISPLAY=:101 xdotool mousemove 3 3");
  const canvas = page.locator("section[aria-label=\"Assistant's screen\"] canvas");
  const pointer = () => inside("bruno", "DISPLAY=:101 xdotool getmouselocation").match(/x:(\d+) y:(\d+)/)!.slice(1).map(Number);
  await canvas.click({ position: { x: 100, y: 60 } });
  await sleep(0.4);
  check(`${label}: watching moves nothing`, pointer().join() === "3,3", pointer());
  await take.click();
  await page.getByText("You have control. The assistant's screen tools are paused.").waitFor();
  await canvas.click({ position: { x: 100, y: 60 } });
  await sleep(0.4);
  check(`${label}: with control the mouse works`, pointer().join() !== "3,3", pointer());
  if (out) await page.screenshot({ path: `${out}/screen-${mode}-${width}.png` });
  await page.getByRole("button", { name: "Give back" }).click();
  await take.waitFor();
  check(`${label}: nothing broke in the page`, troubles.length === 0, troubles);
  await context.close();
}
await browser.close();

// ---- Off again ----
const last = await look(bruno);
await turn("bruno", false);
await sleep(1);
check("turning it off closes it", last.closed() && !(await look(bruno)).opened && (await bruno.api("me")).body.screen === false);
await turn("bruno", true);
const gone = await look(bruno);
await ana.api(`admin/people/${id.bruno}`, "PATCH", { disabled: true });
for (let i = 0; !gone.closed() && i < 40; i++) await sleep(1);
check("losing access closes it", gone.closed());
await ana.api(`admin/people/${id.bruno}`, "PATCH", { disabled: false });
process.exit();
