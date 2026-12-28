// Administration with a hundred invented people, the catalogue of integrations, and what the company tells the assistant. Needs tests/compose.yaml.
// Only for a setup that is thrown away afterwards: it leaves the people there.
import { chromium } from "playwright-core";
import { APP, check, login, sql, type Person } from "./client.ts";

const FIRST = ["Adela", "Bram", "Chiara", "Dimas", "Edda", "Farid", "Greta", "Hugo", "Ines", "Jonas"], LAST = ["Alder", "Birch", "Cedar", "Dogwood", "Elm", "Fir", "Ginkgo", "Hazel", "Juniper", "Larch"];
const TEAMS = ["Sales", "Support", "Finance", "Operations", "Product", "Marketing", "People", "Legal", "Warehouse", "Design"];
const ana = await login("ana@example.test"), bruno = await login("bruno@example.test");
await ana.api("me", "PATCH", { mode: "simple" });
await bruno.api("me", "PATCH", { mode: "simple" });
for (const name of TEAMS) await ana.api("admin/groups", "POST", { name });
const groups = (await ana.api("admin/people")).body.groups;
const crowd = FIRST.flatMap((first, f) => LAST.map((last, l) => ({ name: `${first} ${last}`, email: `${first}.${last}@example.test`.toLowerCase(), team: TEAMS[(f + l) % 10], f, l })));
for (const name of TEAMS) {
  const added = await ana.api("admin/people", "POST", { emails: crowd.filter((one) => one.team === name).map((one) => one.email), groupId: groups.find((one) => one.name === name).id });
  if (added.status !== 204) throw new Error(JSON.stringify(added));
}
// All but ten have been here, and used it.
sql(crowd.filter((one) => one.l !== 9).map((one) => `update users set name = '${one.name}' where email = '${one.email}'`).join("; "));
sql(`delete from usage where model = 'test/crowd'`);
sql(`insert into usage (at, user_id, model, input_tokens, output_tokens, usd) select now() - (u.id % 20) * interval '1 hour', u.id, 'test/crowd', 1, 1, (u.id * 7 % 40) from users u where u.email like '%.%@example.test' and u.name <> ''`);
await ana.api("admin/limits", "PUT", { kind: "person", refId: 0, period: "month", usd: 40 });

const browser = await chromium.launch({ channel: "chrome" });
const troubles: string[] = [];
const open = async (who: Person, path: string) => {
  const context = await browser.newContext({ locale: "en-US", viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2, permissions: ["clipboard-read", "clipboard-write"] });
  await context.addCookies([{ name: "ws_session", value: who.cookie.split("=")[1], domain: "localhost", path: "/", httpOnly: true }]);
  const page = await context.newPage();
  page.setDefaultTimeout(45_000);
  page.on("pageerror", (e) => troubles.push(String(e)));
  page.on("dialog", (d) => d.accept());
  await page.goto(`${APP}${path}`);
  return page;
};
const shot = (page, name: string) => process.env.SHOTS && page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }));
const seen = (what) => what.first().waitFor().then(() => true, () => false);
const pick = async (page, label: string, option) => { await page.getByRole("combobox", { name: label, exact: true }).first().click(); await page.getByRole("option", { name: option, exact: true }).click(); };
const button = (page, name: string) => page.getByRole("button", { name, exact: true });

const page = await open(ana, "/admin#people");
const rows = page.getByRole("main").locator("li:has(> details)");
await rows.first().waitFor();
check("a long list comes in parts", (await page.getByRole("button", { name: /^Show more/ }).count()) === 1 && (await rows.count()) <= 51, await rows.count());
await shot(page, "people");
await page.getByPlaceholder("Search by name or email").fill("cedar");
check("a person is found by name", await seen(page.getByText("Chiara Cedar")) && (await rows.count()) === 10, await rows.count());
await page.getByPlaceholder("Search by name or email").fill("");
await pick(page, "Team", "Sales");
check("and by team", await seen(page.getByText("10 people", { exact: true })));
await pick(page, "Show", "Not signed in yet");
check("and who has not come yet", await seen(page.getByText("1 person", { exact: true })));
await pick(page, "Show", "Close to their limit");
check("and who is about to reach their limit", await rows.first().getByText(/\$3[2-9]/).waitFor().then(() => true, () => false));
await pick(page, "Show", "Everyone with access");
await page.getByRole("checkbox", { name: "Select all" }).click();
await shot(page, "people-selected");
await pick(page, "Add to team", "Legal");
const inside = async (name: string) => { const { people, groups } = (await ana.api("admin/people")).body; return people.filter((one) => one.groups.includes(groups.find((g) => g.name === name).id)).length; };
await page.waitForTimeout(800);
check("many enter a team at once", (await inside("Legal")) === 20, await inside("Legal"));
await pick(page, "Remove from team", "Legal");
await page.waitForTimeout(800);
check("and leave it", (await inside("Legal")) === 10, await inside("Legal"));
await button(page, "Monthly limit").click();
await page.getByLabel("Monthly limit for each").fill("25");
await button(page, "Set").click();
await page.waitForTimeout(800);
check("and get a limit", (await ana.api("admin/people")).body.limits.filter((one) => one.kind === "user" && one.usd === 25).length === 10);
await button(page, "Clear").click();
const [file] = await Promise.all([page.waitForEvent("download"), button(page, "Export").click()]);
check("the list goes to a spreadsheet", file.suggestedFilename() === "people.csv");
await rows.first().locator("summary").click();
await shot(page, "person");
await button(page, "Add people").click();
await page.getByLabel("Email addresses").fill("Zoe Zelkova <zoe.zelkova@example.test>; yan.yew@example.test\nyan.yew@example.test");
await shot(page, "add-people");
await button(page, "Add 2 people").click();
check("people are added before they come", await seen(page.getByText("2 people added")));

await page.goto(`${APP}/admin#activity`);
await page.getByPlaceholder("Search by person or what changed").fill("zelkova");
check("the activity log is searched", await seen(page.getByText("Added: zoe.zelkova@example.test")));
await page.getByPlaceholder("Search by person or what changed").fill("");
await pick(page, "What to show", "Limits");
check("and says it in words", await seen(page.getByText("Changed the limit of: each person, per month: 40.00")));
await shot(page, "activity");
await pick(page, "What to show", "Everything");
const older = (url: URL) => url.pathname.endsWith("/admin/audit") && url.searchParams.get("before") !== "0";
await page.route(older, async (route) => { await page.waitForTimeout(1500); await route.continue(); });
await button(page, "Show more").click();
await page.getByPlaceholder("Search by person or what changed").fill("zelkova");
await button(page, "Show more").waitFor({ state: "detached" });
const lines = page.getByRole("main").getByRole("listitem"), few = await lines.count();
await page.waitForTimeout(2500);
check("what comes late from another search is not mixed in", few > 0 && (await lines.count()) === few, [few, await lines.count()]);
await page.unroute(older);

await page.goto(`${APP}/admin#usage`);
await seen(page.getByText("People and team spaces"));
await shot(page, "usage");
await page.goto(`${APP}/admin#teams`);
await page.getByPlaceholder("Search teams").fill("ware");
check("teams are searched", await seen(page.getByText("Warehouse")) && (await page.getByText("Finance").count()) === 0);

for (const one of (await ana.api("admin/connectors")).body) await ana.api(`admin/connectors/${one.id}`, "DELETE");
await page.goto(`${APP}/admin#integrations`);
await page.reload();
await seen(page.getByText("Google Workspace"));
await shot(page, "integrations");
await page.getByRole("button", { name: /^Outline/ }).click();
check("an integration with its own address asks for it", await seen(page.getByRole("dialog").getByLabel("Address")) && (await page.getByRole("dialog").getByLabel("Name").isVisible()) === false);
await shot(page, "outline");
await button(page, "Cancel").click();
await page.getByRole("button", { name: /^Google Workspace/ }).click();
const dialog = page.getByRole("dialog");
check("Google's says what to do there, with our address", (await dialog.getByLabel("Redirect address").inputValue()) === `${APP}/connected`);
await dialog.getByRole("checkbox", { name: /Google Docs/ }).click();
await dialog.getByLabel("Client ID").fill("invented.apps.example.test");
await dialog.getByLabel("Client secret").fill("invented");
await shot(page, "google");
await dialog.getByRole("button", { name: "Add", exact: true }).click();
check("and it adds the parts that were marked", await seen(button(page, "Remove: Google Docs")) && (await button(page, "Remove: Google Sheets").count()) === 0);
await shot(page, "integrations-connected");
await page.getByRole("button", { name: /^Google Workspace.*Google Sheets/ }).click();
check("what is left is added later, without the client again", (await dialog.getByLabel("Client ID").count()) === 0 && (await dialog.getByRole("checkbox").count()) === 1);
await dialog.getByRole("checkbox", { name: /Google Sheets/ }).click();
await shot(page, "google-more");
await dialog.getByRole("button", { name: "Add", exact: true }).click();
check("and nothing is offered twice", await seen(button(page, "Remove: Google Sheets")) && (await page.getByRole("button", { name: /^Google Workspace/ }).count()) === 0);

await page.goto(`${APP}/admin#instructions`);
await page.reload();
await button(page, "+ What we do").first().click().catch(() => {});
await page.getByLabel("Instructions").first().fill(`## What we do\nWe rent boats. Visit ${Date.now()}.\n\n## How we write\nShort, warm, no jargon.`);
await shot(page, "instructions");
await button(page, "Save").click();
await seen(page.getByText("Saved. New chats start with it."));
const member = await open(bruno, "/you");
await member.getByText("For everyone", { exact: true }).click();
await button(member, "Suggest a change").first().click();
await shot(member, "suggest");
await member.getByRole("dialog").getByLabel("Instructions").fill("We rent boats and bikes.");
await member.getByRole("dialog").getByRole("button", { name: "Send", exact: true }).click();
check("a member suggests a change to what the company says", await seen(member.getByText("In review")));
const arrived = async () => (await ana.api("catalog")).body.proposals.some((one) => one.kind === "context" && one.body.includes("bikes"));
for (let i = 0; i < 20 && !(await arrived()); i++) await member.waitForTimeout(250); // another one can be in review already
check("and an admin sees it", await arrived());
await member.goto(`${APP}/you`);
await member.getByRole("button", { name: "Connections", exact: true }).click();
check("one sign-in for all of Google", await seen(member.getByText("Gmail, Google Calendar, Google Chat, Google Chat sending, Google Docs, Google Drive")) && (await member.getByRole("button", { name: "Connect", exact: true }).count()) >= 1);
await shot(member, "connections");

check("nothing broke in the page", troubles.length === 0, troubles);
await browser.close();
