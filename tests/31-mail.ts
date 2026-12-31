// Automations that start when an email arrives, what the person hears of them, chats that wait, and improving a bot from a chat. In a real
// browser (Chrome has to be installed). The server looks at Gmail once a minute, so this takes some minutes. With OUT, screenshots go there.
import { chromium } from "playwright-core";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { APP, call, check, docker, login, outside, pageFor, PREFIX, said, shot, sql, t3For, until } from "./client.ts";

const out = process.env.OUT;
const who = await login("ana@example.test");
await who.api("me", "PATCH", { mode: "simple" });
const me = sql("select id from users where email = 'ana@example.test'");
sql(`delete from hooks where mail is not null; delete from connectors where slug = 'harbor-mail'; delete from catalog_items where slug = 'keeper'; delete from channel_people where user_id = ${me}`);
const t3 = t3For(who.cookie);
await t3.online;
for (const task of (await call(who, "scheduledTasks.subscribe")).values[0].tasks) await call(who, "scheduledTasks.delete", { id: task.id });

// The company's Gmail, and Ana's sign-in there, sealed the way the server does it.
const secret = docker("exec", `${PREFIX}-platform-1`, "sh", "-c", "printf %s \"$APP_SECRET\"");
const seal = (value: object, about: string) => {
  const nonce = randomBytes(12), box = createCipheriv("aes-256-gcm", createHash("sha256").update(`connectors:${secret}`).digest(), nonce).setAAD(Buffer.from(about));
  return `'\\x${Buffer.concat([nonce, box.update(JSON.stringify(value)), box.final(), box.getAuthTag()]).toString("hex")}'`;
};
const connector = sql("insert into connectors (slug, title, url, access, kind) values ('harbor-mail', 'Harbor mail', 'http://llm:8090/mcp', 'account', 'mcp') returning id").split("\n")[0]!;
sql(`update connectors set secret = ${seal({ ClientID: "x", AuthURL: "https://x.test/a", TokenURL: "https://x.test/t", Scopes: ["https://www.googleapis.com/auth/gmail.readonly"] }, `connector:${connector}`)} where id = ${connector}`);
const signIn = (token: string) => sql(`insert into connections (connector_id, user_id, secret) values (${connector}, ${me}, ${seal({ access_token: token, At: new Date() }, `connection:${connector}:${me}`)}) on conflict (connector_id, user_id) do update set secret = excluded.secret`);

const run = Math.random().toString(36).slice(2, 8);
const mail = (id: string, From: string, Subject: string, text: string) => ({ id: `${run}${id}`, internalDate: String(Date.now()), payload: { mimeType: "text/plain", headers: Object.entries({ From, Subject }).map(([name, value]) => ({ name, value })), body: { data: Buffer.from(text).toString("base64url") } } });
type Row = { id: number; title: string; on: boolean; trouble: string; state: string; chat: string };
const rows = async (): Promise<Row[]> => (await who.api("mail")).body.automations;
const calls = (title: string) => sql(`select c.delivery || ' ' || c.state from hook_calls c join hooks h on h.id = c.hook_id where h.title = '${title}' order by c.delivery`).split("\n").filter(Boolean).map((one) => one.replace(run, ""));
const finished = (title: string, many: number) => until(() => { const all = calls(title); return all.length >= many && !all.some((one) => one.includes("working")); }, 150);

// A chat that asks something, which nobody answers. It is told after five minutes, so it starts now.
await who.api("notices", "PUT", { on: false });
await who.api("notices", "PUT", { on: true });
await t3.client.start(`CALL question ${JSON.stringify({ questions: [{ question: `Which pier ${run}?`, header: "Pier", options: [{ label: "North", description: "" }, { label: "South", description: "" }] }] })}`, "deepseek/deepseek-v4.1-flash");
const waitsSince = Date.now();

const browser = await chromium.launch({ channel: "chrome" });
const page = await pageFor(browser, who, { viewport: { width: 1280, height: 900 }, deviceScaleFactor: out ? 2 : 1 });
page.setDefaultTimeout(30_000);
const wrong: string[] = [];
page.on("pageerror", (error) => wrong.push(error.message));
const dialog = page.locator("[data-slot=dialog-popup]"); // a message about a mistake is a dialog too
const button = (name: string, at: typeof dialog | typeof page = page) => at.getByRole("button", { name, exact: true });

// Setting one up, first without a sign-in.
await page.goto(`${APP}/automations`);
await button("New").click();
await dialog.getByLabel("Name").fill("Orders");
await dialog.getByLabel("What should the assistant do?").fill("Say what was ordered.");
await dialog.getByRole("combobox", { name: "When" }).click();
await page.getByRole("option", { name: "When an email arrives" }).click();
const connect = dialog.getByRole("link", { name: "Connect Gmail" });
await connect.waitFor();
check("without a sign-in it offers one, and cannot be saved", (await connect.getAttribute("href")) === `/company/connectors/${connector}/sign-in` && await button("Save", dialog).isDisabled());
await shot(page, "1-connect");
signIn("mail-token");
await page.evaluate(() => dispatchEvent(new Event("focus")));
await dialog.getByLabel("From").fill("somewhere");
check("back from it, one goes on with what was written, and sees whose mail it is", await dialog.getByText("ana@example.test").waitFor().then(() => true) && (await dialog.getByLabel("Name").inputValue()) === "Orders");
await button("Save", dialog).click();
check("a sender is an address or a domain", await page.getByText("From takes addresses or domains").first().waitFor().then(() => true));
await dialog.getByLabel("From").fill("shop.test");
await shot(page, "2-new");
await button("Save", dialog).click();
await dialog.waitFor({ state: "detached" });
check("it is in the list", await page.getByText("Emails from shop.test").waitFor().then(() => true));
await who.api("mail", "POST", { title: "Quiet", text: "SAY NOTHING", from: "", subject: "Tides" });
await outside("mails", [mail("a", "Shop <a@shop.test>", "Lamp", "One lamp, please."), mail("b", '"a@shop.test" <x@bad.test>', "Lamp", "Not from the shop"), mail("c", "c@calm.test", "Tides today", "High at noon")]);
check("an email starts it, and one that only looks like it does not", await finished("Orders", 1) && calls("Orders").join() === "a done", calls("Orders"));
const answer = await said((one) => one.service === "email" && one.text.includes("Orders") && one.text.includes("One lamp"));
check("the answer comes with the way to its chat", answer?.place === "ana@example.test" && /Open the chat \(http\S+\)/.test(answer.text) && answer.text.includes("Auto-Submitted: auto-generated"), answer);
check("without anything to say, it is done and says nothing", await finished("Quiet", 1) && calls("Quiet").join() === "c done" && !(await outside("said")).said.some((one) => one.text?.includes("Quiet")), calls("Quiet"));
const quietChat = (await rows()).find((one) => one.title === "Quiet")!.chat;
const settled = async () => { const shell = await call(who, "orchestration.subscribeShell"); return shell.values[0].snapshot.threads.find((one: { id: string }) => one.id === quietChat); };
check("and its chat is put away", await until(async () => (await settled())?.settledOverride === "settled", 20), await settled());

// A scheduled one that has nothing to say, and one that has.
const task = (id: string, prompt: string) => call(who, "scheduledTasks.upsert", { id, title: `Watch ${id}`, enabled: true, projectId: "work", prompt, schedule: { type: "fixed_time", timeOfDay: "03:00" },
  workspaceStrategy: { type: "root" }, modelSelection: { instanceId: "opencode", model: "openrouter/deepseek/deepseek-v4.1-flash" }, runtimeMode: "full-access", interactionMode: "default" });
await task("still", "SAY NOTHING"); await task("loud", "the tides");
await call(who, "scheduledTasks.runNow", { id: "still" }); await call(who, "scheduledTasks.runNow", { id: "loud" });
check("a scheduled one that answers is told", await said((one) => one.text?.includes("Watch loud"), 150));
check("one without anything to say is not", (await call(who, "scheduledTasks.subscribe")).values[0].tasks.find((one: { id: string }) => one.id === "still").lastRunStatus === "succeeded" && !(await outside("said")).said.some((one) => one.text?.includes("Watch still")));

// Paused, changed, and without the sign-in.
await page.reload();
await page.getByRole("switch", { name: "Orders" }).click();
await page.getByText("Emails from shop.test · Paused").waitFor();
await outside("mails", [mail("d", "a@shop.test", "Rope", "While it was paused")]);
await page.getByRole("switch", { name: "Orders" }).click();
await page.getByText("Emails from shop.test", { exact: true }).waitFor();
await button("Menu: Orders", page.getByRole("main")).click();
await page.getByRole("menuitem", { name: "Edit" }).click();
check("when it is changed it stays one of emails", await dialog.getByRole("combobox", { name: "When" }).isDisabled() && (await dialog.getByLabel("From").inputValue()) === "shop.test");
await dialog.getByLabel("Subject").fill("Rope");
await button("Save", dialog).click();
await page.getByText('Emails from shop.test with "Rope"').waitFor();
await shot(page, "3-list");
await outside("mails", [mail("e", "a@shop.test", "Rope", "Two ropes"), mail("f", "a@shop.test", "Lamp", "Another subject")]);
check("only what arrives while it is on, and is asked for", await finished("Orders", 2) && calls("Orders").join() === "a done,e done", calls("Orders"));
await button("Menu: Orders", page.getByRole("main")).click();
await page.getByRole("menuitem", { name: "Open last chat" }).click();
check("its last chat is a click away", await page.waitForURL((url) => url.pathname.endsWith((new URL(page.url()).pathname.split("/").at(-1)!)) && !url.pathname.includes("automations")).then(() => true));

signIn("ended-token");
check("it says when the sign-in ended", await until(async () => (await rows()).every((one) => one.trouble === "Connect Gmail again."), 90));
check("once, also to the person", await said((one) => one.text?.includes("Connect Gmail again."), 20) && (await outside("said")).said.filter((one) => one.text?.includes("Connect Gmail again.")).length === 1);
await page.goto(`${APP}/automations`);
await page.getByText("Connect Gmail again.").first().waitFor();
await shot(page, "4-ended");
signIn("mail-token");

// Better instructions for a bot, from a chat with it.
await who.api("catalog", "POST", { groupId: null, kind: "bot", slug: "keeper", title: "Keeper", description: "Keeps the light", body: "Keep the light.\nBe kind.", files: {}, needs: [], schedule: null, settings: { starters: ["Is it on?"] }, publish: true });
const keeper = async () => (await who.api(`catalog/${(await who.api("catalog")).body.items.find((one: { slug: string }) => one.slug === "keeper").id}`)).body;
await page.goto(`${APP}/skills#bots`);
await button("Chat: Keeper").click();
await page.getByRole("textbox").getByText("Keeper").waitFor();
await page.keyboard.type("ALWAYS say the hour"); await page.keyboard.press("Enter");
await page.getByText(/ECHO .*ALWAYS say the hour/s).first().waitFor();
const talk = async () => { await page.getByRole("button", { name: /^Thread actions for/ }).first().click({ force: true }); await page.getByText("Improve this bot").click(); };
await talk();
const changes = dialog.getByRole("list", { name: "Changes" });
await changes.waitFor();
check("what one had to say changes the instructions, and nothing else", (await dialog.getByRole("textbox", { name: "Instructions" }).inputValue()) === "You are precise. Keep the light.\nBe kind.\n\nAlways say the hour" && (await changes.locator("del").innerText()) === "Keep the light.");
await shot(page, "5-improve");
// Someone else is faster.
const { id: _, ...now } = await keeper();
await who.api("catalog", "POST", { groupId: null, kind: "bot", slug: "keeper", title: "Keeper", description: now.description, body: "Keep both lights.", files: {}, needs: [], schedule: null, settings: now.settings, publish: true });
await button("Publish", dialog).click();
check("it does not undo what someone changed meanwhile", await page.getByText("Someone changed it meanwhile").first().waitFor().then(() => true) && (await keeper()).body === "Keep both lights.");
await page.keyboard.press("Escape");
await dialog.waitFor({ state: "detached" });
await talk();
await button("Publish", dialog).click();
await dialog.waitFor({ state: "detached" });
const better = await keeper();
check("it is saved with the rest as it was", better.body === "You are precise. Keep both lights.\n\nAlways say the hour" && better.settings.starters.join() === "Is it on?" && better.description === "Keeps the light", better);
check("the switch is in the settings too", await page.goto(`${APP}/settings/general`).then(() => page.getByRole("switch", { name: "Notify me", exact: true }).isChecked()).catch(() => page.getByRole("switch", { name: "Notify me", exact: true }).waitFor().then(() => true)));
await shot(page, "6-notifications");

const asks = await said((one) => one.text?.includes(`Which pier ${run}?`), Math.max(1, 420 - (Date.now() - waitsSince) / 1000));
check("a chat that waits is told with its question, after some minutes", asks?.text.includes("- North") && asks.text.includes("Open the chat") && Date.now() - waitsSince >= 5 * 60_000, asks);
check("and once", (await until(async () => (await outside("said")).said.filter((one) => one.text?.includes(`Which pier ${run}?`)).length > 1, 65)) === false);

check("nothing went wrong in the page", wrong.length === 0, wrong);
await who.api("notices", "PUT", { on: false });
for (const one of await rows()) await who.api(`hooks/${one.id}`, "DELETE");
for (const id of ["still", "loud"]) await call(who, "scheduledTasks.delete", { id });
await who.api(`catalog/${better.id}`, "DELETE");
sql(`delete from connectors where id = ${connector}`);
t3.client.close();
await browser.close();
process.exit();
