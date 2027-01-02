// Working together: team spaces and their roles, links to files and chats, what administrators set for everyone, and leaving. Needs tests/compose.yaml, after 5-company.ts.
import { APP, call, check, docker, environment, login, PREFIX, socket, sql, t3For, threads, wait, type Person } from "./client.ts";

const [ana, bruno, carla] = await Promise.all(["ana", "bruno", "carla"].map((n) => login(`${n}@example.test`)));
const me = async (who: Person, space?: string | number) => (await who.api("me", "GET", undefined, space)).body;
const inside = (id: string | number, cmd: string) => { try { return docker("exec", environment(id), "sh", "-c", cmd); } catch (e) { return `exit ${e.status} ${e.stdout}`; } };
for (const who of [ana, bruno, carla]) for (const s of (await me(who)).spaces) if (s.role === "owner") await who.api(`spaces/${s.id}`, "DELETE");
sql("delete from shares; delete from settings where key <> 'backup'");

// Who is in a space.
const space = (await ana.api("spaces", "POST", { name: "Harbor crew" })).body.id;
const member = (who: Person, email: string, role: string) => who.api(`spaces/${space}/members`, "PUT", { email: `${email}@example.test`, role });
check("whoever makes a space owns it", (await me(ana, space)).space?.role === "owner", await me(ana, space));
check("others do not see it", (await bruno.api(`spaces/${space}`)).status === 404 && (await bruno.api("me", "GET", undefined, space)).status === 404);
check("nor reach its T3 Code", (await fetch(`${APP}/api/orchestration/shell?space=${space}`, { headers: { cookie: bruno.cookie } })).status === 404);
await member(ana, "bruno", "editor"); await member(ana, "carla", "viewer");
check("members find it among theirs", (await me(bruno)).spaces.some((s) => s.id === space && s.role === "editor"));
check("only owners decide who is in", (await member(bruno, "carla", "owner")).status === 403 && (await member(carla, "carla", "editor")).status === 403);
check("an owner has to remain", (await member(ana, "ana", "viewer")).status === 409 && (await member(ana, "ana", "")).status === 409);
check("nobody unknown is added", (await member(ana, "nobody", "viewer")).status === 404);

// Working in it.
const a = t3For(ana.cookie, space); await a.online;
const { id: chat } = await a.ask("Ana: the first tide");
const b = t3For(bruno.cookie, space); await b.online;
const reply = await b.ask("Bruno: the second tide", chat);
check("two people talk in one chat", reply.text.includes("the second tide"), reply);
const own = t3For(bruno.cookie); await own.online;
check("it stays out of their own chats", !(await threads(own.client)).some((t) => t.id === chat) && (await threads(b.client)).some((t) => t.id === chat));
await bruno.api(`spaces/${space}`, "PATCH", { name: "Harbor crew", about: "Later." });
await bruno.api(`spaces/${space}`, "PATCH", { about: "We only speak about tides." }); // its name stays
const rules = inside(space, "cat /etc/claude-code/CLAUDE.md");
inside(space, "echo high > /home/node/work/tides.txt"); // downloaded below
check("its assistant knows the team", rules.includes("We only speak about tides.") && rules.includes("bruno@example.test"), rules);
check("someone who can read cannot change it", (await carla.api(`spaces/${space}`, "PATCH", { name: "x", about: "x" })).status === 403 && (await carla.api("export", "GET", undefined, space)).status === 403);

check("nor spend its money on a skill", (await carla.api("catalog/draft/skill", "POST", { chat: "x" }, space)).status === 403 && (await bruno.api("catalog/draft/skill", "POST", { chat: "x" }, space)).body.title === "Lamp watch");

const c = t3For(carla.cookie, space); await c.online;
check("someone who can read sees the chat", (await threads(c.client)).some((t) => t.id === chat));
const refused = await call(carla, "orchestration.dispatchCommand", { type: "thread.archive", commandId: "x1", threadId: chat }, space);
check("and T3 Code refuses their changes", refused?.exit?._tag === "Failure" && /scope|denied|authoriz|permission/i.test(JSON.stringify(refused)), refused);
const shell = await call(carla, "projects.writeFile", { cwd: "/home/node/work", relativePath: "x.txt", contents: "x" }, space);
check("also to its files", shell?.exit?._tag === "Failure" && inside(space, "ls /home/node/work/x.txt").startsWith("exit"), shell);

const open = socket(`${APP.replace("http", "ws")}/ws?orchestrationProtocol=2&space=${space}`, carla.cookie);
await new Promise<any>((r, no) => { open.onopen = r; open.onerror = no; });
const closed = new Promise<any>((r) => { open.onclose = () => r(true); setTimeout(() => r(false), 8000); });
await member(ana, "carla", "");
check("taking someone out closes what they have open", await closed);
check("and the door", (await carla.api("me", "GET", undefined, space)).status === 404);

// Skills and spending belong to the space.
const tide = (await bruno.api("catalog")).body.items.find((i) => i.slug === "tide-table");
await bruno.api(`catalog/${tide.id}/mine`, "PUT", undefined, space);
check("a skill added in the space is the space's", inside(space, "ls /catalog/skills").includes("tide-table"));
await ana.api("catalog", "POST", { groupId: null, kind: "bot", slug: "buoy", title: "Buoy", description: "Floats", body: "You float.", publish: true });
const buoy = async (who: Person) => (await who.api("catalog?brief", "GET", undefined, space)).body.items.find((i) => i.slug === "buoy");
await bruno.api(`catalog/${(await buoy(bruno)).id}/pin`, "PUT", undefined, space);
check("a bot pinned in the space is pinned only for who did it", (await buoy(bruno)).pinned && !(await buoy(ana)).pinned);
await ana.api(`catalog/${(await buoy(ana)).id}`, "DELETE");
const room = await bruno.api("room", "GET", undefined, space);
check("a member sees how much its files take, and nobody else", room.body.used > 0 && room.body.total >= 0 && (await carla.api("room", "GET", undefined, space)).status === 404, room);
check("its spending is its own", Number(sql(`select count(*) from usage where user_id = ${space}`)) > 0 && (await bruno.api("usage", "GET", undefined, space)).body.some((day) => day.usd > 0));

// Links.
const share = (who: Person, ask, body, inSpace?) => fetch(`${APP}/company/shares?${new URLSearchParams(ask)}`, { method: "POST", body, headers: { cookie: who.cookie, "content-type": "application/octet-stream", ...(inSpace && { "x-space": String(inSpace) }) } });
const see = (who: Person | null, id: string | number) => fetch(`${APP}/shared/${id}`, { headers: who ? { cookie: who.cookie } : {}, redirect: "manual" });
const first = await (await share(bruno, { kind: "file", source: "tides.csv", title: "tides.csv", access: "people", with: "ana@example.test" }, "high,low")).json();
check("a link opens for who was chosen", (await see(ana, first.id)).status === 200 && (await see(bruno, first.id)).status === 200);
check("and for nobody else", (await see(carla, first.id)).status === 404 && [302, 303].includes((await see(null, first.id)).status));
check("it appears among what was shared with them", (await ana.api("shares")).body.others.some((s) => s.id === first.id) && !(await carla.api("shares")).body.others.some((s) => s.id === first.id));
const second = await (await share(bruno, { kind: "file", source: "tides.csv", title: "tides.csv", access: "company" }, "new")).json();
check("sharing again keeps the link", second.id === first.id && await (await see(carla, first.id)).text() === "new");
check("nobody else changes it", (await carla.api(`shares/${first.id}`, "DELETE")).status === 404);
check("a link for anyone needs the server's permission", (await share(bruno, { kind: "file", source: "x", title: "x", access: "anyone" }, "x")).status === 400);
await bruno.api(`shares/${first.id}`, "DELETE");
check("it can be taken back", (await see(ana, first.id)).status === 404);
const page = await (await share(bruno, { kind: "file", source: "a.html", title: "a.html", access: "company" }, "<script>1</script>")).json();
const viewer = await (await see(ana, page.id)).text();
const framed = await fetch(viewer.match(/<iframe src="([^"]+)"/)![1]);
const policy = framed.headers.get("content-security-policy");
check("a shared page runs its code away from anyone's session, and cannot reach other sites", (await framed.text()) === "<script>1</script>" && policy!.startsWith("sandbox allow-scripts") && policy!.includes("default-src 'none'") && !policy!.includes("same-origin"), policy);
check("it cannot be opened outside of its frame", (await fetch(framed.url, { headers: { "sec-fetch-dest": "document" }, redirect: "manual" })).status === 303);
const talk = await (await share(bruno, { kind: "chat", source: chat, title: "Tides", access: "company" }, "> hi\n\n**Noon** <img src=x onerror=alert(1)>", space)).json();
const text = await (await see(ana, talk.id)).text();
check("a shared chat reads like a page", text.includes("<strong>Noon</strong>") && !text.includes("onerror"), text);

// What everyone sees.
check("a member sets nothing for the others", (await bruno.api("admin/settings", "PUT", { announcement: "x" })).status === 403);
await ana.api("admin/settings", "PUT", { announcement: "The harbor closes at six.", prompts: [{ title: "Tides", text: "When is high tide?" }] });
check("an announcement and prompts reach everyone", (await me(bruno)).announcement.text.includes("closes at six") && (await me(bruno)).prompts[0]?.title === "Tides");

// Whose this is.
const logo = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const reads = async (link: string) => (await see(carla, link)).text();
check("without a company, a shared page says the product", (await reads(talk.id)).includes("<span>Maloka</span>"));
check("a logo has to be a picture", (await ana.api("admin/settings", "PUT", { company: { name: "x", logo: "data:image/svg+xml;base64,PHN2Zy8+" } })).status === 400 && (await ana.api("admin/settings", "PUT", { company: { name: "x", logo: "https://example.test/a.png" } })).status === 400);
await ana.api("admin/settings", "PUT", { company: { name: " Harbor <b>& Sons ", logo } });
check("the company's name and logo reach everyone", (await me(bruno)).company.name === "Harbor <b>& Sons" && (await me(bruno)).company.logo === logo);
for (const [what, link] of [["a shared chat", talk.id], ["a shared page", page.id]]) {
  const shown = await reads(link!);
  check(`${what} shows both, with no code in the name`, shown.includes("Harbor &lt;b&gt;&amp; Sons") && shown.includes(`<img src="data:image/png;base64,`), shown.slice(0, 3000));
}
await ana.api("admin/settings", "PUT", { company: { name: "", logo: "" } });
check("and they can be taken away", (await me(bruno)).company.logo === "" && (await reads(talk.id)).includes("<span>Maloka</span>"));
const models = (await ana.api("admin/models")).body;
check("the models on offer have prices", models.chosen.length > 0 && models.offered?.length > 0 && models.offered.every((m) => m.input > 0 && m.output > 0), models);
check("only models that exist can be chosen", (await ana.api("admin/settings", "PUT", { models: ["no/such"] })).status === 400);
const other = models.offered.find((m) => !models.chosen.includes(m.id)) ?? models.offered[0];
// A change of models starts Bruno's assistant again, so this waits for it.
const inCatalog = async (id: string | number, name: string) => {
  for (let n = 0; ; n++) {
    const file = inside(id, `cat /catalog/${name}`);
    if (file.startsWith("{") || n > 60) return JSON.parse(file);
    await new Promise((r) => setTimeout(r, 500));
  }
};
const brunoId = sql("select id from users where email = 'bruno@example.test'");
check("a chosen one reaches people", (await ana.api("admin/settings", "PUT", { models: [other.id, ...models.chosen.filter((m) => m !== other.id)] })).status === 204 && (await inCatalog(brunoId, "opencode.json")).model === `openrouter/${other.id}`);
await ana.api("admin/settings", "PUT", { models: models.chosen });

// A name of the company's own for a model, wherever people pick one.
const named = async (id: string | number) => (await inCatalog(id, "opencode.json")).providers.openrouter.models;
const usual = models.chosen[0];
check("an administrator does, and an unknown model is left out", (await ana.api("admin/settings", "PUT", { modelNames: { [usual]: " Harbor AI ", "no/such": "Ghost" } })).status === 204 && JSON.stringify((await ana.api("admin/models")).body.names) === JSON.stringify({ [usual]: "Harbor AI" }));
// Of a model that is not in use now.
sql(`update settings set value = value || '{"gone/model": "Pier AI"}' where key = 'model-names'`);
await ana.api("admin/settings", "PUT", { modelNames: { [usual]: "Harbor AI" } });
const names = (await ana.api("admin/models")).body.names;
check("naming one keeps the others' names", names[usual] === "Harbor AI" && names["gone/model"] === "Pier AI", names);
const offered = await named(brunoId);
check("but only a model in use is offered", !offered["gone/model"], offered);
await ana.api("admin/settings", "PUT", { modelNames: { "gone/model": "" } });
check("an empty name gives back the provider's", !("gone/model" in (await ana.api("admin/models")).body.names));
check("the name reaches everyone", offered[usual]?.name === "Harbor AI" && !offered["no/such"], offered);

// What new chats start with: the harness and its model.
const begin = async (who: Person, start) => (await who.api("admin/settings", "PUT", { start })).status;
const startsWith = async () => { const { settings } = await inCatalog(brunoId, "t3/policy.json"); return [settings.defaultModelSelection.value.instanceId, settings.fallbackModelSelection.value.instanceId, settings.defaultModelSelection.locked].join(); };
check("nor an administrator one that is not there", (await begin(ana, { harness: "no such", model: "x" })) === 400 && (await begin(ana, { harness: "claudeAgent", model: "" })) === 400);
check("chats start with the chosen harness, and with the company's without an account there", (await begin(ana, { harness: "claudeAgent", model: "claude-opus-5-6" })) === 204 && (await startsWith()) === "claudeAgent,opencode,false", await startsWith());
check("and with the company's again", (await begin(ana, { harness: "opencode", model: usual })) === 204 && (await startsWith()) === "opencode,opencode,false", await startsWith());

// T3 Code's experiments: on for everyone, who can change them unless an administrator locks them.
// What chats start with just changed, so his T3 Code starts again, and a call may reach the one that is going.
const labs = async () => (await call(bruno, "server.getSettings", {}).catch(() => undefined))?.exit?.value;
const turn = (patch) => call(bruno, "server.updateSettings", { patch }).catch(() => undefined);
const usually = await wait(labs);
check("experiments are on for everyone", usually?.threadGroupsEnabled && usually.backgroundCompactionEnabled && usually.deleteOldToolCalls && !usually.guestSharingEnabled, usually);
check("and one turns them off for oneself", await wait(async () => (await turn({ backgroundCompactionEnabled: false }))?.exit?._tag === "Success" && (await labs())?.backgroundCompactionEnabled === false));
const lab = async (who: Person, labs) => (await who.api("admin/settings", "PUT", { labs })).status;
check("a member decides none for the others, and nobody one that is not there", (await lab(bruno, { deleteOldToolCalls: { on: false, locked: true } })) === 403 && (await lab(ana, { guestSharingEnabled: { on: true, locked: false } })) === 400);
check("an administrator decides one, and the rest stay", (await lab(ana, { threadGroupsEnabled: { on: false, locked: true } })) === 204 && JSON.stringify((await ana.api("admin/settings")).body.labs) === JSON.stringify({ backgroundCompactionEnabled: { on: true, locked: false }, deleteOldToolCalls: { on: true, locked: false }, threadGroupsEnabled: { on: false, locked: true } }));
const later = await wait(async () => { const now = await labs().catch(() => undefined); return now?.threadGroupsEnabled === false && now; }, 90);
check("it reaches assistants that are on, and what a person chose stays", later && later.backgroundCompactionEnabled === false && later.deleteOldToolCalls, later);
check("nobody changes what is locked", (await turn({ threadGroupsEnabled: true }))?.exit?._tag === "Failure" && (await labs()).threadGroupsEnabled === false);

// One's own.
const files = await fetch(`${APP}/company/export?space=${space}`, { headers: { cookie: ana.cookie } });
check("the files download together", files.headers.get("content-type") === "application/x-tar" && Buffer.from(await files.arrayBuffer()).includes("work/tides.txt"));
const back = await login("bruno@example.test", `/shared/${talk.id}`);
check("signing in leads to the page one wanted", back.landed === `${APP}/shared/${talk.id}`, back.landed);

// Leaving.
const id = sql("select id from users where email = 'carla@example.test'");
check("data stays while someone has access", (await ana.api(`admin/people/${id}/data`, "DELETE")).status === 409);
const pixel = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
await fetch(`${APP}/company/me/background`, { method: "PUT", headers: { cookie: carla.cookie }, body: pixel });
const photos = () => sql(`select count(*) from backgrounds where photo is not null and user_id = ${id}`);
const hadPhoto = photos();
await ana.api(`admin/people/${id}`, "PATCH", { disabled: true });
const volumes = () => docker("volume", "ls", "-q").split("\n").filter((v) => v.startsWith(`${PREFIX}-`) && v.endsWith(`-${id}`));
const before = volumes();
check("and goes when an administrator deletes it", before.length > 0 && (await ana.api(`admin/people/${id}/data`, "DELETE")).status === 204 && volumes().length === 0, [before, volumes()]);
check("with the photo behind their chats", hadPhoto === "1" && photos() === "0", [hadPhoto, photos()]);
await ana.api(`admin/people/${id}`, "PATCH", { disabled: false });
check("deleting a space removes it for everyone", (await bruno.api(`spaces/${space}`, "DELETE")).status === 403 && (await ana.api(`spaces/${space}`, "DELETE")).status === 204 && (await me(bruno)).spaces.every((s) => s.id !== space) && docker("ps", "-aq", "--filter", `name=^${environment(space)}$`) === "");
sql("delete from shares; delete from settings where key <> 'backup'");
setTimeout(() => process.exit(), 200);
