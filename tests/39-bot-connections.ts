// What a bot says it works with: choosing it, its logos, and connecting what is missing from the bot's own page. In a real browser (Chrome
// has to be installed), after 5-company.ts. With OUT, screenshots go there.
import { chromium, type Page } from "playwright-core";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { APP, check, docker, login, pageFor, PREFIX, shot, sql, teamsOf, until } from "./client.ts";

const out = process.env.OUT;
const [ana, bruno, carla] = await Promise.all(["ana", "bruno", "carla"].map((n) => login(`${n}@example.test`)));
const people = async () => (await ana.api("admin/people")).body;
const id = Object.fromEntries((await people()).people.map((p) => [p.email.split("@")[0], p.id]));
for (const who of [ana, bruno, carla]) await who.api("me", "PATCH", { mode: "simple" });
sql("delete from catalog_items where kind <> 'context'; delete from settings where key = 'open-market'; delete from connectors");
if (!(await people()).groups.some((g) => g.name === "Crew")) await ana.api("admin/groups", "POST", { name: "Crew" });
const crew = (await people()).groups.find((g) => g.name === "Crew").id;
await teamsOf(ana, id.carla, [{ id: crew, editor: true }]);
await teamsOf(ana, id.bruno, []);

// Where people sign in is the stand-in for GitLab, sealed the way the server does it.
const secret = docker("exec", `${PREFIX}-platform-1`, "sh", "-c", "printf %s \"$APP_SECRET\"");
const seal = (value: object, about: string) => {
  const nonce = randomBytes(12), box = createCipheriv("aes-256-gcm", createHash("sha256").update(`connectors:${secret}`).digest(), nonce).setAAD(Buffer.from(about));
  return `'\\x${Buffer.concat([nonce, box.update(JSON.stringify(value)), box.final(), box.getAuthTag()]).toString("hex")}'`;
};
const site = "https://git.example.test/oauth";
const connector = (slug: string, title: string, access: string, { family = "", group = "null", owner = "null" } = {}) => {
  const made = Number(sql(`insert into connectors (slug, title, url, access, kind, family, group_id, owner_id) values ('${slug}', '${title}', 'http://llm:8090/mcp', '${access}', 'mcp', '${family}', ${group}, ${owner}) returning id`).split("\n")[0]);
  if (access === "account" || access === "shared") sql(`update connectors set secret = ${seal({ AuthURL: `${site}/authorize`, TokenURL: `${site}/token`, ClientID: "app-id", ClientSecret: "app-secret", Scopes: ["api", "write_repository"] }, `connector:${made}`)} where id = ${made}`);
  return made;
};
const google = { family: "Google Workspace" };
const gmail = connector("gmail", "Gmail", "account", google), calendar = connector("google-calendar", "Google Calendar", "account", google);
const notion = connector("notion", "Notion", "key"), github = connector("github", "GitHub", "open"), jira = connector("jira", "Jira", "shared");
const wiki = connector("crew-wiki", "Crew wiki", "open", { group: String(crew) }), anas = connector("lamp-1", "Ana lamp", "open", { owner: id.ana });

const browser = await chromium.launch({ channel: "chrome", args: [`--host-resolver-rules=MAP git.example.test:443 127.0.0.1:${process.env.GITLAB_PORT ?? 48188}`] });
const wrong: string[] = [];
const open = async (who: typeof ana, path = "skills", colorScheme: "light" | "dark" = "light") => {
  const page = await pageFor(browser, who, { colorScheme, viewport: { width: 1280, height: 900 }, deviceScaleFactor: out ? 2 : 1, ignoreHTTPSErrors: true });
  page.setDefaultTimeout(20_000);
  page.on("pageerror", (error) => wrong.push(error.message));
  page.on("dialog", (d) => void d.accept());
  await page.goto(`${APP}/${path}`);
  return page;
};
const dialog = (page: Page) => page.locator("[data-slot=dialog-popup]");
const connect = (page: Page) => dialog(page).getByRole("button", { name: "Connect", exact: true });
const row = (page: Page, text: string) => dialog(page).getByRole("listitem").filter({ hasText: text });
const seen = (what: ReturnType<Page["locator"]>) => what.first().waitFor().then(() => true, () => false);
const item = async (title: string, who = ana) => (await who.api("catalog")).body.items.find((one) => one.title === title);
const add = async (who: typeof ana, title: string, connections: number[], more = {}) =>
  who.api("catalog", "POST", { groupId: null, kind: "bot", slug: title.toLowerCase().replaceAll(" ", "-"), title, description: `Helps with ${title.toLowerCase()}`, body: "Help.", publish: true, settings: { connections, starters: ["Hi"] }, ...more });

// Writing one.
const hers = await open(ana);
await hers.getByRole("button", { name: "Create", exact: true }).first().click();
await hers.getByRole("menuitem", { name: "New bot" }).click();
await dialog(hers).getByLabel("What should it do?").fill("Plan my day with gmail and google-calendar");
await dialog(hers).getByRole("button", { name: "Continue" }).click();
await dialog(hers).getByRole("button", { name: "Connections" }).or(dialog(hers).getByRole("tab", { name: "Connections" })).first().click();
const chips = dialog(hers).getByRole("group", { name: "Connections" }), chip = (name: string) => chips.getByRole("button", { name, exact: true });
const on = async (name: string) => (await chip(name).getAttribute("aria-pressed")) === "true";
await chip("Gmail").waitFor();
check("what Maloka writes brings the connections it needs, and none that is not there", await on("Gmail") && await on("Google Calendar") && !(await on("Notion")) && await chips.locator("[aria-pressed=true]").count() === 2);
check("her own can be chosen while only she sees the bot", await chip("Ana lamp").isVisible());
await chip("Ana lamp").click();
await chip("Notion").click();
await shot(hers, "1-editor");
await dialog(hers).getByRole("button", { name: "About" }).or(dialog(hers).getByRole("tab", { name: "About" })).first().click();
await dialog(hers).getByRole("combobox", { name: "Who can see it?" }).or(dialog(hers).getByRole("radio", { name: "Everyone" })).first().click();
await hers.getByRole("option", { name: "Everyone" }).click().catch(() => {});
await dialog(hers).getByRole("button", { name: "Connections" }).or(dialog(hers).getByRole("tab", { name: "Connections" })).first().click();
check("but not in one for everyone, nor those of a team", await chip("Notion").isVisible() && await chip("Ana lamp").count() === 0 && await chip("Crew wiki").count() === 0);
await dialog(hers).getByRole("button", { name: "Publish" }).click();
await dialog(hers).waitFor({ state: "detached" });
const helper = await item("Tide helper");
check("only what everyone has is kept", String(helper.settings.connections.toSorted()) === String([gmail, calendar, notion].toSorted()), helper.settings);

// Who uses it.
const his = await open(bruno);
const works = (page: Page, title: string) => page.getByRole("listitem").filter({ hasText: title }).getByRole("img", { name: /^Works with/ });
check("its card has their logos", await works(his, "Tide helper").getAttribute("aria-label") === "Works with Gmail, Google Calendar, Notion" && await works(his, "Tide helper").locator("img").count() === 3, await works(his, "Tide helper").getAttribute("aria-label"));
await shot(his, "2-card");
await his.getByRole("button", { name: "Tide helper", exact: true }).click();
await connect(his).first().waitFor();
check("one sign-in is offered for what shares it, and a key for the other", await connect(his).count() === 2 && await row(his, "Gmail, Google Calendar").count() === 1);
await shot(his, "3-sheet");
const sheet = his.url();
await row(his, "Gmail").getByRole("button", { name: "Connect" }).click();
const authorize = his.getByRole("link", { name: "Authorize" });
await his.goto((await authorize.getAttribute("href"))!.replace(/code=[^&]*/, "error=server_error"));
check("a sign-in that fails is told where one was", await seen(dialog(his).getByRole("alert")) && new URL(his.url()).hash === `#item-${helper.id}`, his.url());
await shot(his, "4-failed");
await row(his, "Gmail").getByRole("button", { name: "Connect" }).click();
await authorize.click();
await row(his, "Notion").waitFor();
check("and one that works comes back to the same bot", his.url() === sheet, his.url());
check("with nothing left to do for it", await connect(his).count() === 1 && await row(his, "Gmail, Google Calendar").getByRole("button").count() === 0);
await row(his, "Notion").getByRole("button", { name: "Connect" }).click();
await dialog(his).getByLabel("Your key").fill("for-notion");
await dialog(his).getByRole("button", { name: "Save" }).click();
await dialog(his).getByLabel("Your key").waitFor({ state: "detached" });
check("a key is written right there", (await bruno.api("connectors")).body.find((c) => c.id === notion).ready && his.url() === sheet);
await shot(his, "5-connected");
sql(`delete from connections where connector_id = ${calendar}`);
await his.reload();
await connect(his).waitFor();
check("with only some of a sign-in, it says which is missing", await row(his, "Google Calendar").getByRole("button", { name: "Connect" }).count() === 1 && !(await row(his, "Google Calendar").innerText()).includes("Gmail"));

// What not everyone has.
await add(ana, "Mixed", [wiki, anas, github, 999999]);
check("the server leaves out what not everyone has", String((await item("Mixed")).settings.connections) === String(github), (await item("Mixed")).settings);
check("and keeps the rest of it", (await item("Mixed")).settings.starters[0] === "Hi");
await add(ana, "Crew bot", [wiki, anas, github], { groupId: crew });
check("a team's can say those of the team", String((await item("Crew bot")).settings.connections) === String([wiki, github]), (await item("Crew bot"))?.settings);
await add(ana, "Lamp keeper", [wiki, anas, github], { private: true });
const keeper = await item("Lamp keeper");
check("one of her own says any", keeper.settings.connections.length === 3, keeper.settings);
await ana.api(`catalog/${keeper.id}/people`, "PUT", { private: true, people: [{ email: "ana@example.test", role: "own" }, { email: "bruno@example.test", role: "use" }] });
const given = await item("Lamp keeper", bruno);
if (given) {
  await his.goto(`${APP}/skills#item-${keeper.id}`); await his.reload();
  await row(his, "GitHub").waitFor();
  const all = await his.locator("body").innerText();
  check("who it is shared with does not hear of those they do not have", !all.includes("Ana lamp") && !all.includes("Crew wiki") && !JSON.stringify((await bruno.api("catalog")).body).match(/Ana lamp|Crew wiki/));
} else check("it can be shared", false, await ana.api(`catalog/${keeper.id}/people`));
check("what is not a list of connections is refused", (await add(ana, "Odd", ["x"] as never)).status === 400);

// A sign-in for everyone is an administrator's.
await add(ana, "Ticket sorter", [jira, github, gmail, calendar, notion]);
const sorter = await item("Ticket sorter");
await his.goto(`${APP}/skills`);
await his.reload();
check("of many, a card shows some", await works(his, "Ticket sorter").innerText() === "+1" && await works(his, "Ticket sorter").locator("img").count() === 4);
await his.getByRole("button", { name: "Ticket sorter", exact: true }).click();
check("nobody is offered a sign-in that is not theirs to give", await seen(row(his, "Jira").getByText("Ask an administrator")) && await row(his, "Jira").getByRole("button").count() === 0);
await hers.goto(`${APP}/skills#item-${sorter.id}`); await hers.reload();
await row(hers, "Jira").getByRole("button", { name: "Connect for everyone" }).click();
await hers.getByRole("link", { name: "Authorize" }).click();
await row(hers, "Jira").waitFor();
check("an administrator gives it from there", hers.url().endsWith(`/skills#item-${sorter.id}`) && await row(hers, "Jira").getByRole("button").count() === 0 && (await bruno.api("connectors")).body.find((c) => c.id === jira).ready);

// In a team space, its own count.
const space = (await bruno.api("spaces", "POST", { name: "Pier" })).body.id;
await bruno.api(`spaces/${space}/members`, "PUT", { email: "carla@example.test", role: "viewer" });
await his.goto(`${APP}/skills?space=${space}#item-${helper.id}`);
await row(his, "Notion").waitFor({ timeout: 60_000 });
check("a team space has not what one connected for oneself", await connect(his).count() === 2);
await row(his, "Gmail").getByRole("button", { name: "Connect" }).click();
await his.goto((await authorize.getAttribute("href"))!.replace(/code=[^&]*/, "error=server_error"));
check("one that fails there is told there", await seen(dialog(his).getByRole("alert")) && await connect(his).count() === 2);
await row(his, "Gmail").getByRole("button", { name: "Connect" }).click();
await authorize.click();
await row(his, "Notion").waitFor();
check("and a sign-in from there is the space's", await connect(his).count() === 1 && new URL(his.url()).hash === `#item-${helper.id}` && (await bruno.api("connectors", "GET", undefined, space)).body.find((c) => c.id === calendar).ready && !(await bruno.api("connectors")).body.find((c) => c.id === calendar).ready);
const reads = await open(carla, `skills?space=${space}#item-${helper.id}`);
await row(reads, "Notion").waitFor({ timeout: 60_000 });
check("who only reads there is offered nothing", await connect(reads).count() === 0);

// What changes later.
await ana.api(`admin/connectors/${notion}`, "DELETE");
await hers.goto(`${APP}/skills#item-${helper.id}`); await hers.reload();
await row(hers, "Gmail").waitFor();
check("one that is gone is not shown", await row(hers, "Notion").count() === 0);
const { groupId, kind, slug, title, description, settings, revision } = (await ana.api(`catalog/${helper.id}`)).body;
const next = await ana.api("catalog", "POST", { groupId, kind, slug, title, description, settings, body: "Help more.", publish: true, base: revision });
check("nor does it stop a new version", next.status === 204 && !(await item("Tide helper")).settings.connections.includes(notion), next);
await add(ana, "Plain", undefined as never);
await hers.reload();
check("a bot that says nothing stays as it was", !(await hers.getByRole("listitem").filter({ hasText: "Plain" }).getByRole("img", { name: /^Works with/ }).count()));
const dark = await open(bruno, `skills#item-${sorter.id}`, "dark");
await row(dark, "Jira").waitFor();
await shot(dark, "6-dark");

await bruno.api(`spaces/${space}`, "DELETE");
await until(() => sql(`select count(*) from connectors where owner_id is null and id in (${[gmail, calendar, github, jira, wiki]})`) === "5", 1);
sql("delete from connectors; delete from catalog_items where kind <> 'context'");
check("nothing broke in the pages", wrong.length === 0, wrong);
await browser.close();
