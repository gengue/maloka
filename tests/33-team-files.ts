// What a team shares: files for everyone, and repositories if it works with any. In Chrome, and with the assistants of two people.
// Needs tests/compose.yaml, after 5-company.ts. With OUT, screenshots go there.
import { chromium } from "playwright-core";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { APP, check, docker, environment, inside, login, pageFor, shot, sleep, sql, t3For, until, wait, type Person } from "./client.ts";

const site = "https://git.example.test", folder = "/home/node/repos/git.example.test/tides";
const [ana, bruno, carla] = await Promise.all(["ana", "bruno", "carla"].map((n) => login(`${n}@example.test`)));
const id = Object.fromEntries((await ana.api("admin/people")).body.people.map((p) => [p.email.split("@")[0], p.id]));
const clean = async () => { for (const c of (await ana.api("admin/connectors")).body) if (/GitLab/.test(c.title)) await ana.api(`admin/connectors/${c.id}`, "DELETE"); };
await clean();
sql("delete from groups where name in ('Tide', 'Moon')");
sql("delete from notes where text like '%tide%'");
await ana.api("admin/groups", "POST", { name: "Tide" });
const team = Number(sql("select id from groups where name = 'Tide'"));
// Bruno runs it and Carla is in it. Ana only administers.
sql(`insert into group_members (group_id, user_id, editor) values (${team}, ${id.bruno}, true), (${team}, ${id.carla}, false)`);
for (const who of [ana, bruno, carla]) await who.api("me", "PATCH", { mode: "simple" });
const now = Date.now(); // so that a second run has something new to publish
const browser = await chromium.launch({ channel: "chrome", args: [`--host-resolver-rules=MAP git.example.test:443 127.0.0.1:${process.env.GITLAB_PORT ?? 48188}`] });
const open = async (who: Person, path: string) => {
  const page = await pageFor(browser, who, { viewport: { width: 1280, height: 860 }, ignoreHTTPSErrors: true });
  page.on("dialog", (d) => d.accept());
  await page.goto(`${APP}/${path}`);
  return page;
};
const chats = Object.fromEntries(await Promise.all([["bruno", bruno], ["carla", carla]].map(async ([name, who]: any) => { const chat = t3For(who.cookie); await chat.online; return [name, chat]; })));
const run = async (who: string, command: string) => (await chats[who].ask(`CALL shell ${JSON.stringify({ command, description: "x" })}`)).text;

// ---- Files, without any repository ----

const his = await open(bruno, "library#files");
await his.getByRole("button", { name: "Tide", exact: true }).click();
await his.getByText("Nothing here yet").waitFor();
await shot(his, "1-empty");
const mine = mkdtempSync(join(tmpdir(), "team-"));
writeFileSync(join(mine, "prices.md"), "# Prices\n\nA boat is 40.\n");
const upload = async (page, ...files: string[]) => {
  await page.getByRole("button", { name: "Add", exact: true }).first().click();
  const asked = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Files" }).click();
  await (await asked).setFiles(files.map((one) => join(mine, one)));
};
await upload(his, "prices.md");
const row = (page, name: string) => page.locator("li:not([data-sidebar])").filter({ hasText: name }); // not the chats
await row(his, "prices.md").waitFor();
check("who uploads one sees it", true);
const at = `/catalog/teams/Tide`;
check("everyone's assistant has it at once", inside(id.carla, `cat ${at}/prices.md`).includes("A boat is 40") && inside(id.carla, "cat /catalog/RULES.md").includes("/catalog/team save"), inside(id.carla, `ls ${at}`));
const saved = await run("carla", `cd ~/work && echo 'Low at six' > summary.md && sh /catalog/team save summary.md Tide reports`);
check("an assistant saves one for the team", saved.includes("Saved for Tide: reports/summary.md") && inside(id.bruno, `cat ${at}/reports/summary.md`) === "Low at six", saved);
const blind = await run("carla", `cd ~/work && sh /catalog/team save prices.md Tide 2>&1; echo 'A boat is 1' > prices.md; sh /catalog/team save prices.md Tide 2>&1`);
check("it does not go over what it has not read", blind.includes("Not saved") && inside(id.bruno, `cat ${at}/prices.md`).includes("40"), blind);
const changed = await run("carla", `f=$(sh /catalog/team open Tide prices.md) && echo 'A boat is 45.' > "$f" && sh /catalog/team save "$f" Tide`);
check("and changes one that it read", changed.includes("Saved for Tide") && inside(id.bruno, `cat ${at}/prices.md`) === "A boat is 45.", changed);

await row(his, "reports").waitFor({ timeout: 20_000 });
await shot(his, "2-files");
await row(his, "prices.md").getByRole("button", { name: /^More/ }).click();
await his.getByRole("menuitem", { name: "Previous version" }).click();
check("a person goes back to the version before", await until(() => inside(id.carla, `cat ${at}/prices.md`).includes("A boat is 40"), 20), inside(id.carla, `cat ${at}/prices.md`));
await row(his, "prices.md").getByRole("button", { name: /^More/ }).click();
await his.getByRole("menuitem", { name: "Delete" }).click();
await row(his, "prices.md").waitFor({ state: "detached" });
await his.getByRole("button", { name: "Undo" }).click();
await row(his, "prices.md").waitFor();
check("and undoes a deletion", inside(id.carla, `cat ${at}/prices.md`).includes("A boat is 40"));
await upload(his, "prices.md");
check("the same name again replaces it", await until(async () => (await bruno.api(`teams/${team}/files`)).body.find((one) => one.path === "prices.md")?.before > 0, 20));
await row(his, "prices.md").getByRole("button").first().click();
check("it is shown", await his.getByRole("dialog").getByText("A boat is 40").first().waitFor().then(() => true, () => false));
await shot(his, "3-shown");
await his.keyboard.press("Escape");
await row(his, "reports").getByRole("button").first().click();
await row(his, "summary.md").waitFor();
await his.getByRole("button", { name: "Back" }).click();
// A folder, some files at a time.
mkdirSync(join(mine, "harbour"));
for (let i = 1; i <= 12; i++) writeFileSync(join(mine, "harbour", `${i}.md`), `Boat ${i}`);
const boats = async () => (await bruno.api(`teams/${team}/files`)).body.filter((one) => one.path.startsWith("harbour/")).length;
let going = 0, most = 0, deletions = 0;
await his.route(`**/company/teams/${team}/files/**`, async (route) => {
  const deletes = route.request().method() === "DELETE";
  if (!deletes && route.request().method() !== "PUT") return route.fallback();
  most = Math.max(most, ++going);
  const fails = deletes && ++deletions === 4;
  await sleep(deletes && !fails ? 0.5 : 0.1); // the one that fails ends before the others
  const reply = fails ? { status: 500, json: { error: "The harbour is closed" } } : { response: await route.fetch() };
  going--;
  await route.fulfill(reply);
});
await his.getByRole("button", { name: "Add", exact: true }).first().click();
const chosen = his.waitForEvent("filechooser");
await his.getByRole("menuitem", { name: "Folder" }).click();
await (await chosen).setFiles(join(mine, "harbour"));
await his.getByText("12 files added").waitFor();
check("a folder goes four files at a time", most === 4 && await boats() === 12, { most, there: await boats() });
await row(his, "harbour").getByRole("button", { name: /^More/ }).click();
await his.getByRole("menuitem", { name: "Delete" }).click();
await his.getByText("The harbour is closed").waitFor();
const left = going;
await his.getByRole("button", { name: "Undo" }).waitFor();
check("after one fails no more are deleted", left === 0 && deletions === 4 && await boats() === 9, { left, deletions, there: await boats() });
await his.getByRole("button", { name: "Undo" }).click();
check("and undoing brings back the ones that were", await until(async () => await boats() === 12, 20), await boats());
await his.unroute(`**/company/teams/${team}/files/**`);
check("who is not in the team gets nothing", (await ana.api(`teams/${team}/files`)).status === 404 && (await ana.api(`teams/${team}/files/prices.md`)).status === 404);

// ---- Repositories ----

const hers = await open(carla, `library#files/${team}`);
await hers.getByRole("button", { name: "Add", exact: true }).first().click();
await hers.getByRole("menuitem", { name: "Files" }).waitFor();
check("only who runs the team adds repositories", await hers.getByRole("menuitem", { name: "Repository" }).count() === 0);
await hers.keyboard.press("Escape");
const dialog = his.getByRole("dialog");
const addRepos = async () => { await his.getByRole("button", { name: "Add", exact: true }).first().click(); await his.getByRole("menuitem", { name: "Repository" }).click(); };
await addRepos();
check("without a sign-in it offers one", await dialog.getByText("Connect GitLab or GitHub").waitFor().then(() => true, () => false));
await his.keyboard.press("Escape");
const starts = async (who: string) => { if (!await until(() => { try { return docker("exec", environment(id[who]), "env").includes("GITLAB_HOST=git.example.test"); } catch { return false; } }, 90)) throw new Error("it did not start again"); };
const app = { kind: "cli", title: "GitLab (glab)", url: site, access: "account", env: "GITLAB_TOKEN", entry: { authorize: `${site}/oauth/authorize`, token: `${site}/oauth/token`, revoke: `${site}/oauth/revoke`, clientId: "app-id", clientSecret: "app-secret", scopes: ["api", "write_repository"] } };
const added = await ana.api("admin/connectors", "POST", app);
check("the company adds its GitLab", added.status < 300, added);
const connect = async (page, name: string) => {
  await page.goto(`${APP}/skills#connections`);
  await page.getByRole("listitem").filter({ hasText: "GitLab (glab)" }).getByRole("button", { name: "Connect" }).first().click();
  await page.getByRole("link", { name: "Authorize" }).click();
  await page.waitForURL(`${APP}/**`);
  await starts(name);
};
await connect(his, "bruno");
await his.goto(`${APP}/library#files/${team}`);
await addRepos();
await dialog.getByText("tides/tables").click();
await dialog.getByRole("searchbox").fill("chart");
await dialog.getByText("tides/charts").click();
await shot(his, "4-add");
await dialog.getByRole("button", { name: "Add", exact: true }).click();
await dialog.waitFor({ state: "detached" });
await row(his, "tables").waitFor();
const state = async (who: Person, name: string) => (await who.api(`teams/${team}/repos`)).body.find((one) => one.name === name);
check("several at once, and each gets there", await until(async () => (await state(bruno, "tables"))?.at && (await state(bruno, "charts"))?.at, 60), (await bruno.api(`teams/${team}/repos`)).body);
check("they are in the assistant's folder", inside(id.bruno, `cat ${folder}/tables/skills/tide/SKILL.md ${folder}/charts/skills/tide/SKILL.md`).split("name: Tide").length === 3, inside(id.bruno, `ls ${folder}`));
check("who has not signed in is told so", await until(async () => { const one = await state(carla, "tables"); return one?.problem && one.connect; }, 60), await state(carla, "tables"));
await hers.reload();
await row(hers, "tables").getByRole("link", { name: "Connect" }).waitFor();
await shot(hers, "5-connect");
await connect(hers, "carla");
check("and gets them after that", await until(async () => (await state(carla, "tables"))?.at, 90), await state(carla, "tables"));

// One of them keeps what the team decides.
const noted = await bruno.api("notes", "POST", { groupId: team, text: "The tide table is made on Mondays" });
await row(his, "tables").getByRole("button", { name: /^More/ }).click();
await his.getByRole("menuitemcheckbox", { name: "Save decisions here" }).click();
await row(his, "tables").getByText("Decisions").waitFor();
await his.waitForTimeout(500);
await shot(his, "6-repositories");
check("assistants know which one", inside(id.carla, "cat /catalog/RULES.md").includes(`${folder}/tables, of the team Tide. The team keeps here what it decides`));
check("the team has no new notes, and the old ones stay", noted.status === 200 && (await bruno.api("notes", "POST", { groupId: team, text: "No more tide" })).status === 409 && (await carla.api("notes")).body.some((one) => one.text.startsWith("The tide table")));
const wrote = await run("carla", `c=$(sh /catalog/repo open ${folder}/tables) && mkdir -p "$c/decisions" && echo 'Mondays ${now}' > "$c/decisions/day.md" && sh /catalog/repo save "$c" 'Tables are made on Mondays'`);
check("an assistant publishes a decision", wrote.includes("Published: Tables are made on Mondays") && inside(id.carla, `cat ${folder}/tables/decisions/day.md`) === `Mondays ${now}`, wrote);
const synced = await run("bruno", "sh /catalog/repo sync");
check("the others get it", synced.includes("ok") && inside(id.bruno, `cat ${folder}/tables/decisions/day.md; git -C ${folder}/tables log -1 --format=%ae`).includes("carla@example.test"), synced);
const both = await Promise.all(["bruno", "carla"].map((who) => run(who, `c=$(sh /catalog/repo open ${folder}/tables) && echo ${now} > "$c/${who}.md" && sh /catalog/repo save "$c" 'From ${who}'`)));
check("two at once both arrive", both.every((one) => one.includes("Published")) && await until(() => { inside(id.bruno, "sh /catalog/repo sync"); return inside(id.bruno, `ls ${folder}/tables`).split(/bruno\.md|carla\.md/).length === 3; }, 10), both);
check("the key is nowhere in there", inside(id.bruno, `grep -rl gitlab-key-of ${folder} ~/.config 2>/dev/null; echo end`) === "end");
await hers.goto(`${APP}/you#memory`);
await hers.getByRole("button", { name: "Tide", exact: true }).click().catch(() => {});
await shot(hers, "7-memory");

// Without them everything is as before.
await his.goto(`${APP}/library#files/${team}`);
for (const name of ["tables", "charts"]) {
  await row(his, name).getByRole("button", { name: /^More/ }).click();
  await his.getByRole("menuitem", { name: "Remove" }).click();
  await row(his, name).waitFor({ state: "detached" });
}
check("removed for the team, they go from each environment", await until(() => inside(id.bruno, `test -e ${folder}/tables || test -e ${folder}/charts || echo gone`) === "gone", 30), inside(id.bruno, `ls ${folder}`));
check("and the team has notes again", (await bruno.api("notes", "POST", { groupId: team, text: "Again a tide note" })).status === 200);
sql(`delete from group_members where group_id = ${team} and user_id = ${id.bruno}`);
await ana.api(`teams/${team}/members`, "PUT", { email: "carla@example.test", member: false });
check("who leaves the team loses its files", await wait(() => inside(id.carla, `test -e ${at}/prices.md || echo gone`) === "gone", 20), inside(id.carla, `ls ${at}`));
await clean();
sql(`delete from groups where id = ${team}`);
await browser.close(); process.exit();
