// What people type and change on the settings pages, in a real browser (Chrome has to be installed): nothing is lost, and nobody undoes what someone else did.
import { chromium, type Page, type Route } from "playwright-core";
import { APP, check, docker, environment, login, pageFor, sql, until } from "./client.ts";

const browser = await chromium.launch({ channel: "chrome" });
const wrong: string[] = [];
const open = async (name: string, path: string) => {
  const who = await login(`${name}@example.test`);
  await who.api("me", "PATCH", { mode: "simple" });
  const page = await pageFor(browser, who, { viewport: { width: 1280, height: 900 } }); page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => wrong.push(error.message));
  await page.goto(APP + path);
  return { who, page };
};
/** What was asked while doing it, answered like this. */
const asked = async (page: Page, yes: boolean, work: () => Promise<unknown>) => {
  const all: string[] = [];
  const answer = (dialog) => { all.push(dialog.message()); void (yes ? dialog.accept() : dialog.dismiss()); };
  page.on("dialog", answer); await work(); await page.waitForTimeout(300); page.off("dialog", answer);
  return all.join();
};
const DISCARD = "Discard your changes?";
const go = (page: Page, hash: string) => page.locator(`a[href="/admin#${hash}"]`).first().click();

const { who: ana, page } = await open("ana", "/admin#people");
const bruno = await login("bruno@example.test");
const everyone = async () => (await ana.api("admin/people")).body;
const him = async () => (await everyone()).people.find((one) => one.email === "bruno@example.test");
const team = async (name: string) => { await ana.api("admin/groups", "POST", { name }); return (await everyone()).groups.find((one) => one.name === name).id; };

// ---- Teams ----
sql("delete from groups where name like '% pier'"); // of an earlier run
const [north, south, west] = [await team("North pier"), await team("South pier"), await team("West pier")];
const { id } = await him();
for (const join of [north, south]) await ana.api(`admin/people/${id}`, "PATCH", { join });
await page.reload();
await page.locator("summary", { hasText: "bruno" }).first().click();
await page.getByRole("button", { name: "Remove from South pier" }).waitFor();
// Someone else adds him to another one, which this page does not know of.
await ana.api(`admin/people/${id}`, "PATCH", { join: west });
const slow = async (route: Route) => { if (route.request().method() === "GET") await new Promise((r) => setTimeout(r, 1500)); await route.continue().catch(() => {}); };
await page.route("**/company/admin/people", slow);
await page.getByRole("button", { name: "Remove from North pier" }).click();
await page.getByRole("button", { name: "Remove from South pier" }).click();
await until(async () => { const { groups } = await him(); return !groups.includes(south) && !groups.includes(north); }, 20, 0.5);
const left = (await him()).groups;
check("taken out of two teams at once, a person is in neither, and stays in the one from someone else", !left.includes(north) && !left.includes(south) && left.includes(west), left);
await page.unroute("**/company/admin/people", slow);
check("who was taken out does not come back as its lead", (await ana.api(`admin/people/${id}`, "PATCH", { lead: { id: north, on: true } })).status === 409 && !(await him()).groups.includes(north));
await ana.api(`admin/people/${id}`, "PATCH", { lead: { id: west, on: true } });
await ana.api(`admin/people/${id}`, "PATCH", { join: west });
check("joining again does not take the lead away", (await him()).editorOf.includes(west));

// ---- Instructions ----
await go(page, "instructions");
const words = page.getByRole("textbox", { name: "Instructions" }).first();
await words.waitFor();
const before = await words.inputValue();
await words.fill("Ana writes this.");
check("leaving with something typed asks, and a no stays", (await asked(page, false, () => go(page, "teams"))) === DISCARD && (await words.inputValue()) === "Ana writes this.");
const said = async () => (await ana.api("catalog")).body.items.find((one) => one.kind === "context" && one.groupId === null);
await ana.api("catalog", "POST", { groupId: null, kind: "context", body: "Someone else wrote this.", publish: true });
const save = page.getByRole("button", { name: "Save", exact: true });
await save.click();
await page.getByText("Someone changed this while you were editing.").waitFor();
check("a text that someone else changed is not written over", (await said()).body === "Someone else wrote this." && (await words.inputValue()) === "Ana writes this.");
await page.getByRole("button", { name: "Keep mine" }).click();
await until(async () => (await said()).body === "Ana writes this.", 20, 0.5);
check("until one says so", (await said()).body === "Ana writes this.");
await until(async () => (await page.getByRole("button", { name: "Keep mine" }).count()) === 0, 20, 0.5);
await words.fill("Ana writes more."); await save.click();
await until(async () => (await said()).body === "Ana writes more.", 20, 0.5);
await save.waitFor({ state: "hidden" }); // the page knows a moment later than the server
check("and after saving, one goes on from there", (await said()).body === "Ana writes more." && (await asked(page, true, () => go(page, "welcome"))) === "");
await ana.api("catalog", "POST", { groupId: null, kind: "context", body: before, publish: true });

// ---- A suggestion that is older than the text ----
const suggest = (body: string, base?: number) => bruno.api("catalog", "POST", { groupId: null, kind: "context", body, base, publish: false });
const waiting = async (body: string) => (await ana.api("catalog")).body.proposals.find((one) => one.body === body);
await suggest("Bruno suggests this.", (await said()).revision);
await suggest("Bruno suggests more.", (await said()).revision);
const first = await waiting("Bruno suggests this."), second = await waiting("Bruno suggests more.");
check("a suggestion for the text of now is published", (await ana.api(`revisions/${first.id}/publish`, "POST")).status === 204 && (await said()).body === "Bruno suggests this.");
check("nor is one published again over a newer one, from a page that was open", (await ana.api(`revisions/${first.id}/publish`, "POST", { over: 0 })).status === 409 && (await ana.api(`revisions/${first.id}/publish`, "POST")).status === 409);
check("one written before that is not, unless whoever decides has seen it", (await ana.api(`revisions/${second.id}/publish`, "POST")).status === 409 && (await said()).body === "Bruno suggests this.");
await asked(page, true, () => go(page, "reviews"));
await page.getByText("The instructions changed after this was suggested.").waitFor();
await ana.api("catalog", "POST", { groupId: null, kind: "context", body: "Newer than what Ana sees.", publish: true });
await page.getByRole("button", { name: "Replace", exact: true }).click();
await page.getByText("Newer than what Ana sees.").waitFor();
check("nor is a text replaced that came after opening the page", (await said()).body === "Newer than what Ana sees.");
await page.getByRole("button", { name: "Replace", exact: true }).click();
await until(async () => (await said()).body === "Bruno suggests more.", 20, 0.5);
check("with both in front of one, it is", (await said()).body === "Bruno suggests more.");
await ana.api("catalog", "POST", { groupId: null, kind: "context", body: before, publish: true });
await go(page, "welcome");

// ---- Home screen ----
await page.getByRole("textbox", { name: "Announcement" }).fill("Closed on Friday.");
check("the home screen asks too, and a yes goes", (await asked(page, true, () => go(page, "teams"))) === DISCARD && page.url().endsWith("#teams"));

// ---- Memory ----
const later = (route: Route) => setTimeout(() => void route.continue().catch(() => {}), 4000);
await page.route("**/company/admin/listening/open", later);
await go(page, "memory");
await page.getByRole("textbox", { name: "New note" }).waitFor({ timeout: 3000 }).catch(() => {});
check("notes do not wait for the chat apps", await page.getByRole("textbox", { name: "New note" }).isVisible());
await page.getByText("Google Chat").first().waitFor();
await go(page, "teams"); await go(page, "memory");
await page.getByText("Google Chat").first().waitFor({ timeout: 2000 }).catch(() => {});
check("the next time, the groups are there at once", await page.getByText("Google Chat").first().isVisible());
await page.unroute("**/company/admin/listening/open", later);

// ---- About you, and what the assistant remembers ----
await page.goto(`${APP}/you#about-you`);
const about = page.getByRole("textbox", { name: "About you" });
await about.fill("I sail.");
const settings = page.locator('a[href^="/you#"]').filter({ hasText: "Memory" }).first();
check("about you asks", (await asked(page, true, () => settings.click())) === DISCARD);
const memory = page.getByRole("textbox", { name: "Memory" });
await memory.waitFor();
await memory.fill("Likes short answers.");
await page.getByRole("button", { name: "Company", exact: true }).click();
await page.getByRole("textbox", { name: "New note" }).waitFor();
await page.getByRole("textbox", { name: "New note" }).fill("Half a note");
await page.getByRole("button", { name: "Me", exact: true }).click();
await page.getByRole("button", { name: "Company", exact: true }).click();
check("a note that is not added yet stays too", (await page.getByRole("textbox", { name: "New note" }).inputValue()) === "Half a note");
await page.getByRole("textbox", { name: "New note" }).fill("");
await page.getByRole("button", { name: "Me", exact: true }).click();
check("another tab of the memory keeps what was typed", (await memory.inputValue()) === "Likes short answers.");
await save.click(); await memory.pressSequentially(" And maps.");
await page.getByText("Saved", { exact: true }).first().waitFor();
await page.waitForTimeout(1000);
check("what is typed while it is saved stays", (await memory.inputValue()) === "Likes short answers. And maps.", await memory.inputValue());
await memory.fill(""); if (await save.isVisible()) await save.click();
await page.waitForTimeout(1000);

// ---- Changing one's mind about leaving for a team space ----
const { id: space } = (await ana.api("spaces", "POST", { name: "North pier" })).body;
await memory.fill("Not saved.");
await asked(page, false, () => page.evaluate((id) => location.assign(`/?space=${id}`), space));
await page.getByRole("button", { name: "Company", exact: true }).click();
await page.getByRole("textbox", { name: "New note" }).fill("Tide test");
const stays = page.waitForRequest((one) => one.method() === "POST" && one.url().endsWith("/company/notes"));
await page.getByRole("button", { name: "Add", exact: true }).click();
check("whoever stays goes on in the same space", (await stays).headers()["x-space"] === undefined);
await ana.api(`spaces/${space}`, "DELETE");
sql("delete from notes where text = 'Tide test'");
check("and after the page loads again", await page.evaluate(() => sessionStorage.getItem("company:space")) === null);
await page.getByRole("button", { name: "Me", exact: true }).click(); await memory.fill("");

// ---- Admin while one's own assistant is off ----
const own = environment(sql("select id from users where email = 'ana@example.test'"));
await page.goto(APP); await page.locator("[contenteditable=true]").first().waitFor({ timeout: 60_000 });
docker("stop", "-t", "1", own);
const starting = (route: Route) => setTimeout(() => void route.continue().catch(() => {}), 8000);
await page.route("**/api/projects", starting); // as long as an assistant can take to start
const began = Date.now();
await page.goto(`${APP}/admin#people`);
await page.getByText("bruno@example.test").first().waitFor();
const took = Date.now() - began;
check("Admin does not wait for one's own assistant", took < 5000, took);
await page.locator('a[href="/"]').first().click();
await page.waitForTimeout(500);
if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
const box = page.locator("[contenteditable=true]").first();
await box.waitFor({ timeout: 60_000 }); await box.click(); await page.keyboard.type("who lights the lamp"); await page.keyboard.press("Enter");
check("and from there one writes to it as soon as it is on", await page.getByText(/ECHO .*who lights the lamp/).first().waitFor({ timeout: 60_000 }).then(() => true, () => false));
await page.unroute("**/api/projects", starting);

// ---- A new automation ----
await page.goto(`${APP}/automations`);
await page.getByRole("button", { name: "New", exact: true }).click();
const dialog = page.getByRole("dialog");
await dialog.getByLabel("What should the assistant do?").waitFor();
check("a new automation without anything typed just closes", (await asked(page, false, () => page.keyboard.press("Escape"))) === "" && (await dialog.count()) === 0);
await page.getByRole("button", { name: "New", exact: true }).click();
await dialog.getByLabel("What should the assistant do?").fill("Count the boats.");
check("with something typed it asks", (await asked(page, false, () => page.keyboard.press("Escape"))) === DISCARD && (await dialog.getByLabel("What should the assistant do?").inputValue()) === "Count the boats.");
await dialog.getByLabel("What should the assistant do?").fill("");
check("not when it was taken out again", (await asked(page, false, () => page.keyboard.press("Escape"))) === "" && (await dialog.count()) === 0);
await page.getByRole("button", { name: "New", exact: true }).click();
await dialog.getByLabel("What should the assistant do?").fill("Count the boats.");
await asked(page, true, () => dialog.getByRole("button", { name: "Cancel" }).click());
check("and closes with a yes", (await dialog.count()) === 0);

// ---- A new key ----
await page.goto(`${APP}/you#for-developers`);
await page.getByRole("textbox", { name: "Name of the new key" }).fill("Tide clock");
await page.getByRole("button", { name: "Create key" }).click();
const key = page.getByRole("textbox", { name: "New key", exact: true });
await key.waitFor();
check("T3 Code hides a new key with the private details", (await key.getAttribute("data-broadcast-field")) !== null);
sql("delete from api_keys where name = 'Tide clock'");

// ---- The Marketplace has only the list ----
const skill = { groupId: null, kind: "skill", slug: "tide-lines", title: "Tide lines", description: "Read the tide", body: "Look at the wall.", files: { "walls.md": "The north one." }, publish: true };
await ana.api("catalog", "POST", skill);
const lists = async (who: typeof ana) => (await who.api("catalog")).body.items.find((one) => one.slug === "tide-lines");
const listed = await lists(bruno), whole = (await bruno.api(`catalog/${listed.id}`)).body;
check("the list leaves out the texts and files of a skill", listed.body === "" && !listed.files["walls.md"]);
check("and the skill itself has them, with what the list says", whole.body === skill.body && whole.files["walls.md"] === "The north one." && whole.revision === listed.revision && whole.canPublish === listed.canPublish && whole.role === listed.role);
await ana.api("catalog", "POST", { ...skill, slug: "ana-only", title: "Ana only", private: true });
const secret = (await ana.api("catalog")).body.items.find((one) => one.title === "Ana only").id;
check("nobody reads one that they do not see in the list", (await bruno.api(`catalog/${secret}`)).status === 404 && (await ana.api(`catalog/${secret}`)).status === 200);
await page.goto(`${APP}/skills`);
await page.getByLabel("Search", { exact: true }).fill("Tide lines");
await page.getByRole("button", { name: "Tide lines", exact: true }).click();
await dialog.getByText("Look at the wall.").waitFor();
// Someone publishes another version and then goes back to the one before, which this page does not know of.
await page.keyboard.press("Escape");
await ana.api("catalog", "POST", { ...skill, body: "Look at the floor." });
await page.getByRole("button", { name: "Tide lines", exact: true }).click();
await dialog.getByText("Look at the floor.").waitFor();
await page.keyboard.press("Escape");
await ana.api(`revisions/${listed.revision}/publish`, "POST");
await page.getByRole("button", { name: "Tide lines", exact: true }).click();
await dialog.getByText("Look at the wall.").waitFor();
check("a skill opens in the version of now, also an earlier one", await dialog.getByRole("button", { name: "Edit" }).isEnabled());
await dialog.getByRole("button", { name: "Edit" }).click();
await dialog.getByLabel("Description").fill("Read the tide today");
check("closing an editor asks", (await asked(page, false, () => page.keyboard.press("Escape"))) === DISCARD);
await dialog.getByRole("button", { name: "Publish" }).click();
await until(async () => (await lists(ana)).description === "Read the tide today", 20, 0.5);
const now = (await ana.api(`catalog/${listed.id}`)).body;
check("an edit keeps its text and files", now.description === "Read the tide today" && now.body === skill.body && now.files["walls.md"] === "The north one.", now);

for (const one of [listed.id, secret]) await ana.api(`catalog/${one}`, "DELETE");
for (const one of [north, south, west]) await ana.api(`admin/groups/${one}`, "DELETE");
check("no errors on the pages", wrong.length === 0, wrong);
await browser.close();
process.exit();
