// Assistants that answer in Google Chat and ClickUp, both simulated. Needs tests/compose.yaml, after 5-company.ts.
import { createHmac } from "node:crypto";
import { APP, check, docker, login, outside, PREFIX, said, sql, t3For, threads, wait, type Person } from "./client.ts";

const [ana, bruno] = await Promise.all(["ana", "bruno"].map((n) => login(`${n}@example.test`)));
await login("carla@example.test");
for (const c of (await ana.api("admin/channels")).body) await ana.api(`admin/channels/${c.id}`, "DELETE");
for (const s of (await ana.api("me")).body.spaces) if (s.name === "Front desk") await ana.api(`spaces/${s.id}`, "DELETE");
const space = (await ana.api("spaces", "POST", { name: "Front desk" })).body.id;
await ana.api(`spaces/${space}/members`, "PUT", { email: "bruno@example.test", role: "editor" });

// Connecting.
const key = JSON.stringify(await outside("account"));
const add = (who: Person, body) => who.api("admin/channels", "POST", { title: "Desk", spaceId: space, membersOnly: false, ...body });
check("only administrators connect a chat app", (await add(bruno, { kind: "google", key })).status === 403);
check("a wrong key is refused", (await add(ana, { kind: "google", key: "{}" })).status === 400 && (await add(ana, { kind: "clickup", key: "no" })).status === 502);
check("ClickUp asks which workspace", /Harbor, Other/.test((await add(ana, { kind: "clickup", key: "pk_test" })).body.error));
check("both connect", (await add(ana, { kind: "google", key })).status === 204 && (await add(ana, { kind: "clickup", key: "pk_test", workspace: "harbor", membersOnly: true, title: "Tasks" })).status === 204);
const list = (await ana.api("admin/channels")).body;
const google = list.find((c) => c.kind === "google"), clickup = list.find((c) => c.kind === "clickup");
check("their keys are not shown nor stored in the clear", !JSON.stringify(list).includes("PRIVATE KEY") && !sql("select encode(secret, 'escape') from channels").includes("PRIVATE"), list);
check("ClickUp was told where to call", (await outside("said")).webhooks[0]?.[1].endpoint === clickup.address, (await outside("said")).webhooks);

// Google Chat.
const at = (c) => `${APP}${new URL(c.address).pathname}`;
let n = Date.now();
const token = async (claims = {}) => (await outside("sign", { aud: google.address, email: "chat@system.gserviceaccount.com", ...claims })).token;
const event = (email: string, text: string, { dm, thread = "spaces/room/threads/a", name = `spaces/x/messages/${n++}` }: { dm?: boolean; thread?: string; name?: string } = {}) => {
  const inside = dm ? { name: `spaces/dm-${email}`, type: "DM", singleUserBotDm: true, spaceType: "DIRECT_MESSAGE" } : { name: "spaces/room", spaceType: "SPACE", spaceThreadingState: "THREADED_MESSAGES" };
  return { commonEventObject: {}, chat: { user: { name: "users/1", email, type: "HUMAN" }, messagePayload: { space: inside, message: { name, text: `@Desk ${text}`, argumentText: ` ${text}`, thread: { name: dm ? `spaces/dm/threads/${n}` : thread } } } } };
};
const post = async (body, bearer?: string) => (await fetch(at(google), { method: "POST", headers: { authorization: `Bearer ${bearer ?? await token()}`, "content-type": "application/json" }, body: JSON.stringify(body) })).status;

check("a request without Google's signature is refused", await post(event("bruno@example.test", "x"), "x") === 401);
check("nor one meant for another address", await post(event("bruno@example.test", "x"), await token({ aud: "https://elsewhere.test" })) === 401);
check("nor one from another account", await post(event("bruno@example.test", "x"), await token({ email: "someone@example.test" })) === 401);
check("an address that does not exist says nothing", (await fetch(`${APP}/channels/nope`, { method: "POST" })).status === 404);

const first = event("bruno@example.test", "when is the **first** tide <users/all>");
check("a message is taken at once", await post(first) === 200 && await post(first) === 200);
const answer = await said((s) => s.service === "google" && s.text.includes("first* tide"));
check("and answered in its thread", answer?.place === "spaces/room" && answer.thread === "spaces/room/threads/a", answer);
check("with nothing that calls everyone", answer && !answer.text.includes("<users/"), answer);
await wait(() => sql("select count(*) from channel_messages where state = 'waiting'") === "0");
check("a message delivered twice is answered once", (await outside("said")).said.filter((s) => s.text?.includes("first* tide")).length === 1);
const chats = async (who: Person, inSpace?) => { const t = t3For(who.cookie, inSpace); await t.online; const all = await threads(t.client); t.client.close(); return all; };
const count = (await chats(bruno, space)).length;
check("the chat is in the team space", count === 1, await chats(bruno, space));
await post(event("ana@example.test", "and the second tide"));
await said((s) => s.text?.includes("second tide"));
check("the thread goes on in the same chat", (await chats(bruno, space)).length === count);
await post(event("bruno@example.test", "another matter", { thread: "spaces/room/threads/b" }));
await said((s) => s.text?.includes("another matter"));
check("another thread is another chat", (await chats(bruno, space)).length === count + 1);

const own = (await chats(bruno)).length;
await post(event("bruno@example.test", "a private matter", { dm: true }));
const alone = await said((s) => s.text?.includes("a private matter"));
check("a direct message is answered", alone?.place === "spaces/dm-bruno@example.test", alone);
check("by the person's own assistant, where nobody else sees it", (await chats(bruno)).length === own + 1 && (await chats(bruno, space)).length === count + 1);
await post(event("bruno@example.test", "New chat", { dm: true }));
await said((s) => s.text?.includes("starts a new chat"));
await post(event("bruno@example.test", "something else", { dm: true }));
await said((s) => s.text?.includes("something else"));
check("a person can start again", (await chats(bruno)).length === own + 2);

await post(event("nadia@example.test", "hello?"));
check("someone who never signed in is told how", (await said((s) => s.text?.includes("Sign in once at")))?.place === "spaces/room");
await post(event("eve@elsewhere.test", "let me in"));
check("someone from outside gets no answer", await wait(() => sql("select count(*) from channel_messages where note = 'someone from outside the company'") === "1") && !(await outside("said")).said.some((s) => s.text?.includes("let me in")));
check("what was written is not kept", sql("select count(*) from channel_messages where payload <> '{}'") === "0");

// The older form of Google's events, and a message left waiting by a restart.
docker("stop", `${PREFIX}-llm-1`);
const old = event("bruno@example.test", "x"), m = old.chat.messagePayload;
docker("start", `${PREFIX}-llm-1`);
await wait(() => outside("said").then(() => true, () => false));
const channels = (await ana.api("admin/channels")).body; // the simulated services forgot everything, also their keys
for (const c of channels) await ana.api(`admin/channels/${c.id}`, "DELETE");
check("they disconnect", (await ana.api("admin/channels")).body.length === 0);
docker("restart", `${PREFIX}-platform-1`);
await wait(() => fetch(`${APP}/healthz`).then((r) => r.ok, () => false));
await add(ana, { kind: "google", key: JSON.stringify(await outside("account")) });
Object.assign(google, (await ana.api("admin/channels")).body[0]);
await post({ type: "MESSAGE", user: old.chat.user, space: m.space, message: { ...m.message, name: "spaces/x/messages/old", argumentText: "the older form" } });
check("the older form of event works too", Boolean(await said((s) => s.text?.includes("the older form"))));
await post(event("bruno@example.test", "CALL bash {\"command\":\"sleep 12; echo slow-tide\",\"description\":\"x\"}"));
await new Promise((r) => setTimeout(r, 3000));
docker("restart", "-t", "1", `${PREFIX}-platform-1`);
await wait(() => fetch(`${APP}/healthz`).then((r) => r.ok, () => false));
const late = await said((s) => s.text?.includes("slow-tide"));
check("a restart loses no message, and answers it once", Boolean(late) && (await outside("said")).said.filter((s) => s.text?.includes("slow-tide")).length === 1, late);

// ClickUp.
await add(ana, { kind: "clickup", key: "pk_test", workspace: "Harbor", membersOnly: true, title: "Tasks" });
Object.assign(clickup, (await ana.api("admin/channels")).body.find((c) => c.kind === "clickup"));
const comment = (email: string, text: string, more = {}) => ({ event: "taskCommentPosted", task_id: "t1", webhook_id: "w1", history_items: [{ id: String(n++), field: "comment", user: { id: 55, username: "x", email }, comment: { id: "9", parent: "t1", comment: [{ type: "tag", text: "@Helper", user: { id: 7001 } }, { text: ` ${text}` }], ...more } }] });
const tell = async (body, secret = "whsec") => { const raw = JSON.stringify(body); return (await fetch(at(clickup), { method: "POST", headers: { "x-signature": createHmac("sha256", secret).update(raw).digest("hex") }, body: raw })).status; };
check("ClickUp's signature is checked", await tell(comment("bruno@example.test", "x"), "other") === 401);
await tell(comment("bruno@example.test", "what color?"));
const color = await said((s) => s.service === "clickup");
check("a mention in a task is answered there, to the person", color?.place === "t1" && !color.thread && color.comment[0].user?.id === 55, color);
const written = async (id: string | number) => (await fetch(`${APP}/api/orchestration/threads/${id}/transcript?space=${space}`, { headers: { cookie: bruno.cookie, "x-t3-orchestration-protocol": "2" } })).text();
const text = await written(sql("select thread_id from channel_chats where conversation = 'task:t1'"));
check("the assistant knows the task and its comments", text.includes("Paint the lighthouse") && text.includes("The ladder is broken"), text.slice(0, 500));
await tell(comment("bruno@example.test", "in the thread", { parent: "88" }));
check("a mention inside a thread is answered inside it", Boolean(await said((s) => s.service === "clickup" && s.thread && s.place === "88")));
const assign = (email: string, to: number, field = "assignee_add") => ({ event: "taskAssigneeUpdated", task_id: "t2", webhook_id: "w1", history_items: [{ id: String(n++), field, user: { id: 55, username: "x", email }, after: { id: to, username: "y" } }] });
const heard = sql("select count(*) from channel_messages");
await tell(assign("bruno@example.test", 55)); await tell(assign("bruno@example.test", 7001, "assignee_rem"));
check("a task given to someone else, or taken away, is left alone", sql("select count(*) from channel_messages") === heard);
await tell(assign("bruno@example.test", 7001));
check("a task assigned to it is done, and answered there", (await said((s) => s.service === "clickup" && s.place === "t2"))?.comment[0].user?.id === 55);
const given = sql("select thread_id from channel_chats where conversation = 'task:t2'");
check("in a chat with the task's name", (await chats(bruno, space)).some((t) => t.id === given && t.title === "Sweep the pier") && (await written(given)).includes("now assigned to you"));
const quiet = comment("bruno@example.test", "no mention"); quiet.history_items[0].comment.comment.shift();
const itself = comment("bruno@example.test", "itself"); itself.history_items[0].user.id = 7001;
const before = sql("select count(*) from channel_messages"); await tell(quiet); await tell(itself);
check("other comments, and its own, are left alone", sql("select count(*) from channel_messages") === before);
await tell(comment("carla@example.test", "me too"));
check("only members may ask, if it was set so", Boolean(await said((s) => s.comment?.some((p) => p.text?.includes("Only members of Front desk")))));

// Leaving.
await ana.api(`spaces/${space}`, "DELETE");
check("deleting the team space disconnects them", (await ana.api("admin/channels")).body.length === 0 && (await outside("said")).webhooks.length === 0);
check("everything is in the activity log", /connect Google Chat/.test(JSON.stringify((await ana.api("admin/audit")).body)));
process.exit();
