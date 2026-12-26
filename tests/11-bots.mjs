// Bots of one's own, who has them, and the main chat that gives them work.
import { check, docker, environment, login, sql, t3For } from "./client.mjs";

const [ana, bruno, carla] = await Promise.all(["ana", "bruno", "carla"].map((n) => login(`${n}@example.test`)));
const id = sql("select id from users where email = 'bruno@example.test'");
sql("delete from catalog_items where private");
const bots = async (who) => (await who.api("catalog")).body.items.filter((i) => i.kind === "bot");
const find = async (who, title) => (await bots(who)).find((b) => b.title === title);
const write = (who, title, more = {}) => who.api("catalog", "POST", { groupId: null, kind: "bot", slug: title.toLowerCase(), title, description: `Knows ${title}`, body: `${title} rules.`, files: { "facts.md": `${title} has nine doors` }, private: true, publish: true, ...more });
const people = (who, bot, body) => who.api(`catalog/${bot.id}/people`, body ? "PUT" : "GET", body);

// Who has it.
check("anyone makes a bot for themself, with no review", (await write(bruno, "Porter")).status === 204);
const porter = await find(bruno, "Porter");
check("it is theirs and at hand", porter?.role === "own" && porter.mine && porter.private && /^porter-\w{6}$/.test(porter.slug), porter);
check("nobody else sees it", !(await find(carla, "Porter")) && (await people(carla, porter)).status === 404 && (await carla.api(`catalog/${porter.id}/mine`, "PUT")).status === 403);
check("two may have the same name", (await write(carla, "Porter")).status === 204 && (await bots(carla)).length === (await bots(bruno)).length);
const owner = { email: "bruno@example.test", role: "own" };
await people(bruno, porter, { private: true, people: [owner, { email: "carla@example.test", role: "use" }] });
const hers = (await bots(carla)).find((b) => b.id === porter.id);
check("shared with someone, they see it but do not have it yet", hers?.role === "use" && !hers.mine && !hers.canPublish, hers);
const change = (who) => who.api("catalog", "POST", { groupId: null, kind: "bot", slug: porter.slug, title: "Porter", description: porter.description, files: porter.files, body: "Porter rules, second edition.", publish: true });
check("who uses it does not change it", (await change(carla)).status === 409 && (await carla.api(`catalog/${porter.id}/history`)).status === 403 && (await people(carla, porter, { private: true, people: [] })).status === 403);
await carla.api(`catalog/${porter.id}/mine`, "PUT");
await people(bruno, porter, { private: true, people: [owner, { email: "carla@example.test", role: "edit" }] });
check("who edits it does, and does not decide who has it", (await change(carla)).status === 204 && (await people(carla, porter)).status === 403 && (await carla.api(`catalog/${porter.id}`, "DELETE")).status === 403);
check("someone always owns it", (await people(bruno, porter, { private: true, people: [] })).status === 409);
check("only an administrator gives it to everyone", (await people(bruno, porter, { private: false, people: [owner] })).status === 403);
await people(bruno, porter, { private: true, people: [owner] });
check("taken away, it is gone from their environment", !(await bots(carla)).some((b) => b.id === porter.id) && sql(`select count(*) from installs where item_id = ${porter.id} and user_id <> ${id}`) === "0");

// The main chat.
const inside = (command) => docker("exec", environment(id), "sh", "-c", command);
sql(`delete from bot_jobs where account_id = ${id}`);
const { id: main } = (await bruno.api("main", "POST")).body;
check("there is one main chat", main?.startsWith("main-") && (await bruno.api("main", "POST")).body.id === main, main);
check("the assistant knows the bots", inside("cat /catalog/RULES.md").includes(`- ${porter.slug}: Knows Porter`) && ["opencode.json", "codex.toml", "claude-mcp.json"].every((f) => inside(`cat /catalog/${f}`).includes("http://platform:8090/bots")));
const chat = t3For(bruno.cookie); await chat.online;
const give = (request, more = {}) => `CALL execute ${JSON.stringify({ code: `return await tools.bots.ask_bots(${JSON.stringify({ jobs: [{ bot: porter.slug, request, ...more }] })})` })}`;
const first = await chat.ask(give("open the gate"), main);
check("it asks the bot and gets its answer", first.text.includes("Porter answers:") && first.text.includes("open the gate"), first);
const job = () => JSON.parse(sql(`select row_to_json(j) from (select * from bot_jobs where account_id = ${id} order by id desc limit 1) j`));
const one = job();
check("the bot got all of its definition", one.first && one.text.includes("second edition") && one.text.includes("nine doors") && one.state === "told", one);
await chat.ask(give("close it"), main);
check("the next job goes to the same chat", job().chat === one.chat && !job().first && job().text === "close it", job());
const slow = await chat.ask(give('CALL shell {"command":"sleep 22; echo late-7","description":"x"}'), main);
check("a long job does not hold the person up", slow.text.includes("still working"), slow);
const again = await chat.ask(give("and now"), main);
check("a busy bot says so", again.text.includes("still working on what it was asked before"), again);
let late;
for (let i = 0; i < 60 && !late; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  late = await new Promise((r) => { const stop = chat.client.thread(main, (c) => { r(c.messages.find((m) => m.text.startsWith("Porter answers:") && m.text.includes("late-7"))); setTimeout(() => stop()); }); });
}
check("its answer arrives in the main chat", !!late);
const other = await chat.ask(give("from elsewhere"));
check("another chat does not give jobs", other.text.includes("Only the chat called Assistant"), other);
chat.client.close();
await bruno.api(`catalog/${porter.id}`, "DELETE");
check("deleted, the assistant forgets it", !inside("cat /catalog/RULES.md").includes(porter.slug));
for (const b of await bots(carla)) if (b.private) await carla.api(`catalog/${b.id}`, "DELETE");
process.exit();
