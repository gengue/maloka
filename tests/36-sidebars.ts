// The trial of three sidebars, in Chrome: projects, their main chat, moving chats, and what needs the person in all of them.
// Needs TRY_SIDEBARS=bruno@example.test in .env. With OUT, screenshots go there.
import { chromium } from "playwright-core";
import { APP, call, check, login, pageFor, shot, t3For, until } from "./client.ts";

const browser = await chromium.launch({ channel: "chrome" });
const [bruno, carla] = await Promise.all(["bruno", "carla"].map((name) => login(`${name}@example.test`)));
await Promise.all([bruno, carla].map((who) => who!.api("me", "PATCH", { mode: "simple" })));
check("only those on the list may try", (await bruno!.api("me")).body.trySidebars === true && (await carla!.api("me")).body.trySidebars === false);

const t3 = t3For(bruno!.cookie);
await t3.online;
const model = "deepseek/deepseek-v4.1-flash", run = Date.now().toString(36);
const loose = `Loose chat ${run}`, name = `Spring launch ${run}`, goal = `Open on 14 May ${run}`;
await t3.ask(loose);
const groups = async () => new Map<string, any>((await shell()).threads.map((one) => [one.title, one]));

const page = await pageFor(browser, bruno!, { viewport: { width: 1280, height: 800 } });
const troubles: string[] = [];
page.on("pageerror", (e) => troubles.push(String(e)));
page.on("dialog", (d) => d.accept());
const side = page.locator("[data-slot=sidebar-container], [data-slot=sidebar]").first();
const button = (label: string | RegExp) => page.getByRole("button", { name: label, exact: typeof label === "string" });
const link = (text: string) => side.getByRole("link", { name: new RegExp(text) });
const box = page.locator("[contenteditable=true]");
const choose = async (look: string) => {
  await page.goto(`${APP}/you#for-developers`);
  await button(look).click();
  await page.goto(APP);
  await box.waitFor();
};
const go = async (to: string | RegExp) => { await button(/^Project:/).click(); await page.getByRole("menuitem", { name: to }).click(); };
const send = async (text: string) => { await box.click(); await page.keyboard.type(text); await page.keyboard.press("Enter"); await page.getByText(`ECHO ${text}`).first().waitFor(); };

await choose("Rooms");
check("one starts in what has no project", await button("Project: Personal").isVisible() && await link(loose).isVisible());
await go("New project");
await page.getByRole("textbox", { name: "Name" }).fill(name);
await page.getByRole("textbox", { name: "Goal" }).fill(goal);
await button("Create").click();
check("a new project opens its main chat with the goal", await page.getByText(`ECHO ${goal}`).first().waitFor().then(() => true));
check("the sidebar has only what is in it", await button(`Project: ${name}`).isVisible() && await link("Main chat").isVisible() && await link(loose).count() === 0);
await button("New chat").first().click();
check("a new chat says the project it is for", await page.getByRole("heading", { name }).waitFor().then(() => true));
await send(`Find a room ${run}`);
check("and it is in the project", await link(`Find a room ${run}`).waitFor().then(() => true));
check("T3 Code has them in one group, and lets the main chat be", await until(async () => {
  const now = await groups(), main = now.get(name);
  return main && main.group?.id === main.id && now.get(`Find a room ${run}`)?.group?.id === main.id && main.autoSettleDisabledAt != null;
}, 10), [...(await groups()).values()].map(({ id, title, group, ...one }) => ({ id, title, group, settle: Object.keys(one).filter((key) => /settle/i.test(key)) })));
await shot(page, "rooms-project");

await go(/^Personal/);
await link(loose).click({ button: "right" });
await page.getByText("Move to a project").click();
await page.getByRole("dialog").getByRole("button", { name }).click();
check("a chat of before goes into a project", await link(loose).waitFor({ state: "detached" }).then(() => true));
await go(new RegExp(name));
check("where one was before is where one comes back to", await page.getByText(`ECHO Find a room ${run}`).first().waitFor().then(() => true) && await link(loose).isVisible());

await go(/^Personal/);
const inProject = (await groups()).get(loose).id;
await t3.client.send(inProject, `CALL question ${JSON.stringify({ questions: [{ question: "Which pier?", header: "Pier", options: [{ label: "North", description: "" }, { label: "South", description: "" }] }] })}`, model);
await button(/^Needs you/).click();
const ask = side.getByRole("link", { name: new RegExp(`${loose}.*Question · ${name}`) });
check("what needs the person shows from any project", await ask.waitFor().then(() => true));
await button(/^Project:/).click();
check("and the list of projects counts it", await page.getByRole("menuitem", { name: new RegExp(`${name}\\s*1`) }).waitFor().then(() => true));
await shot(page, "rooms-switch");
await page.keyboard.press("Escape");
await ask.click();
check("a click goes there", await button(`Project: ${name}`).waitFor().then(() => true));
check("the main chat cannot be deleted by mistake", await (async () => {
  await link("Main chat").click();
  await button(/^Menu: Spring/).first().click();
  await page.getByRole("menuitem", { name: "Remove" }).waitFor();
  const items = await page.getByRole("menuitem").allInnerTexts();
  await page.keyboard.press("Escape");
  return items.join() === "New chat,Rename,Remove";
})());

await choose("Projects");
check("the other one shows every project, and what has none", await link(name).first().waitFor().then(() => side.getByText("Needs you").waitFor()).then(() => true));
await side.getByRole("link", { name: new RegExp(`${name}$`) }).first().click();
check("the open project shows its chats", await link(`Find a room ${run}`).waitFor().then(() => true));
await shot(page, "projects");
const groupsOn = (on: boolean) => call(bruno!, "server.updateSettings", { patch: { threadGroupsEnabled: on } });
await groupsOn(false);
check("without T3 Code's groups the sidebar is that of today, with every chat", await page.getByRole("link", { name: "More bots" }).waitFor().then(() => true) && await link(`Find a room ${run}`).isVisible() && await link(loose).isVisible());
await groupsOn(true);
check("and with them the projects are back as they were", await button(`Menu: ${name}`).waitFor().then(() => true) && await link(`Find a room ${run}`).isVisible());
await button(`Menu: ${name}`).click();
await page.getByRole("menuitem", { name: "Rename" }).click();
await page.getByRole("textbox", { name: "Name" }).fill(`Summer ${run}`);
await button("Save").click();
check("a project takes another name", await link(`Summer ${run}`).first().waitFor().then(() => true));
await button(`Menu: Summer ${run}`).click();
await page.getByRole("menuitem", { name: "Remove" }).click();
check("taking it away leaves every chat", await until(async () => {
  const all = [...(await groups()).values()].filter(({ title }) => title.includes(run));
  return all.length === 3 && all.every(({ group }) => !group);
}, 10));
await choose("Current");
check("and the sidebar of today is as it was", await button(/^Team:/).isVisible() && await page.getByRole("link", { name: "More bots" }).isVisible());
check("without errors on the page", troubles.length === 0, troubles);
await browser.close();
t3.client.close();
process.exit();

async function shell(): Promise<any> {
  const reply = await t3.fetch("/api/orchestration/shell", { headers: { "x-t3-orchestration-protocol": "2" } });
  if (!reply.ok) throw new Error(`shell: ${reply.status}`);
  return reply.json();
}
