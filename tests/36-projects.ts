// Projects: a goal, a folder and repositories, a main chat, and everything that stops when one is archived.
import { call, check, docker, environment, login, sql, t3For, until, type Person } from "./client.ts";

const [ana, bruno] = await Promise.all(["ana", "bruno"].map((n) => login(`${n}@example.test`)));
const id = sql("select id from users where email = 'bruno@example.test'");
const model = { instanceId: "opencode", model: "openrouter/deepseek/deepseek-v4.1-flash" };
const inside = (command: string) => docker("exec", environment(id), "sh", "-c", command);
const shell = async (chat) => (await chat.fetch("/api/orchestration/shell", { headers: { "x-t3-orchestration-protocol": "2" } })).json();
const chat = t3For(bruno.cookie); await chat.online;
const make = async (body, who: Person = bruno, space?: string) => who.api("projects", "POST", { name: "", goal: "", repos: [], ...body }, space);
const project = async (one: string) => (await shell(chat)).projects.find((p) => p.id === one);
const read = (thread: string) => new Promise<any>((r) => { const stop = chat.client.thread(thread, (c) => { r(c); setTimeout(() => stop()); }); });

// Making one.
check("it needs a name", (await make({ name: " " })).status === 400 && (await make({ name: "x".repeat(81) })).status === 400);
check("and repositories that are ones", (await make({ name: "Lamp", repos: ["ftp://nowhere"] })).status === 400 && (await make({ name: "Lamp", repos: Array(11).fill("https://git.example.test/a/b") })).status === 400);
check("what was refused leaves nothing", inside("ls /home/node/work").split("\n").every((name) => name !== "Lamp"));
const repo = `tables-${Date.now()}`, name = `Lamp: ${Date.now()}`, folder = name.replace(":", "");
const made = await make({ name, goal: "Light the north tower before spring." });
const one = made.body.id;
check("a project is made", made.status === 200 && /^project-[0-9a-f-]{36}$/.test(one), made);
const there = await project(one);
check("with a folder of its own, inside of the work folder", there?.title === name && there.workspaceRoot === `/home/node/work/${folder}` && inside(`stat -c %U '/home/node/work/${folder}' '/home/node/work/${folder}/AGENTS.md'`) === "node\nnode", there);
check("every harness reads the goal there", inside(`cat '/home/node/work/${folder}/AGENTS.md'`).includes("Light the north tower before spring.") && inside(`cat '/home/node/work/${folder}/CLAUDE.md'`) === "@AGENTS.md");
await until(async () => { const now = await read(one); return !now.working && now.messages.length > 1; });
const main = await read(one);
check("its main chat starts with the goal", main.messages[0]?.text === "Light the north tower before spring." && main.messages[1]?.role === "assistant", main);
check("another chat of it knows the goal too, and works in its folder", (await chat.ask("KNOWS Light the north tower", one)).text === "KNOWN true" && (await chat.ask('CALL shell {"command":"pwd","description":"x"}', one)).text.includes(`/work/${folder}`));
const loose = await chat.ask("KNOWS Light the north tower");
check("a chat outside of it does not", loose.text === "KNOWN false", loose);
const twin = (await make({ name })).body.id;
check("a second one with the same name has another folder, and waits for the person", (await project(twin)).workspaceRoot.endsWith(`${folder} (2)`) && (await read(twin)).messages.length === 0);

// In a folder of the person.
const own = `own-${Date.now()}`;
inside(`mkdir -p /home/node/work/${own}/deep && cd /home/node/work/${own} && echo mine > notes.txt && printf '# Ours\\n' > AGENTS.md`);
const inOwn = await make({ name: "Own", goal: "Sort it.", folder: own });
check("a folder that is there can be one, and nothing starts by itself", inOwn.status === 200 && (await project(inOwn.body.id)).workspaceRoot === `/home/node/work/${own}` && (await read(inOwn.body.id)).messages.length === 0, inOwn);
check("what was in it stays", inside(`cd /home/node/work/${own} && cat notes.txt && tail -1 AGENTS.md && grep -c 'Sort it.' AGENTS.md`) === "mine\n# Ours\n1");
check("it has one project", (await make({ name: "Own too", folder: own })).status === 409);
check("nor is it deleted with the one around it", (await bruno.api(`work/${own}`, "DELETE")).status === 409);
const nested = await make({ name: "Deep", goal: "Dig.", folder: `${own}/new`, isNew: true });
check("or a new one in another", nested.status === 200 && (await project(nested.body.id)).workspaceRoot === `/home/node/work/${own}/new`, nested);
check("only in the work folder", (await Promise.all(["..", "../repos", "/etc", ".ssh", `${own}/../..`, `${own}/.git`, "nowhere", "a\nb"].map((one) => make({ name: "Out", folder: one })))).every((r) => r.status === 400 || r.status === 409));
await make({ name: "x", folder: `${own}/deep` });
check("and a folder that has one in it stays too", (await bruno.api(`work/${own}`, "DELETE")).status === 409);

// Changing it.
inside(`printf '\\n# Notes\\n\\nUse blue.\\n' >> '/home/node/work/${folder}/AGENTS.md'`);
check("the goal can change", (await bruno.api(`projects/${one}`, "PATCH", { goal: "Light both towers." })).status === 204);
const text = inside(`cat '/home/node/work/${folder}/AGENTS.md'`);
check("and what others wrote there stays", text.includes("Light both towers.") && !text.includes("north tower") && text.endsWith("# Notes\n\nUse blue."), text);
const listed = async () => (await bruno.api("projects")).body.find((p) => p.id === one);
check("repositories are added without touching the goal", (await bruno.api(`projects/${one}`, "PATCH", { repos: [`git@git.example.test:tides/${repo}.git`] })).status === 204 && (await listed()).goal === "Light both towers." && (await listed()).repos[0]?.url === `https://git.example.test/tides/${repo}`, await listed());
check("its chats are told where they are", inside(`cat '/home/node/work/${folder}/AGENTS.md'`).includes(`/home/node/repos/git.example.test/tides/${repo}`) && inside("cat /catalog/repos").includes(`git.example.test/tides/${repo}`));
await Promise.all(["Light one tower.", "Light three towers."].map((goal) => bruno.api(`projects/${one}`, "PATCH", { goal })));
check("of two changes at once, assistants read the one that is shown", inside(`cat '/home/node/work/${folder}/AGENTS.md'`).includes((await listed()).goal));
await bruno.api(`projects/${one}`, "PATCH", { goal: "Light both towers." });
check("its main chat does not go to the finished ones by itself", !!(await shell(chat)).threads.find((t) => t.id === one).autoSettleDisabledAt);
check("another person has none of it", (await ana.api("projects")).body.every((p) => p.id !== one) && (await ana.api(`projects/${one}`, "PATCH", { goal: "x" })).status === 404 && !inside("true") && (await ana.api(`projects/${one}/archived`, "PUT", { archived: true })).status === 404);

// A chat that was outside goes in.
const moved = await call(bruno, "threads.moveWorkspace", { threadId: loose.id, target: { type: "project", projectId: one } });
check("a chat can go to a project", moved.exit?._tag === "Success" && (await shell(chat)).threads.find((t) => t.id === loose.id).projectId === one, moved);
check("and knows its goal from then on", await until(async () => (await chat.ask("KNOWS Light both towers", loose.id)).text === "KNOWN true", 5, 3));
check("the folder of a project is not deleted with the files", (await bruno.api(`work/${encodeURIComponent(folder)}`, "DELETE")).status === 409 && inside(`ls '/home/node/work/${folder}'`).includes("AGENTS.md"));

// Two projects with a page of the same name.
const publish = (where: string) => JSON.parse(inside(`mkdir -p '${where}/report' && echo '<p>${where}</p>' > '${where}/report/index.html' && cd '${where}' && sh /catalog/publish report`));
const pages = [`/home/node/work/${folder}`, `/home/node/work/${folder} (2)`, "/home/node/work"].map((where) => publish(where).link);
check("each has a page of its own", new Set(pages).size === 3 && publish(`/home/node/work/${folder}`).link === pages[0], pages);

// Archiving.
const task = (title: string, enabled: boolean, projectId = one) => call(bruno, "scheduledTasks.upsert", { id: `${title}-${one}`, title, prompt: "Look", enabled, projectId, schedule: { type: "fixed_time", timeOfDay: "03:00" }, workspaceStrategy: { type: "root" }, runtimeMode: "full-access", interactionMode: "default", modelSelection: model });
for (const [title, on, where] of [["on", true], ["off", false], ["other", true, "work"]] as const) { const said = await task(title, on, where); check(`routine "${title}"`, said.exit?._tag === "Success", said); }
const tasks = async () => {
  const ws = await call(bruno, "scheduledTasks.subscribe");
  return Object.fromEntries((ws.values?.[0] ?? ws.exit?.value).tasks.filter((t) => t.id.endsWith(one)).map((t) => [t.title, t.enabled]));
};
await chat.client.send(one, 'CALL shell {"command":"sleep 50","description":"x"}', "deepseek/deepseek-v4.1-flash");
await until(async () => (await read(one)).working);
const archive = (archived: boolean) => bruno.api(`projects/${one}/archived`, "PUT", { archived });
const both = await Promise.all([archive(true), archive(true)]); // as two people do
check("it is archived while it works", both.every(({ status }) => status === 204) && !!(await project(one)).archivedAt);
check("its work stops", await until(async () => !(await read(one)).working, 20));
const now = await tasks();
check("and its routines, not those of others", now.on === false && now.off === false && now.other === true, now);
check("its repositories are not kept up to date any more", !inside("cat /catalog/repos").includes(`tides/${repo}`));
check("twice is the same", (await archive(true)).status === 204);
check("it comes back", (await archive(false)).status === 204 && !(await project(one)).archivedAt);
const back = await tasks();
check("with what was on, and only that", back.on === true && back.off === false, back);
check("its repositories come back too", inside("cat /catalog/repos").includes(`tides/${repo}`));
const further = await chat.ask("still here", one);
check("and it goes on", further.text.includes("still here"), further);

// In a team space it is of everyone there.
for (const old of (await ana.api("me")).body.spaces) if (old.name === "Keepers") await ana.api(`spaces/${old.id}`, "DELETE");
const space = (await ana.api("spaces", "POST", { name: "Keepers" })).body.id;
await ana.api(`spaces/${space}/members`, "PUT", { email: "bruno@example.test", role: "viewer" });
check("who only reads does not make one", (await make({ name: "Dock" }, bruno, space)).status === 403);
const shared = (await make({ name: "Dock", goal: "Mend the dock." }, ana, space)).body.id;
check("the others see it", (await bruno.api("projects", "GET", undefined, space)).body.some((p) => p.id === shared) && (await bruno.api("projects")).body.every((p) => p.id !== shared));
const there2 = t3For(bruno.cookie, String(space)); await there2.online;
const first = await new Promise<any>((r) => { const stop = there2.client.thread(shared, (c) => { if (c.messages.length) { r(c.messages[0]); setTimeout(() => stop()); } }); });
check("and who wrote the goal", /^Ana\b.*: Mend the dock\.$/i.test(first.text), first);
await ana.api(`spaces/${space}`, "DELETE");
process.exit();
