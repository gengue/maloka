// What the company learns from groups in Google Chat: only open ones, only those chosen, and nothing twice. Needs tests/compose.yaml. With OUT, screenshots go there.
import { chromium } from "playwright-core";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { APP, check, docker, login, PREFIX, realFetch, sql } from "./client.mjs";

const out = process.env.OUT; if (out) mkdirSync(out, { recursive: true });
const [ana, bruno] = await Promise.all(["ana", "bruno"].map((n) => login(`${n}@example.test`)));
const clean = () => sql("delete from notes; delete from listened; delete from settings where key in ('memory-tidied', 'company-audiences'); delete from connectors where slug = 'harbor-chat'");
clean();
sql("update users set role = 'member' where email = 'bruno@example.test'");
const boss = sql("select id from users where email = 'ana@example.test'");

const groups = (some) => realFetch(`http://localhost:${process.env.OUTSIDE_PORT ?? 48184}/groups`, { method: "POST", body: JSON.stringify(some) });
const ago = (hours) => new Date(Date.now() - hours * 3600_000).toISOString();
const write = (group, id, hours, text, more = {}) => ({ name: `spaces/${group}/messages/${id}`, text, createTime: ago(hours), sender: { type: "HUMAN" }, thread: { name: `spaces/${group}/threads/${id.split(".")[0]}` }, ...more });
const anyone = { accessState: "DISCOVERABLE", audience: "audiences/default" };
const group = (id, displayName, accessSettings, messages = [], more = {}) => ({ [`spaces/${id}`]: { name: `spaces/${id}`, displayName, accessSettings, messages, ...more } });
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

const turn = (who, place, on = true) => who.api("admin/listening", "PUT", { place: `spaces/${place}`, on });
const list = async () => (await ana.api("admin/listening")).body;
const until = async (is) => { for (let i = 0; i < 60; i++) { if (await is()) return true; await new Promise((r) => setTimeout(r, 250)); } return false; };
const live = () => sql("select text from notes where ended_at is null order by id").split("\n").filter(Boolean);
const quiet = () => until(async () => { const { working, groups } = await list(); return !working && groups.every((g) => !g.active || new Date(g.readAt).getFullYear() > 2000 || g.trouble); });
const readAgain = async () => {
  const before = sql("select max(tried_at) from listened");
  await ana.api("admin/listening/read", "POST");
  await until(() => sql("select max(tried_at) from listened") !== before); await quiet();
};

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
// Written now. The server leaves the last second for the next time.
const say = async (id, text, access = anyone) => {
  const old = news.findIndex((m) => m.name.endsWith(`/${id}`)); if (old >= 0) news.splice(old, 1);
  news.push(write("news", id, 0, text)); await groups(group("news", "Harbor news", access, news));
  await pause(1200); await readAgain(); await pause(1000);
};

check("without a connection it offers none", JSON.stringify((await ana.api("admin/listening/open")).body) === '{"connected":false,"groups":[]}' && (await turn(ana, "news")).status === 409);
// Ana's sign-in at Google, sealed the way the server does it.
const secret = docker("exec", `${PREFIX}-platform-1`, "sh", "-c", "printf %s \"$APP_SECRET\"");
const seal = (value, about) => {
  const nonce = randomBytes(12), box = createCipheriv("aes-256-gcm", createHash("sha256").update(`connectors:${secret}`).digest(), nonce).setAAD(Buffer.from(about));
  return `'\\x${Buffer.concat([nonce, box.update(JSON.stringify(value)), box.final(), box.getAuthTag()]).toString("hex")}'`;
};
const door = { ClientID: "x", AuthURL: "https://x.test/a", TokenURL: "https://x.test/t", Scopes: ["https://www.googleapis.com/auth/chat.messages.readonly"] };
const connector = sql("insert into connectors (slug, title, url, access, kind) values ('harbor-chat', 'Harbor chat', 'http://llm:8090/mcp', 'account', 'mcp') returning id").split("\n")[0];
sql(`update connectors set secret = ${seal(door, `connector:${connector}`)} where id = ${connector}`);
const connect = (token) => sql(`insert into connections (connector_id, user_id, secret) values (${connector}, ${boss}, ${seal({ access_token: token, At: new Date() }, `connection:${connector}:${boss}`)}) on conflict (connector_id, user_id) do update set secret = excluded.secret`);
connect("persons-token");

const open = (await ana.api("admin/listening/open")).body;
check("only groups that anyone in the company can join are offered", open.groups.map((g) => g.name).join() === "Harbor news,Sport", open);
check("none is on", (await list()).groups.length === 0);
check("the others cannot be turned on either", (await Promise.all(["board", "invited", "guests"].map((g) => turn(ana, g)))).every((r) => r.status === 403) && (await turn(ana, "news/messages")).status === 400);
check("only administrators choose", (await turn(bruno, "news")).status === 403 && (await bruno.api("admin/listening")).status === 403);

const crew = { accessState: "DISCOVERABLE", audience: "audiences/crew" };
await groups(group("crew", "Crew", crew));
check("of an audience that Google does not explain, an administrator has to say that it is everyone", (await turn(ana, "crew")).status === 409 && (await ana.api("admin/listening/open")).body.groups.find((g) => g.name === "Crew").everyone === false);
check("once is enough", (await ana.api("admin/listening", "PUT", { place: "spaces/crew", on: true, everyone: true })).status === 204 && (await ana.api("admin/listening/open")).body.groups.find((g) => g.name === "Crew").everyone);
await quiet(); sql("delete from listened"); await groups(group("crew", "Crew", { accessState: "PRIVATE" }));
check("one is turned on", (await turn(ana, "news")).status === 204 && await quiet());
await until(() => live().length === 3);
check("what matters is saved, with what the thread was about", live().join("|") === "The harbor office closes at five|Agreed: Shall we paint the lighthouse white?|The crane is out of order", live());
const notes = (await bruno.api("notes")).body, five = notes.find((n) => n.text.includes("five"));
check("everyone sees it, with its group and a link to the message", five.author === "Harbor news" && five.source === "https://chat.google.com/room/news/a/a" && !five.canChange, five);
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

// It stays small.
sql("update notes set until = current_date - 1 where text like 'The crane%'"); sql("update notes set text = 'STALE ' || text where text like 'Agreed%'");
sql("update settings set value = to_jsonb('2020-01-01T00:00:00Z'::text) where key = 'memory-tidied'");
sql("insert into notes (text, author_id) values ('STALE but written by a person', " + boss + ")");
await readAgain();
check("every week what nobody needs goes, but not what people wrote", await until(() => !live().some((t) => t.startsWith("STALE Agreed"))) && live().includes("STALE but written by a person"), live());
check("what is past goes too", await until(() => !live().some((t) => t.startsWith("The crane"))), live());
check("both can come back", (await ana.api("admin/listening/removed")).body.some((n) => n.text.startsWith("STALE Agreed")));

// The group closes, or the connection ends.
await say("k.k", "FACT We are closing", { accessState: "PRIVATE" }); news.pop();
check("a group that closes is not read any more", (await list()).groups[0].trouble.startsWith("Not everyone") && !live().includes("We are closing"));
await groups(group("news", "Harbor news", anyone, news));
sql(`delete from connections where connector_id = ${connector}`); await readAgain();
check("without the connection it says who has to connect", (await list()).groups[0].trouble.endsWith("has to connect Google Chat again."));
connect("persons-token"); await readAgain();

// The page.
await ana.api("me", "PATCH", { mode: "simple" });
const browser = await chromium.launch({ channel: "chrome" });
const context = await browser.newContext({ locale: "en-US", viewport: { width: 1280, height: 900 } });
await context.addCookies([{ name: "ws_session", value: ana.cookie.split("=")[1], domain: "localhost", path: "/", httpOnly: true }]);
const page = await context.newPage(); page.setDefaultTimeout(20_000);
const shot = async (name) => { if (out) { await page.waitForTimeout(400); await page.screenshot({ path: `${out}/${name}.png`, fullPage: true }); } };
const troubles = []; page.on("pageerror", (e) => troubles.push(e.message));
await page.goto(`${APP}/admin#memory`);
const sport = page.getByRole("switch", { name: "Sport" });
await sport.waitFor({ timeout: 90_000 }); // her assistant may have to start first
await page.getByText("Ropes are in shed four").first().waitFor(); await shot("memory");
check("what is on and what is not", await page.getByRole("switch", { name: "Harbor news" }).isChecked() && !(await sport.isChecked()));
await page.getByRole("button", { name: "Keep this" }).first().waitFor(); await shot("contradiction");
const kept = await page.getByRole("listitem").filter({ hasText: "per booking" }).getByRole("button", { name: "Keep this" }).click().then(() => until(() => !live().some((t) => t.endsWith("per traveler"))));
check("one click keeps one", kept && live().some((t) => t.endsWith("per booking")) && await until(async () => (await named("per booking")).against === null));
await sport.click(); await page.getByText("Football is on Friday").waitFor(); await shot("two");
check("its notes appear by themselves", live().includes("Football is on Friday"));
await sport.click(); await page.getByRole("button", { name: "Remove its note" }).click();
check("a group's notes go in one click", await until(() => !live().includes("Football is on Friday")));
await page.getByText("Football is on Friday").waitFor(); await shot("removed");
await page.getByRole("button", { name: "Restore" }).first().click();
check("and come back", await until(() => live().includes("Football is on Friday")));
await page.setViewportSize({ width: 390, height: 800 }); await shot("phone");
check("it fits a phone", await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
check("the page has no errors", troubles.length === 0, troubles);

await turn(ana, "news", false);
await say("l.l", "FACT Nobody listens");
check("one that is off is not read", !live().includes("Nobody listens"));
clean();
await browser.close();
process.exit();
