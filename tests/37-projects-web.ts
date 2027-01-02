// Projects, bots and chats in the sidebar of the simple view, in a real browser. Needs tests/compose.yaml, after 5-company.ts. With OUT, screenshots go there.
import { chromium } from "playwright-core";
import { APP, call, check, login, pageFor, shot, t3For, until } from "./client.ts";

const browser = await chromium.launch({ channel: "chrome" });
const troubles: string[] = [];
const who = await login("carla@example.test");
await who.api("me", "PATCH", { mode: "simple" });
// What an earlier run left.
for (const { id: old } of (await who.api("projects")).body) await who.api(`projects/${old}/archived`, "PUT", { archived: true });
const page = await pageFor(browser, who);
page.on("pageerror", (e) => troubles.push(String(e)));
page.on("dialog", (d) => d.accept());
const side = page.locator("[data-app-sidebar]").first();
const box = page.locator("[contenteditable=true]").last();
const button = (name: string | RegExp, at: any = page) => at.getByRole("button", { name, exact: true }).first();
const dialog = page.getByRole("dialog").last();
const shown = (what) => what.waitFor({ timeout: 20_000 }).then(() => true, () => false);
const gone = (what) => what.waitFor({ state: "detached", timeout: 20_000 }).then(() => true, () => false);
const stamp = String(Date.now()).slice(-5), name = `Pier ${stamp}`;
const title = `tide ${stamp}`;

const written = (await who.api("catalog", "POST", { groupId: null, kind: "bot", slug: "keeper", title: "Keeper", description: "Keeps lamps", body: "You keep lamps.", files: {}, private: true, publish: true }));
check("a bot to work with", written.status === 204, written);

await page.goto(APP);
await box.waitFor();
await shot(page, "start");
await button("New project", side).click();
await dialog.getByLabel("Name").fill(name);
await dialog.getByLabel("Goal").fill("Open the pier in spring.");
await button("Icon", dialog).click();
await page.getByPlaceholder("Search all Lucide icons").fill("anchor");
await button("Anchor").click();
await shot(page, "project-icon");
await page.keyboard.press("Escape");
await shot(page, "new-project");
await button("Create", dialog).click();
await page.waitForURL(/\/project-/);
const row = button(new RegExp(`^${name}`), side);
check("a project is made and opens", await shown(row) && await shown(page.getByText("ECHO Open the pier in spring.").first()));
const project = page.url().split("/").at(-1)!;
check("with the icon that was chosen", await until(async () => JSON.stringify((await (await t3For(who.cookie).fetch("/api/projects")).json()).projects.find((p) => p.id === project)?.projectIcon).includes("anchor"), 10));
check("its name is at the top, and the box tells of bots", await shown(page.getByRole("main").getByText(name).first()) && await shown(page.getByText("Ask, or call a bot with @")));
check("it is not among the chats", (await side.getByRole("link", { name: new RegExp(name) }).count()) === 0);

// In a folder that is there, or a new one in it.
await chatFolder();
async function chatFolder() {
  const t3 = t3For(who.cookie); await t3.online;
  const made = await t3.ask(`CALL shell ${JSON.stringify({ command: `mkdir -p plans-${stamp} && echo mine > plans-${stamp}/notes.txt`, description: "x" })}`);
  await button("New project", side).click();
  await button("Folder", dialog).click();
  const choosing = page.getByRole("dialog", { name: "Folder" }), field = choosing.getByRole("combobox");
  const use = choosing.getByRole("button", { name: `Use “plans-${stamp}”` });
  await choosing.getByRole("option", { name: `plans-${stamp}` }).click();
  check("in the cloud a folder that is there can be chosen", await shown(use), made);
  await shot(page, "project-folder-cloud");
  await field.press("Backspace");
  await shown(choosing.getByRole("option", { name: `plans-${stamp}` }));
  await field.press("Backspace");
  check("but none outside of the person's work", await shown(choosing.getByRole("option", { name: `plans-${stamp}` })) && await button("Use folder", choosing).isDisabled());
  await field.fill("/etc/");
  check("nor by writing its path", await shown(choosing.getByText("Only your files can be chosen.")) && (await choosing.getByRole("option").count()) === 0 && await button("Use folder", choosing).isDisabled());
  await field.fill(".");
  check("hidden ones are not offered", (await choosing.getByRole("option", { name: /^\./ }).count()) === 0);
  await field.fill("plans");
  await field.press("Enter");
  await shown(use);
  await field.press("Enter");
  check("the project is called like it", (await dialog.getByLabel("Name").inputValue()) === `plans-${stamp}`);
  await dialog.getByLabel("Goal").fill("Sort the plans.");
  await shot(page, "new-project-folder");
  await button("Create", dialog).click();
  await page.waitForURL((url) => /\/project-/.test(url.pathname) && !url.pathname.endsWith(project));
  check("there its goal waits in the box", await shown(page.locator("[contenteditable=true]", { hasText: "Sort the plans." })) && (await page.getByText("ECHO Sort the plans.").count()) === 0);
  const other = page.url().split("/").at(-1)!;
  const root = (await (await t3.fetch("/api/projects")).json()).projects.find((p) => p.id === other)?.workspaceRoot;
  check("and it works in that folder", root === `/home/node/work/plans-${stamp}`, root);
  await who.api(`projects/${other}/archived`, "PUT", { archived: true });
  await row.click();
  await page.waitForURL((url) => url.pathname.endsWith(project));
  t3.client.close();
}

// A bot in it.
await box.click(); await page.keyboard.type("Hello @keep");
const option = page.getByRole("option", { name: /Keeper/ }).first();
check("@ offers the bots", await shown(option));
await shot(page, "mention");
await option.click();
await page.keyboard.type("light the lamp");
check("and writes its name", /Keeper\s+light the lamp/.test(await box.innerText()), await box.innerText());
await page.keyboard.press("Enter");
check("which is sent as it was written", await shown(page.getByText(/ECHO Hello @Keeper\s+light the lamp/).first()));
await row.hover();
await button(`New chat in ${name}`, side).click();
await page.waitForURL(/\/draft\//);
check("a new chat of the project says so, without the examples", await shown(page.getByRole("heading", { name })) && (await page.getByText("What can I help you with?").count()) === 0);
await shot(page, "new-chat-in-project");
await box.click(); await page.keyboard.type("@keep"); await option.click();
await page.keyboard.type(title); await page.keyboard.press("Enter");
await page.waitForURL((url) => !url.pathname.startsWith("/draft"));
check("starting with a bot, the chat is that bot's", await shown(page.getByRole("button", { name: "About Keeper" })));
check("and it is in the project, not among the chats", (await side.getByRole("link", { name: new RegExp(title) }).count()) === 0);

// What needs the person shows on the project and over the box of its main chat.
const chat = t3For(who.cookie); await chat.online;
const asks = await chat.client.start(`CALL shell {"command":"echo ${stamp} > asks.txt","description":"Write"}`, "deepseek/deepseek-v4.1-flash", "approval-required");
await until(async () => { const r = await chat.fetch("/api/orchestration/shell", { headers: { "x-t3-orchestration-protocol": "2" } }); return (await r.json()).threads.some((t) => t.id === asks); });
await page.goto(`${APP}/`);
check("the first page is a loose chat, also after working in a project", await shown(page.getByText("What can I help you with?")));
const asking = side.getByRole("link", { name: new RegExp(`echo ${stamp}`) }).first();
check("a chat that waits is among the chats", await shown(asking));
await asking.click();
await page.getByRole("main").getByRole("button", { name: /^(Accept|Approve|Allow)/ }).first().click();
await until(async () => { const r = await chat.fetch("/api/orchestration/shell", { headers: { "x-t3-orchestration-protocol": "2" } }); return (await r.json()).threads.find((t) => t.id === asks)?.status === "completed"; });
await button(new RegExp(`^Menu: .*echo ${stamp}`), side).click({ force: true });
await page.getByText("Move to a project", { exact: true }).click();
await shot(page, "move");
await button(name, dialog).click();
check("a chat goes into a project", await gone(asking));
await row.click();
await page.waitForURL(new RegExp(project));
await button("Chats: 2").click();
const list = page.getByRole("list", { name: "Chats" });
check("whose main chat lists all its chats", await shown(list.getByRole("link", { name: new RegExp(title) })) && await shown(list.getByRole("link", { name: new RegExp(`echo ${stamp}`) })));
await shot(page, "project");
await button("Chats: 2").click();
check("only when asked for", await gone(list));

// What a bot asks is answered over the box of the chat that gave it the job, without opening another.
const keeper = (await who.api("catalog")).body.items.find((i) => i.title === "Keeper").slug;
const question = (pier: string) => `CALL question ${JSON.stringify({ questions: [{ question: `Which pier, ${pier}?`, header: "Pier", options: [{ label: "North", description: "" }, { label: "South", description: "" }] }] })}`;
const card = page.getByRole("region", { name: "Keeper needs you" });
const mine = t3For(who.cookie); await mine.online;
void mine.client.send(project, `CALL execute ${JSON.stringify({ code: `return await tools.bots.ask_bots(${JSON.stringify({ jobs: [{ bot: keeper, request: question(stamp) }] })})` })}`, "deepseek/deepseek-v4.1-flash");
check("while it works, the sidebar says who", await shown(row.getByText("Working · Keeper")) || await shown(row.getByText("Question · Keeper")));
check("what a bot asks is over the box of the main chat", await card.getByText(`Which pier, ${stamp}?`).waitFor({ timeout: 60_000 }).then(() => true, () => false));
check("and the sidebar says it in a line", await shown(row.getByText("Question · Keeper")));
await shot(page, "question");
await card.getByRole("button", { name: /North/ }).click();
check("answered there, the bot goes on and its card leaves", await gone(card) && await shown(page.getByText(/North/).last()) && page.url().endsWith(project));
check("and the line too, once there is nothing to say", await gone(row.getByText(/Keeper/)));
await mine.client.send(project, question("own"), "deepseek/deepseek-v4.1-flash");
check("what the chat itself asks is there once", await shown(page.getByText("Which pier, own?").first()) && (await page.getByRole("region", { name: /needs you$/ }).count()) === 0 && await shown(row.getByText("Question", { exact: true })));
await shot(page, "question-own");
await page.getByRole("main").getByRole("button", { name: /South/ }).first().click();
check("and is answered as ever", await gone(row.getByText("Question", { exact: true })));
mine.client.close();

// T3 Code only sends the last 25 that are done by itself.
const command = async (body: object) => { const said = await call(who, "orchestration.dispatchCommand", { commandId: crypto.randomUUID(), ...body }); if (said.exit?._tag !== "Success") throw new Error(JSON.stringify(said).slice(0, 400)); };
for (let n = 0; n < 30; n++) {
  const threadId = `old-${stamp}-${n}`;
  await command({ type: "thread.create", threadId, projectId: project, title: `Old ${n}`, titleRenamed: true, createdBy: "user", creationSource: "web", modelSelection: { instanceId: "opencode", model: "openrouter/deepseek/deepseek-v4.1-flash" }, runtimeMode: "full-access", interactionMode: "default", branch: null, worktreePath: null });
  await command({ type: "thread.settle", threadId, expectedLatestRunId: null });
}
const other = await pageFor(browser, who); // a browser that does not know them yet
await other.goto(page.url());
await button("Chats: 33", other).click();
const all = other.getByRole("list", { name: "Chats" });
await all.getByRole("button", { name: / more$/ }).click();
check("the older ones are there when asked for", await until(async () => (await all.getByRole("link").count()) === 33, 20), await all.getByRole("link").count());
await other.close();

// What it is.
await button("About this project").click();
check("its goal can be read and changed", (await dialog.getByLabel("Goal").inputValue()) === "Open the pier in spring.");
await shot(page, "about");
await dialog.getByLabel("Goal").fill("Open the pier in summer.");
await dialog.getByLabel("Name").fill(`${name} B`);
await button("Save", dialog).click();
check("and its name", await shown(button(new RegExp(`^${name} B`), side)) && (await who.api("projects")).body.find((p) => p.id === project).goal === "Open the pier in summer.");
await button("About this project").click();
await button("Add an automation", dialog).click();
await button(/Weekly report/, dialog).click(); // an example stays in the project
await dialog.getByLabel("Name").fill(`Check ${stamp}`);
await dialog.getByLabel("What should the assistant do?").fill("Look at the pier.");
await shot(page, "automation");
await button("Save", dialog).click();
check("an automation of the project says so", await shown(page.getByRole("listitem").filter({ hasText: `Check ${stamp}` }).getByText(`${name} B`)));
await row.click();
await button("About this project").click();
check("and is in what the project is", await shown(dialog.getByText(`Check ${stamp}`)));

// Put away.
await button("Archive project", dialog).click();
await shot(page, "archive");
await button("Archive", dialog).click();
await page.getByRole("dialog").waitFor({ state: "detached" });
check("an archived project leaves the sidebar", await gone(row));
await page.goto(`${APP}/automations`);
await page.getByRole("heading", { name: "Automations" }).first().waitFor();
check("with its automations", await gone(page.getByText(`Check ${stamp}`)));
await button(/ archived$/, side).click();
await row.click();
check("its chats can be read, and not written in", await shown(button("Restore")) && !(await box.isVisible()));
await shot(page, "archived");
await button("Restore").click();
check("and it comes back", await shown(box) && await shown(button(`New chat in ${name} B`, side)));
await page.goto(`${APP}/library#files`);
await button(new RegExp(`^(Menu|More).*${name}`)).click();
check("its folder is not deleted with the files", (await page.getByRole("menuitem", { name: "Delete" }).count()) === 0);
await page.keyboard.press("Escape");

// On a phone.
const phone = await pageFor(browser, who, { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
phone.on("pageerror", (e) => troubles.push(String(e)));
await phone.goto(page.url().replace(/\/library.*/, `/`));
await phone.getByRole("button", { name: /sidebar/i }).first().click();
const drawer = phone.locator("[data-app-sidebar], [data-mobile=true]").last();
await drawer.getByRole("button", { name: new RegExp(`^${name} B`) }).first().waitFor();
await shot(phone, "phone-sidebar");
await drawer.getByRole("button", { name: new RegExp(`^${name} B`) }).first().click();
await phone.waitForURL(/\/project-/);
await phone.getByRole("button", { name: /^Chats: / }).click();
check("on a phone it is the same", await phone.getByRole("list", { name: "Chats" }).getByRole("link").first().waitFor().then(() => true) && await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
await shot(phone, "phone-project");
await phone.getByRole("button", { name: "About this project" }).click();
await phone.getByRole("button", { name: "Add a repository" }).click();
check("nor does choosing a repository leave the screen", await phone.getByRole("dialog", { name: "Repositories" }).boundingBox().then((b) => b !== null && b.x >= 0 && b.x + b.width <= 390 && b.y >= 0 && b.y + b.height <= 844));
await shot(phone, "phone-repos");
await phone.goto(page.url().replace(/\/library.*/, `/`));
await phone.getByRole("button", { name: /sidebar/i }).first().click();
await drawer.getByRole("button", { name: "New project" }).click();
await phone.getByRole("button", { name: "Folder", exact: true }).click();
const folders = phone.getByRole("dialog", { name: "Folder" });
await folders.getByRole("option").first().waitFor();
check("nor choosing a folder", await folders.boundingBox().then((b) => b !== null && b.x >= 0 && b.x + b.width <= 390 && b.y >= 0 && b.y + b.height <= 845));
await shot(phone, "phone-folder");

await who.api(`projects/${project}/archived`, "PUT", { archived: true });
for (const item of (await who.api("catalog")).body.items) if (item.title === "Keeper") await who.api(`catalog/${item.id}`, "DELETE");
check("nothing went wrong in the page", troubles.length === 0, troubles);
await browser.close();
process.exit();
