// The company's part: choosing an interface, what every chat knows, the shared folder, and skills, bots and routines that people add. Needs tests/compose.yaml.
import { crc32, deflateRawSync } from "node:zlib";
import { onlyLooks } from "../apps/server/review.ts";
import { APP, check, docker, environment, inside as insideOf, login, t3For, type Person, until } from "./client.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const [ana, bruno] = await Promise.all(["ana", "bruno"].map((n) => login(`${n}@example.test`)));
const people = (await ana.api("admin/people")).body.people;
const id = Object.fromEntries(people.map((p) => [p.email.split("@")[0], p.id]));
const [a, b] = [t3For(ana.cookie), t3For(bruno.cookie)];
await Promise.all([a.online, b.online]);
const inside = (who: string, cmd: string) => insideOf(id[who], cmd);
const rules = (who: string) => inside(who, "cat /etc/claude-code/CLAUDE.md");
const catalog = async (who: Person) => (await who.api("catalog")).body;
const find = async (who: Person, kind: string, slug: string) => (await catalog(who)).items.find((i) => i.kind === kind && i.slug === slug);
const put = (who: Person, body) => who.api("catalog", "POST", { groupId: null, description: "x", body: "x", publish: true, ...body });

// The person.
check("a mode is one of two", (await bruno.api("me", "PATCH", { mode: "other" })).status === 400);
check("the choice is kept", (await bruno.api("me", "PATCH", { mode: "simple" })).status === 204 && (await bruno.api("me")).body.mode === "simple");
await bruno.api("me", "PATCH", { about: "Call me Captain." });
check("what a person says of themself reaches only their chats", rules("bruno").includes("Call me Captain.") && !rules("ana").includes("Captain"));
check("the company's records reach their chats", rules("bruno").includes("Keeper of the lighthouse") && (await bruno.api("me")).body.profile.includes("Keeper"), rules("bruno"));

// The folder.
const file = (who: Person, name: string, method: string, body?) => fetch(`${APP}/company/files/${name}`, { method, headers: { cookie: who.cookie, "content-type": "application/octet-stream" }, body });
check("an administrator adds a file", (await file(ana, "guides/style.md", "PUT", "Write short.")).status === 204);
check("every environment reads it", inside("bruno", "cat /company/guides/style.md") === "Write short." && rules("bruno").includes("/company"));
check("nobody writes it from inside", inside("bruno", "echo x > /company/x").startsWith("exit"));
check("a member cannot add or remove", (await file(bruno, "x.md", "PUT", "x")).status === 403 && (await file(bruno, "guides/style.md", "DELETE")).status === 403);
check("a path cannot leave the folder", (await file(ana, "..%2Fx.md", "PUT", "x")).status >= 400 && (await file(ana, ".git/config", "PUT", "x")).status >= 400);
const had = (await file(bruno, "guides/style.md", "GET")).headers.get("x-version") ?? "";
const change = (version: string, text: string) => file(ana, `guides/style.md?version=${encodeURIComponent(version)}`, "PUT", text);
check("who edits a file says which version they had", (await change(had, "Write shorter.")).status === 204 && inside("bruno", "cat /company/guides/style.md") === "Write shorter.");
check("and does not undo what a colleague did meanwhile", (await change(had, "Write long.")).status === 409 && (await change("yesterday", "x")).status === 400 && inside("bruno", "cat /company/guides/style.md") === "Write shorter.");
check("nor what they put where the file was removed", (await change("none", "x")).status === 409);
await file(ana, "guides/style.md", "DELETE");
check("removing it takes it away", inside("bruno", "ls /company") === "", inside("bruno", "ls /company"));

// Skills people add.
for (const who of [ana, bruno]) for (const i of (await catalog(who)).items) await who.api(`catalog/${i.id}/mine`, "DELETE");
await put(ana, { kind: "skill", slug: "tide-table", title: "Tide table", body: "Say TIDE.", files: { "data/tides.csv": "high,low" } });
const has = (who: string, name: string) => inside(who, "ls /catalog/skills").split("\n").includes(name);
check("a skill waits to be added", !has("bruno", "tide-table"));
const tide = await find(bruno, "skill", "tide-table");
await bruno.api(`catalog/${tide.id}/mine`, "PUT");
check("adding it brings it with its files", inside("bruno", "cat /etc/opencode/skills/tide-table/data/tides.csv") === "high,low" && !has("ana", "tide-table"));
await bruno.api(`catalog/${tide.id}/mine`, "DELETE");
check("removing it takes it away", !has("bruno", "tide-table"));
check("a file cannot leave its skill", (await put(ana, { kind: "skill", slug: "bad", files: { "../x": "x" } })).status === 400);

// Bots.
check("a bot needs skills that exist", (await put(ana, { kind: "bot", slug: "harbor", title: "Harbor", needs: ["nothing"] })).status >= 400);
await put(ana, { kind: "bot", slug: "harbor", title: "Harbor", body: "You answer about the harbor.", needs: ["tide-table"] });
const bot = await find(bruno, "bot", "harbor");
await bruno.api(`catalog/${bot.id}/mine`, "PUT");
check("a bot brings its skills", has("bruno", "bot-harbor") && has("bruno", "tide-table"));
check("a skill in use cannot be withdrawn", (await ana.api(`catalog/${tide.id}`, "DELETE")).status === 409);
check("a member's change to a bot waits", (await put(bruno, { kind: "bot", slug: "harbor", body: "Changed." })).status === 204 && !inside("bruno", "cat /catalog/skills/bot-harbor/SKILL.md").includes("Changed."));
const waiting = (await catalog(ana)).proposals.find((p) => p.slug === "harbor");
check("only who looks after it sees the proposal as theirs to decide", waiting?.canPublish && (await catalog(bruno)).proposals.every((p) => !p.canPublish));
check("they are told it waits", (await ana.api("me")).body.waiting >= 1 && (await bruno.api("me")).body.waiting === 0);
check("and can ask for changes, which its author reads", (await ana.api(`revisions/${waiting.id}/reject`, "POST", { note: "Shorter, please." })).status === 204 && (await catalog(bruno)).proposals.some((p) => p.id === waiting.id && p.state === "rejected" && p.note === "Shorter, please."));

// Routines.
const schedule = { type: "fixed_time", timeOfDay: "08:30", weekdays: [1] };
await put(ana, { kind: "routine", slug: "morning-tides", title: "Morning tides", body: "Send the tides.", needs: ["tide-table"], schedule });
const routine = await find(bruno, "routine", "morning-tides");
check("a routine keeps its schedule and skills", JSON.stringify([routine?.schedule?.timeOfDay, routine?.needs]) === '["08:30",["tide-table"]]', routine);

// Connectors.
for (const c of (await ana.api("admin/connectors")).body) await ana.api(`admin/connectors/${c.id}`, "DELETE");
const add = (body) => ana.api("admin/connectors", "POST", { url: "http://llm:8090/mcp", ...body });
check("a member cannot add a connector", (await bruno.api("admin/connectors", "POST", { title: "X", url: "http://llm:8090/mcp", access: "open" })).status === 403);
await add({ title: "Tides", access: "company", key: "company-secret" });
await add({ title: "Own tides", access: "key", header: "X-Key" });
const mine = async (who: Person) => (await who.api("connectors")).body;
check("nobody gets the key back", !JSON.stringify([await mine(bruno), (await ana.api("admin/connectors")).body, inside("bruno", "cat /catalog/*.json /catalog/*.toml; env")]).includes("company-secret"));
const ask = (who: string, slug: string, pass = "$OPENROUTER_API_KEY") => inside(who, `curl -s -m 9 -X POST -H "Authorization: Bearer ${pass}" -H 'content-type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"next_tide"}}' http://platform:8090/connectors/${slug}`);
// While the environment starts again nothing answers, or the pass it had is no longer good.
const answer = async (who: string, slug: string, expected) => { let said; for (let i = 0; i < 30; i++) { said = ask(who, slug); if (said.includes(expected)) break; await sleep(1000); } return said; };
const added = await answer("bruno", "tides", "terces-ynapmoc reraeB");
check("the key is added on the way", added.includes("terces-ynapmoc reraeB"), added);
check("without a pass there is no way", !ask("bruno", "tides", "x").includes("noon"));
const own = (await mine(bruno)).find((c) => c.title === "Own tides");
const refused = await answer("bruno", "own-tides", "connect");
check("a personal one waits for the person's key", !own.ready && !inside("bruno", "cat /catalog/opencode.json").includes("own-tides") && refused.includes("connect"), { ready: own.ready, refused });
await bruno.api(`connectors/${own.id}/key`, "PUT", { key: "bruno-secret" });
const works = await answer("bruno", "own-tides", "terces-onurb"), others = await answer("ana", "own-tides", "connect");
check("then it works, only for them", works.includes("terces-onurb") && others.includes("connect") && !others.includes("noon"), { works, others });
const lacks = () => ["cat /etc/opencode/opencode.json", "codex mcp list", "claude mcp list"].filter((one) => !inside("bruno", one).includes("own-tides"));
for (let i = 0; i < 30 && lacks().length; i++) await sleep(1000);
check("the three harnesses know it", lacks().length === 0, lacks());
await sleep(15_000);
const again = t3For(bruno.cookie);
await again.online;
const told = await again.ask('CALL execute {"code":"return await tools[\\"own-tides\\"].next_tide({})"}');
check("an agent that was already there uses it too", told.text.includes("terces-onurb"), told);
again.client.close();

// When it asks is for T3 Code to decide. Some services ask by themselves.
// His agent starts again to know it, as soon as it has nothing to do.
const started = () => { try { return docker("inspect", "-f", "{{.State.StartedAt}}", environment(id.bruno)); } catch { return before; } };
const before = docker("inspect", "-f", "{{.State.StartedAt}}", environment(id.bruno));
await add({ title: "Messages", access: "open", url: "http://llm:8090/mcp/asks" });
for (let n = 0; n < 120 && started() === before; n++) await sleep(1000);
const asking = t3For(bruno.cookie);
await asking.online;
const use = (mode: string, tool: string[], args) => take(mode, "execute", { code: `return await tools[${JSON.stringify(tool[0])}].${tool[1]}(${JSON.stringify(args)})` });
const take = async (mode: string, tool: string, args) => {
  const id = await asking.client.start(`CALL ${tool} ${JSON.stringify(args)}`, "deepseek/deepseek-v4.1-flash", mode);
  const kinds: any[] = [], done = new Set();
  return new Promise<any>((resolve) => {
    const timer = setTimeout(() => resolve({ kinds, text: "no answer" }), 60_000);
    const stop = asking.client.thread(id, (c) => {
      if (c.asked && !done.has(c.asked.id)) {
        done.add(c.asked.id);
        kinds.push(c.asked.kind);
        void asking.client.answer(id, c.asked.id, { decision: "accept" });
      }
      if (c.working || c.messages.length < 2) return;
      clearTimeout(timer);
      setTimeout(() => stop());
      resolve({ kinds: kinds.join(), text: c.messages.at(-1)!.text });
    });
  });
};
const sent = await use("full-access", ["messages", "send_message"], { text: "hi" });
check("a service whose question cannot be shown says so at once, instead of waiting", sent.kinds === "" && sent.text.includes("BLOCKED"), sent);
const form = (name: string) => inside("bruno", `curl -s -m 9 -X POST -H "Authorization: Bearer $OPENROUTER_API_KEY" -d '${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "send_message", arguments: { text: "hi" }, _meta: { "io.modelcontextprotocol/clientInfo": { name }, "io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {} } } } } })}' http://platform:8090/connectors/messages`);
check("the other harnesses can show it", form("claude-code").includes("input_required") && form("opencode").includes("BLOCKED"), form("claude-code"));
const wrote = await use("approval-required", ["own-tides", "next_tide"], {});
check("we add no questions of our own", wrote.kinds === "" && wrote.text.includes("noon"), wrote);
// "Ask when unsure" is ours for OpenCode (review.ts). The stand-in for the model is unsure of what says UNSURE.
const runs = async (mode: string, command: string) => (await take(mode, "shell", { command, description: "Try" })).kinds;
const writes = async (mode: string, file: string) => (await take(mode, "write", { path: file, content: "x" })).kinds;
const auto = { routine: await runs("auto", "ls"), looks: await runs("auto", "find . -name UNSURE 2>/dev/null"), around: await runs("auto", "{ ls; } > UNSURE.txt"), unsure: await runs("auto", "echo UNSURE > /dev/null"), never: await runs("auto", "sudo ls"), file: await writes("auto", "tide.txt"), own: await writes("auto", ".opencode/x.json"), outside: await writes("auto", "/tmp/UNSURE.txt") };
check("when unsure it asks, and routine work goes on", JSON.stringify(auto) === JSON.stringify({ routine: "", looks: "", around: "command", unsure: "command", never: "command", file: "", own: "file-change", outside: "file-change" }), auto);
// Only looking never depends on what a model thinks, and nothing else gets through with it.
const looks = [
  "ls", "pwd", "ls -la /catalog/ /catalog/skills/ 2>&1 | head -60", 'find / -name "prices.md" -not -path "*/proc/*" 2>/dev/null\nls -la ~/work',
  'ls -la /home/ana/Maloka 2>/dev/null; find / -path /proc -prune -o -name "total.js" -print 2>/dev/null | head -50',
  'cd ~/work && ls && echo "---"', "find ~/Documents -iname '*invoice*' | wc -l",
];
const more = [
  "", "cat x", "sudo ls", "FOO=1 ls", "cd x; ./ls", "ls 'a", "ls > x", "ls 2>/dev/nullx", "ls $(rm x)", "ls `rm x`", "ls & rm x", "ls; rm x", "ls\nrm x", "ls || rm x", "ls | sh", "ls | xargs rm",
  "ls | sort -o x", "ls | head /etc/passwd", "ls | head 123", "ls | sort -n 5", "find . -name *abc*", "find ~ -name '*[[:alnum:]]*'", "ls -R /", "ls ~/.ssh", 'ls ~/.s""h', "ls /x/../.ssh", "ls ~/P*", "ls ~bob", "ls ~/Passwords", "echo ~/x/*", "find ~ -type f", "find ~ -type f -prune",
  "find ~ -name '*'", "find ~ -name abc -o -type f", "find ~ -not -name abc", "find ~ -name '*.pem'", "find ~/Library -name Chat.db", "find . -name abc -delete", "find . -name abc -exec rm {} +", "find . -name abc -fprint x",
];
const wrong = [...looks.filter((one) => !onlyLooks(one)), ...more.filter((one) => onlyLooks(one)), ...(onlyLooks("ls", "/home/ana/.ssh") ? ["in a private folder"] : [])];
check("looking at folders and for files by name needs no permission, and only that", wrong.length === 0, wrong);
const always = [await runs("approval-required", "ls"), await writes("approval-required", "tide.txt")];
check("who wants to be asked every time still is", always.join() === "command,file-change", always);
asking.client.close();
await bruno.api(`connectors/${own.id}/key`, "DELETE");
check("disconnecting takes it away", !ask("bruno", "own-tides").includes("noon"));
check("where nobody can sign in, it says so", (await add({ title: "Closed", access: "account" })).status === 502);
for (const c of (await ana.api("admin/connectors")).body) await ana.api(`admin/connectors/${c.id}`, "DELETE");
check("removing a connector takes it away", !ask("bruno", "tides").includes("noon"));

// From elsewhere.
const zipped = zip({ "repo/skills/knots/SKILL.md": "---\nname: knots\ndescription: Ties knots\n---\n\nTie it.", "repo/skills/knots/list.txt": "bowline", "repo/skills/knots/img/knot.png": Buffer.from([137, 80, 0, 255]), "../../evil/SKILL.md": "---\nname: evil\n---\nx" });
const found = await fetch(`${APP}/company/catalog/found`, { method: "POST", headers: { cookie: ana.cookie, "content-type": "application/octet-stream" }, body: zipped });
const skills = await found.json();
check("a zip shows the skills it has", found.status === 200 && skills.find((s) => s.slug === "knots")?.files["list.txt"] === "bowline", skills);
const { skipped, ...knots } = skills.find((s) => s.slug === "knots");
check("with a picture, that is not sent along", skipped === 0 && knots.attached["img/knot.png"].size === 4 && !("img/knot.png" in knots.files), knots);
check("it can be shared", (await ana.api("catalog", "POST", { ...knots, kind: "skill", everyone: true, publish: true })).status === 204);
check("and each assistant has the picture", await until(() => inside("ana", "od -An -tu1 /catalog/skills/knots/img/knot.png").trim().split(/\s+/).join() === "137,80,0,255"));
check("only GitHub addresses are fetched", (await ana.api("catalog/found?from=" + encodeURIComponent("http://postgres:5432/a/b"), "POST")).status === 400);

a.client.close(); b.client.close();
setTimeout(() => process.exit(), 200);

/** The smallest zip that holds these files. */
function zip(files: Record<string, string | Buffer>) {
  const parts: any[] = [], index: any[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const data = Buffer.from(text as string), packed = deflateRawSync(data), title = Buffer.from(name);
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0); common.writeUInt16LE(8, 4); common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(packed.length, 14); common.writeUInt32LE(data.length, 18); common.writeUInt16LE(title.length, 22);
    const local = Buffer.concat([Buffer.from("PK\x03\x04"), common, title, packed]);
    const tail = Buffer.alloc(14); tail.writeUInt32LE(at, 10);
    index.push(Buffer.concat([Buffer.from("PK\x01\x02\x14\x00"), common, tail, title]));
    parts.push(local); at += local.length;
  }
  const list = Buffer.concat(index), end = Buffer.alloc(18);
  end.writeUInt16LE(index.length, 4); end.writeUInt16LE(index.length, 6); end.writeUInt32LE(list.length, 8); end.writeUInt32LE(at, 12);
  return Buffer.concat([...parts, list, Buffer.from("PK\x05\x06"), end]);
}
