// Bots of one's own, who has them, and the main chat that gives them work.
import { check, docker, environment, login, sql, t3For, type Person } from "./client.ts";

const [, bruno, carla] = await Promise.all(["ana", "bruno", "carla"].map((n) => login(`${n}@example.test`)));
const id = sql("select id from users where email = 'bruno@example.test'");
sql("delete from catalog_items where private");
const bots = async (who: Person) => (await who.api("catalog")).body.items.filter((i) => i.kind === "bot");
const find = async (who: Person, title: string) => (await bots(who)).find((b) => b.title === title);
const write = (who: Person, title: string, more = {}) => who.api("catalog", "POST", { groupId: null, kind: "bot", slug: title.toLowerCase(), title, description: `Knows ${title}`, body: `${title} rules.`, files: { "facts.md": `${title} has nine doors` }, private: true, publish: true, ...more });
const people = (who: Person, bot, body?) => who.api(`catalog/${bot.id}/people`, body ? "PUT" : "GET", body);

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
const change = async (who: Person) => who.api("catalog", "POST", { groupId: null, kind: "bot", slug: porter.slug, title: "Porter", description: porter.description, files: (await who.api(`catalog/${porter.id}`)).body.files, body: "Porter rules, second edition.", publish: true });
check("who uses it does not change it", (await change(carla)).status === 409 && (await carla.api(`catalog/${porter.id}/history`)).status === 403 && (await people(carla, porter, { private: true, people: [] })).status === 403);
await carla.api(`catalog/${porter.id}/mine`, "PUT");
await people(bruno, porter, { private: true, people: [owner, { email: "carla@example.test", role: "edit" }] });
check("who edits it does, and does not decide who has it", (await change(carla)).status === 204 && (await people(carla, porter)).status === 403 && (await carla.api(`catalog/${porter.id}`, "DELETE")).status === 403);
check("someone always owns it", (await people(bruno, porter, { private: true, people: [] })).status === 409);
check("only an administrator gives it to everyone", (await people(bruno, porter, { private: false, people: [owner] })).status === 403);
await people(bruno, porter, { private: true, people: [owner] });
check("taken away, it is gone from their environment", !(await bots(carla)).some((b) => b.id === porter.id) && sql(`select count(*) from installs where item_id = ${porter.id} and user_id <> ${id}`) === "0");

// The main chat.
const inside = (command: string) => docker("exec", environment(id), "sh", "-c", command);
sql(`delete from bot_jobs where account_id = ${id}`);
const { id: main } = (await bruno.api("main", "POST")).body;
check("there is one main chat", main?.startsWith("main-") && (await bruno.api("main", "POST")).body.id === main, main);
check("the assistant knows the bots", inside("cat /catalog/RULES.md").includes(`- ${porter.slug}: Knows Porter`) && ["opencode.json", "codex.toml", "claude-mcp.json"].every((f) => inside(`cat /catalog/${f}`).includes("http://platform:8090/bots")));
const chat = t3For(bruno.cookie); await chat.online;
const give = (request, more = {}) => `CALL execute ${JSON.stringify({ code: `return await tools.bots.ask_bots(${JSON.stringify({ jobs: [{ bot: porter.slug, request, ...more }] })})` })}`;
const first = await chat.ask(give("open the gate"), main);
check("it asks the bot and gets its answer", first.text.includes("Porter answers:") && first.text.includes("open the gate"), first);
const job = () => JSON.parse(sql(`select row_to_json(j) from (select * from bot_jobs where account_id = ${id} order by id desc limit 1) j`));
const messages = (thread) => new Promise<any>((r) => { const stop = chat.client.thread(thread, (c) => { r(c.messages); setTimeout(() => stop()); }); });
const one = job();
const [brief] = await messages(one.chat);
check("the bot works in a subthread, with all of its definition", one.chat.startsWith("thread:delegated-task:") && brief.text.includes("second edition") && brief.text.includes("nine doors"), { one, brief });
await chat.ask(give("close it"), main);
const asked = (await messages(one.chat)).filter((m) => m.role === "user");
check("the next job goes to the same chat", job().chat === one.chat && asked.length === 2 && asked[1].text === "close it", asked);
await new Promise((r) => setTimeout(r, 4000));
check("an answer that came in time does not come again", (await messages(main)).filter((m) => m.role === "user").length === 2, await messages(main));
const slow = await chat.ask(give('CALL shell {"command":"sleep 22; echo late-7","description":"x"}'), main);
check("a long job does not hold the person up", slow.text.includes("still working"), slow);
const again = await chat.ask(give("and now"), main);
check("a busy bot says so", again.text.includes("still working on what it was asked before"), again);
const late = async (word) => {
  const found = async () => (await messages(main)).filter((m) => m.role === "user" && m.text.includes(word) && !m.text.startsWith("CALL"));
  for (let i = 0; i < 60 && !(await found()).length; i++) await new Promise((r) => setTimeout(r, 1000));
  await new Promise((r) => setTimeout(r, 4000));
  return found();
};
const seven = await late("late-7");
check("its answer arrives in the main chat, once", seven.length === 1, seven);
await chat.ask(`${give('CALL shell {"command":"sleep 18; echo late-8","description":"x"}')}\nCALL shell {"command":"sleep 12","description":"x"}`, main);
const eight = await late("late-8");
check("also when the bot ends while the main chat does something else", eight.length === 1, eight);
await chat.ask(give("start over", { fresh: true }), main);
check("asked to forget, it starts another chat", job().chat !== one.chat, job());
const other = await chat.ask(give("from elsewhere"));
check("another chat does not give jobs", other.text.includes("Do it yourself in this chat"), other);
chat.client.close();
await bruno.api(`catalog/${porter.id}`, "DELETE");
check("deleted, the assistant forgets it", !inside("cat /catalog/RULES.md").includes(porter.slug));
for (const b of await bots(carla)) if (b.private) await carla.api(`catalog/${b.id}`, "DELETE");
process.exit();
