// Automations that people share, in a real browser (Chrome has to be installed): choosing who, adding one from the Marketplace, and
// what happens when its author changes it. With OUT, screenshots go there.
import { chromium, type Page } from "playwright-core";
import { APP, call, check, inside, login, pageFor, shot, sql, t3For, until } from "./client.ts";

const out = process.env.OUT;
const browser = await chromium.launch({ channel: "chrome" });
const wrong: string[] = [];
/** Not a notice, such as the one of a slow computer. */
const dialogOf = (page: Page) => page.locator("[data-slot=dialog-popup]");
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
  return { who, page, tasks, dialog: dialogOf(page), menu: async (title: string, item: string) => {
    await page.getByRole("main").getByRole("button", { name: `Menu: ${title}`, exact: true }).click();
    await page.getByRole("menuitem", { name: item, exact: true }).click();
  } };
};
const click = (at: { getByRole: typeof ana.page.getByRole }, name: string) => at.getByRole("button", { name, exact: true }).click();
const settled = async (page: typeof ana.page) => { await dialogOf(page).waitFor({ state: "detached" }); };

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
await carla.dialog.getByLabel("Time", { exact: true }).fill("06:45");
await shot(carla.page, "4-add");
// It is her first visit: while her assistant starts, it says to try again.
await until(async () => {
  await carla.dialog.getByRole("button", { name: "Add", exact: true }).click({ timeout: 2000 }).catch(() => null);
  return carla.dialog.waitFor({ state: "detached", timeout: 3000 }).then(() => true, () => false);
}, 30);
await settled(carla.page);
const [copy] = await carla.tasks();
const early = JSON.stringify({ ...EIGHT, timeOfDay: "06:45" });
const atSix = (schedule: object | undefined) => JSON.stringify({ ...EIGHT, ...schedule }) === early;
check("she runs a copy, at her own time and in her own chat", copy?.prompt === "Write the tides of today." && atSix(copy.schedule) && (copy as { threadMode?: string }).threadMode === "continue", copy);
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
check("she takes it, and keeps her time", updated?.id === copy?.id && updated?.prompt === "Write the tides of today and tomorrow." && atSix(updated.schedule), updated);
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
check("without her copy it is offered again", await offer.waitFor().then(() => true) && await until(async () => !(await seen(carla, "Tide report")).mine, 10));

// Twice on the last day of each month: for T3 Code, two tasks that look each day whether it is that day.
await bruno.page.goto(`${APP}/automations`);
await click(bruno.page, "New");
await bruno.dialog.getByLabel("Name").fill("Tide bill");
await bruno.dialog.locator("textarea").first().fill("Write the bill.");
const choose = async (name: string, option: string) => { await bruno.dialog.getByRole("combobox", { name, exact: true }).click(); await bruno.page.getByRole("option", { name: option, exact: true }).click(); };
await choose("When", "Every month");
await choose("Day", "Last day");
await click(bruno.dialog, "Add a time");
await bruno.dialog.getByLabel("Time 2").fill("17:30");
await shot(bruno.page, "7-month");
await click(bruno.dialog, "Save");
await settled(bruno.page);
const bill = async () => (await bruno.tasks()).filter((task) => task.title === "Tide bill") as (Awaited<ReturnType<typeof bruno.tasks>>[number] & { enabled: boolean; gateScript?: string })[];
const both = await bill();
check("it is one automation, with two times", (await bruno.page.getByText(/^Every month, last day, 09:00, 17:30 · Next: [A-Z][a-z]{2} (28|29|30|31)$/).count()) === 1 && both.length === 2, both);
const gate = both[0]?.gateScript ?? "";
const tried = (day: string) => inside(sql("select id from users where email = 'bruno@example.test'").trim(), `at=${day}; date() { [ "$1" = -d ] && command date -d "$at 12:00 1 day" "$3" || command date -d "$at" "$1"; }; ${gate} && echo yes || echo no`).trim();
check("it runs on the last day only", [tried("2027-02-28"), tried("2028-02-28"), tried("2027-12-31"), tried("2027-12-30")].join() === "yes,no,yes,no", gate);
// On T3 Code's own page anyone can change only one of them.
const [late] = both.filter((task) => task.id.endsWith("~2"));
const { id, title, prompt, projectId, workspaceStrategy, runtimeMode, interactionMode, modelSelection } = late as unknown as Record<string, unknown>;
const lateOn = (weekdays?: number[]) => call(bruno.who, "scheduledTasks.upsert", { id, title, prompt, projectId, workspaceStrategy, runtimeMode, interactionMode, modelSelection, enabled: true, schedule: { type: "fixed_time", timeOfDay: "17:30", ...(weekdays && { weekdays }) } });
await lateOn([1]);
await bruno.page.getByText(/^Monday, 17:30/).waitFor();
check("one that no longer fits the other stands alone", await bruno.page.getByText(/^Every month, last day, 09:00 · /).count() === 1);
await lateOn();
await bruno.page.getByText(/^Every month, last day, 09:00, 17:30/).waitFor();
await bruno.page.getByRole("switch", { name: "Tide bill" }).click();
await bruno.page.getByText(/last day.*Paused/).waitFor();
check("the switch pauses both", (await bill()).every((task) => !task.enabled));
await bruno.menu("Tide bill", "Edit");
await choose("When", "Every day");
await click(bruno.dialog, "Remove: 17:30");
await click(bruno.dialog, "Save");
await settled(bruno.page);
const [one, ...others] = await bill();
check("it can go back to once a day", others.length === 0 && one?.id === both[0]?.id.replace("~2", "") && !one?.gateScript && !one?.enabled, [one, others]);
await bruno.menu("Tide bill", "Delete");
await bruno.page.getByRole("switch", { name: "Tide bill" }).waitFor({ state: "detached" });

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

// One chat for all the runs of an automation, also at its other times. The server looks each minute.
type Chat = { id: string; title: string; settledOverride: string | null };
type Task = { id: string; title: string; prompt: string; threadId: string | null; threadMode: string; lastRunInProgress?: boolean; lastRunStatus: string; runCount: number };
const log = async () => ((await bruno.tasks()) as unknown as Task[]).filter((task) => task.title === "Tide log").sort((one, other) => one.id.localeCompare(other.id));
const logChats = async () => ((await call(bruno.who, "orchestration.subscribeShell")).values[0].snapshot.threads as Chat[]).filter((chat) => chat.title === "Tide log");
for (const { id } of await logChats()) await call(bruno.who, "orchestration.dispatchCommand", { type: "thread.delete", commandId: crypto.randomUUID(), threadId: id });
const runs = async (at = 0) => {
  const { id, runCount } = (await log())[at]!;
  await call(bruno.who, "scheduledTasks.runNow", { id });
  const ended = await until(async () => { const now = (await log())[at]!; return now.runCount > runCount && !now.lastRunInProgress && now.lastRunStatus === "succeeded"; }, 60);
  if (!ended) check("the run ends", false, await log());
};
const sayIn = async (text: string) => { await bruno.menu("Tide log", "Edit"); await bruno.dialog.locator("textarea").first().fill(text); await click(bruno.dialog, "Save"); await settled(bruno.page); };
await bruno.page.goto(`${APP}/automations`);
check("one from before still starts a new chat each time", ((await bruno.tasks()) as unknown as Task[]).every((task) => task.threadMode === "new_thread"));
await click(bruno.page, "New");
await bruno.dialog.getByLabel("Name").fill("Tide log");
await bruno.dialog.locator("textarea").first().fill("Write the log.");
await click(bruno.dialog, "Add a time");
const same = bruno.dialog.getByRole("switch", { name: "Always use the same chat" });
check("a new one uses the same chat", await same.isChecked());
await shot(bruno.page, "9-same-chat");
await click(bruno.dialog, "Save");
await settled(bruno.page);
await runs();
const [first] = await logChats();
check("its first run starts the chat", first && (await log())[0]?.threadId === first.id, [await log(), await logChats()]);
check("its other time goes on there", await until(async () => (await log())[1]?.threadId === first?.id, 100), await log());
await runs(1);
await runs();
check("three runs are one chat", (await logChats()).length === 1, await logChats());
await bruno.page.goto(`${APP}/automations`);
await sayIn("SAY NOTHING");
check("changing it keeps the chat", (await log()).every((task) => task.threadId === first?.id && task.threadMode === "continue"), await log());
await call(bruno.who, "orchestration.dispatchCommand", { type: "thread.settle", commandId: crypto.randomUUID(), threadId: first!.id });
check("the person puts it in Done", await until(async () => (await logChats())[0]?.settledOverride === "settled", 10), await logChats());
await runs();
check("with nothing new it goes back to Done", await until(async () => (await logChats())[0]?.settledOverride === "settled", 100), await logChats());
await sayIn("Write the log again.");
await runs();
await sayIn("SAY NOTHING");
await runs();
check("but not if that hides what nobody has read", !(await until(async () => (await logChats())[0]?.settledOverride === "settled", 75)), await logChats());

// Without its chat it goes on in another, also while it is paused.
for (const { id } of await log()) await call(bruno.who, "scheduledTasks.setEnabled", { id, enabled: false });
await call(bruno.who, "orchestration.dispatchCommand", { type: "thread.archive", commandId: crypto.randomUUID(), threadId: first!.id });
check("an archived chat is left", await until(async () => (await log()).every((task) => task.threadId === null && task.threadMode === "continue"), 100), await log());
await runs();
const [second] = await logChats();
check("and the next run starts another", second !== undefined && second.id !== first!.id, [first, second]);
await bruno.page.goto(`${APP}/`);
const remove = bruno.page.getByRole("menuitem", { name: "Delete", exact: true });
// The menu closes if the list changes while the page still loads.
await until(async () => { await bruno.page.getByRole("link", { name: /Tide log/ }).first().click({ button: "right" }); return remove.isVisible(); }, 20);
await remove.click();
await click(bruno.page, "Confirm");
check("deleting the chat keeps the automation", await until(async () => (await logChats()).length === 0, 20) && (await log()).length === 2 && (await log()).every((task) => task.threadId === null), await log());
await Promise.all([runs(0), runs(1)]);
const begun = (await logChats()).length;
check("two that began at once come together", await until(async () => { const [one, other] = await log(); return one!.threadId !== null && one!.threadId === other!.threadId; }, 100), await log());
await bruno.page.goto(`${APP}/automations`);
await bruno.menu("Tide log", "Edit");
await same.click();
await shot(bruno.page, "10-new-chats");
await click(bruno.dialog, "Save");
await settled(bruno.page);
await runs();
await runs();
check("or each run has its own", (await logChats()).length === begun + 2 && (await log()).every((task) => task.threadId === null && task.threadMode === "new_thread"), await logChats());
await bruno.menu("Tide log", "Delete");

check("nothing went wrong in the pages", wrong.length === 0, wrong);
await browser.close();
process.exit(process.exitCode ?? 0);
