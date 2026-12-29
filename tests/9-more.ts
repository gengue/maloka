// Messages when an automation finishes, keys for programs, APIs, people's own integrations and feedback.
// Needs tests/compose.yaml, after 5-company.ts.
import { APP, check, docker, environment, login, realFetch, socket, sql, t3For } from "./client.ts";

const OUTSIDE = `http://localhost:${process.env.OUTSIDE_PORT ?? 48184}`;
const outside = async (path: string, body?) => (await realFetch(`${OUTSIDE}/${path}`, body && { method: "POST", body: JSON.stringify(body) })).json();
const wait = async (find, seconds = 60) => { for (let i = 0; i < seconds * 2; i++) { const found = await find(); if (found) return found; await new Promise((r) => setTimeout(r, 500)); } };
const said = (test, seconds?: number) => wait(async () => (await outside("said")).said.find(test), seconds);
const [ana, bruno] = await Promise.all(["ana", "bruno"].map((n) => login(`${n}@example.test`)));
const id = Object.fromEntries((await ana.api("admin/people")).body.people.map((p) => [p.email.split("@")[0], p.id]));
const { client, online, ask } = t3For(bruno.cookie);
await online;
await ask("hello");

// Keys.
check("a key needs a name", (await bruno.api("keys", "POST", { name: " " })).status === 400);
const { key } = (await bruno.api("keys", "POST", { name: "Website" })).body;
const listed = (await bruno.api("keys")).body;
check("a key is shown once and kept as a hash", key?.startsWith("ws_") && listed.at(-1).name === "Website" && !JSON.stringify(listed).includes(key) && sql(`select count(*) from api_keys where encode(token_hash, 'escape') like '%${key}%'`) === "0", listed);
const v1 = async (path: string, body?: object, pass = key) => { const r = await realFetch(`${APP}/v1/${path}`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${pass}` }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
check("without a valid key there is no answer", (await v1("messages", { text: "x" }, "ws_no")).status === 401 && (await v1("messages", { text: "x" }, "")).status === 401);
const one = await v1("messages", { text: "a question from a program" });
check("a program gets an answer", one.status === 200 && one.body.status === "done" && one.body.answer.includes("a question from a program"), one);
const two = await v1("messages", { text: "and another", chat: one.body.chat });
check("and goes on in the same chat", two.body.chat === one.body.chat && two.body.answer.includes("and another"), two);
check("it can read the last answer again", (await v1(`chats/${one.body.chat}`)).body.answer?.includes("and another"));
check("a chat that is not there is not found", (await v1(`chats/${crypto.randomUUID()}`)).status === 404 && (await v1("chats/x")).status === 404);
const other = (await ana.api("keys", "POST", { name: "Ana's" })).body.key;
check("nobody else's key reads it", (await v1(`chats/${one.body.chat}`, undefined, other)).status === 404);
check("a key opens nothing else", (await realFetch(`${APP}/company/me`, { headers: { authorization: `Bearer ${key}` } })).status === 401);
const file = (path: string, pass = key, more = {}) => realFetch(`${APP}/v1/files${path}`, { ...more, headers: { authorization: `Bearer ${pass}` } });
check("a program leaves a file, over one with the same name", (await file("/inbox/año 1.csv", key, { method: "PUT", body: "old" })).ok && (await file("/inbox/año 1.csv", key, { method: "PUT", body: "a,b\n1,2\n" })).ok);
const inFolder = await (await file("")).json();
check("sees it in the list", inFolder[0]?.path === "inbox/año 1.csv" && inFolder[0].size === 8 && Date.now() - Date.parse(inFolder[0].modified) < 60e3, inFolder[0]);
check("and reads it back", (await (await file("/inbox/año 1.csv")).text()) === "a,b\n1,2\n");
check("a folder, a missing file and one outside are not found", (await file("/inbox")).status === 404 && (await file("/no")).status === 404 && (await file("/..%2f..%2f..%2fetc%2fpasswd")).status === 400 && (await file("/.memory.md")).status === 400);
check("and nobody else's key sees it", (await file("/inbox/año 1.csv", other)).status === 404 && (await file("", "ws_no")).status === 401);
check("a bot that is not there is refused", (await v1("messages", { text: "x", bot: "nope" })).status === 404);

// What programs asked for: asking twice, stopping, and the models by themselves.
{
  const post = (text: string, once) => realFetch(`${APP}/v1/messages`, { method: "POST", headers: { authorization: `Bearer ${key}`, "idempotency-key": once }, body: JSON.stringify({ text }) }).then((r) => r.json());
  const asked = [await post("only once", "order-7"), await post("only once", "order-7"), await post("only once", "order-8")];
  check("a message sent again is the same one", asked[0].answer.includes("only once") && asked[0].chat === asked[1].chat && asked[0].chat !== asked[2].chat, asked);
  const together = await Promise.all([post("at once", "order-9"), post("at once", "order-9")]);
  check("also when both arrive together", together.every((one) => one.status === "done" && one.chat === together[0].chat), together);
  check("an answer says where to open it", new RegExp(`^${APP}/[0-9a-f-]{36}/${asked[0].chat}$`).test(asked[0].link), asked[0]);
  const slow = v1("messages", { text: 'CALL shell {"command":"sleep 50","description":"Wait"}', chat: asked[2].chat });
  await new Promise((r) => setTimeout(r, 6000));
  const stopped = await realFetch(`${APP}/v1/chats/${asked[2].chat}/stop`, { method: "POST", headers: { authorization: `Bearer ${key}` } });
  check("a program stops what it began", stopped.status === 204 && (await slow).body.status === "failed", await slow);
  check("a program sees the bots it can write to", Array.isArray((await v1("bots")).body), await v1("bots"));
  const chatModel = sql("select value->>0 from settings where key = 'models'") || "deepseek/deepseek-v4.1-flash";
  const complete = (body: object, pass?: string) => v1("chat/completions", { model: chatModel, messages: [{ role: "user", content: "hello model" }], ...body }, pass);
  const brunoId = sql("select id from users where email = 'bruno@example.test'");
  const spent = (model) => sql(`select count(*), coalesce(sum(usd), 0)::float8 from usage where user_id = ${brunoId} and model = '${model}'`);
  sql("delete from settings where key = 'more-models'");
  const before = spent(chatModel);
  const said = await complete({});
  check("a program calls a model with the same key, and it is written down", said.body.choices?.[0].message.content.includes("hello model") && spent(chatModel) !== before, said);
  check("not without a key, nor with a model the company does not allow", (await complete({}, "ws_no")).status === 401 && (await complete({ model: "test/painter" })).status === 403);
  check("only what exists and makes something else is added", (await ana.api("admin/settings", "PUT", { moreModels: [chatModel] })).status === 400 && (await bruno.api("admin/settings", "PUT", { moreModels: [] })).status === 403 && (await ana.api("admin/settings", "PUT", { models: ["test/painter"] })).status === 400);
  check("an administrator adds other kinds", (await ana.api("admin/settings", "PUT", { moreModels: ["test/painter", "test/meaning", "test/sorter"] })).status === 204);
  const list = (await v1("models")).body.data.map((m) => m.id);
  check("a program finds them all", list.includes("test/painter") && list.includes(chatModel), list);
  const inChats = () => docker("exec", environment(brunoId), "sh", "-c", 'curl -s -H "Authorization: Bearer $OPENROUTER_API_KEY" http://platform:8090/api/v1/models');
  check("but chats do not offer them", inChats().includes(chatModel) && !inChats().includes("test/painter"));
  const painted = await v1("images/generations", { model: "test/painter", prompt: "a lighthouse" });
  check("a picture arrives whole, with its cost written down", painted.body.data?.[0].b64_json.length === 400_000 && spent("test/painter") === "1|0.04", spent("test/painter"));
  check("and so do embeddings", (await v1("embeddings", { model: "test/meaning", input: ["tide"] })).body.data?.[0].embedding.length === 512 && spent("test/meaning") === "1|0.0001", spent("test/meaning"));
  const inOrder = await v1("rerank", { model: "test/sorter", query: "tide", documents: ["a crane", "the tide table"] });
  check("and results are put in order", inOrder.body.results?.[0].index === 1 && spent("test/sorter") === "1|0.002", [inOrder, spent("test/sorter")]);
  sql(`insert into spend_limits (kind, ref_id, period, usd) values ('user', ${brunoId}, 'day', 0.001) on conflict do nothing`);
  check("the person's limit holds for them too", (await v1("images", { model: "test/painter", prompt: "one more" })).status === 402);
  sql(`delete from spend_limits where kind = 'user' and ref_id = ${brunoId} and period = 'day'`);
  const elsewhere = (path: string) => realFetch(`${APP}/v1/${path}`, { method: "POST", redirect: "manual", headers: { authorization: `Bearer ${key}` } }).then((r) => r.status);
  check("a key opens nothing else of the model's address", (await elsewhere("connectors/messages")) === 404 && (await elsewhere("company-memory")) === 404);
  await ana.api("admin/settings", "PUT", { moreModels: [] });
}

check("nobody removes someone else's key", (await ana.api(`keys/${listed.at(-1).id}`, "DELETE")).status === 404);
await bruno.api(`keys/${listed.at(-1).id}`, "DELETE");
check("a deleted key stops working", (await v1("messages", { text: "x" })).status === 401);
for (const s of (await ana.api("me")).body.spaces) if (s.name === "Night shift") await ana.api(`spaces/${s.id}`, "DELETE");
const space = (await ana.api("spaces", "POST", { name: "Night shift" })).body.id;
await ana.api(`spaces/${space}/members`, "PUT", { email: "bruno@example.test", role: "viewer" });
check("who only reads makes no key for the team space", (await bruno.api("keys", "POST", { name: "x" }, space)).status === 403);
await ana.api(`spaces/${space}/members`, "PUT", { email: "bruno@example.test", role: "editor" });
const teamKey = (await bruno.api("keys", "POST", { name: "Team" }, space)).body.key;
check("a team space's key talks to its assistant", (await v1("messages", { text: "team question" }, teamKey)).body.answer?.includes("team question"));
await ana.api(`spaces/${space}/members`, "PUT", { email: "bruno@example.test", role: "" });
check("and stops when its author leaves", (await v1("messages", { text: "x" }, teamKey)).status === 401);

// APIs that skills and scripts call. The environment may start again when integrations change.
const inside = (script) => {
  for (let i = 0; ; i++) {
    try { return docker("exec", environment(id.bruno), "sh", "-c", script); }
    catch (e) { if (i === 40 || ![128, 137].includes(e.status) && !/is not running|No such container|is restarting/.test(e.stderr)) return `${e.stdout}`; docker("version"); }
  }
};
const call = (path: string, more = "") => inside(`curl -s -m 9 --path-as-is ${more} -H "Authorization: Bearer $OPENROUTER_API_KEY" 'http://platform:8090/${path}'`);
for (const c of (await ana.api("admin/connectors")).body) await ana.api(`admin/connectors/${c.id}`, "DELETE");
for (const c of (await bruno.api("connectors")).body) if (c.mine) await bruno.api(`connectors/${c.id}`, "DELETE");
const made = await ana.api("admin/connectors", "POST", { kind: "api", title: "Weather", url: "http://llm:8090/api/v3", access: "company", header: "X-Key", key: "weather-secret" });
check("an administrator adds an API with its key", made.status === 204, made);
const answer = call("apis/weather/days/1?unit=c", "-X POST -d wind");
check("a script calls it without the key, also when the answer repeats it", answer.includes('"path":"/api/v3/days/1?unit=c"') && answer.includes('"key":"[hidden]"') && answer.includes('"body":"wind"') && answer.includes('"method":"POST"'), answer);
check("but not outside its address", !call("apis/weather/../../mcp").includes("/mcp\"") && !call("apis/weather/%2e%2e/secret").includes("/api/v3/secret"), call("apis/weather/%2e%2e/secret"));
check("it is not one of the MCP servers", !call("connectors/weather").includes("path") && !inside("cat /catalog/*.json").includes("apis/weather"));
// His environment starts again to have it as a tool too.
// Read at once, because it can go away between two looks.
let seen = "";
for (let i = 0; i < 30 && !seen.includes("http://platform:8090/apis/weather/"); i++) {
  await new Promise((r) => setTimeout(r, 1000));
  seen = inside("cat /catalog/*.md /catalog/*/*.md 2>/dev/null; grep -r weather-secret /catalog; env");
}
check("the assistant knows how, and not the key", seen.includes("http://platform:8090/apis/weather/") && !seen.includes("weather-secret"));
check("people do not sign in to an API", (await ana.api("admin/connectors", "POST", { kind: "api", title: "X", url: "http://llm:8090/api/v3", access: "account" })).status === 400);
const mine = async () => (await bruno.api("connectors")).body;
const weather = (await mine()).find((c) => c.title === "Weather");
check("nobody removes the company's as their own", (await bruno.api(`connectors/${weather.id}`, "DELETE")).status === 404 && (await mine()).some((c) => c.title === "Weather"));

// People's own.
const add = (body) => bruno.api("connectors", "POST", { kind: "api", access: "open", ...body });
check("a person adds their own", (await add({ title: "Example", url: "https://example.com" })).status === 204);
check("with the same name as the company's, too", (await add({ title: "Weather", url: "http://llm:8090/api/v3" })).status === 204);
check("nobody else has it", !(await ana.api("connectors")).body.some((c) => c.title === "Example") && !(await ana.api("admin/connectors")).body.some((c) => c.title === "Example"));
// His environment starts again to have them, more than once, and nothing answers meanwhile.
const answered = async (path: string) => {
  for (let i = 0; ; i++) {
    const answer = call(path);
    if ((answer && !/container .* is not running/.test(answer)) || i > 60) return answer;
    await new Promise((r) => setTimeout(r, 1000));
  }
};
const example = await answered(`apis/example-${id.bruno}/`);
check("it works", example.includes("Example Domain"), example);
const within = await answered(`apis/weather-${id.bruno}/x`);
check("but does not reach the server's own network", within.includes("Weather does not answer"), within);
check("not even to look for where to sign in", (await add({ kind: "mcp", title: "In", url: "http://llm:8090/mcp", access: "account" })).status === 502);
const own = (await mine()).filter((c) => c.mine);
check("an administrator does not remove it with the company's", (await ana.api(`admin/connectors/${own[0].id}`, "DELETE")).status === 404);
for (const c of own) await bruno.api(`connectors/${c.id}`, "DELETE");
await ana.api(`admin/connectors/${weather.id}`, "DELETE");
check("removed, they stop", !call(`apis/example-${id.bruno}/`).includes("Example Domain") && !call("apis/weather/days").includes("path"));

// Feedback.
check("empty feedback is refused", (await bruno.api("feedback", "POST", { text: " " })).status === 400);
const before = (await ana.api("me")).body.waiting;
await bruno.api("feedback", "POST", { text: "The lamp is too bright" });
const sent = (await ana.api("admin/feedback")).body.list.at(-1);
check("an administrator reads the feedback", sent?.text === "The lamp is too bright" && sent.email === "bruno@example.test" && (await ana.api("me")).body.waiting === before + 1, sent);
check("nobody else does", (await bruno.api("admin/feedback")).status === 403);
await ana.api(`admin/feedback/${sent.id}`, "DELETE");
check("and marks it as done", (await ana.api("me")).body.waiting === before && !(await ana.api("admin/feedback")).body.list.some((f) => f.id === sent.id));

// Automations that finish.
const t3 = async (tag: string, payload) => {
  const ws = socket(`${APP.replace("http", "ws")}/ws?orchestrationProtocol=2`, bruno.cookie);
  await new Promise<any>((r, no) => { ws.onopen = r; ws.onerror = no; });
  ws.send(JSON.stringify({ _tag: "Request", id: "1", tag, payload, headers: [] }));
  const frame = await new Promise<any>((r) => { ws.onmessage = ({ data }) => { const f = [JSON.parse(data)].flat().find((x) => x.requestId === "1"); if (f) r(f); }; setTimeout(() => r("no answer"), 15000); });
  ws.close();
  return frame;
};
await bruno.api("notices", "PUT", { on: false });
check("without a chat app it would be by email", (await bruno.api("me")).body.notices.how === "email");
const task = (name: string) => t3("scheduledTasks.upsert", { id: name, title: `Report ${name}`, enabled: true, projectId: "work", prompt: `the **tides** of ${name}`, schedule: { type: "fixed_time", timeOfDay: "03:00" },
  workspaceStrategy: { type: "root" }, modelSelection: { instanceId: "opencode", model: "openrouter/deepseek/deepseek-v4.1-flash" }, runtimeMode: "full-access", interactionMode: "default" });
const run = (name: string) => t3("scheduledTasks.runNow", { id: name });
await task("early");
const ran = await run("early");
check("an automation runs", ran.exit?._tag === "Success", ran);
await new Promise((r) => setTimeout(r, 5000));
await bruno.api("notices", "PUT", { on: true });
check("a person asks to be told", (await bruno.api("me")).body.notices.on === true);
await task("late");
await run("late");
const mail = await said((s) => s.service === "email" && s.text.includes("Report late"), 150);
check("they get an email with the answer", mail?.place === "bruno@example.test" && mail.text.includes("the **tides** of late") === false && mail.text.includes("tides of late"), mail);
check("not about what ran before they asked", !(await outside("said")).said.some((s) => s.text?.includes("Report early")));

const google = { kind: "google", title: "Desk", key: JSON.stringify(await outside("account")), spaceId: space, membersOnly: false };
await ana.api("admin/channels", "POST", google);
const channel = (await ana.api("admin/channels")).body.at(-1);
check("then it asks them to write to the chat app first, or uses email", (await bruno.api("me")).body.notices.how === "email");
const { token } = await outside("sign", { aud: channel.address, email: "chat@system.gserviceaccount.com" });
await realFetch(`${APP}${new URL(channel.address).pathname}`, { method: "POST", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify({ commonEventObject: {}, chat: { user: { name: "users/1", email: "bruno@example.test", type: "HUMAN" },
  messagePayload: { space: { name: "spaces/dm-b", type: "DM", singleUserBotDm: true, spaceType: "DIRECT_MESSAGE" }, message: { name: `spaces/x/messages/${Date.now()}`, text: "hi desk", argumentText: "hi desk", thread: { name: "spaces/dm-b/threads/1" } } } } }) });
await said((s) => s.text?.includes("hi desk"));
check("once they wrote to it, it is by chat", (await bruno.api("me")).body.notices.how === "Google Chat");
await run("late");
const told = await said((s) => s.service === "google" && s.text.includes("Report late"), 150);
check("and they get it there", told?.place === "spaces/dm-b" && told.text.includes("tides"), told);
await new Promise((r) => setTimeout(r, 70_000));
check("each run is told once", (await outside("said")).said.filter((s) => s.text?.includes("Report late")).length === 2, (await outside("said")).said.filter((s) => s.text?.includes("Report late")));
await bruno.api("notices", "PUT", { on: false });
for (const name of ["early", "late"]) await t3("scheduledTasks.delete", { id: name });
await ana.api(`spaces/${space}`, "DELETE");
client.close();
process.exit();
