// The pictures of the README and the documentation, of an invented company, in light mode. Run by scripts/screenshots.sh.
import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium, type Page } from "playwright-core";
import { APP, call, docker, environment, login, pageFor, sql, t3For, until, type Person } from "./client.ts";

const out = new URL("../docs/images/", import.meta.url);
const [ana, bruno, carla] = await Promise.all(["ana", "bruno", "carla"].map((name) => login(`${name}@example.test`))) as [Person, Person, Person];
const only = process.argv.slice(2);

const BOTS = [
  { title: "Travel planner", icon: "face:tucan:natural:auto", description: "Compares ferries, trains and hotels, and drafts the booking", starters: ["Compare the three ferry offers and recommend one"] },
  { title: "Welcome host", icon: "face:titi:natural:auto", description: "Prepares the first week of new colleagues", starters: ["Draft a welcome email for the new colleagues"] },
  { title: "Number cruncher", icon: "face:oso:natural:auto", description: "Turns spreadsheets into short reports with charts", starters: ["What changed in last month's sales?"] },
  { title: "Contract reader", icon: "face:chiguiro:natural:auto", description: "Finds dates, prices and risks in a contract", starters: ["What can we cancel, and until when?"] },
  { title: "Translator", icon: "face:guacamaya:natural:auto", description: "Translates in the words that the company uses", starters: ["Translate this letter into Spanish"] },
];
const SKILLS = [
  { title: "House style", everyone: true, description: "Write the way the company writes, in English and Spanish" },
  { title: "Meeting notes", description: "Turn a recording or rough notes into decisions and next steps" },
  { title: "Invoice check", description: "Compare an invoice with its order before it is paid" },
  { title: "Holiday policy", description: "Answer questions about days off and vacation" },
  { title: "Slides", description: "Make a presentation from notes, with our colors" },
  { title: "Safety report", description: "Write down what happened on a boat, step by step" },
  { title: "Reply to a complaint", description: "Answer an unhappy customer by email, politely and with a solution" },
  { title: "Weekly numbers", description: "Turn the week's bookings into a chart and three sentences" },
];
const CHATS = ["Make a page with the checks before a boat leaves", "$bot-welcome-host Make a page for the first week of a new colleague", "$bot-number-cruncher Show on a page where our guests come from",
  "Make a page with the winter timetable", "Make a page with the autumn bookings", "$bot-travel-planner Make a page that invites everyone to the team day", "Summarize yesterday's customer calls", "How were bookings this autumn? Show me"];
/** These wait for the person or go on working while the pictures are taken. */
const OPEN = ["Check the 214 invoices of November against their orders", "Book the room for the board meeting"];
const PLAN = "Plan the team day on 14 May: ferry, invitation and budget";
const CODE = "Groups of 20 or more should get 10% off. Add a test too.";
const slug = (title: string) => title.toLowerCase().replaceAll(" ", "-");

await company();
// Without the flag, Chrome draws half of a chart in a chat when the picture has two dots for each pixel.
const browser = await chromium.launch({ channel: "chrome", args: ["--disable-features=IsolateSandboxedIframes"] });
mkdirSync(out, { recursive: true });
const shot = async (name: string, who: Person, path: string, ready: (page: Page) => Promise<unknown>, clip?: { x: number; y: number; width: number; height: number }) => {
  if (only.length > 0 && !only.includes(name)) return;
  const page = await pageFor(browser, who, { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: "light", timezoneId: "UTC", reducedMotion: "reduce" });
  page.setDefaultTimeout(60_000);
  await page.goto(`${APP}${path}`);
  await ready(page);
  await page.waitForTimeout(2500); // fonts, faces and what slides in
  writeFileSync(new URL(`${name}.webp`, out), await webp(await page.context().newPage(), await page.screenshot({ clip })));
  await page.context().close();
  console.log(name);
};
const says = (text: string) => (page: Page) => page.getByText(text).last().waitFor();
await shot("assistant", bruno, "/", async (page) => { await page.getByRole("button", { name: "Assistant" }).first().click(); await says("I will tell you when they finish")(page); });
await shot("chat", bruno, "/", async (page) => { await page.getByRole("link", { name: /bookings this autumn/ }).first().click(); await says("carried the season")(page); await page.locator("iframe").waitFor(); });
await shot("project", bruno, "/", async (page) => { await page.getByRole("button", { name: /^Evening tours/ }).first().click(); await says("I would start with the price")(page); await page.getByRole("list", { name: "Chats" }).getByText("Translate the page").waitFor(); await page.getByRole("region", { name: "Travel planner needs you" }).waitFor(); });
await shot("library", bruno, "/library#pages", says("Before the boat leaves"));
await shot("marketplace", bruno, "/skills", says("Invoice check"));
await shot("usage", ana, "/admin#usage", says("Monthly limits"));
await shot("developers", carla, "/", async (page) => { await page.getByText(/10% off/).first().click(); await says("Both tests pass")(page); await page.getByRole("button", { name: /^Changes/ }).first().click(); for (const file of ["src/price.ts", "test/price.test.ts"]) await page.getByRole("button", { name: `Expand ${file}` }).click(); });
await shot("new-project", bruno, "/", async (page) => {
  await page.getByRole("button", { name: "New project" }).first().click();
  const making = page.getByRole("dialog", { name: "New project" });
  await making.getByLabel("Name").fill("Spring season");
  await making.getByLabel("Goal").fill("Every trip of the spring has a price, a guide and a page by 1 February.");
  await making.getByRole("button", { name: "Folder" }).click();
  await page.getByRole("option", { name: "boat-checks" }).waitFor();
  await page.getByRole("combobox").fill("bo");
  await page.getByRole("button", { name: "Use “boat-checks”" }).waitFor();
}, { x: 352, y: 120, width: 576, height: 560 });
// What only the documentation shows, made here so that the pictures above stay calm.
const space = await together();
await shot("automations", bruno, "/automations", says("Harbor news"), { x: 320, y: 0, width: 960, height: 700 });
await shot("places", bruno, "/", async (page) => {
  // Two computers, without starting them.
  const list = [["Office computer", true, 0], ["Laptop", false, 3]].map(([name, online, hours], id) => ({ id: id + 1, name, online, this: false, ready: true, remote: true, environment: `computer-${id}`, address: "", createdAt: new Date(), usedAt: new Date(Date.now() - Number(hours) * 3_600_000) }));
  await page.route("**/company/computers", (route) => route.fulfill({ json: { offered: true, list } }));
  await page.reload();
  await page.getByRole("button", { name: /^Works in/ }).click();
  await says("Add a computer")(page);
}, { x: 400, y: 60, width: 800, height: 500 });
await shot("people", ana, "/admin#people", async (page) => { await page.getByPlaceholder("Search by name or email").fill("elif"); await page.getByText("Elif Aydin").click(); await says("Monthly limit")(page); }, { x: 320, y: 0, width: 960, height: 580 });
await shot("memory", ana, "/admin#memory", async (page) => {
  // Two groups of a chat app, without signing in to one.
  const groups = [["Harbor desk", 214, 9], ["Trips", 131, 6]].map(([name, messages, notes], id) => ({ id, place: `spaces/${id}`, name, messages, notes, active: true, readAt: new Date(), trouble: "", usd: 0.04 }));
  await page.route("**/company/admin/listening", (route) => route.fulfill({ json: { working: false, groups } }));
  await page.route("**/company/admin/listening/open", (route) => route.fulfill({ json: [{ title: "Google Chat", places: "spaces/", connector: 1, connected: true, trouble: "", groups: [...groups, { place: "spaces/9", name: "Announcements" }].map(({ place, name }) => ({ place, name, everyone: true })) }, { title: "Slack", places: "slack:", connector: 0, connected: false, trouble: "", groups: [] }] }));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.reload();
  await says("Harbor desk")(page);
}, { x: 320, y: 0, width: 960, height: 900 });
await shot("team-files", bruno, `/library#files/${await teamFiles()}`, async (page) => {
  // Two repositories, without a GitLab.
  const list = [["handbook", true, 2], ["timetable", false, 2]].map(([name, decisions, minutes], id) => ({ id, name, decisions, url: `https://git.example.test/${name}`, at: new Date(Date.now() - Number(minutes) * 60_000), problem: "", connect: false }));
  await page.route("**/company/teams/*/repos", (route) => route.fulfill({ json: list }));
  await page.reload();
  await says("handbook")(page);
}, { x: 320, y: 0, width: 960, height: 640 });
await shot("teams", bruno, `/?space=${space}`, async (page) => { await page.setViewportSize({ width: 960, height: 800 }); await page.getByRole("link", { name: /60 kids/ }).first().click(); await says("The email is ready")(page); await page.getByRole("button", { name: /^Team:/ }).click(); await says("Team settings")(page); }, { x: 0, y: 0, width: 960, height: 520 });
await browser.close();
process.exit();

async function teamFiles() {
  const [id, team] = sql("select id, name from groups where id in (select group_id from group_members m join users u on u.id = m.user_id where u.email = 'bruno@example.test') limit 1").split("|");
  sql(`insert into group_members (group_id, user_id) select ${id}, id from users where email = 'carla@example.test' on conflict do nothing`);
  for (const [who, path] of [[carla, "Offers/Spring groups.docx"], [bruno, "Price list 2027.xlsx"], [carla, "How we answer schools.md"], [bruno, "Safety on board.pdf"]] as const) {
    const { status } = await who.api(`teams/${id}/files/${encodeURIComponent(path).replaceAll("%2F", "/")}`, "PUT", { path });
    if (status >= 300) throw new Error(`No file for ${team}: ${status}`);
  }
  return id;
}

async function together() {
  const daily = { type: "fixed_time", timeOfDay: "08:00", weekdays: [1, 2, 3, 4, 5] }, monday = { ...daily, timeOfDay: "09:00", weekdays: [1] };
  for (const [title, prompt, schedule, enabled] of [["Bookings of the day", "List the groups that arrive today.", daily, true], ["Week in numbers", "Compare the bookings of last week with the week before.", monday, true], ["Unpaid invoices", "Find the invoices that are more than 30 days old.", { ...monday, weekdays: [5] }, false]])
    await call(bruno, "scheduledTasks.upsert", { id: title, title, prompt, enabled, projectId: "work", schedule, workspaceStrategy: { type: "root" }, runtimeMode: "full-access", interactionMode: "default", modelSelection: { instanceId: "opencode", model: "openrouter/deepseek/deepseek-v4.1-flash" } });
  for (const [title, description, schedule] of [["Harbor news", "What changed at the harbor since yesterday", daily], ["Birthdays", "Who has a birthday this week", monday]] as const)
    await ana.api("catalog", "POST", { groupId: null, kind: "routine", slug: slug(title), title, description, body: description, schedule, publish: true });
  for (const [text, days] of [["Groups of 20 or more pay 10% less.", 1], ["The ferry company is Harbor Line. Hana Mori has the contract.", 2], ["Invoices go out on Fridays.", 5], ["From 1 March the office opens at 08:30.", 6]])
    sql(`insert into notes (text, author_id, by_assistant, said_at) select '${text}', id, true, now() - ${days} * interval '1 day' from users where email = '${Number(days) % 2 ? "elif" : "hana"}@example.test'`);
  await ana.api("spaces", "POST", { name: "Winter season" }).then(({ body }) => ana.api(`spaces/${body.id}/members`, "PUT", { email: "bruno@example.test", role: "editor" }));
  const id = String((await ana.api("spaces", "POST", { name: "School trips" })).body.id);
  await ana.api(`spaces/${id}/members`, "PUT", { email: "bruno@example.test", role: "editor" });
  const [hers, his] = [t3For(ana.cookie, id), t3For(bruno.cookie, id)];
  await Promise.all([hers.online, his.online]);
  const first = await hers.ask("Ana Duarte: Is one guide enough for 60 kids?");
  answered(first);
  answered(await his.ask("Bruno Keller: Good. Write to the school that we leave at 09:15", first.id));
  hers.client.close();
  his.client.close();
  return id;
}

async function company() {
  sql("update users set name = initcap(split_part(email, '@', 1)) || case split_part(email, '@', 1) when 'ana' then ' Duarte' when 'bruno' then ' Keller' else ' Lindqvist' end where email like '%@example.test'");
  await Promise.all([ana, bruno].map((who) => who.api("me", "PATCH", { mode: "simple" })));
  await carla.api("me", "PATCH", { mode: "advanced" });
  for (const { title, icon, description, starters } of BOTS)
    await ana.api("catalog", "POST", { groupId: null, kind: "bot", slug: slug(title), title, description, body: description, settings: { icon, starters }, publish: true });
  for (const { title, description, everyone } of SKILLS)
    await ana.api("catalog", "POST", { groupId: null, kind: "skill", slug: slug(title), title, description, body: description, everyone, publish: true });
  // One that a person published and nobody verified yet, so that the others show that they are.
  await ana.api("admin/settings", "PUT", { openMarket: true });
  await bruno.api("catalog", "POST", { groupId: null, kind: "skill", slug: "packing-list", title: "Packing list", description: "Say what to take on a work trip", body: "Ask for the days and the weather.", publish: true });
  // More people than can sign in here, and what they spent.
  for (const name of ["Sales", "Operations", "Finance"]) await ana.api("admin/groups", "POST", { name });
  const more = ["Diego Marín", "Elif Aydin", "Femi Okafor", "Greta Olsen", "Hana Mori", "Ivo Petrov"];
  await ana.api("admin/people", "POST", { emails: more.map((name) => `${name.split(" ")[0]!.toLowerCase()}@example.test`) });
  for (const name of more) sql(`update users set name = '${name}' where email = '${name.split(" ")[0]!.toLowerCase()}@example.test'`);
  sql("insert into group_members (group_id, user_id) select g.id, u.id from groups g, users u where not u.space and u.id % 3 = g.id % 3 on conflict do nothing");
  sql("insert into installs (user_id, item_id) select u.id, i.id from users u, catalog_items i where not u.space and (u.id * 7 + i.id * 5) % 4 > 0 on conflict do nothing");
  for (const { title } of BOTS) await bruno.api(`catalog/${(await bruno.api("catalog")).body.items.find((item) => item.title === title).id}/mine`, "PUT");
  await ana.api("admin/limits", "PUT", { kind: "person", refId: 0, period: "month", usd: 40 });
  await ana.api("admin/limits", "PUT", { kind: "company", refId: 0, period: "month", usd: 500 });
  sql(`insert into usage (user_id, model, input_tokens, output_tokens, usd, at) select u.id, (array['deepseek/deepseek-v4.1-flash', 'deepseek/deepseek-v4.1-flash', 'anthropic/claude-sonnet-5'])[1 + (u.id + d) % 3], 90000, 9000,
    (0.2 + (u.id * 13 + d * 7) % 11 * 0.09) * (0.3 + u.id * 5 % 9 * 0.25) * case when extract(isodow from now() - d * interval '1 day') > 5 then 0.1 else 1 end, now() - d * interval '1 day' from users u, generate_series(0, 29) d where not u.space`);

  const mine = t3For(bruno.cookie);
  await mine.online;
  const his = environment(sql("select id from users where email = 'bruno@example.test'"));
  execSync(`COPYFILE_DISABLE=1 tar --no-xattrs -C tests/scenes -cf - . | docker exec -i -u node ${his} tar -C /home/node/work -xf -`, { cwd: new URL("..", import.meta.url) });
  docker("exec", "-u", "node", his, "sh", "-c", "cd /home/node/work && seq 1810 > bookings.csv");
  for (const text of CHATS) answered(await mine.ask(text));
  await until(async () => (await bruno.api("shares")).body.mine.filter((one) => one.pictured).length === 6);
  for (const text of OPEN) await mine.client.start(text, "deepseek/deepseek-v4.1-flash");
  answered(await mine.ask(PLAN, (await bruno.api("main", "POST")).body.id));
  if (sql("select count(*) from bot_jobs") !== "3") throw new Error("The bots got no work");
  await projects(mine);
  mine.client.close();
  const hers = t3For(carla.cookie);
  await hers.online;
  const inside = (command: string) => docker("exec", "-u", "node", environment(sql("select id from users where email = 'carla@example.test'")), "sh", "-c", command);
  inside(`cd /home/node/work && mkdir -p src test && printf 'export const total = (people: number, price: number) => people * price;\\n' > src/price.ts
    git init -q -b main 2>/dev/null; git add -A && git -c user.name=Carla -c user.email=carla@example.test commit -qm "Work out the price of a group"`);
  answered(await hers.ask(CODE));
  inside("cd /home/node/work && node --test"); // what the answer says has to be true
  hers.client.close();
}

/** What takes weeks: one with work in it, and two more. */
async function projects(mine: ReturnType<typeof t3For>) {
  const model = { instanceId: "opencode", model: "openrouter/deepseek/deepseek-v4.1-flash" };
  for (const [name, goal, icon, color] of [["Summer brochure", "", "book-open", "rose"], ["New website", "", "globe", "sky"], ["Evening tours", "Sell the first evening tours to the lighthouse by 1 April.", "moon-star", "violet"]] as const) {
    const { body } = await bruno.api("projects", "POST", { name, goal, repos: [], model });
    const said = await mine.fetch("/api/projects/mutate", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ type: "project.update", commandId: crypto.randomUUID(), projectId: body.id, projectIcon: { kind: "lucide", name: icon, color } }) });
    if (!said.ok) throw new Error(`No icon: ${await said.text()}`);
    if (!goal) continue;
    for (const text of ["$bot-translator Translate the page of the evening tours"]) {
      const threadId = crypto.randomUUID(), title = text.replace(/^\S+ /, "");
      const made = await call(bruno, "orchestration.dispatchCommand", { type: "thread.create", commandId: crypto.randomUUID(), threadId, projectId: body.id, title, titleRenamed: true, createdBy: "user", creationSource: "web", modelSelection: model, runtimeMode: "full-access", interactionMode: "default", branch: null, worktreePath: null });
      if (made.exit?._tag !== "Success") throw new Error(JSON.stringify(made));
      await mine.client.send(threadId, text, "deepseek/deepseek-v4.1-flash");
    }
  }
}

function answered({ text, error }: { text: string; error?: string }) {
  if (error || !text || text.startsWith("ECHO")) throw new Error(error ?? `No prepared answer: ${text}`);
}

/** Chrome makes it, a tenth of the size of a PNG. */
async function webp(page: Page, png: Buffer) {
  const data = await page.evaluate(async (from) => {
    const picture = await createImageBitmap(await (await fetch(from)).blob());
    const canvas = new OffscreenCanvas(picture.width, picture.height);
    canvas.getContext("2d")!.drawImage(picture, 0, 0);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/webp", quality: 0.82 })).arrayBuffer());
    return Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
  }, `data:image/png;base64,${png.toString("base64")}`);
  return Buffer.from(data, "latin1");
}
