// What each role may and may not do, asked of the server directly and then in Chrome. Needs tests/compose.yaml.
import { readdirSync, readFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { APP, check, login, sql, t3For, type Person } from "./client.ts";

const [ana, bruno, carla] = await Promise.all(["ana", "bruno", "carla"].map((name) => login(`${name}@example.test`)));
sql("delete from groups where name in ('Pier', 'Dock')");
await ana.api("admin/people", "POST", { emails: ["olga@example.test", "pedro@example.test"] });
const people = async () => Object.fromEntries((await ana.api("admin/people")).body.people.map((p) => [p.email.split("@")[0], p]));
const id = Object.fromEntries(Object.entries(await people()).map(([name, p]) => [name, p.id]));
const role = (who: Person, name: string, role: string) => who.api(`admin/people/${id[name]}`, "PATCH", { role }).then((r) => r.status);
const teams = (name: string, groups) => ana.api(`admin/people/${id[name]}`, "PATCH", { groups });
for (const name of ["Pier", "Dock"]) await ana.api("admin/groups", "POST", { name });
const all = (await ana.api("teams")).body, pier = all.find((t) => t.name === "Pier").id, dock = all.find((t) => t.name === "Dock").id;
for (const name of ["bruno", "carla", "olga", "pedro"]) { await role(ana, name, "member"); await teams(name, []); }

// Every guarded address, as the server has them, so a new one is checked too. Nothing is changed: the bodies are not valid and nothing has the number 0.
const routes = [...readdirSync(new URL("../apps/server", import.meta.url)).filter((file) => /(?<!_test)\.go$/.test(file)).flatMap((file) => [...readFileSync(new URL(`../apps/server/${file}`, import.meta.url), "utf8")
  .matchAll(/"([A-Z]+) \/company\/(\S+)", a\.(admin|editor|owner)\(/g)])].map(([, method, path, needs]) => ({ method, needs, path: path.replace(/\{path\.\.\.\}/, ".none").replace(/\{\w+\}/g, "0") }));
const refused = async (who: Person, needs) => {
  const out: any[] = [];
  for (const one of routes.filter((one) => needs.includes(one.needs))) {
    const { status, body } = await who.api(one.path, one.method, one.method === "GET" ? undefined : { bogus: 1 });
    out.push({ ...one, status, only: status === 403 && /^Only for/.test(body.error) });
  }
  return out;
};
const every = (list) => list.length > 0 && list.every((one) => one.only), none = (list) => list.length > 0 && list.every((one) => !one.only);
check("the addresses are found", routes.length > 30 && ["admin", "editor", "owner"].every((needs) => routes.some((one) => one.needs === needs)) && !routes.some((one) => one.path.startsWith("admin/") && !one.needs), routes.length);
let tried = await refused(bruno, ["admin", "editor", "owner"]);
check("a member administers nothing", every(tried), tried.filter((one) => !one.only));
check("and is told so", await bruno.api("me").then(({ body: me }) => !me.owner && !me.admin && !me.content));
tried = await refused(ana, ["admin", "editor", "owner"]);
check("an owner reaches everything", none(tried), tried.filter((one) => one.only));
check("ana, of ADMIN_EMAILS, is an owner when OWNER_EMAILS says nothing", (await people()).ana.role === "owner");

// Content editor.
await carla.api("catalog", "POST", { groupId: null, kind: "skill", slug: "secret-lamp", title: "Secret lamp", description: "x", body: "x", private: true, publish: true });
await carla.api("catalog", "POST", { groupId: null, kind: "skill", slug: "open-lamp", title: "Open lamp", description: "x", body: "x" });
check("an owner names a content editor", (await role(ana, "bruno", "content")) === 204);
check("who is told what they may do", await bruno.api("me").then(({ body: me }) => !me.owner && !me.admin && me.content && me.waiting > 0));
tried = await refused(bruno, ["admin", "owner"]);
check("a content editor reaches no people, spending, connections or models", every(tried), tried.filter((one) => !one.only));
tried = await refused(bruno, ["editor"]);
check("but does reach files and the home screen", none(tried), tried);
const before = (await ana.api("admin/models")).body.chosen;
check("not the models, which share an address with the home screen", (await bruno.api("admin/settings", "PUT", { models: before, announcement: "Sneaky" })).status === 403 && (await ana.api("me")).body.announcement.text !== "Sneaky");
check("saves an announcement", (await bruno.api("admin/settings", "PUT", { announcement: "Low tide" })).status === 204 && (await carla.api("me")).body.announcement.text === "Low tide");
await ana.api("admin/settings", "PUT", { announcement: "" });
const folder = await fetch(`${APP}/company/files/roles.txt`, { method: "PUT", headers: { cookie: bruno.cookie }, body: "tide" });
check("adds and removes a company file", folder.status === 204 && (await bruno.api("files/roles.txt", "DELETE")).status === 204);
const theirs = (await bruno.api("catalog")).body, waiting = theirs.proposals.find((p) => p.slug === "open-lamp" && p.state === "proposed");
check("sees what waits for a yes, and publishes it", waiting?.canPublish && (await bruno.api(`revisions/${waiting.id}/publish`, "POST")).status === 204, waiting);
const secret = (await carla.api("catalog")).body.items.find((i) => i.title === "Secret lamp");
check("does not see what someone keeps for themself", secret && !theirs.items.some((i) => i.id === secret.id) && (await bruno.api(`catalog/${secret.id}/history`)).status === 403 && (await bruno.api(`catalog/${secret.id}/people`)).status === 404 && (await bruno.api(`catalog/${secret.id}`, "DELETE")).status === 403);
check("writes what every assistant knows, also a team's", (await bruno.api("catalog", "POST", { groupId: pier, kind: "context", body: "Pier rules.", publish: true })).status === 204 && (await ana.api("catalog")).body.items.some((i) => i.groupId === pier && i.body === "Pier rules."));
check("does not name anyone, nor themself", (await role(bruno, "bruno", "owner")) === 403 && (await role(bruno, "carla", "content")) === 403);
check("does not see a team's people or spending", (await bruno.api(`teams/${pier}`)).status === 403);

// Admin.
await role(ana, "olga", "admin");
check("an owner names an admin", (await role(ana, "bruno", "admin")) === 204);
check("who is told what they may do", await bruno.api("me").then(({ body: me }) => !me.owner && me.admin && me.content));
tried = await refused(bruno, ["admin", "editor"]);
check("an admin reaches everything but what is only for owners", none(tried), tried.filter((one) => one.only));
tried = await refused(bruno, ["owner"]);
check("and does not delete data", every(tried), tried);
await ana.api(`admin/people/${id.pedro}`, "PATCH", { disabled: true });
check("not even of someone who left", (await bruno.api(`admin/people/${id.pedro}/data`, "DELETE")).status === 403);
check("makes nobody an admin or an owner, nor themself", (await Promise.all([["carla", "admin"], ["carla", "owner"], ["bruno", "owner"]].map(([who, to]) => role(bruno, who, to)))).every((status) => status === 403));
check("demotes no admin and no owner", (await Promise.all([["olga", "member"], ["ana", "member"], ["ana", "content"]].map(([who, to]) => role(bruno, who, to)))).every((status) => status === 403));
check("shuts none of them out", (await bruno.api(`admin/people/${id.ana}`, "PATCH", { disabled: true })).status === 403 && (await bruno.api(`admin/people/${id.olga}`, "PATCH", { disabled: true })).status === 403);
await ana.api(`admin/people/${id.olga}`, "PATCH", { disabled: true });
check("nor lets one back in", (await bruno.api(`admin/people/${id.olga}`, "PATCH", { disabled: false })).status === 403);
await ana.api(`admin/people/${id.olga}`, "PATCH", { disabled: false });
const now = await people();
check("and nothing changed", now.ana.role === "owner" && now.olga.role === "admin" && now.carla.role === "member" && !now.ana.disabled && !now.olga.disabled);
check("names content editors, and lets people in", (await role(bruno, "carla", "content")) === 204 && (await role(bruno, "carla", "member")) === 204 && (await bruno.api(`admin/people/${id.pedro}`, "PATCH", { disabled: false })).status === 204);
check("a role that does not exist is refused", (await role(ana, "carla", "king")) === 400);

// Nobody's role opens someone else's conversations: they are only in their own environment, and nothing here takes another person's number.
const hers = t3For(carla.cookie);
await hers.online;
const chat = await hers.ask("The password of the lighthouse is heron");
for (const [name, who] of [["an owner", ana], ["an admin", bruno]] as const) {
  const texts = await Promise.all(routes.filter((one) => one.method === "GET").map((one) => who.api(one.path.replace("people/0", `people/${id.carla}`)).then((r) => JSON.stringify(r.body))));
  const link = await who.api(`shares?${new URLSearchParams({ kind: "chat", source: chat.id, title: "x", access: "company" })}`, "POST", { messages: [] });
  check(`${name} does not get a conversation of others`, chat.id && !texts.some((text) => text.includes("heron") || text.includes(chat.id)) && (await who.api("me", "GET", undefined, id.carla)).status !== 200, { link: link.status });
  if (link.body.id) await who.api(`shares/${link.body.id}`, "DELETE");
}

// Owners.
check("the last owner stays", (await role(ana, "ana", "admin")) === 409 && (await ana.api(`admin/people/${id.ana}`, "PATCH", { disabled: true })).status === 409);
check("an owner names another, who may then demote", (await role(ana, "bruno", "owner")) === 204 && (await role(bruno, "olga", "member")) === 204);
check("two owners cannot leave the company without one", (await Promise.all([role(ana, "bruno", "member"), role(bruno, "ana", "member")])).filter((status) => status === 204).length === 1);
sql("update users set role = 'owner' where email = 'ana@example.test'");
await role(ana, "bruno", "member");

// Team lead.
await teams("bruno", [{ id: pier, editor: true }]);
const lead = (path: string, method?: string, body?) => bruno.api(path, method, body);
check("a team lead sees who is in the team, and no total while it says who", await lead(`teams/${pier}`).then(({ status, body }) => status === 200 && body.members.length === 1 && body.spent === null));
check("brings people in", (await lead(`teams/${pier}/members`, "PUT", { email: "carla@example.test", member: true })).status === 204 && (await lead(`teams/${pier}/members`, "PUT", { email: "olga@example.test", member: true })).status === 204);
sql(`insert into usage (user_id, model, input_tokens, output_tokens, usd) values (${id.carla}, 'test/roles', 1, 1, 7.4)`);
const seen = (await lead(`teams/${pier}`)).body;
check("sees what they spend together, and nothing of each", Number.isInteger(seen.spent) && seen.spent >= 7 && seen.members.every((one) => Object.keys(one).sort().join() === "email,lead,name"), seen);
sql("delete from usage where model = 'test/roles'");
check("who joins gets the team's instructions", (await carla.api("catalog")).body.items.some((i) => i.body === "Pier rules."));
check("writes the team's instructions and publishes for it", (await lead("catalog", "POST", { groupId: pier, kind: "context", body: "New pier rules.", publish: true })).status === 204 && (await carla.api("catalog")).body.items.some((i) => i.body === "New pier rules."));
check("not the company's", await lead("catalog", "POST", { groupId: null, kind: "context", body: "Mutiny.", publish: true }).then(async () => !(await carla.api("catalog")).body.items.some((i) => i.body === "Mutiny.")));
check("takes people out", (await lead(`teams/${pier}/members`, "PUT", { email: "olga@example.test", member: false })).status === 204);
await teams("olga", [{ id: pier, editor: true }]);
check("but not another lead", (await lead(`teams/${pier}/members`, "PUT", { email: "olga@example.test", member: false })).status === 403);
check("bringing in a lead again leaves them as lead", (await lead(`teams/${pier}/members`, "PUT", { email: "olga@example.test", member: true })).status === 204 && (await lead(`teams/${pier}`)).body.members.find((one) => one.email === "olga@example.test").lead);
check("nothing in other teams", (await lead(`teams/${dock}`)).status === 403 && (await lead(`teams/${dock}/members`, "PUT", { email: "bruno@example.test", member: true })).status === 403 && (await lead("catalog", "POST", { groupId: dock, kind: "context", body: "x", publish: true })).status === 403);
check("a member of the team runs nothing", (await carla.api(`teams/${pier}`)).status === 403 && (await carla.api(`teams/${pier}/members`, "PUT", { email: "pedro@example.test", member: true })).status === 403);
tried = await refused(bruno, ["admin", "editor", "owner"]);
check("and a lead does not administer the company", every(tried), tried.filter((one) => !one.only));
check("it is written down", (await ana.api("admin/audit?words=into%20Pier")).body.some((one) => one.target === "carla@example.test: into Pier"));

// In the web.
const browser = await chromium.launch({ channel: "chrome" }), troubles: any[] = [];
const open = async (who: Person, path: string) => {
  await who.api("me", "PATCH", { mode: "simple" });
  const context = await browser.newContext({ locale: "en-US", viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
  await context.addCookies([{ name: "ws_session", value: who.cookie.split("=")[1], domain: "localhost", path: "/", httpOnly: true }]);
  const page = await context.newPage();
  page.setDefaultTimeout(45_000);
  page.on("pageerror", (e) => troubles.push(String(e)));
  page.on("response", (r) => r.url().includes("/company/") && r.status() === 403 && troubles.push(r.url()));
  await page.goto(`${APP}${path}`);
  return page;
};
const shown = (what) => what.first().waitFor().then(() => true, () => false);
const shot = (page, name: string) => process.env.SHOTS && page.waitForTimeout(400).then(() => page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }));
let page = await open(bruno, "/you");
await page.getByRole("button", { name: "Teams I lead" }).or(page.getByRole("radio", { name: "Teams I lead" })).first().click();
check("a lead finds the team in Settings", (await shown(page.getByRole("button", { name: "Remove carla@example.test" }))) && (await shown(page.getByText("New pier rules."))));
await page.getByRole("button", { name: /^Account:/ }).click();
await page.getByRole("menuitem", { name: "Settings", exact: true }).waitFor();
check("and has no Admin", (await page.getByRole("menuitem", { name: "Admin", exact: true }).count()) === 0);
await page.keyboard.press("Escape");
await shot(page, "team-lead");
await page.getByRole("button", { name: "Remove carla@example.test" }).click();
await page.getByRole("button", { name: "Remove carla@example.test" }).waitFor({ state: "detached" });
check("and takes someone out there", !(await lead(`teams/${pier}`)).body.members.some((one) => one.email === "carla@example.test"));
await page.context().close();

await teams("bruno", []);
await role(ana, "bruno", "content");
page = await open(bruno, "/admin");
await page.getByRole("main").getByRole("link", { name: "Company files" }).waitFor();
check("a content editor's Admin has only their parts", (await page.getByRole("main").getByRole("link").allInnerTexts()).map((text) => text.split("\n")[0]).join() === "Reviews,Instructions,Marketplace,Company files,Home screen", await page.getByRole("main").getByRole("link").allInnerTexts());
await shot(page, "content-editor");
for (const part of ["reviews", "instructions", "files", "welcome"]) { await page.goto(`${APP}/admin#${part}`); await page.waitForTimeout(500); }
await page.goto(`${APP}/admin#people`);
check("and not the rest by its address", (await shown(page.getByRole("heading", { name: "Admin", exact: true }))) && (await page.getByText("carla@example.test").count()) === 0);
await page.context().close();

// Something made for oneself, proposed to everyone.
page = await open(carla, "/skills");
await page.getByRole("button", { name: /^Share: Secret lamp/ }).click();
await page.getByRole("combobox", { name: "Who can use it?" }).click();
await page.getByRole("option", { name: "Everyone", exact: true }).click();
await shot(page, "propose-private");
await page.getByRole("button", { name: "Submit for review", exact: true }).click();
check("a member sends what is only theirs to review", await shown(page.getByText("In review", { exact: true }).nth(1)));
await shot(page, "in-review");
await page.context().close();
page = await open(bruno, "/admin#reviews");
const asked = page.getByRole("listitem").filter({ hasText: "Secret lamp" });
await asked.getByRole("button", { name: "Publish", exact: true }).click();
await asked.waitFor({ state: "detached" });
check("and with a yes everyone may have it", (await ana.api("catalog")).body.items.some((i) => i.id === secret.id && !i.private && i.groupId === null));
await page.context().close();

// A team that is deleted.
sql("delete from groups where name = 'Quay'");
await ana.api("admin/groups", "POST", { name: "Quay" });
const quay = (await ana.api("teams")).body.find((t) => t.name === "Quay").id;
await teams("carla", [{ id: quay, editor: false }]);
await bruno.api("catalog", "POST", { groupId: quay, kind: "bot", slug: "crane", title: "Crane", description: "x", body: "x", publish: true });
page = await open(ana, "/admin#teams");
let said = "";
page.on("dialog", (dialog) => { said = dialog.message(); void dialog.accept(); });
await page.getByText("Quay", { exact: true }).click();
await page.getByRole("button", { name: "Delete team", exact: true }).locator("visible=true").click();
await page.getByText("Quay", { exact: true }).waitFor({ state: "detached" });
const kept = async (who: Person) => (await who.api("catalog")).body.items.find((i) => i.slug === "crane");
check("says what stays and what goes, and its bot stays", said.includes("Its people keep its bots") && (await kept(carla))?.role === "use" && (await kept(bruno))?.role === "own", said);
await page.context().close();

await role(ana, "bruno", "admin");
page = await open(bruno, "/admin#people");
const row = (p, email: string) => p.getByRole("main").locator("li:has(> details)").filter({ hasText: email });
const choices = async (p, email: string) => {
  await row(p, email).locator("summary").first().click();
  const box = row(p, email).getByRole("combobox", { name: "Role", exact: true });
  await row(p, email).getByText("Role", { exact: true }).first().waitFor();
  if ((await box.count()) === 0) return [];
  await box.click();
  await p.getByRole("option").first().waitFor();
  const list = await p.getByRole("option").allInnerTexts();
  await p.keyboard.press("Escape");
  return list;
};
const nameOf = Object.fromEntries(Object.values(await people()).map((p) => [p.email.split("@")[0], p.name || p.email]));
check("an admin may only choose between member and content editor", (await choices(page, nameOf.carla)).join() === "Member,Content editor");
check("and only looks at an owner's role", (await choices(page, nameOf.ana)).length === 0 && (await row(page, nameOf.ana).getByRole("button", { name: "Remove access" }).count()) === 0);
await page.context().close();
page = await open(ana, "/admin#people");
check("an owner may choose them all", (await choices(page, nameOf.carla)).join() === "Member,Content editor,Admin,Owner");
await shot(page, "roles");
await row(page, nameOf.carla).getByRole("combobox", { name: "Role", exact: true }).click();
await page.getByRole("option", { name: "Content editor", exact: true }).click();
await page.waitForTimeout(800);
check("and it is saved", (await people()).carla.role === "content");
check("no page asked for what its reader may not have, and nothing broke", troubles.length === 0, troubles);
await browser.close();

for (const name of ["bruno", "carla", "olga", "pedro"]) { await role(ana, name, "member"); await teams(name, []); }
for (const team of [pier, dock]) await ana.api(`admin/groups/${team}`, "DELETE");
process.exit();
