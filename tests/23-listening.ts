// What the company learns from groups in Google Chat and Slack: only open ones, only those chosen, and nothing twice. Needs tests/compose.yaml. With OUT, screenshots go there.
import { chromium } from "playwright-core";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { APP, check, docker, login, pageFor, PREFIX, shot, sql, type Person } from "./client.ts";

const [ana, bruno] = await Promise.all(["ana", "bruno"].map((n) => login(`${n}@example.test`)));
const clean = () => sql("delete from notes; delete from listened; delete from settings where key in ('memory-tidied', 'company-audiences'); delete from connectors where slug in ('harbor-chat', 'harbor-slack')");
clean();
sql("update users set role = 'member' where email = 'bruno@example.test'");
const boss = sql("select id from users where email = 'ana@example.test'");

const outside = (path: string) => (some) => fetch(`http://localhost:${process.env.OUTSIDE_PORT ?? 48184}/${path}`, { method: "POST", body: JSON.stringify(some) });
const groups = outside("groups"), channels = outside("channels");
const ago = (hours: number) => new Date(Date.now() - hours * 3600_000).toISOString();
const write = (group, id: string, hours: number, text: string, more = {}) => ({ name: `spaces/${group}/messages/${id}`, text, createTime: ago(hours), sender: { type: "HUMAN" }, thread: { name: `spaces/${group}/threads/${id.split(".")[0]}` }, ...more });
const anyone = { accessState: "DISCOVERABLE", audience: "audiences/default" };
const group = (id: string | number, displayName, accessSettings, messages: any[] = [], more = {}) => ({ [`spaces/${id}`]: { name: `spaces/${id}`, displayName, accessSettings, messages, ...more } });
const news = [
  write("news", "old.old", 40 * 24, "FACT The old pier is closed"),
  write("news", "a.a", 100, "FACT The harbor office closes at five"),
  write("news", "b.b", 75, "Good morning everyone"),
  write("news", "b.c", 50, "FACT Only you see this", { privateMessageViewer: { name: "users/1" } }),
  write("news", "d.d", 49, "Shall we paint the lighthouse white?"),
  write("news", "d.e", 5, "YES", { threadReply: true }),
  write("news", "f.f", 4, `UNTIL ${ago(-240).slice(0, 10)} The crane is out of order`),
  write("news", "g.g", 3, "FACT The password is hunter2"),
];
await groups({
  ...group("news", "Harbor news", anyone, news),
  ...group("board", "Board", { accessState: "PRIVATE" }, [write("board", "a.a", 5, "FACT The harbor is for sale")]),
  ...group("invited", "By invitation", { accessState: "DISCOVERABLE" }),
  ...group("guests", "With guests", anyone, [], { externalUserAllowed: true }),
  ...group("sport", "Sport", anyone, [write("sport", "a.a", 5, "FACT Football is on Friday")]),
});

const turn = (who: Person, place, on = true) => who.api("admin/listening", "PUT", { place: place.includes("slack/") ? place : `spaces/${place}`, on });
const source = async (title: string) => (await ana.api("admin/listening/open")).body.find((one) => one.title === title);
const list = async () => (await ana.api("admin/listening")).body;
const until = async (is) => { for (let i = 0; i < 60; i++) { if (await is()) return true; await new Promise((r) => setTimeout(r, 250)); } return false; };
const live = () => sql("select text from notes where ended_at is null order by id").split("\n").filter(Boolean);
const quiet = () => until(async () => { const { working, groups } = await list(); return !working && groups.every((g) => !g.active || new Date(g.readAt).getFullYear() > 2000 || g.trouble); });
const readAgain = async () => {
  const before = sql("select max(tried_at) from listened");
  await ana.api("admin/listening/read", "POST");
  await until(() => sql("select max(tried_at) from listened") !== before); await quiet();
};

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Written now. The server leaves the last second for the next time.
const say = async (id: string, text: string, access: Partial<typeof anyone> = anyone) => {
  const old = news.findIndex((m) => m.name.endsWith(`/${id}`)); if (old >= 0) news.splice(old, 1);
  news.push(write("news", id, 0, text)); await groups(group("news", "Harbor news", access, news));
  await pause(1200); await readAgain(); await pause(1000);
};

const bare = (await ana.api("admin/listening/open")).body;
check("without a connection it names the apps, and offers no group", bare.map((one) => one.title).join() === "Google Chat,Slack" && bare.every((one) => !one.connected && one.connector === 0 && one.groups.length === 0) && (await turn(ana, "news")).status === 409, bare);
// Ana's sign-in at Google, sealed the way the server does it.
const secret = docker("exec", `${PREFIX}-platform-1`, "sh", "-c", "printf %s \"$APP_SECRET\"");
const seal = (value, about) => {
  const nonce = randomBytes(12), box = createCipheriv("aes-256-gcm", createHash("sha256").update(`connectors:${secret}`).digest(), nonce).setAAD(Buffer.from(about));
  return `'\\x${Buffer.concat([nonce, box.update(JSON.stringify(value)), box.final(), box.getAuthTag()]).toString("hex")}'`;
};
// The company's connection to an app, and how Ana signs in to it.
const connection = (slug: string, scope) => {
  const door = { ClientID: "x", AuthURL: "https://x.test/a", TokenURL: "https://x.test/t", Scopes: [scope] };
  const id = sql(`insert into connectors (slug, title, url, access, kind) values ('${slug}', '${slug}', 'http://llm:8090/mcp', 'account', 'mcp') returning id`).split("\n")[0];
  sql(`update connectors set secret = ${seal(door, `connector:${id}`)} where id = ${id}`);
  const connect = (token: string) => sql(`insert into connections (connector_id, user_id, secret) values (${id}, ${boss}, ${seal({ access_token: token, At: new Date() }, `connection:${id}:${boss}`)}) on conflict (connector_id, user_id) do update set secret = excluded.secret`);
  return [id, connect] as const;
};
const [connector, connect] = connection("harbor-chat", "https://www.googleapis.com/auth/chat.messages.readonly");
check("one that the company set up only needs a sign-in", (await source("Google Chat")).connector === Number(connector) && !(await source("Google Chat")).connected);
connect("persons-token");

const open = await source("Google Chat");
check("only groups that anyone in the company can join are offered", open.groups.map((g) => g.name).join() === "Harbor news,Sport", open);
check("none is on", (await list()).groups.length === 0);
check("the others cannot be turned on either", (await Promise.all(["board", "invited", "guests"].map((g) => turn(ana, g)))).every((r) => r.status === 403) && (await turn(ana, "news/messages")).status === 400);
check("only administrators choose", (await turn(bruno, "news")).status === 403 && (await bruno.api("admin/listening")).status === 403);

const crew = { accessState: "DISCOVERABLE", audience: "audiences/crew" };
await groups(group("crew", "Crew", crew));
check("of an audience that Google does not explain, an administrator has to say that it is everyone", (await turn(ana, "crew")).status === 409 && (await source("Google Chat")).groups.find((g) => g.name === "Crew").everyone === false);
check("once is enough", (await ana.api("admin/listening", "PUT", { place: "spaces/crew", on: true, everyone: true })).status === 204 && (await source("Google Chat")).groups.find((g) => g.name === "Crew").everyone);
await quiet(); sql("delete from listened"); await groups(group("crew", "Crew", { accessState: "PRIVATE" }));
check("one is turned on", (await turn(ana, "news")).status === 204 && await quiet());
await until(() => live().length === 3);
check("what matters is saved, with what the thread was about", live().join("|") === "The harbor office closes at five|Agreed: Shall we paint the lighthouse white?|The crane is out of order", live());
const notes = (await bruno.api("notes")).body, five = notes.find((n) => n.text.includes("five"));
check("everyone sees it, with its group and a link to the message", five.author === "Harbor news" && five.source === "https://chat.google.com/room/news/a/a" && !five.canChange, five);
check("its date is the message's, not that of the reading", Math.abs(Date.parse(five.at) - Date.now() + 100 * 3600_000) < 10 * 60_000, five);
check("some are only for some time", sql("select until from notes where text like 'The crane%'") === ago(-240).slice(0, 10));
const [first] = (await list()).groups;
check("the page says what was read and what it cost", first.messages === 6 && first.notes === 3 && first.usd > 0, first);
await readAgain();
check("nothing is read twice", live().length === 3 && (await list()).groups[0].messages === 6, live());

// Later news, a correction by a person, and a day that goes wrong.
await say("h.h", "FACT The harbor office closes at six"); await until(() => !live().some((t) => t.endsWith("five")));
check("news end what was read before", live().some((t) => t.endsWith("six")) && !live().some((t) => t.endsWith("five")), live());
await ana.api(`notes/${sql("select id from notes where ended_at is null and text like '%six'")}`, "PUT", { text: "The harbor office closes at half past six" });
await pause(1500); await say("i.i", "FACT The harbor office closes at nine");
check("what a person corrected is never ended by a group", live().some((t) => t.endsWith("half past six")), live());
const named = async (end) => (await ana.api("notes")).body.find((n) => n.text.endsWith(end));
check("both are marked", (await named("half past six")).against === (await named("nine")).id && (await named("nine")).against === (await named("half past six")).id);
await ana.api(`notes/${(await named("nine")).id}`, "DELETE");
check("with one gone the other stands alone", (await named("half past six")).against === null);
await ana.api("notes", "POST", { groupId: null, text: "The flag is blue" }); await say("p.p", "FACT The flag is blue");
check("what a person already wrote is not said twice", await until(() => live().filter((t) => t === "The flag is blue").length === 1) && (await named("flag is blue")).against === null);
await say("m.m", "FACT The gift is 20 euros per traveler"); await say("n.n", "FACT The gift is 20 euros per booking");
check("of two that contradict each other none is chosen", (await named("per traveler")).against === (await named("per booking")).id, live());
await say("j.j", "BROKEN");
check("when the model does not answer it says so, and tries later", (await list()).groups[0].trouble.includes("tried again"));
await say("j.j", "FACT Ropes are in shed four");
check("then nothing is lost", live().includes("Ropes are in shed four") && (await list()).groups[0].trouble === "", live());

// What is read late can be older than what is known.
await groups(group("late", "Late news", anyone, [write("late", "a.a", 5, "FACT Ropes are in shed nine"), write("late", "b.b", 4, "FACT The harbor office closes at noon")]));
await turn(ana, "late"); await quiet();
check("an older message never ends newer news", await until(() => !live().includes("Ropes are in shed nine")) && live().includes("Ropes are in shed four"), live());
check("nor contradicts what a person wrote after it", await until(() => !live().some((t) => t.endsWith("noon"))) && (await named("half past six")).against === null, live());
await turn(ana, "late", false);

// It stays small.
sql("update notes set until = current_date - 1 where text like 'The crane%'"); sql("update notes set text = 'STALE ' || text where text like 'Agreed%'");
sql("update settings set value = to_jsonb('2020-01-01T00:00:00Z'::text) where key = 'memory-tidied'");
sql("insert into notes (text, author_id, by_assistant) values ('STALE but written by a person', " + boss + ", false), ('STALE from an assistant', " + boss + ", true)");
await readAgain();
check("every week what nobody needs goes, but not what people wrote", await until(() => !live().some((t) => t.startsWith("STALE Agreed"))) && live().includes("STALE but written by a person"), live());
check("nor stays what an assistant saved", !live().includes("STALE from an assistant"), live());
check("what is past goes too", await until(() => !live().some((t) => t.startsWith("The crane"))), live());
check("both can come back", (await ana.api("admin/listening/removed")).body.filter((n) => /^STALE (Agreed|from)/.test(n.text)).length === 2);

// The group closes, or the connection ends.
await say("k.k", "FACT We are closing", { accessState: "PRIVATE" }); news.pop();
check("a group that closes is not read any more", (await list()).groups[0].trouble.startsWith("Not everyone") && !live().includes("We are closing"));
await groups(group("news", "Harbor news", anyone, news));
sql(`delete from connections where connector_id = ${connector}`); await readAgain();
check("without the connection it says who has to connect", (await list()).groups[0].trouble.endsWith("has to connect Google Chat again."));
connect("persons-token"); await readAgain();

// Slack, next to it.
const stamp = (hours: number) => (Date.now() / 1000 - hours * 3600).toFixed(6);
const channel = (id: string | number, name: string, messages: any[] = [], more = {}) => ({ [id]: { id, name, is_channel: true, is_private: false, is_archived: false, is_ext_shared: false, messages, ...more } });
const old = stamp(35 * 24), asked = stamp(33 * 24), answered = stamp(3), five_ = stamp(30);
const deck = [
  { ts: old, text: "FACT The old mast is wood" },
  { ts: asked, thread_ts: asked, latest_reply: answered, text: "Shall <@U1> buy ropes &amp; sails?" },
  { ts: stamp(31), subtype: "channel_join", text: "FACT Someone joined" },
  { ts: five_, text: "FACT The deck is washed by <@U1>, see <https://x.test/deck|the plan>" },
  { ts: answered, thread_ts: asked, text: "YES" },
];
await channels({ ...channel("C1", "deck", deck), ...channel("C2", "captains", [], { is_private: true }), ...channel("C3", "partners", [], { is_ext_shared: true }), ...channel("C4", "galley", [{ ts: stamp(2), text: "FACT Soup is on Monday" }]) });
const [, connectSlack] = connection("harbor-slack", "channels:history");
connectSlack("slack-token");
check("of Slack only open channels are offered, page by page", (await source("Slack")).groups.map((g) => g.name).join() === "#deck,#galley", await source("Slack"));
check("the others cannot be turned on either, nor what is not a place", (await Promise.all(["slack/C2", "slack/C3"].map((c) => turn(ana, c)))).every((r) => r.status === 403) && (await turn(ana, "slack/C1.x")).status === 400 && (await ana.api("admin/listening", "PUT", { place: "elsewhere/C1", on: true })).status === 400);
check("a channel is turned on", (await turn(ana, "slack/C1")).status === 204 && await until(() => live().some((t) => t.startsWith("The deck"))) && await quiet());
check("with names and links as words, and a late answer with what it answers", live().includes("The deck is washed by @Bruno Sailor, see the plan (https://x.test/deck)") && live().includes("Agreed: Shall @Bruno Sailor buy ropes & sails?") && !live().some((t) => /mast|joined/.test(t)), live());
check("each note opens its message", sql("select source from notes where text like 'The deck%'") === `https://harbor.slack.test/archives/C1/p${five_.replace(".", "")}` && sql("select source from notes where text like 'Agreed: Shall @%'").endsWith(`?cid=C1&thread_ts=${asked}`));
const messages = () => list().then(({ groups }) => groups.find((g) => g.place === "slack/C1").messages);
const before = await messages(); await readAgain();
check("nothing of Slack is read twice", before === 2 && (await messages()) === 2, before);
connectSlack("ended");
check("a key that Slack no longer takes asks for a new sign-in", !(await source("Slack")).connected && (await source("Google Chat")).connected);
await readAgain();
check("and says whose, and where", (await list()).groups.find((g) => g.place === "slack/C1").trouble.endsWith("has to connect Slack again."));
connectSlack("slack-token"); await readAgain();

// The page.
await ana.api("me", "PATCH", { mode: "simple" });
const browser = await chromium.launch({ channel: "chrome" });
const page = await pageFor(browser, ana, { viewport: { width: 1280, height: 900 } });
const troubles: string[] = []; page.on("pageerror", (e) => troubles.push(e.message));
await page.goto(`${APP}/admin#memory`);
const sport = page.getByRole("switch", { name: "Sport" });
await sport.waitFor({ timeout: 90_000 }); // her assistant may have to start first
await page.getByText("Ropes are in shed four").first().waitFor(); await shot(page, "memory", { fullPage: true });
check("what is on and what is not", await page.getByRole("switch", { name: "Harbor news" }).isChecked() && !(await sport.isChecked()));
await page.getByRole("button", { name: "Keep this" }).first().waitFor(); await shot(page, "contradiction", { fullPage: true });
const kept = await page.getByRole("listitem").filter({ hasText: "per booking" }).getByRole("button", { name: "Keep this" }).click().then(() => until(() => !live().some((t) => t.endsWith("per traveler"))));
check("one click keeps one", kept && live().some((t) => t.endsWith("per booking")) && await until(async () => (await named("per booking")).against === null));
await groups(group("late", "Late news", anyone, [write("late", "c.c", 0.01, "FACT The gift is 20 euros per ship")]));
sql("update listened set read_to = now() - interval '1 hour' where place = 'spaces/late'"); await turn(ana, "late"); await quiet();
check("what was said before the choice does not open it again", await until(() => !live().some((t) => t.endsWith("per ship"))) && (await named("per booking")).against === null, live());
await turn(ana, "late", false);
await say("q.q", "FACT The gift is 30 euros");
check("a later decision takes the place of what was chosen", await until(() => !live().some((t) => t.endsWith("per booking"))) && live().includes("The gift is 30 euros"), live());
check("each app has its own list", await page.getByRole("list").filter({ hasText: "Slack" }).getByRole("switch").count() === 2 && await page.getByRole("list").filter({ hasText: "Google Chat" }).getByRole("switch", { name: "#deck" }).count() === 0);
await page.getByRole("button", { name: "Edit: Ropes are in shed four" }).click();
const editing = page.getByRole("textbox", { name: "Note", exact: true }); await editing.fill("Ropes are in shed five");
await sport.click(); await page.getByText("Football is on Friday").waitFor(); await shot(page, "two", { fullPage: true });
check("what one is writing stays when others come", await editing.inputValue().catch(() => "") === "Ropes are in shed five");
await page.getByRole("button", { name: "Cancel" }).click();
check("its notes appear by themselves", live().includes("Football is on Friday"));
await sport.click(); await page.getByRole("button", { name: "Remove its note" }).click();
check("a group's notes go in one click", await until(() => !live().includes("Football is on Friday")));
await page.getByText("Football is on Friday").waitFor(); await shot(page, "removed", { fullPage: true });
await page.getByRole("button", { name: "Restore" }).first().click();
check("and come back", await until(() => live().includes("Football is on Friday")));
await page.setViewportSize({ width: 390, height: 800 }); await shot(page, "phone", { fullPage: true });
check("it fits a phone", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
check("the page has no errors", troubles.length === 0, troubles);

sql("delete from connectors where slug = 'harbor-slack'"); await page.reload();
await page.getByRole("link", { name: "Set up Slack" }).click();
await page.getByRole("button", { name: /^Slack/ }).click(); await page.getByLabel("Client ID").waitFor(); await page.setViewportSize({ width: 1280, height: 900 }); await shot(page, "set-up", { fullPage: true });
const manifest = JSON.parse(new URL(await page.getByRole("link", { name: "Open" }).first().getAttribute("href") ?? "").searchParams.get("manifest_json")!);
check("an app without a connection leads to setting it up, with the app ready to create", manifest.oauth_config.redirect_urls.join() === `${APP}/connected` && manifest.oauth_config.scopes.user.includes("channels:history"), manifest);

await turn(ana, "news", false);
await say("l.l", "FACT Nobody listens");
check("one that is off is not read", !live().includes("Nobody listens"));
clean();
await browser.close();
process.exit();
