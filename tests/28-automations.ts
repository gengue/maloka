// Automations that people share, in a real browser (Chrome has to be installed): choosing who, adding one from the Marketplace, and
// what happens when its author changes it. With OUT, screenshots go there.
import { chromium } from "playwright-core";
import { APP, call, check, login, pageFor, shot, sql, t3For } from "./client.ts";

const out = process.env.OUT;
const browser = await chromium.launch({ channel: "chrome" });
const wrong: string[] = [];
const open = async (name: string) => {
  const who = await login(`${name}@example.test`);
  await who.api("me", "PATCH", { mode: "simple" });
  const theirs = t3For(who.cookie);
  await theirs.online;
  theirs.client.close();
  const page = await pageFor(browser, who, { viewport: { width: 1280, height: 900 }, deviceScaleFactor: out ? 2 : 1 });
  page.setDefaultTimeout(30_000);
  page.on("pageerror", (error) => wrong.push(error.message));
  page.on("dialog", (dialog) => dialog.accept());
  const tasks = async () => (await call(who, "scheduledTasks.subscribe")).values[0].tasks as { id: string; title: string; prompt: string; schedule: object }[];
  for (const task of await tasks()) await call(who, "scheduledTasks.delete", { id: task.id });
  return { who, page, tasks, dialog: page.getByRole("dialog"), menu: async (title: string, item: string) => {
    await page.getByRole("button", { name: `Menu: ${title}`, exact: true }).click();
    await page.getByRole("menuitem", { name: item, exact: true }).click();
  } };
};
const click = (at: { getByRole: typeof ana.page.getByRole }, name: string) => at.getByRole("button", { name, exact: true }).click();
const settled = async (page: typeof ana.page) => { await page.getByRole("dialog").waitFor({ state: "detached" }); };

sql("delete from catalog_items where kind <> 'context'; delete from settings where key = 'open-market'");
const [ana, bruno, carla] = [await open("ana"), await open("bruno"), await open("carla")];
const seen = async (who: typeof ana, title: string) => (await who.who.api("catalog")).body.items.find((one: { title: string }) => one.title === title);
const EIGHT = { type: "fixed_time", timeOfDay: "08:00", weekdays: [1, 2, 3, 4, 5] };
const add = (who: typeof ana, title: string, prompt: string) => call(who.who, "scheduledTasks.upsert", { id: title, title, prompt, enabled: true, projectId: "work", schedule: EIGHT,
  workspaceStrategy: { type: "root" }, runtimeMode: "full-access", interactionMode: "default", modelSelection: { instanceId: "opencode", model: "openrouter/deepseek/deepseek-v4.1-flash" } });

// One of bruno's, for carla only.
await add(bruno, "Tide report", "Write the tides of today.");
await bruno.page.goto(`${APP}/automations`);
await bruno.menu("Tide report", "Share");
await bruno.dialog.getByLabel("Description").fill("The tides of the day, before work.");
await shot(bruno.page, "1-share");
await click(bruno.dialog, "Choose people");
await bruno.dialog.getByRole("searchbox").fill("carla");
await bruno.dialog.getByRole("button", { name: /carla@example.test/ }).click();
await shot(bruno.page, "2-people");
await click(bruno.dialog, "Save");
await settled(bruno.page);
check("its author sees that it is shared", await bruno.page.getByLabel("Shared", { exact: true }).waitFor().then(() => true));
check("only who it is shared with sees it", (await seen(carla, "Tide report"))?.role === "use" && !(await seen(ana, "Tide report")));

// Carla finds it, and runs a copy at another time.
await carla.page.goto(`${APP}/skills#automations`);
await carla.page.getByRole("button", { name: "Tide report", exact: true }).waitFor();
await shot(carla.page, "3-marketplace");
await click(carla.page, "Add: Tide report");
await carla.dialog.getByLabel("Time").fill("06:45");
await shot(carla.page, "4-add");
await click(carla.dialog, "Add");
await settled(carla.page);
const [copy] = await carla.tasks();
const early = JSON.stringify({ ...EIGHT, timeOfDay: "06:45" });
const same = (schedule: object | undefined) => JSON.stringify({ ...EIGHT, ...schedule }) === early;
check("she runs a copy, at her own time", copy?.prompt === "Write the tides of today." && same(copy.schedule), copy);
check("bruno's is as it was", (await bruno.tasks()).every((task) => JSON.stringify({ ...EIGHT, ...task.schedule }) === JSON.stringify(EIGHT)));
check("the address no longer asks to add it", new URL(carla.page.url()).hash === "");
await carla.page.goto(`${APP}/skills#automations`);
check("the marketplace says that she has it", await carla.page.getByRole("img", { name: "Added" }).last().waitFor().then(() => true) && (await seen(carla, "Tide report")).mine);

// Bruno changes his. Hers waits for her.
const change = async (text: string) => {
  await bruno.menu("Tide report", "Edit");
  await bruno.dialog.locator("textarea").first().fill(text);
  await click(bruno.dialog, "Save");
  await settled(bruno.page);
  await bruno.menu("Tide report", "Share changes");
  await click(bruno.dialog, "Save");
  await settled(bruno.page);
};
await change("Write the tides of today and tomorrow.");
await carla.page.goto(`${APP}/automations`);
const update = carla.page.getByRole("button", { name: "Update: Tide report", exact: true });
await update.waitFor();
check("a change does not reach a copy by itself", (await carla.tasks())[0]?.prompt === "Write the tides of today.");
check("and is no news to its author", (await bruno.page.getByRole("button", { name: /^Update: / }).count()) === 0);
await shot(carla.page, "5-newer");
await update.click();
await carla.dialog.getByText("What yours says now").click();
await shot(carla.page, "6-update");
await click(carla.dialog, "Update");
await settled(carla.page); // what is behind it is hidden until then
await update.waitFor({ state: "detached" });
const [updated] = await carla.tasks();
check("she takes it, and keeps her time", updated?.id === copy?.id && updated?.prompt === "Write the tides of today and tomorrow." && same(updated.schedule), updated);
await change("Write the tides of the week.");
await carla.page.reload();
await update.click();
await click(carla.dialog, "Keep mine");
await settled(carla.page); // what is behind it is hidden until then
await update.waitFor({ state: "detached" });
await carla.page.reload();
await carla.page.getByRole("switch", { name: "Tide report" }).waitFor();
check("or keeps hers", (await update.count()) === 0 && (await carla.tasks())[0]?.prompt === "Write the tides of today and tomorrow.");
await carla.menu("Tide report", "Delete");
const offer = carla.page.getByRole("button", { name: "Add: Tide report", exact: true });
check("without her copy it is offered again", await offer.waitFor().then(() => true) && !(await seen(carla, "Tide report")).mine);

// Changing one's mind while choosing people.
await add(bruno, "Lamp check", "Check the lamp.");
await bruno.page.reload();
await bruno.menu("Lamp check", "Share");
await bruno.dialog.getByLabel("Description").fill("Whether the lamp works.");
await click(bruno.dialog, "Choose people");
await bruno.dialog.getByRole("searchbox").waitFor();
await click(bruno.dialog, "Cancel");
await settled(bruno.page);
for (let n = 0; n < 20 && (await seen(bruno, "Lamp check")); n++) await bruno.page.waitForTimeout(250);
check("shared with nobody, nothing is left", !(await seen(bruno, "Lamp check")) && (await bruno.tasks()).length === 2);

// For everyone it waits for a review, and then all find it.
await bruno.menu("Lamp check", "Share");
await bruno.dialog.getByLabel("Description").fill("Whether the lamp works.");
await bruno.dialog.getByRole("combobox", { name: "Who can see it?" }).click();
await bruno.page.getByRole("option", { name: "Everyone" }).click();
await click(bruno.dialog, "Submit for review");
await settled(bruno.page);
const waits = (await ana.who.api("catalog")).body.proposals.find((one: { title: string }) => one.title === "Lamp check");
check("for everyone, it waits for a review", waits?.canPublish && !(await seen(carla, "Lamp check"))?.revision);
await ana.who.api(`revisions/${waits.id}/publish`, "POST", {});
await carla.page.goto(`${APP}/skills`);
check("then everyone finds it in the marketplace", await carla.page.getByRole("button", { name: "Lamp check", exact: true }).waitFor().then(() => true));
await shot(carla.page, "7-all");
await bruno.page.reload();
await bruno.page.getByLabel("Shared", { exact: true }).nth(1).waitFor();
check("and its author has nothing to update", (await bruno.page.getByRole("button", { name: /^Update: / }).count()) === 0);
await shot(bruno.page, "8-author");

check("nothing went wrong in the pages", wrong.length === 0, wrong);
await browser.close();
process.exit(process.exitCode ?? 0);
