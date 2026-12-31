// Small things on the pages, in a real browser (Chrome has to be installed): what they say is what is so, and nothing happens twice.
import { chromium, type Page } from "playwright-core";
import { APP, check, docker, environment, login, pageFor, sql, until } from "./client.ts";

const browser = await chromium.launch({ channel: "chrome" });
const wrong: string[] = [];
const open = async (name: string, path: string, options: object = {}, mode = "simple") => {
  const who = await login(`${name}@example.test`);
  await who.api("me", "PATCH", { mode });
  const page = await pageFor(browser, who, { viewport: { width: 1280, height: 900 }, ...options }); page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => wrong.push(error.message));
  await page.goto(APP + path);
  return { who, page };
};
const asked = async (page: Page, yes: boolean, work: () => Promise<unknown>) => {
  const all: string[] = [];
  const answer = (dialog) => { all.push(dialog.message()); void (yes ? dialog.accept() : dialog.dismiss()); };
  page.on("dialog", answer); await work(); await page.waitForTimeout(500); page.off("dialog", answer);
  return all.join();
};
const go = (page: Page, hash: string) => page.locator(`a[href="/admin#${hash}"]`).first().click();
const shown = (what) => what.first().waitFor({ timeout: 10_000 }).then(() => true, () => false);

const { who: ana, page } = await open("ana", "/admin#people");
const bruno = await login("bruno@example.test"), carla = await login("carla@example.test");
const id = Object.fromEntries((await ana.api("admin/people")).body.people.map((one) => [one.email.split("@")[0], one.id]));
const main = page.getByRole("main");
const sidebar = page.locator("[data-slot=sidebar-content]").first();

// ---- People ----
await ana.api("admin/limits", "PUT", { kind: "person", refId: 0, period: "month", usd: 40 });
await page.reload();
await page.locator("summary", { hasText: "bruno" }).first().click();
const limit = main.getByRole("spinbutton", { name: /Monthly limit/ });
check("without a limit of their own, a person has the general one", (await limit.getAttribute("placeholder")) === "40 (general)", await limit.getAttribute("placeholder"));
const role = main.getByRole("combobox", { name: "Role", exact: true });
const make = async (name: string) => { await role.click(); await page.getByRole("option", { name, exact: true }).click(); };
const roleNow = () => sql("select role from users where email = 'bruno@example.test'");
const before = roleNow();
check("making someone an admin asks, and a no changes nothing", /^Make bruno@example.test an admin\?/.test(await asked(page, false, () => make("Admin"))) && roleNow() === before);
await asked(page, true, () => make("Admin"));
check("a yes does it", await until(async () => roleNow() === "admin", 20, 0.5));
check("taking it away does not ask", (await asked(page, true, () => make("Member"))) === "" && await until(async () => roleNow() === "member", 20, 0.5));
await ana.api("admin/limits", "PUT", { kind: "person", refId: 0, period: "month", usd: null });

// ---- Teams ----
sql("delete from groups where name like '% wharf'");
await go(page, "teams");
const named = main.getByRole("textbox", { name: "Name", exact: true });
await named.fill("Old wharf"); await main.getByRole("button", { name: "Add team" }).click();
await main.getByText("Old wharf").waitFor();
check("a new team empties the box", await until(async () => (await named.inputValue()) === "", 10, 0.5));
await named.fill("Old wharf"); await main.getByRole("button", { name: "Add team" }).click();
await page.waitForTimeout(1500);
check("a name that is taken stays in it", (await named.inputValue()) === "Old wharf");
await named.fill("");
const wharf = (await ana.api("admin/people")).body.groups.find((one) => one.name === "Old wharf").id;

// ---- Finding a part of Admin ----
const find = sidebar.getByRole("searchbox", { name: "Find in Admin" });
await find.fill("spreadsh"); check("Admin says when it finds nothing", await shown(sidebar.getByText("Nothing found.")));
await find.fill("limits"); check("and finds a part by what it is about", await shown(sidebar.getByRole("link", { name: "Usage and limits" })) && (await sidebar.getByRole("link", { name: "Teams" }).count()) === 0);
await find.fill("");
const last = await sidebar.getByRole("link", { name: "Activity log" }).boundingBox();
check("all of its parts fit on the screen", last !== null && last.y + last.height < 900, last);
await page.keyboard.press("ControlOrMeta+k");
await page.getByRole("combobox").last().fill("people");
await page.getByRole("option", { name: /^People/ }).first().click();
check("the search of the whole app goes to a part of Admin", await until(async () => page.url().endsWith("/admin#people"), 10, 0.5), page.url());

// ---- Home screen ----
await go(page, "welcome");
await page.getByRole("textbox", { name: "Announcement" }).fill("The ferry is late.");
await page.getByRole("button", { name: "Announce", exact: true }).click();
await page.getByRole("button", { name: "Announce", exact: true }).waitFor({ state: "detached" });
await page.locator('a[href="/"]').first().click();
await page.getByText("The ferry is late.").waitFor();
await page.getByRole("button", { name: "Close announcement" }).click();
await page.reload();
await page.locator("[contenteditable=true]").first().waitFor({ timeout: 60_000 });
check("whoever announces something closes it once", (await page.getByText("The ferry is late.").count()) === 0);
await ana.api("admin/settings", "PUT", { announcement: "" });

// ---- The server ----
await page.goto(`${APP}/admin#server`);
const memory = main.getByRole("spinbutton").first();
await memory.waitFor();
const size = await memory.inputValue();
await memory.fill("0"); await memory.press("Enter");
check("a size that cannot be says so", await shown(page.getByText("Write a whole number, 1 or more.")) && (await memory.inputValue()) === size);

// ---- Usage ----
await page.goto(`${APP}/you#usage`);
await main.getByRole("heading", { name: "Usage" }).first().waitFor();
sql(`insert into usage (user_id, model, input_tokens, output_tokens, usd) values (${id.ana}, 'test/details', 1, 1, 5)`);
await ana.api("admin/limits", "PUT", { kind: "user", refId: id.ana, period: "month", usd: 1 });
await page.getByRole("link", { name: "Memory" }).first().click();
await page.getByRole("link", { name: "Usage" }).first().click();
check("Usage says what is used now, without loading the page again", await shown(main.getByText("100% used")));
check("and shows it", (await main.getByRole("meter").first().getAttribute("aria-valuenow")) === "100");

// ---- A chat over the limit ----
await page.goto(APP);
const box = page.locator("[contenteditable=true]").first();
await box.waitFor({ timeout: 60_000 }); await box.click(); await page.keyboard.type("over the edge"); await page.keyboard.press("Enter");
check("a chat over the limit says so, not that the provider failed", await main.getByText("Spending limit reached").first().waitFor({ timeout: 60_000 }).then(() => true, () => false) && !(await main.innerText()).includes("Provider error"), await main.innerText());
if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
await ana.api("admin/limits", "PUT", { kind: "user", refId: id.ana, period: "month", usd: null });
sql("delete from usage where model = 'test/details'");

// ---- Keys ----
await page.goto(`${APP}/you#for-developers`);
await page.getByRole("textbox", { name: "Name of the new key" }).fill("Wharf clock");
await page.getByRole("button", { name: "Create key" }).dblclick();
await page.getByRole("textbox", { name: "New key", exact: true }).waitFor();
await page.waitForTimeout(1000);
check("a double click makes one key", sql("select count(*) from api_keys where name = 'Wharf clock'") === "1");
sql("delete from api_keys where name = 'Wharf clock'");

// ---- Words of the settings ----
for (const at of ["threads", "browser"]) {
  await page.goto(`${APP}/settings/${at}`);
  await main.getByRole("heading").first().waitFor(); await page.waitForTimeout(1000);
  const says = await main.innerText();
  check(`the ${at} settings speak of chats and the assistant`, !/thread|\bagent|override/i.test(says), says);
}

// ---- Skills: an address for each, and a short choice of many ----
const skill = (n: number) => ({ groupId: null, kind: "skill", slug: `wharf-${n}`, title: `Wharf ${n}`, description: "Mend a wharf", body: "With wood.", publish: true });
for (let n = 1; n <= 12; n++) await ana.api("catalog", "POST", skill(n));
const items = async () => (await ana.api("catalog")).body.items.filter((one) => one.slug.startsWith("wharf-"));
const first = (await items()).find((one) => one.slug === "wharf-1");
await page.goto(`${APP}/skills#skills`);
await page.getByLabel("Search", { exact: true }).fill("Wharf 1");
await page.getByRole("button", { name: "Wharf 1", exact: true }).click();
const dialog = page.getByRole("dialog");
await dialog.getByText("With wood.").waitFor();
check("a skill has an address of its own", page.url().endsWith(`/skills#item-${first.id}`), page.url());
await page.goBack(); await dialog.waitFor({ state: "detached" });
check("Back closes it, where one was", page.url().endsWith("/skills#skills") && (await page.getByLabel("Search", { exact: true }).inputValue()) === "Wharf 1", page.url());
await page.getByRole("button", { name: "Wharf 1", exact: true }).click(); await dialog.getByText("With wood.").waitFor();
await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
check("and so does closing it", page.url().endsWith("/skills#skills"), page.url());
await page.goto("about:blank"); await page.goto(`${APP}/skills#item-${first.id}`);
await dialog.getByText("With wood.").waitFor(); await page.keyboard.press("Escape"); await dialog.waitFor({ state: "detached" });
check("from a link too", page.url().replace(/#$/, "") === `${APP}/skills`, page.url());
await page.goto(`${APP}/automations`);
await page.getByRole("button", { name: "New", exact: true }).click();
const choice = dialog.getByRole("group", { name: "Skills" });
await choice.waitFor();
check("of many skills a new automation shows a few", (await choice.getByRole("button").count()) === 8, await choice.getByRole("button").count());
await dialog.getByRole("searchbox", { name: "Search skills" }).fill("wharf 12");
await choice.getByRole("button", { name: "Wharf 12" }).click();
await dialog.getByRole("searchbox", { name: "Search skills" }).fill("wharf 11");
check("and finds the others, with those chosen", (await choice.getByRole("button").allInnerTexts()).join() === "Wharf 12,Wharf 11", await choice.getByRole("button").allInnerTexts());
await asked(page, true, () => page.keyboard.press("Escape"));

// ---- When an automation runs, for someone far away ----
const far = await open("ana", "/automations", { timezoneId: "Asia/Tokyo" });
await far.page.getByRole("button", { name: "New", exact: true }).click();
const form = far.page.getByRole("dialog");
await form.getByLabel("Name", { exact: true }).fill("Ropes"); await form.getByLabel("What should the assistant do?").fill("Count the ropes.");
await form.getByRole("button", { name: "Save", exact: true }).click();
const row = far.page.getByRole("listitem").filter({ hasText: "Ropes" });
const says = row.getByText(/· Next: /).first();
await says.waitFor();
const [, at, next] = /(\d\d:\d\d) · Next: .*(\d\d:\d\d)$/.exec(await says.innerText()) ?? [];
check("the next run is at the time that it says", at !== undefined && at === next, await says.innerText());
await row.getByRole("button", { name: /^Menu: / }).click();
await far.page.getByRole("menuitem", { name: "Delete" }).click();
await far.page.context().close();

// ---- The activity log ----
await ana.api(`catalog/${first.id}`, "DELETE");
const log = async () => (await ana.api("admin/audit")).body.map((one) => `${one.action}: ${one.target}`);
await ana.api("catalog", "POST", { ...skill(13), private: true }); await ana.api("catalog", "POST", { ...skill(13), title: "Secret wharf", private: true });
check("but not what is only for whoever made it", (await log()).some((one) => one.startsWith("publish: wharf-13")) && !(await log()).join().includes("Secret wharf"), (await log()).slice(0, 5));
check("the activity log names things as people do", (await log()).includes("withdraw: Wharf 1") && (await log()).includes("publish: Wharf 12"), (await log()).slice(0, 5));
for (const one of await items()) await ana.api(`catalog/${one.id}`, "DELETE");
sql("delete from catalog_items where slug like 'wharf-%'");

// ---- Company files ----
const put = (path: string, how = "") => fetch(`${APP}/company/files/${path}${how}`, { method: "PUT", headers: { cookie: ana.cookie, "content-type": "application/octet-stream" }, body: "x" }).then((one) => one.status);
const both = await Promise.all(Array.from({ length: 8 }, (_, n) => put(n % 2 ? "wharf" : "wharf/plan.md")));
const there = (await ana.api("files")).body.map((one) => one.path).filter((path) => path.startsWith("wharf"));
check("a file and a folder never get the same name", there.length === 1 && both.includes(409), [both, there]);
for (const path of there) await ana.api(`files/${path}`, "DELETE");
const inside = () => docker("exec", environment(id.ana), "sh", "-c", "ls /company/wharf 2>/dev/null || true").trim().split("\n").join();
check("of an upload, the assistants get all files with the last one", (await put("wharf/a.md", "?more")) === 204 && inside() === "" && (await put("wharf/b.md")) === 204 && await until(async () => inside() === "a.md,b.md", 10, 0.5), inside());
await put("wharf/c.md", "?more");
check("and also when the last one never comes", await until(async () => inside() === "a.md,b.md,c.md", 40, 1), inside());
for (const name of ["a", "b", "c"]) await ana.api(`files/wharf/${name}.md`, "DELETE");

// ---- Who leads a team, and who has no Admin ----
await ana.api(`admin/people/${id.bruno}`, "PATCH", { join: wharf }); await ana.api(`admin/people/${id.bruno}`, "PATCH", { lead: { id: wharf, on: true } });
await ana.api(`admin/people/${id.carla}`, "PATCH", { join: wharf });
await carla.api("catalog", "POST", { groupId: wharf, kind: "context", body: "Carla suggests ropes.", publish: false });
const led = await open("bruno", "/you#teams-i-lead");
await led.page.getByRole("button", { name: "Publish", exact: true }).click();
check("a lead sees what is suggested for the team, and decides", await until(async () => (await bruno.api("catalog")).body.items.some((one) => one.groupId === wharf && one.body === "Carla suggests ropes."), 20, 0.5));
await led.page.goto(`${APP}/admin#instructions`);
check("whoever has no part in Admin is told so", await shown(led.page.getByText("Only for administrators")) && (await led.page.getByRole("textbox", { name: "Instructions" }).count()) === 0);
await led.page.context().close();

// ---- The advanced view ----
const code = await open("ana", "/admin#people", {}, "advanced");
await code.page.getByRole("button", { name: "All of Admin" }).or(code.page.getByRole("link", { name: "All of Admin" })).first().click();
check("in the advanced view one gets from a part of Admin to the others", await shown(code.page.getByRole("main").getByRole("link", { name: "Teams", exact: true })));
await code.page.goto(`${APP}/you`);
await code.page.getByRole("link", { name: "App settings" }).or(code.page.getByRole("button", { name: "App settings" })).first().click();
check("and from one's account to the settings of the app", await until(async () => code.page.url().includes("/settings/general"), 10, 0.5));
await code.page.context().close();
await ana.api("me", "PATCH", { mode: "simple" });

// ---- An assistant that does not start ----
await page.route("**/api/projects", (route) => setTimeout(() => void route.fulfill({ status: 502 }).catch(() => {}), 3000));
await page.goto(`${APP}/admin#people`);
await page.getByRole("button", { name: "New chat" }).first().click();
check("whoever waits for an assistant that does not start is told so", await shown(page.getByText("Your assistant did not start")), await page.locator("body").innerText());

await ana.api(`admin/groups/${wharf}`, "DELETE");
check("no errors on the pages", wrong.length === 0, wrong);
await browser.close();
process.exit();
