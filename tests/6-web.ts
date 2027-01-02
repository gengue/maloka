// The web in a real browser (Chrome has to be installed): choosing, the simple way and the advanced one. Needs tests/compose.yaml, after 5-company.ts. With OUT, screenshots go there.
import { chromium } from "playwright-core";
import { APP, call, check, docker, environment, login, pageFor, shot, sql, t3For, until } from "./client.ts";

const browser = await chromium.launch({ channel: "chrome" });
const troubles: string[] = [];
async function open(name: string, mode?: string) {
  const who = await login(`${name}@example.test`);
  if (mode) await who.api("me", "PATCH", { mode });
  const page = await pageFor(browser, who);
  page.on("pageerror", (e) => troubles.push(String(e)));
  // Not ours: Chrome on Linux drops what it is loading when Docker makes a network, and T3 Code sends its measurements while the environment is still off. The 409 is the colleague's change below.
  const known = (text: string) => text.includes("ERR_NETWORK_CHANGED") || /status of 409 .*\/company\/files\//.test(text) || /status of 503 .*\/api\/observability\//.test(text);
  page.on("console", (m) => { const text = `${m.text()} ${m.location().url}`; if (m.type() === "error" && !known(text)) troubles.push(text); });
  page.on("dialog", (d) => d.accept());
  return { page, who };
}
const box = (page) => page.locator("[contenteditable=true]");
const button = (page, name: string) => page.getByRole("button", { name, exact: true });
const team = async (page, item) => { await page.getByRole("button", { name: /^Team:/ }).click(); await page.getByRole("menuitem", { name: item }).click(); };
const setting = (page, name) => page.getByRole("link", { name, exact: true });
const account = async (page, item) => { await page.getByRole("button", { name: /^Account:/ }).click(); await page.getByRole("menuitem", { name: item }).click(); };
const send = async (page, text: string) => { await box(page).click(); await page.keyboard.type(text); await page.keyboard.press("Enter"); };

sql("update users set mode = null where email = 'carla@example.test'");
sql("update feedback set done_at = now() where done_at is null");
const { page, who } = await open("carla");
await page.goto(APP);
check("a new person chooses first", await page.getByText("How do you want to work?").waitFor().then(() => true));
await page.getByRole("button", { name: /^Simple/ }).click();
await box(page).waitFor();
check("then sees a chat, with nothing of git or projects", await page.getByText("What can I help you with?").isVisible() && !/branch|commit|worktree|What should we build/i.test(await page.locator("body").innerText()), await page.locator("body").innerText());
check("the product carries its own name", (await page.title()).includes("Maloka") && !(await page.locator("body").innerText()).includes("T3 Code"));
// From the page as it is sent, because T3 Code adds more of them while it starts.
const preloaded = await page.evaluate(async () => {
  const sent = new DOMParser().parseFromString(await (await fetch("/")).text(), "text/html");
  const links = [...sent.querySelectorAll("link[rel=modulepreload]")].map((link) => link.getAttribute("href")!);
  const logo = sent.querySelector('link[rel=preload][as=image][href="/favicon.svg"]:not([crossorigin])');
  const main = sent.querySelector('link[rel=modulepreload][href^="/assets/main-"]'); // the first that preload.ts adds
  return {
    logoFirst: !!logo && !!main && !!(logo.compareDocumentPosition(main) & Node.DOCUMENT_POSITION_FOLLOWING),
    scripts: await Promise.all(links.map(async (link) => ({ link, status: (await fetch(link)).status }))),
  };
});
check("the browser is told at once to download the main program", preloaded.scripts.every(({ status }) => status === 200) && preloaded.scripts.some(({ link }) => link.startsWith("/assets/main-")), preloaded.scripts);
check("and the logo of the loading screen before it", preloaded.logoFirst);
// The page asks for both at once, so the folder is asked for while the other has no answer yet.
{
  let answer = () => {};
  const held = new Promise<void>((r) => (answer = r));
  await page.route("**/company/me", async (route) => { await held; await route.continue(); });
  const folder = page.waitForRequest((r) => new URL(r.url()).pathname === "/api/projects", { timeout: 5000 }).then(() => true, () => false);
  await page.goto(APP, { waitUntil: "commit" });
  check("the folder is asked for without waiting for who is signed in", await folder);
  answer();
  await box(page).waitFor();
  await page.unroute("**/company/me");
}
await page.getByRole("button", { name: /^Account:/ }).click();
await page.getByRole("menuitem", { name: "Settings", exact: true }).waitFor();
check("a member sees no administration", await page.getByRole("menuitem", { name: "Admin" }).count() === 0);
await page.keyboard.press("Escape");
await send(page, "hello from the web");
check("the chat answers", await page.getByText("ECHO hello from the web").waitFor().then(() => true));
check("and the window's title has the product's plain name, without T3 Code's channel", /Maloka$/.test(await page.title()), await page.title());

// What matters stays in sight: where it works, how much it thinks, what it has open and who helps.
check("it shows where this chat works", await button(page, "Works in: Cloud").isVisible());
check("and how much it thinks, by the model", await page.getByRole("button", { name: /, Default$/ }).first().waitFor().then(() => true));
await send(page, 'CALL subagent {"agent":"general","description":"Look up tides","prompt":"CALL shell {\\"command\\":\\"sleep 25\\",\\"description\\":\\"Wait\\"}"}');
const details = page.locator("[data-thread-details-panel]").first();
const showDetails = async () => { const toggle = button(page, "Details").first(); await toggle.waitFor(); await page.waitForTimeout(500); if (!(await details.isVisible())) await toggle.click(); }; // a notice can have a "Details" too
await showDetails();
check("the details tell of a helper at work", await details.getByText("1 working").waitFor().then(() => true));
check("and nothing of git", !/branch|worktree|commit|repositor/i.test(await details.innerText()), await details.innerText());
await details.getByRole("button", { name: "Open next to the chat" }).click();
check("which opens beside the chat", await page.getByTestId("thread-subagents-panel").getByText("Look up tides").first().waitFor().then(() => true));
await button(page, "Side panel").click();

// What the chat wrote is in its details, and the code only when there is some.
await page.goto(APP);
await send(page, 'CALL write {"path":"/home/node/work/trip/ferries.md","content":"# Ferries"}');
await showDetails();
await details.getByRole("button", { name: "ferries.md" }).click();
check("a file the chat wrote opens from its details", await page.getByRole("treeitem", { name: "ferries.md", selected: true }).waitFor().then(() => true));
await button(page, "Side panel").click();
const git = "git -c user.name=c -c user.email=c@example.test";
await send(page, `CALL shell {"command":"git init -q -b main tides && cd tides && echo one > a.txt && git add . && ${git} commit -qm one","description":"Start"}`);
await page.getByText("DONE (no output").first().waitFor();
await send(page, 'CALL shell {"command":"cd tides && git checkout -qb better && echo two >> a.txt","description":"Change"}');
await showDetails();
const changes = details.getByRole("button", { name: /tides/ });
check("a chat that changes code tells how much", await changes.filter({ hasText: "+1" }).waitFor().then(() => true));
await changes.click();
check("and shows the changes beside it", await page.getByText("a.txt").first().waitFor().then(() => true) && await page.getByText("Changes", { exact: true }).first().isVisible());
await button(page, "Side panel").click();

await page.goto(APP);
await button(page, "Works in: Cloud").click();
await page.getByRole("menuitem", { name: "Add a computer" }).waitFor();
check("a browser does not offer the computer it is on, which it cannot use", (await page.getByRole("menu").getByText("This computer").count()) === 0);
await page.getByRole("menuitem", { name: "Add a computer" }).click();
check("it says how to add one, also this one", await page.getByText("this one or another").waitFor().then(() => true));
await page.keyboard.press("Escape");
await page.getByText("this one or another").waitFor({ state: "detached" }); // until then a click only closes it

const rename = page.getByText("Rename", { exact: true });
for (let n = 0; n < 5 && !(await rename.isVisible()); n++) { // the note above can still be closing, and takes the menu with it
  await page.getByRole("button", { name: /^Menu: hello from the web/ }).first().click({ force: true });
  await rename.waitFor({ timeout: 2000 }).catch(() => {});
}
await rename.click();
await page.keyboard.type("Lighthouse"); await page.keyboard.press("Enter");
check("a chat takes another name", await page.getByRole("link", { name: /Lighthouse/ }).first().waitFor().then(() => true));

// A chat that is finished with leaves the list, and comes back. So does a whole group.
const lighthouse = page.getByRole("link", { name: /Lighthouse/ });
await lighthouse.first().hover();
await button(page, "Done: Lighthouse").click();
check("a chat whose helper still works is not done", await page.getByText("This chat is still working").first().waitFor().then(() => true));
for (let n = 0; n < 20 && !(await button(page, "Undo").isVisible()); n++) {
  await button(page, "Done: Lighthouse").click({ force: true, timeout: 1000 }).catch(() => {});
  await page.waitForTimeout(1500);
}
check("a chat marked as done leaves the list", (await lighthouse.count()) === 0);
await button(page, "Undo").click();
check("and comes back with Undo", await lighthouse.first().waitFor().then(() => true));
await button(page, "Mark all as done").click();
await lighthouse.first().waitFor({ state: "detached" });
await button(page, "Done").click();
check("a group is cleared at once, and its chats are under Done", await lighthouse.first().waitFor().then(() => true));
await button(page, "Menu: Lighthouse").click({ force: true });
await page.getByText("Bring back", { exact: true }).click();
check("from where one comes back", await button(page, "Done: Lighthouse").waitFor({ state: "attached" }).then(() => true));

// The first page tells what waits for them, and what ended while they were elsewhere.
const news = (text: string) => page.getByRole("list", { name: "For you" }).getByRole("link").filter({ hasText: text });
await button(page, "New chat").click();
await send(page, 'CALL shell {"command":"sleep 6; echo done","description":"Wait"}');
await page.getByRole("link", { name: /sleep 6/ }).first().waitFor();
await page.getByRole("link", { name: /Lighthouse/ }).first().click();
await page.getByText("ECHO hello from the web").waitFor();
await page.goto(APP);
await news("Finished").first().waitFor();
await news("Finished").first().click();
await page.waitForURL(/\/\w[\w-]*\/[\w-]+$/);
await page.goto(APP);
await box(page).waitFor();
check("what ended is told until it is read", await news("Finished").first().waitFor({ state: "detached" }).then(() => true));
await page.getByRole("link", { name: /Lighthouse/ }).first().click();
await page.getByText("ECHO hello from the web").waitFor();
const add = button(page, "Add panel surface"); // the panel still has the helper of before in it
if (!(await add.isVisible())) await button(page, "Side panel").click();
await add.click();
await page.getByRole("menuitem", { name: /^Terminal/ }).click();
await page.waitForTimeout(3000); // until its shell is there
await page.keyboard.type("echo typed > typed.txt"); await page.keyboard.press("Enter");
const typed = () => { try { return docker("exec", environment(sql("select id from users where email = 'carla@example.test'")), "cat", "/home/node/work/typed.txt"); } catch { return ""; } };
for (let n = 0; n < 10 && typed() !== "typed"; n++) await page.waitForTimeout(1000);
check("a terminal opens beside the chat, where the chat works", typed() === "typed");
await page.goto(APP);
const theirs = t3For(who.cookie);
await theirs.online;
const asks = await theirs.client.start('CALL shell {"command":"echo tide > tide.txt","description":"Write"}', "deepseek/deepseek-v4.1-flash", "approval-required");
check("and what waits for an answer", await news("Needs your OK").first().waitFor().then(() => true));
await shot(page, "news");
await theirs.client.archive(asks);
theirs.client.close();

await page.getByRole("link", { name: "Marketplace" }).click();
const shelf = (name: string) => page.getByRole("main").getByRole("heading", { name, exact: true });
check("the marketplace shows bots, skills and connections at once", await Promise.all(["Bots", "Skills"].map((name) => shelf(name).waitFor())).then(() => true) && (await button(page, "Connections").count()) === 1);
await page.getByRole("main").getByPlaceholder("Search").fill("tide");
const tide = page.getByRole("listitem").filter({ hasText: "Tide table" });
await tide.getByRole("button", { name: "Add: Tide table" }).click();
check("a skill is added with a click", await tide.getByRole("img", { name: "Added" }).waitFor().then(() => true));
await page.getByRole("main").getByPlaceholder("Search").fill("");
await button(page, "Added").click();
check("and is among what one has", await tide.waitFor().then(() => true));
await tide.getByRole("button", { name: "Tide table", exact: true }).click();
await button(page, "Remove").click();
await page.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).waitFor();
await page.keyboard.press("Escape");
check("it can be taken out", (await who.api("catalog")).body.items.find((item) => item.title === "Tide table").mine === false);
await button(page, "Skills").click();
await tide.getByRole("button", { name: "Add: Tide table" }).click();
await tide.getByRole("img", { name: "Added" }).waitFor();
check("a kind has its own address", page.url().endsWith("/skills#skills") && (await shelf("Bots").count()) === 0);
await button(page, "Bots").click();
await button(page, "Create").click();
await page.getByRole("menuitem", { name: "New bot" }).click();
await page.getByLabel("What should it do?").fill("Tell me the tides every morning");
await button(page, "Continue").click();
await page.getByLabel("Name").waitFor();
check("a bot is written from a sentence", (await page.getByLabel("Name").inputValue()) === "Tide helper" && (await page.getByLabel("Instructions").inputValue()).includes("every morning"));
await page.getByRole("dialog").getByRole("button", { name: "Create" }).click();
const helper = async () => (await who.api("catalog")).body.items.find((item) => item.title === "Tide helper");
await page.getByRole("button", { name: /^Tide helper/ }).first().waitFor();
check("and is theirs alone, with the skills that exist", (await helper()).private && (await helper()).needs.join() === "tide-table");
await who.api(`catalog/${(await helper()).id}`, "DELETE");
// One's own message has the color of the button, where T3 Code's colors for titles and links cannot be read. What is named keeps its color, on the page's background.
await page.goto(APP);
await box(page).click();
await page.keyboard.type("$tide");
await page.getByRole("option", { name: /tide.table/i }).first().waitFor();
await page.keyboard.press("Enter");
await send(page, "for https://example.test");
const mine = page.locator("[data-user-message-bubble]").last();
await mine.getByRole("button", { name: /^Skill tide.table/i }).waitFor();
const looks = await mine.evaluate((bubble) => {
  const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  const light = (color: string) => {
    paint.fillStyle = color; paint.fillRect(0, 0, 1, 1);
    const [r, g, b] = [...paint.getImageData(0, 0, 1, 1).data].map((v) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const style = (part: string) => getComputedStyle(bubble.querySelector(part)!);
  const skill = style("[aria-label^='Skill']"), [dim, bright] = [light(skill.color), light(skill.backgroundColor)].sort((a, b) => a - b) as [number, number];
  return { text: style(".user-message-markdown").color, link: style("a").color, skill: skill.color, contrast: (bright + 0.05) / (dim + 0.05) };
});
check("a link in one's own message has the color of its text, and a skill one of its own that can be read", looks.link === looks.text && looks.skill !== looks.text && looks.contrast >= 4.5, looks);
// As many suggestions as a company usually has, in the window of a small laptop.
const chief = await login("ana@example.test");
await chief.api("admin/settings", "PUT", { prompts: Array.from({ length: 9 }, (_, n) => ({ title: `Write a short update from my work, number ${n + 1}`, text: "Write it" })) });
await page.setViewportSize({ width: 1280, height: 640 });
await page.goto(APP);
const last = page.getByRole("button", { name: /number 9$/ });
await last.waitFor();
await last.scrollIntoViewIfNeeded(); // news of one's chats may be above them
const room = await last.evaluate((card) => { const area = card.parentElement!.parentElement!; return { over: card.parentElement!.offsetHeight - area.clientHeight, below: Math.min(innerHeight, area.getBoundingClientRect().bottom) - card.getBoundingClientRect().bottom }; });
check("nine suggestions fit without being cut", room.over <= 0 && room.below > -1, room);
await page.setViewportSize({ width: 1280, height: 720 });
await chief.api("admin/settings", "PUT", { prompts: [] });
const harborDoes = "Knows the tides and the ships";
await chief.api("catalog", "POST", { groupId: null, kind: "bot", slug: "harbor", title: "Harbor", description: harborDoes, body: "You answer about the harbor.", needs: ["tide-table"], publish: true });
await page.goto(`${APP}/skills#bots`);
await button(page, "Chat: Harbor").click();
await box(page).getByText("Harbor").waitFor();
await page.keyboard.type("who are you"); await page.keyboard.press("Enter");
check("a chat with a bot starts with it", await page.getByText(/ECHO .*bot-harbor.*who are you/s).first().waitFor().then(() => true));
const talk = page.url();
await button(page, "New chat").click();
await page.getByRole("button", { name: /^Harbor\b/ }).click();
check("and goes on from the list of bots", await page.waitForURL(talk).then(() => true));
await page.getByRole("button", { name: "New chat with Harbor" }).click({ force: true });
check("where a new one can start too", await page.waitForURL((url) => url.href !== talk).then(() => true) && await box(page).getByText("Harbor").waitFor().then(() => true));
// A browser that never opened that chat knows whose it is as well.
const other = await pageFor(browser, who); await other.goto(APP);
const talkId = new URL(talk).pathname.split("/").at(-1);
await other.getByRole("link", { name: /Lighthouse/ }).first().waitFor();
check("elsewhere, a chat with a bot is not in the list apart from it", await until(async () => (await other.locator(`a[href*="${talkId}"]`).count()) === 0, 20));
await other.getByRole("button", { name: /^Harbor\b/ }).click();
check("and the bot leads to it", await other.waitForURL(talk).then(() => true));
// One that starts while it is open gets a name of its own, and is still known.
const late = t3For(who.cookie); await late.online;
const started = await late.ask("$bot-harbor how deep is it"); late.client.close();
check("also one that starts elsewhere meanwhile", await until(async () => (await other.evaluate(() => localStorage.getItem("company:chat-bots")))?.includes(started.id), 20));
await other.context().close();
// Pointing at a bot or a chat tells about it, without opening it.
const card = page.locator("[data-slot=tooltip-popup]");
await page.getByRole("button", { name: "Ask Harbor" }).hover();
check("a bot above a new chat says what it does", await card.filter({ hasText: "Harbor" }).filter({ hasText: harborDoes }).waitFor().then(() => true));
await page.getByRole("link", { name: /Lighthouse/ }).first().hover();
check("a chat in the list shows its last answer, how it is and its model", await card.filter({ hasText: /Lighthouse/ }).filter({ hasText: "ECHO" }).filter({ hasText: "Finished" }).waitFor().then(() => true), await card.allInnerTexts());
await page.getByRole("button", { name: /^Harbor\b/ }).hover();
check("and a bot its last chat", await card.filter({ hasText: harborDoes }).filter({ hasText: "ECHO" }).waitFor().then(() => true), await card.allInnerTexts());
await page.mouse.move(700, 5);
// The pin is the bot's, not its chat's: it works for one that a colleague made, and before the first chat.
const harbor = async () => (await who.api("catalog?brief")).body.items.find((item) => item.slug === "harbor");
const harborRow = page.getByRole("button", { name: /^Harbor\b/ }), pinned = harborRow.getByRole("img", { name: "Pinned" });
await button(page, "Menu: Harbor").click({ force: true });
await page.getByRole("menuitem", { name: "Pin", exact: true }).click();
check("a bot is pinned in the sidebar", await pinned.waitFor().then(() => true));
await until(async () => (await harbor()).pinned, 20); // the page shows it before it is sent, and leaving would stop that
await page.goto(`${APP}/skills#bots`);
await button(page, "Unpin: Harbor").waitFor();
check("and is still pinned after a reload, also in the Marketplace", await pinned.isVisible() && (await harbor()).pinned);
await page.goto(talk);
await page.getByRole("button", { name: "About Harbor" }).click();
const about = page.getByRole("dialog").filter({ hasText: harborDoes });
check("the face of a bot in its chat says what it does", await about.waitFor().then(() => true));
await shot(page, "bot-face");
await button(page, "Unpin: Harbor").click();
check("and unpins it, which leaves it in the sidebar while it is in use", await pinned.waitFor({ state: "detached" }).then(() => true) && await harborRow.isVisible());
await about.getByRole("button", { name: "Edit" }).click();
await page.getByLabel("Instructions").waitFor({ state: "attached" }); // closed until asked for
await shot(page, "bot-edit");
check("from there one can change it", (await page.getByLabel("Instructions").inputValue()) === "You answer about the harbor.");
await page.keyboard.press("Escape");
await page.getByLabel("Instructions").waitFor({ state: "detached" });
// One that was added long ago and never used is only in the Marketplace.
await chief.api("catalog", "POST", { groupId: null, kind: "bot", slug: "lagoon", title: "Lagoon", description: "Never asked", body: "You answer about the lagoon.", publish: true });
const lagoon = (await who.api("catalog")).body.items.find((item) => item.slug === "lagoon");
await who.api(`catalog/${lagoon.id}/mine`, "PUT");
await page.reload();
const lagoonRow = page.locator("[data-app-sidebar]").getByRole("button", { name: /^Lagoon\b/ });
check("a bot that was just added is in the sidebar", await lagoonRow.waitFor().then(() => true));
sql(`update installs set at = now() - interval '15 days' where item_id = ${lagoon.id}`);
await page.reload();
await harborRow.waitFor();
check("one that nobody used for two weeks is not, but stays theirs", (await lagoonRow.count()) === 0 && (await who.api("catalog")).body.items.find((item) => item.slug === "lagoon").mine);
await page.getByRole("link", { name: "More bots" }).click();
await button(page, "Pin: Lagoon").click();
check("until it is pinned", await lagoonRow.waitFor().then(() => true));
await chief.api(`catalog/${lagoon.id}`, "DELETE");
// The details grow with what the chat used and kept.
const notice = (method: string, body?: string) => fetch(`${APP}/company/files/holidays.md`, { method, headers: { cookie: chief.cookie }, body });
await notice("PUT", "Closed in January.");
await page.goto(talk);
await box(page).waitFor();
await box(page).click();
await page.keyboard.insertText(`CALL execute ${JSON.stringify({ code: 'return await tools.memory.remember({ text: "The harbor closes at nine", who: "Whole company" })' })}`);
await page.keyboard.press("Shift+Enter");
await page.keyboard.insertText('CALL read {"path":"/company/holidays.md"}');
await page.keyboard.press("Enter");
await showDetails();
check("the details say what the chat saved in the memory", await details.getByText("The harbor closes at nine").waitFor().then(() => true), await details.innerText());
check("and which company files it used", await details.getByText("holidays.md").waitFor({ timeout: 10_000 }).then(() => true, () => false), await details.innerText());
await shot(page, "details-used");
await notice("DELETE");
await page.keyboard.press("Escape");
// What went well becomes a skill of one's own, from the chat's menu.
await button(page, "Menu: Lighthouse").click({ force: true });
await page.getByText("Make a skill").click();
await page.getByLabel("Name").waitFor();
check("a skill is written from a chat", (await page.getByLabel("Name").inputValue()) === "Lamp watch" && /> hello from the web[^]*ECHO/.test(await page.getByLabel("Instructions").inputValue()));
await page.getByRole("dialog").getByRole("button", { name: "Create" }).click();
await page.locator("[data-slot=dialog-popup]").waitFor({ state: "hidden" }); // a notice is a dialog too
const watch = (await who.api("catalog")).body.items.find((item) => item.title === "Lamp watch");
check("and is theirs alone", watch.private && watch.role === "own");
await who.api(`catalog/${watch.id}`, "DELETE");
check("a chat that is too long for the model is not sent to it", (await who.api("catalog/draft/skill", "POST", { chat: "é".repeat(100_001) })).status === 400);
await page.goto(`${APP}/skills#bots`);
await button(page, "Chat: Harbor").click(); // and not asked anything: see the advanced view below
await box(page).getByText("Harbor").waitFor();

await page.getByRole("link", { name: "Automations" }).click();
await page.getByRole("button", { name: /^Weekly report/ }).first().click();
check("a ready automation only needs saving", (await page.getByRole("dialog").locator("textarea").first().inputValue()).length > 20);
await page.keyboard.press("Escape");
// What our editor has no choice for stays as it was.
const OWN = { "New moon": { type: "once", runAt: "2099-01-02T03:04:00.000Z" }, "Net days": { type: "fixed_time", timeOfDay: "07:30", weekdays: [1, 3] } };
const kept = async () => (await call(who, "scheduledTasks.subscribe")).values[0].tasks;
for (const [title, schedule] of Object.entries(OWN)) {
  await call(who, "scheduledTasks.upsert", { id: title, title, prompt: "Say hello", enabled: true, projectId: "work", schedule, workspaceStrategy: { type: "root" }, runtimeMode: "full-access", interactionMode: "default", modelSelection: { instanceId: "opencode", model: "openrouter/deepseek/deepseek-v4.1-flash" } });
  await page.getByRole("main").getByRole("button", { name: `Menu: ${title}` }).click();
  await page.getByRole("menuitem", { name: "Edit" }).click();
  await page.getByRole("dialog").locator("textarea").first().fill("Say hello twice");
  await shot(page, `automation-${schedule.type}`);
  await button(page, "Save").click();
  await page.getByRole("dialog").waitFor({ state: "detached" });
  const after = (await kept()).find((one) => one.id === title);
  check(`editing an automation keeps when it runs: ${schedule.type}`, after?.prompt === "Say hello twice" && JSON.stringify(after.schedule) === JSON.stringify(schedule), after);
  await call(who, "scheduledTasks.delete", { id: title });
}
await button(page, "Add: Morning tides").click();
await page.getByRole("dialog").getByRole("button", { name: "Add", exact: true }).click();
await page.getByRole("main").getByRole("button", { name: "Menu: Morning tides" }).click();
await page.getByText("Run now").click();
check("a company routine runs", await page.getByRole("link", { name: /Morning tides|tide-table/ }).first().waitFor().then(() => true));
await page.getByRole("main").getByRole("button", { name: "Menu: Morning tides" }).click();
await page.getByText("Delete", { exact: true }).click();
check("and goes away", await page.getByText("Tasks that run on their own").waitFor().then(() => true));

const id = sql("select id from users where email = 'carla@example.test'");
docker("exec", environment(id), "sh", "-c", "echo a,b > /home/node/work/list.csv");
await page.getByRole("link", { name: "Library" }).click();
const [file] = await Promise.all([page.waitForEvent("download"), (async () => { await page.getByRole("button", { name: "More: list.csv" }).click(); await page.getByRole("menuitem", { name: "Download" }).click(); })()]);
check("a file downloads", file.suggestedFilename() === "list.csv", file.suggestedFilename());
const [picker] = await Promise.all([page.waitForEvent("filechooser"), button(page, "Upload").click()]);
await picker.setFiles([{ name: "list.csv", mimeType: "text/csv", buffer: Buffer.from("tide,hour\nhigh,0915\n") }]);
await page.getByRole("button", { name: /^list \(2\).csv/ }).click();
check("an uploaded file keeps both, and shows its table", await page.getByRole("dialog").getByText("0915").waitFor().then(() => true));
await page.keyboard.press("Escape");

// A PDF without a word about its type, which is how the environment sends every file.
const pdf = "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF";
docker("exec", environment(id), "sh", "-c", `printf '%s' '${pdf}' > /home/node/work/chart.pdf`);
await page.reload();
let left = false;
page.on("download", () => { left = true; });
await page.getByRole("button", { name: /^chart.pdf/ }).click();
const frame = page.getByRole("dialog").locator("iframe, canvas, embed, object").first();
check("a PDF opens in the page instead of downloading", await frame.waitFor().then(() => page.waitForTimeout(1500)).then(() => !left));
await page.keyboard.press("Escape");

await account(page, "Settings");
await who.api("me", "PATCH", { about: "" });
await page.reload();
await page.getByRole("textbox", { name: "About you" }).fill("I like short answers.");
await button(page, "Save").click();
await page.getByText("Saved").first().waitFor();
check("what they write about themself is kept", (await who.api("me")).body.about === "I like short answers.");
await account(page, "Send feedback");
await page.getByRole("textbox", { name: "Feedback" }).fill("The lamp flickers");
await button(page, "Send").click();
check("feedback is sent", await page.getByText("Sent. Thank you!").first().waitFor().then(() => true));
await setting(page, "AI accounts").click();
check("their own subscriptions can be connected", await page.getByText("ChatGPT account").first().waitFor().then(() => true) && await page.getByText("Claude account").first().waitFor().then(() => true));
await button(page, "Add account").click();
check("so can any assistant T3 Code runs", await page.getByRole("radio", { name: /Grok/ }).waitFor().then(() => true) && await page.getByRole("radio", { name: /Antigravity/ }).isVisible() && await page.getByRole("radio", { name: /Copilot/ }).count() === 0);
await page.getByRole("dialog").getByRole("button", { name: "More" }).click();
check("with those to install by hand under More", await page.getByRole("radio", { name: /Copilot/ }).waitFor().then(() => true, () => false));
await page.keyboard.press("Escape");
await page.getByRole("radio", { name: /Grok/ }).waitFor({ state: "detached" });
await setting(page, "Connections").click();
await button(page, "Add connection").click();
await page.getByRole("combobox", { name: "Type" }).click();
await page.getByRole("option", { name: /^API/ }).click();
await page.getByRole("dialog").getByLabel("Name", { exact: true }).fill("My weather");
await page.getByRole("dialog").getByLabel("Address").fill("https://example.com");
await page.getByRole("dialog").getByLabel("Key", { exact: true }).fill("k");
await button(page, "Add").click();
check("a person adds their own integration", await page.getByRole("button", { name: "Remove: My weather" }).waitFor().then(() => true));
await page.getByRole("button", { name: "Remove: My weather" }).click();
await page.getByRole("button", { name: "Remove: My weather" }).waitFor({ state: "detached" });
// A long list of the company's.
{
  const boss = await login("ana@example.test"), many = ["Amber", "Birch", "Cedar", "Dune", "Ember", "Fjord", "Grove", "Heath", "Islet"];
  for (const title of many) await boss.api("admin/connectors", "POST", { kind: "mcp", title, url: "http://llm:8090/mcp", access: "key" });
  await page.reload();
  const wanted = page.getByRole("searchbox", { name: "Search connections" }), row = (title: string) => page.getByRole("listitem").filter({ hasText: title }), written = page.getByLabel("Your key");
  await wanted.fill("amber");
  await row("Birch").waitFor({ state: "detached" });
  await row("Amber").getByRole("button", { name: "Connect" }).click();
  await written.fill("for-amber");
  await wanted.fill("birch");
  await row("Birch").getByRole("button", { name: "Connect" }).click();
  check("a long list can be searched, and a key written for one is not kept for another", await written.inputValue() === "");
  await wanted.fill("nothing like it");
  check("and says when there is nothing", await page.getByText("Nothing found.").waitFor().then(() => true));
  for (const c of (await boss.api("admin/connectors")).body) if (many.includes(c.title)) await boss.api(`admin/connectors/${c.id}`, "DELETE");
  await page.reload();
}
await setting(page, "New chats").click();
check("how new chats start is a setting in the simple view", await page.getByText("What it may do", { exact: true }).first().waitFor().then(() => true) && !(await page.locator("body").innerText()).includes("Clone"));
await button(page, "More").click();
check("with what few people need under More", await page.getByText("Fallback model").waitFor().then(() => true));
await page.getByLabel("Find a setting").fill("word wrap");
await page.getByRole("button", { name: /^Word wrap/ }).click();
check("and a search finds that too", await page.getByRole("main").getByText("Word wrap", { exact: true }).waitFor().then(() => new URL(page.url()).pathname === "/settings/appearance"));
await page.getByRole("link", { name: "Settings", exact: true }).click();
check("the way back leads to the chats", await box(page).waitFor().then(() => setting(page, "Shortcuts").count()).then((left) => left === 0));
await account(page, "Advanced view");
check("the advanced way is T3 Code's own", await page.locator("h1", { hasText: "What should we build" }).waitFor().then(() => true));
check("a bot that was only opened is not among the drafts", (await page.getByTestId("sidebar-draft-row").filter({ hasText: /harbor/i }).count()) === 0);
await button(page, "Company").click();
await page.getByRole("menuitem", { name: "Marketplace" }).click();
check("with the company's pages at hand", await page.getByPlaceholder("Search").last().waitFor().then(() => true));

await who.api("catalog", "POST", { groupId: null, kind: "skill", slug: "lantern", title: "Lantern", description: "x", body: "x", publish: true });
const admin = (await open("ana", "simple")).page;
await admin.goto(`${APP}/admin`);
const part = async (name: string) => { await admin.goto(`${APP}/admin`); await admin.getByRole("main").getByRole("link", { name, exact: true }).click(); };
check("administration says what each part is for", await admin.getByText("Price lists, guides, policies.").waitFor().then(() => true));
for (const [name, text] of [["People", "bruno@example.test"], ["Reviews", "Lantern"], ["Instructions", "For everyone"], ["Company files", "Nothing here yet"], ["Home screen", "Suggested prompts"], ["Connections", "Add connection"], ["Chat apps", "Connect one, and people can ask"], ["Models", "Prices are for"], ["Chats", "Background compaction"], ["Usage and limits", "Whole company"], ["Activity log", "Signed in"]]) {
  await part(name);
  check(`administration shows ${name.toLowerCase()}`, await admin.getByText(text).first().waitFor().then(() => true));
}

// The company's files: a tree, what is in one, and its text.
const keep = (path: string, text: string) => admin.evaluate(async ([to, body]) => (await fetch(`/company/files/${to}`, { method: "PUT", body })).status, [path, text]);
for (const path of ["piers/north/tone.md", "piers/north/prices.md", "piers/south/tone.md", "handbook.md"]) await keep(path, `# About ${path}\n\nShort words.`);
await part("Company files");
const tree = admin.getByRole("navigation", { name: "Company files" });
const row = (name: string) => tree.getByRole("button", { name });
await row("piers").waitFor();
check("company files are in their folders", (await row("tone.md").count()) === 0 && (await row("handbook.md").count()) === 1);
await row("piers").click();
await row("north").click();
await row("tone.md").click();
check("a click shows what is in one", await admin.getByRole("heading", { name: "About piers/north/tone.md" }).waitFor().then(() => true));
await shot(admin, "company-files");
await button(admin, "Edit").click();
const words = admin.getByLabel("Text of tone.md");
await words.fill("# Calm\n\nLike the harbour.");
await button(admin, "Save").click();
check("and its text can be changed", await admin.getByRole("heading", { name: "Calm" }).waitFor().then(() => true));
await button(admin, "Edit").click();
await words.fill("# Mine");
await keep("piers/north/tone.md", "# Theirs");
await button(admin, "Save").click();
check("a colleague's change meanwhile is not lost, nor the text", await admin.getByRole("alert").filter({ hasText: "Someone changed this file" }).waitFor().then(() => words.inputValue()) === "# Mine");
await button(admin, "Keep mine").click();
check("and the person decides which one stays", await admin.getByRole("heading", { name: "Mine" }).waitFor().then(() => true));
await admin.getByLabel("Search files").fill("south");
check("a search opens the folders", await row("tone.md").waitFor().then(() => row("tone.md").count()) === 1 && (await row("handbook.md").count()) === 0);
for (const path of ["piers/north/tone.md", "piers/north/prices.md", "piers/south/tone.md", "handbook.md"]) await admin.evaluate((to) => fetch(`/company/files/${to}`, { method: "DELETE" }), path);

await part("Home screen");
await admin.getByLabel("Company name").fill("Harbor & Sons");
const picking = admin.waitForEvent("filechooser");
await button(admin, "Logo").click();
await (await picking).setFiles({ name: "logo.svg", mimeType: "image/svg+xml", buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 90 30"><rect width="90" height="30"/></svg>') });
await admin.getByAltText("Logo").waitFor();
await button(admin, "Save").click();
const home = admin.getByRole("button", { name: /^Team:/ });
check("the company's name and logo take the product's place", await home.filter({ hasText: "Harbor & Sons" }).locator("img").waitFor().then(() => true));
const shape = await home.locator("img").evaluate((img: HTMLImageElement) => [img.naturalWidth / img.naturalHeight, img.src.slice(0, 16)]);
check("the logo keeps its proportions, and is a picture without code", shape[0] === 3 && shape[1] === "data:image/webp;", shape);
await button(admin, "Remove logo").click();
await admin.getByLabel("Company name").fill("");
await button(admin, "Save").click();
check("without them, the product's come back", await home.filter({ hasText: "Maloka" }).waitFor().then(() => true));

await part("Models");
await admin.getByRole("button", { name: /^Rename / }).first().click();
await admin.getByLabel("Name", { exact: true }).fill("Harbor AI");
await admin.keyboard.press("Enter");
check("a model takes the company's name", await admin.getByText("Harbor AI", { exact: true }).nth(1).waitFor().then(() => true));
await shot(admin, "models");
await page.goto(APP);
check("which people see where they pick one", await page.getByRole("button", { name: /Harbor AI/ }).first().waitFor({ timeout: 60_000 }).then(() => true));
// First the harness, then its model.
const startWith = admin.locator("section", { hasText: "New chats start with" });
const pick = async (harness, model) => {
  await startWith.getByRole("button").first().click();
  await admin.locator(`[data-model-picker-provider="${harness}"]`).click();
  await admin.locator("[data-model-picker-content]").getByText(model).first().click();
};
await pick("claudeAgent", /Opus/);
check("new chats start with another harness, on each person's account", await startWith.getByText("Each person signs in with their own account").waitFor().then(() => true));
await shot(admin, "start-with");
await page.waitForTimeout(3000);
await page.goto(APP);
check("who has no account there starts with the company's model", await page.getByRole("button", { name: /Harbor AI/ }).first().waitFor({ timeout: 60_000 }).then(() => true) && await page.waitForTimeout(8000).then(() => page.getByRole("button", { name: /Harbor AI/ }).first().isVisible()));
// One that was opened before it was known, which the page keeps in the browser.
const openedBefore = () => page.evaluate(() => {
  let changed = 0;
  const visit = (value) => {
    if (!value || typeof value !== "object") return;
    if (value.modelSelectionByProvider?.opencode) {
      value.modelSelectionByProvider = { claudeAgent: { instanceId: "claudeAgent", model: "claude-opus-5-6" } };
      value.activeProvider = "claudeAgent";
      changed++;
    }
    Object.values(value).forEach(visit);
  };
  const next = Object.entries(localStorage).flatMap(([key, text]) => {
    try { const value = JSON.parse(text), had = changed; visit(value); return changed > had ? [[key, JSON.stringify(value)]] : []; } catch { return []; }
  });
  // The page writes it again when it closes, so this goes after.
  addEventListener("pagehide", () => next.forEach(([key, text]) => localStorage.setItem(key, text)));
  return changed;
});
const before = await openedBefore();
await page.reload();
await page.waitForTimeout(8000);
check("also in a chat that was opened before it was known", before > 0 && await page.getByRole("button", { name: /Harbor AI/ }).first().isVisible(), before);
// And the first message, as soon as there is where to write after the assistant was off.
await openedBefore();
docker("stop", "-t", "1", environment(sql("select id from users where email = 'carla@example.test'")));
await page.reload();
await box(page).waitFor({ timeout: 60_000 });
await send(page, "hello from here");
check("and is answered", await page.getByText(/ECHO .*hello from here/).first().waitFor({ timeout: 60_000 }).then(() => true) && !(await page.locator("body").innerText()).includes("Not logged in"), await page.locator("body").innerText());
await pick("opencode", "Harbor AI");
check("and everyone does again", await startWith.getByText("Paid by the company").waitFor().then(() => true));
await page.goto(APP);
await shot(page, "picker");

// A team, from nothing.
await admin.evaluate(async () => { for (const t of await (await fetch("/company/teams")).json()) if (/^(Harbor|Night) crew$/.test(t.name)) await fetch(`/company/admin/groups/${t.id}`, { method: "DELETE" }); });
await part("Teams");
await admin.getByRole("textbox", { name: "Name", exact: true }).fill("Harbor crew");
await button(admin, "Add team").click();
await admin.getByText("Harbor crew").click();
const crew = admin.locator("details[open]");
await crew.getByPlaceholder("Add people by name or email").fill("bruno");
await crew.getByText("bruno@example.test").first().click();
check("a team is made and filled in the app", await crew.getByText("1 person").waitFor().then(() => true));
await crew.getByLabel("Team name").fill("Night crew");
await crew.getByLabel("Team name").press("Enter");
check("and gets another name", await crew.locator("summary").getByText("Night crew").waitFor().then(() => true));
await shot(admin, "teams");

// Together, in the browser.
const boss = await login("ana@example.test");
for (const s of (await boss.api("me")).body.spaces) if (s.role === "owner") await boss.api(`spaces/${s.id}`, "DELETE");
const shown = (page, text: string) => page.getByText(text).first().waitFor().then(() => true);
await admin.goto(APP);
await box(admin).waitFor();
await team(admin, "New team");
await admin.getByRole("dialog").getByLabel("Name").fill("Night watch");
await button(admin, "Create").click();
check("a new space opens on its members", await shown(admin, "Members"));
await admin.getByLabel("Add people").fill("carla");
await admin.getByRole("button", { name: /carla@example.test/ }).click();
await button(admin, "Add").click();
check("a colleague is added by name", await admin.getByRole("button", { name: "Remove carla@example.test" }).waitFor().then(() => true));
// Its environment is off, as after a while without use: the message waits for it.
const troublesBefore = troubles.length;
docker("stop", "-t", "1", environment((await boss.api("me")).body.spaces.find((s) => s.name === "Night watch").id));
await admin.getByRole("button", { name: "New chat" }).first().click();
await send(admin, "who keeps watch");
check("a message in a space says who wrote it", await admin.getByText(/ECHO .*: who keeps watch/).waitFor({ timeout: 60_000 }).then(() => true));
// Nor is it lost when written before the page knows what the assistant can do.
docker("stop", "-t", "1", environment((await boss.api("me")).body.spaces.find((s) => s.name === "Night watch").id));
await admin.goto(APP);
await box(admin).waitFor({ timeout: 60_000 });
await send(admin, "who lights the lamp");
check("nor is one lost that was written while the page still opens", await admin.getByText(/ECHO .*: who lights the lamp/).waitFor({ timeout: 60_000 }).then(() => true));
// The browser notes that it was off, also when T3 Code sends something while the connection is still closing. Anything else in between still counts.
troubles.push(...troubles.splice(troublesBefore).filter((t) => !/502 \(Bad Gateway\)|WebSocket.*(response code: 502|closed before|already in CLOSING)/.test(t)));

await admin.getByRole("link", { name: /who keeps watch/ }).first().hover();
await admin.getByRole("button", { name: /^Menu: .*who keeps watch/ }).click();
await admin.getByText("Share a copy").click();
await button(admin, "Create link").click();
const link = await admin.getByRole("textbox", { name: "Link", exact: true }).inputValue();
await page.goto(link);
check("a shared chat opens for a colleague", await shown(page, "who keeps watch") && !(await page.locator("body").innerText()).includes("/home/node"));

await page.goto(APP);
await box(page).waitFor();
check("the way back to simple is in sight", await button(page, "Switch to simple view").isVisible());
await button(page, "Switch to simple view").click();
await page.getByText("What can I help you with?").waitFor();
await team(page, "Night watch");
check("a member finds the space's chats", await page.getByRole("link", { name: /who keeps watch/ }).first().waitFor().then(() => true));
await team(page, "Personal");
await page.getByRole("link", { name: /Lighthouse/ }).first().waitFor();
// With many teams there is a search, for the keyboard too.
const many = (await Promise.all([boss, who].map((owner) => Promise.all([1, 2, 3, 4].map(async (n) => ({ owner, id: (await owner.api("spaces", "POST", { name: `Quay ${n} of ${owner === boss ? "ana" : "carla"}` })).body.id }))))).then((made) => made.flat()));
for (const { owner, id } of many) if (owner === boss) await boss.api(`spaces/${id}/members`, "PUT", { email: "carla@example.test", role: "editor" });
await page.goto(APP);
await box(page).waitFor(); // it takes the focus when it appears
await page.getByRole("button", { name: /^Team:/ }).focus();
await page.keyboard.press("Enter");
await page.getByPlaceholder("Find a team").waitFor();
await shot(page, "many-teams");
await page.keyboard.type("quay 3 of ana");
await page.getByRole("menuitem", { name: /^Quay/ }).nth(1).waitFor({ state: "detached" });
await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
check("one of many teams is found by its name", await button(page, "Team: Quay 3 of ana").waitFor().then(() => true));
await team(page, "Personal");
for (const { owner, id } of many) await owner.api(`spaces/${id}`, "DELETE");
await page.goto(APP);
await box(page).waitFor();
await account(page, "Settings");
const note = `Likes lighthouses. ${Date.now()}`;
await setting(page, "Memory").click();
const memory = page.getByRole("textbox", { name: "Memory", exact: true });
await memory.fill(note);
await memory.locator("xpath=ancestor::section").getByRole("button", { name: "Save" }).click();
await page.getByText("Saved").first().waitFor();
check("the memory can be corrected by hand", docker("exec", environment(id), "cat", "/home/node/work/.memory.md").includes(note));
await part("Reviews");
await admin.getByRole("listitem").filter({ hasText: "The lamp flickers" }).getByRole("button", { name: "Done" }).click();
check("an administrator reads feedback and marks it as done", await admin.getByText("The lamp flickers").waitFor({ state: "detached" }).then(() => true));
await part("Chat apps");
await button(admin, "Connect").click();
const desk = admin.getByRole("dialog");
await desk.getByLabel("Name").fill("Desk");
const [chooser] = await Promise.all([admin.waitForEvent("filechooser"), button(admin, "Choose file").click()]);
const robot = await (await fetch(`http://localhost:${process.env.OUTSIDE_PORT ?? 48184}/account`)).text();
await chooser.setFiles({ name: "key.json", mimeType: "application/json", buffer: Buffer.from(robot) });
await desk.getByText("key.json").waitFor();
await desk.getByRole("button", { name: "Connect", exact: true }).click();
check("a chat app is connected", await admin.getByText(/Google Chat · Night watch/).waitFor().then(() => true));
await admin.getByRole("button", { name: "Disconnect: Desk" }).click();
check("and disconnected", await admin.getByText("Nothing here yet").waitFor().then(() => true));
await button(admin, "Connect").click();
await desk.getByLabel("App", { exact: true }).click();
await admin.getByRole("option", { name: "Email" }).click();
await desk.getByLabel("Name").fill("Mailbox");
await desk.getByLabel("Email address of the assistant").fill("helper@example.test");
await desk.getByLabel("App password").fill("secret");
await desk.getByLabel("Mail provider").click();
await admin.getByRole("option", { name: "Another provider" }).click();
await desk.getByLabel("Incoming server").fill("imap://mail:3143");
await desk.getByLabel("Outgoing server").fill("smtp://mail:3025");
await desk.getByLabel("First word of").fill("mx.example.test");
await shot(admin, "mailbox");
await desk.getByRole("button", { name: "Connect", exact: true }).click();
check("a mailbox is connected", await admin.getByText(/Email · Everyone/).waitFor().then(() => true));
await page.goto(`${APP}/you`);
await setting(page, "Devices").click();
check("and people see where to write", await page.getByText("Write to helper@example.test").waitFor().then(() => true));
await shot(page, "connections");

// A T3 Code of the person's own. Here the environment of someone else plays that part, by its link.
const elsewhere = await login("bruno@example.test");
const { link: pairing } = (await elsewhere.api("apps", "POST")).body;
await button(page, "Connect a server").click();
const adding = page.getByRole("dialog");
await adding.getByLabel("Link", { exact: true }).fill("my-server");
await button(adding, "Connect").click();
check("a browser takes only links", await adding.getByRole("alert").filter({ hasText: "That link does not work here" }).waitFor().then(() => true));
await adding.getByLabel("Link", { exact: true }).fill(pairing);
await button(adding, "Connect").click();
const removal = page.getByRole("button", { name: /^Remove / }).last();
check("a server of the person's own is added", await adding.waitFor({ state: "detached" }).then(() => page.getByText("Connected", { exact: true }).waitFor()).then(() => true));
const device = (await removal.getAttribute("aria-label"))!.replace("Remove ", "");
await page.goto(APP);
await button(page, "Works in: Cloud").click();
await page.getByRole("menuitemradio", { name: device }).click();
await page.getByRole("group", { name: "Where it works" }).locator("button[aria-busy=false]", { hasText: device }).waitFor();
await send(page, "hello from my server");
check("a chat works there", await page.getByText("ECHO hello from my server").waitFor().then(() => true));
check("and says so", await button(page, `Works in: ${device}`).isVisible());
const session = async (name) => page.context().addCookies([{ name: "ws_session", value: (await login(`${name}@example.test`)).cookie.split("=")[1]!, domain: "localhost", path: "/", httpOnly: true }]);
const sameBrowser = await page.context().newPage();
await session("ana");
await sameBrowser.goto(APP);
/** Whether the menu of places offers the server. */
const offers = async (tab) => {
  await button(tab, "Works in: Cloud").click();
  await tab.getByRole("menuitem", { name: "Add a computer" }).waitFor();
  const has = (await tab.getByRole("menuitemradio", { name: device }).count()) > 0;
  await tab.keyboard.press("Escape");
  return has;
};
await button(sameBrowser, "Works in: Cloud").waitFor();
await sameBrowser.waitForTimeout(1500);
check("whoever signs in next in that browser does not get it", !(await offers(sameBrowser)));
check("nor in a tab that was open", await page.getByRole("button", { name: "Account: ana" }).waitFor().then(() => button(page, "New chat").click()).then(async () => !(await offers(page))));
await sameBrowser.close();
await session("carla");
await page.goto(APP);
await box(page).waitFor();
await page.goto(`${APP}/you`);
await setting(page, "Devices").click();
await button(page, "Connect a server").click();
await adding.getByLabel("Link", { exact: true }).fill((await elsewhere.api("apps", "POST")).body.link);
await button(adding, "Connect").click();
await button(page, `Remove ${device}`).click();
check("and it can be removed", await button(page, `Remove ${device}`).waitFor({ state: "detached" }).then(() => true));
await elsewhere.api("apps", "DELETE");
await admin.evaluate(() => fetch("/company/me", { method: "PATCH", headers: { "content-type": "application/json" }, body: '{"mode":"advanced"}' }));
await admin.goto(`${APP}/team`);
await admin.getByLabel("Name of the new key").fill("Website");
await button(admin, "Create key").click();
check("a key is made for a program", (await admin.getByLabel("New key", { exact: true }).inputValue()).startsWith("ws_"));
await admin.getByRole("button", { name: "Delete key: Website" }).click();
await admin.evaluate(async () => { for (const c of await (await fetch("/company/admin/channels")).json()) await fetch(`/company/admin/channels/${c.id}`, { method: "DELETE" }); });
await page.goto(`${APP}/connected?state=none`);
check("a sign-in that is not known any more leads back to the connections, and says so", await page.getByRole("alert").filter({ hasText: "Connect again." }).waitFor().then(() => new URL(page.url()).pathname === "/you"), page.url());
await page.goto(`${APP}/settings/appearance`);
await page.getByText("Soft passion fruit").first().waitFor();
check("two themes of ours to choose from", (await page.getByText("Maloka", { exact: true }).count()) > 0 && !/Guava|River|^Passion fruit/m.test(await page.locator("body").innerText()));
await shot(page, "themes");
let lookups = 0;
page.on("request", (r) => new URL(r.url()).pathname === "/company/catalog" && lookups++);
const asked: any[] = [];
page.on("websocket", (socket) => socket.on("framesent", ({ payload }) => asked.push(String(payload))));
await page.goto(APP);
await box(page).waitFor();
await page.waitForTimeout(1500);
check("the bots are asked for once, not by every chat", lookups === 1, lookups);
const chat = page.locator('[data-app-sidebar] li a[href^="/"]').filter({ hasNotText: "Marketplace" }).last();
const chatId = (await chat.getAttribute("href"))!.split("/").pop();
const early = () => asked.some((one) => one.includes("orchestration.subscribeThread") && one.includes(chatId));
const already = early();
await chat.hover();
await page.waitForTimeout(1000);
check("a chat loads while the pointer rests on it, before the click", !already && early(), { already });
check("nothing broke on the way", troubles.length === 0, troubles);
await browser.close();
process.exit();
