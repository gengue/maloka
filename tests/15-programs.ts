// Apps that keep running: publishing, who gets in, what they reach, their data, and what happens when their owner leaves.
import { execSync } from "node:child_process";
import http from "node:http";
import { APP, PREFIX, check, docker, environment, login, realFetch, sql, type Person } from "./client.ts";

const [ana, bruno, carla] = await Promise.all(["ana", "bruno", "carla"].map((n) => login(`${n}@example.test`)));
const id = sql("select id from users where email = 'bruno@example.test'");
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Before the environment is on: it starts again when its integrations change.
sql("delete from connectors where slug in ('tides', 'minetide')");
const add = (who: Person, path: string, title: string) => who.api(path, "POST", { groupId: null, title, url: "http://llm:8090/mcp", access: path.startsWith("admin") ? "company" : "open", header: "Authorization", key: "the-key", kind: "mcp" });
const added = await add(ana, "admin/connectors", "Tides");
await ana.api(`admin/people/${id}/stop`, "POST"); // it starts again when its integrations change, so now and not later
for (let n = 0; n < 5 && (await bruno.api("work/x.txt", "PUT", { x: 1 })).status >= 300; n++) await wait(2000);
const inside = (command: string) => { try { return docker("exec", environment(id), "sh", "-c", command); } catch (e) { return `${e.stdout}${e.stderr}`; } };
execSync(`COPYFILE_DISABLE=1 tar -C tests/apps -cf - votes probe | docker exec -i ${environment(id)} tar -C /home/node/work -xf -`, { cwd: new URL("..", import.meta.url) });
for (const one of (await ana.api("admin/programs")).body) await ana.api(`admin/programs/${one.id}`, "DELETE");
const publish = (rest) => { const out = inside(`cd /home/node/work && sh /catalog/publish ${rest}`); try { return JSON.parse(out); } catch { return { out }; } };

// The way in, as a browser goes: our page, its frame, then the app with a cookie of its own.
const host = new URL(APP).host;
const own = (share) => `http://app-${share}.${host}`;
const raw = (share, path: string, { method = "GET", headers = {}, body }: { method?: string; headers?: Record<string, unknown>; body?: string } = {}) => new Promise<any>((resolve, reject) => {
  const req = http.request({ host: "127.0.0.1", port: new URL(APP).port, path, method, headers: { host: new URL(own(share)).host, ...headers } }, (res) => {
    let text = "";
    res.on("data", (part) => (text += part)).on("end", () => resolve({ status: res.statusCode, headers: res.headers, text }));
  });
  req.on("upgrade", (res, socket) => resolve({ status: res.statusCode, socket })).on("error", reject).end(body);
});
const page = (who: Person, share, more = "") => realFetch(`${APP}/shared/${share}${more}`, { redirect: "manual", headers: { cookie: who.cookie } });
const ticket = async (who: Person, share, more?: string) => (await (await page(who, share, more)).text()).match(/<iframe src="([^"]+)"/)?.[1].replaceAll("&amp;", "&");
const visit = async (who: Person, share) => (await enter(who, share))!;
/** A way to ask the app as this person, or nothing for whom it does not open. */
async function enter(who: Person, share) {
  const at = await ticket(who, share);
  if (!at) return null;
  const { headers } = await raw(share, new URL(at).pathname + new URL(at).search);
  const cookie = headers["set-cookie"][0].split(";")[0];
  return (path: string, more: { method?: string; headers?: object; body?: string } = {}) => raw(share, path, { ...more, headers: { cookie, ...more.headers } });
}

// Publishing.
const votes = publish('votes "Lunch votes"');
const share = votes.link?.split("/").at(-1);
check("the assistant puts an app behind a link, only for its person", votes.version === 1 && votes.access === "private" && !votes.waiting, votes);
const his = await visit(bruno, share);
const cast = await his!("/api/votes", { method: "POST", body: "Soup" });
check("it runs, knows who is looking and keeps what they enter", cast.status === 200 && JSON.parse(cast.text).votes[0].n === 1, cast);
check("nobody else opens it, not even an administrator", (await page(ana, share)).status === 404 && (await enter(ana, share)) === null);
check("the list has it", (await bruno.api("shares")).body.mine.some((s) => s.kind === "app" && s.title === "Lunch votes"));

// Who gets in.
const give = (access, people: any[] = [], what = share) => bruno.api(`shares/${what}`, "PATCH", { access, people });
await give("people", ["carla@example.test"]);
const hers = await visit(carla, share);
check("shared with someone, their vote is their own", JSON.parse((await hers("/api/votes", { method: "POST", body: "Curry" })).text).votes.length === 2);
check("still not for others", (await enter(ana, share)) === null);
check("never for people outside the company", (await give("anyone")).status === 400);
check("without the cookie there is nothing", (await raw(share, "/api/votes")).status === 401);
const old = await ticket(carla, share);
check("a ticket for one app opens no other", (await raw("a".repeat(26), new URL(old!).pathname + new URL(old!).search)).status === 401);
check("opened on its own, it goes to our page and back to the same place", (await raw(share, "/a?b=1", { headers: { "sec-fetch-dest": "document" } })).headers.location === `${APP}/shared/${share}?to=%2Fa%3Fb%3D1`);
check("our page sends nobody elsewhere", new URL((await ticket(bruno, share, "?to=//evil.test"))!).searchParams.get("to") === "/");
const neighbour = { "sec-fetch-site": "same-site", "sec-fetch-mode": "cors", origin: own("b".repeat(26)) };
check("another app cannot act in it as the person", (await his("/api/votes", { method: "POST", body: "Fish", headers: neighbour })).status === 403 && (await his("/api/votes", { headers: { ...neighbour, origin: "" } })).status === 403);
check("nor in the product", (await realFetch(`${APP}/company/me`, { method: "PATCH", body: "{}", headers: { cookie: bruno.cookie, ...neighbour } })).status === 403);
await give("private");
check("no longer shared, it closes at once", (await hers("/api/votes")).status === 401);

// Versions.
inside("cd /home/node/work/votes && cp server.js good.js && echo 'require(\"fs\").rmSync(process.env.DATA_DIR + \"/votes.db\"); console.log(\"tide-9\"); process.exit(1)' > server.js");
const broken = publish('votes "Lunch votes" carla@example.test');
check("a version that does not start says why", broken.error?.includes("tide-9"), broken);
check("and the earlier one is back, with the data that the new one deleted", JSON.parse((await his("/api/votes")).text).votes.length === 2);
check("nor does anyone new get in with it", (await enter(carla, share)) === null);
inside("cd /home/node/work/votes && cp good.js server.js && sed -i 's/Friday/Monday/' server.js");
const third = publish("votes");
check("the next good one keeps the link and the data", third.link === votes.link && (await his("/")).text.includes("Monday") && JSON.parse((await his("/api/votes")).text).votes.length === 2, third);
check("a person goes back to an earlier version", (await bruno.api(`programs/${share}`, "PATCH", { version: 1 })).status === 204 && (await his("/")).text.includes("Friday"));
check("the assistant reads what it wrote, and gets its files back", inside("sh /catalog/publish --logs votes").includes("lunch is ready") && inside("cd /tmp && rm -rf votes && sh /catalog/publish --code votes && ls votes").includes("app.json"));
for (const [name, text] of [["no start", "{}"], ["an address inside", '{"start":"x","hosts":["10.0.0.1"]}']])
  check(`refused: ${name}`, (inside(`mkdir -p /home/node/work/bad && echo '${text}' > /home/node/work/bad/app.json`), publish("bad")).error?.startsWith("app.json"));
inside(`cd /home/node/work && mkdir -p stuck && echo '{"start":"node s.js"}' > stuck/app.json && echo '<script>let a = 1</script><script>let b = "x" y</script>' > stuck/index.html`);
check("refused: a page whose script the browser cannot read", publish("stuck").error?.includes("index.html"));

// Data.
await his("/api/votes", { method: "POST", body: "Bread" });
const copies = (await bruno.api(`programs/${share}`)).body.copies;
check("there is a copy of the data from before the last change", copies.some((c) => c.name === "before-update"), copies);
await bruno.api(`programs/${share}`, "PATCH", { copy: "before-update" });
check("restored, the data is as it was then", !(await his("/api/votes")).text.includes("Bread"));
await bruno.api(`programs/${share}`, "PATCH", { copy: "before-restore" });
check("and that can be undone", (await his("/api/votes")).text.includes("Bread"));
check("copies have no other names", (await bruno.api(`programs/${share}`, "PATCH", { copy: "../../1/code" })).status === 404);

// Left alone while the rest goes on: one sleeps, the other one was allowed to stay on.
inside("cd /home/node/work && cp -r votes asleep && cp -r probe awake");
const containerOf = (what) => `${PREFIX}-app-${sql(`select id from programs where share_id = '${what}'`)}`;
const isOn = (what) => docker("ps", "-q", "--filter", `name=^${containerOf(what)}$`) !== "";
const until = async (is, ms = 100_000) => { for (const end = Date.now() + ms; Date.now() < end; await wait(1000)) if (await is()) return true; return false; };
const asleep = publish('asleep "Asleep"').link.split("/").at(-1);
await (await visit(bruno, asleep))("/api/votes", { method: "POST", body: "Dream" });
const awake = publish('awake "Awake"').link.split("/").at(-1);
await bruno.api(`programs/${awake}`, "PATCH", { allowed: { hosts: [], integrations: [], ai: false, alwaysOn: true } });
await (await visit(bruno, awake))("/");
docker("kill", containerOf(awake));

// What a hostile app reaches.
const probe = publish('probe "Probe"');
const its = probe.link?.split("/").at(-1);
check("an app that asks for more says that the person has to allow it", probe.version === 1 && probe.waiting, probe);
const see = await visit(bruno, its);
const run = async (command: string) => (await see("/run", { method: "POST", body: command })).text.trim();
const code = (rest) => run(`curl -s -m 8 -o /dev/null -w '%{http_code} %{http_connect}' ${rest}`);
const auth = '-H "Authorization: Bearer $PLATFORM_KEY" -H "content-type: application/json"';
const tide = `$PLATFORM_URL/connectors/tides ${auth} -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"next_tide"}}'`;
const ai = `$PLATFORM_URL/api/v1/chat/completions ${auth} -d '{"model":"deepseek/deepseek-v4.1-flash","messages":[{"role":"user","content":"hi"}]}'`;
check("before that, it reaches nothing", (await code("https://example.com")).endsWith("403") && (await code(tide)).startsWith("403") && (await code(ai)).startsWith("403"));
const allow = (allowed) => bruno.api(`programs/${its}`, "PATCH", { allowed });
check("the assistant cannot allow it itself", inside(`curl -s -o /dev/null -w '%{http_code}' --noproxy '*' -X PATCH http://platform:8080/company/programs/${its} -H "Authorization: Bearer $OPENROUTER_API_KEY" -d '{}'`) === "401");
await allow({ hosts: ["example.com", "example.org"], integrations: ["tides"], ai: true, alwaysOn: false });
check("allowed, it reaches that", (await code("https://example.com")).startsWith("200") && (await run(`curl -s ${tide}`)).includes("noon") && (await code(ai)).startsWith("200"), [await code("https://example.com"), await run(`curl -s ${tide}`), await code(ai)]);
const itsPass = await run("echo $PLATFORM_KEY");
check("its pass is worth nothing from outside", itsPass.startsWith("app") && (await realFetch(`${APP}/computer/api/v1/models`, { headers: { authorization: `Bearer ${itsPass}` } })).status === 401);
check("and nothing that it never asked for", (await code("https://example.org")).endsWith("403"));
const before = Number(sql("select count(*) from usage where program_id is not null"));
sql(`insert into usage (user_id, model, input_tokens, output_tokens, usd, program_id) select ${id}, 'x', 0, 0, 1, id from programs where share_id = '${its}'`);
check("its AI stops at its own daily limit", before > 0 && (await code(ai)).startsWith("402"));
sql("delete from usage where model = 'x'");
for (const [name, command] of [
  ["the internet by itself", "curl -s -m 4 --noproxy '*' https://1.1.1.1 && echo OUT"],
  ["names outside, a way to send things out", "getent hosts example.com && echo OUT"],
  ["the server's own services", "for h in postgres:5432 host.docker.internal:22; do curl -s -m 3 -p -x http://platform:8091 telnet://$h && echo OUT; done"],
  ["another environment", `for n in $(seq 0 40); do curl -s -m 0.2 --noproxy '*' http://10.${process.env.SUBNET ?? 213}.0.$n:3773 && echo OUT; done`],
  ["what assistants can do", `curl -s --noproxy '*' ${auth} -T /app/app.json $PLATFORM_URL/pages/x | grep link && echo OUT`],
  ["the list of what assistants see", `curl -s --noproxy '*' ${auth} $PLATFORM_URL/pages/votes?code | grep -v error && echo OUT`],
  ["places to write", "touch /app/x /etc/x /usr/x 2>/dev/null && echo OUT"],
  ["Docker", "ls /var/run/docker.sock 2>/dev/null && echo OUT"],
  ["files or secrets of the owner", "ls /handoff/token /catalog /company 2>/dev/null | grep . && echo OUT; env | grep -i -E 'openrouter|secret|postgres' && echo OUT"],
  ["root", "id -u | grep -x 0 && echo OUT; grep -E 'CapEff:.*[1-9a-f]' /proc/self/status && echo OUT"],
]) check(`it does not reach ${name}`, !(await run(command)).includes("OUT"), await run(command));
check("it cannot take all the memory", !(await run(`node -e 'const a=[];for(;;)a.push(Buffer.alloc(1<<26,1))' ; echo end`)).includes("OUT") && Number(docker("inspect", "-f", "{{.HostConfig.Memory}}", `${PREFIX}-app-${sql(`select id from programs where share_id = '${its}'`)}`)) === 512 * 2 ** 20);

const seen = JSON.parse((await see("/headers", { headers: { "x-user-email": "ana@example.test", x_user_email: "ana@example.test", cookie: "" } }).then((r) => (r.status === 401 ? visit(bruno, its).then((v) => v("/headers", { headers: { "x-user-email": "ana@example.test", x_user_email: "ana@example.test" } })) : r))).text);
check("nobody can say they are someone else", seen["x-user-email"] === "bruno@example.test" && !seen["x_user_email"], seen);
check("it never sees our cookies", !JSON.stringify(seen).includes("ws_"), seen);
const set = (await see("/set")).headers;
check("nor sets them, or loosens how it is shown", set["set-cookie"].length === 1 && !/domain/i.test(set["set-cookie"][0]) && set["content-security-policy"].startsWith("sandbox") && !set["x-frame-options"], set);

// Shared, it has only what everyone has.
await give("company", [], its);
const team = sql("insert into groups (name) values ('Tide readers') on conflict (name) do update set name = excluded.name returning id").split("\n")[0];
sql(`insert into group_members (group_id, user_id) values (${team}, ${id}) on conflict do nothing`);
sql(`update connectors set group_id = ${team} where slug = 'tides'`);
check("shared, what is only for the owner's team stays with the owner", (await code(tide)).startsWith("403"));
await give("private", [], its);
check("alone again, it works", (await code(tide)).startsWith("200"));
await give("company", [], its);
sql(`update connectors set group_id = null where slug = 'tides'`);
sql(`delete from groups where id = ${team}`);

// What stays open ends with access. It is looked at every 30 seconds.
const line = await (await visit(carla, its))("/ws", { headers: { connection: "Upgrade", upgrade: "echo" } });
const closed = new Promise<any>((r) => line.socket.on("close", () => r(true)).on("error", () => r(true)).resume());
await give("private", [], its);
check("an open connection is closed when access ends", line.status === 101 && (await Promise.race([closed, wait(40_000)])) === true);

// Staying on, sleeping and keeping.
check("without visitors an app sleeps", await until(() => !isOn(asleep)));
check("the next visitor wakes it, with its data", (await (await visit(bruno, asleep))("/api/votes")).text.includes("Dream"));
check("one that may stay on does, and comes back when it breaks", isOn(awake));
check("there is a copy of every day", await until(async () => (await bruno.api(`programs/${share}`)).body.copies.some((c) => /^\d{4}-/.test(c.name)), 40_000), (await bruno.api(`programs/${share}`)).body.copies);
docker("exec", containerOf(awake), "sh", "-ec", "for n in 1 2; do fallocate -l 600M /home/node/data/$n; done"); // written with dd, it can take more memory than an app has
const told = async () => (await bruno.api(`programs/${awake}`)).body.note;
const full = await until(async () => !isOn(awake) && (await told()).includes("space"), 40_000);
check("an app that fills its space is turned off, and says why", full, { on: isOn(awake), note: await told() });

// What it was allowed ends when it is taken back, also in a connection that is open.
await see("/"); await allow({ hosts: ["example.com"], integrations: [], ai: false, alwaysOn: false });
const tunnel = run(`node -e 'const u=new URL(process.env.HTTPS_PROXY),n=require("net"),t=Date.now();const s=n.connect(u.port,u.hostname,()=>s.write("CONNECT example.com:443 HTTP/1.1\\r\\nHost: example.com:443\\r\\nProxy-Authorization: Basic "+Buffer.from(decodeURIComponent(u.username+":"+u.password)).toString("base64")+"\\r\\n\\r\\n"));s.on("data",(d)=>console.log(String(d).slice(9,12)));s.on("close",()=>console.log("closed",Math.round((Date.now()-t)/1000)));'`);
await wait(1500); await allow({ hosts: [], integrations: [], ai: false, alwaysOn: false });
const ended = await tunnel;
check("a connection to a site ends once the site is not allowed", /^200\s+closed (1[0-3])$/.test(ended), ended);

// Administrators, and an owner who leaves.
const all = async () => (await ana.api("admin/programs")).body;
const number = (await all()).find((p) => p.title === "Lunch votes").id;
const manage = (body, who = ana, method = "PATCH") => who.api(`admin/programs/${number}`, method, body);
check("only administrators see every app", (await bruno.api("admin/programs")).status === 403 && (await manage({ off: true }, bruno)).status === 403);
await manage({ off: true });
check("turned off, it does not open", (await his("/api/votes")).status === 503 && !(await all()).find((p) => p.id === number).on);
await manage({ off: false });
check("turned on, it does", (await his("/api/votes")).status === 200);
await give("company");
const hersToo = await visit(carla, share);
const container = `${PREFIX}-app-${sql(`select id from programs where share_id = '${its}'`)}`;
const leftover = (command: string) => { try { return docker("exec", container, "sh", "-c", command); } catch (e) { return String(e.stdout); } };
await see("/"); // on, or there would be nothing to try
const passOf = (what) => docker("exec", containerOf(what), "sh", "-c", "echo $PLATFORM_KEY").trim();
const oldPass = passOf(share);
await ana.api(`admin/people/${id}`, "PATCH", { disabled: true });
check("when its owner leaves it stops for everyone", (await hersToo("/api/votes")).status === 401 && (await page(carla, share)).status === 404);
check("and the pass of what still runs is worth nothing", leftover("curl -s -o /dev/null -w '%{http_code}' " + ai) === "401");
check("an administrator gives it to someone else", (await manage({ owner: "carla@example.test" })).status === 204 && JSON.parse((await (await visit(carla, share))("/api/votes")).text).votes.length === 2);
check("with a pass that its earlier owner never saw", oldPass.startsWith("app") && passOf(share) !== oldPass && docker("exec", containerOf(share), "sh", "-c", `curl -s -o /dev/null -w "%{http_code}" --noproxy "*" -H "Authorization: Bearer ${oldPass}" $PLATFORM_URL/api/v1/models`) === "401");
check("who decides again what it may reach", sql(`select allowed from programs where id = ${number}`) === "{}" && (await carla.api("shares")).body.mine.some((s) => s.id === share));
await ana.api(`admin/people/${id}/data`, "DELETE");
check("deleting someone's data takes the apps they still had", !(await all()).some((p) => p.title === "Probe") && !docker("ps", "-aq", "--filter", `name=${PREFIX}-app-`).includes("\n"));
await carla.api(`shares/${share}`, "DELETE");
check("deleted, nothing of it stays", !docker("ps", "-aq", "--filter", `label=${PREFIX}=app`) && !docker("volume", "ls", "-q", "--filter", `label=${PREFIX}=data`) && !docker("network", "ls", "-q", "--filter", `label=${PREFIX}=app`));
await ana.api(`admin/people/${id}`, "PATCH", { disabled: false });
if (added.body?.id) await ana.api(`admin/connectors/${added.body.id}`, "DELETE");
sql("delete from connectors where slug in ('tides', 'minetide')");
process.exit();
