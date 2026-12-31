// Sign-in, one environment per person, isolation, catalog, groups, limits and administration. Needs tests/compose.yaml.
import { readFileSync } from "node:fs";
import { APP, check, environment, docker, login, sql, SUBNET, t3For, threads, type Person } from "./client.ts";

const [ana, bruno, carla, intruder] = await Promise.all(["ana", "bruno", "carla"].map((n) => login(`${n}@example.test`)).concat(login("intruso@other.test")));
check("the company account signs in", ana.status === 302 && bruno.status === 302, [ana.status, bruno.status]);
check("another company does not", intruder.status === 403, intruder.status);
const people = (await ana.api("admin/people")).body;
const id = Object.fromEntries(people.people.map((p) => [p.email.split("@")[0], p.id]));
check("the first administrator comes from the configuration", (await ana.api("me")).body.admin && !(await bruno.api("me")).body.admin);
check("others cannot administer", (await bruno.api("admin/people")).status === 403 && (await bruno.api("admin/limits", "PUT", { kind: "company", refId: 0, period: "month", usd: 9 })).status === 403);
check("no session, no data", (await fetch(`${APP}/company/me`)).status === 401 && (await fetch(`${APP}/api/projects`)).status === 401);
check("other sites cannot act", (await fetch(`${APP}/company/logout`, { method: "POST", headers: { cookie: ana.cookie, origin: "https://evil.test", "sec-fetch-site": "cross-site" } })).status === 403);
check("other sites cannot open the socket", (await fetch(`${APP}/ws`, { headers: { cookie: ana.cookie, origin: "https://evil.test" } })).status === 403);
check("the web is ours, with the product's name", await (async () => { const r = await fetch(APP, { headers: { cookie: ana.cookie } }); const page = await r.text(); return page.includes("Maloka") && !page.includes("T3 Code") && r.headers.get("content-security-policy")!.includes("frame-ancestors 'none'"); })());

let start = performance.now();
const [a, b] = [t3For(ana.cookie), t3For(bruno.cookie)];
await Promise.all([a.online, b.online]);
console.log(`     two environments on in ${Math.round(performance.now() - start)} ms`);
start = performance.now();
const first = await a.ask("hello from ana");
check("chat answers", first.text.includes("ECHO hello from ana"), first);
console.log(`     first answer in ${Math.round(performance.now() - start)} ms`);
const again = await a.ask("and again", first.id);
check("the conversation goes on", again.text.includes("ECHO and again"), again);
const other = await b.ask("hello from bruno");
check("the second person works too", other.text.includes("hello from bruno"), other);
const titles = await threads(b.client);
check("each sees only their own conversations", titles.length >= 1 && !JSON.stringify(titles).includes("ana"), titles);

// From inside, as a hostile agent would.
const inside = (who: string, cmd: string) => { try { return docker("exec", environment(id[who]), "sh", "-c", cmd); } catch (e) { return `exit ${e.status} ${e.stdout}`; } };
const code = (who: string, url: string, extra = "") => inside(who, `curl -s -m 6 -o /dev/null -w '%{http_code}' ${extra} ${url}`).slice(-3);
const other3 = `10.${SUBNET}.${(id.bruno * 8 + 3) >> 8}.${(id.bruno * 8 + 3) & 255}`;
check("internet works through the exit", code("ana", "https://example.com") === "200", code("ana", "https://example.com"));
check("no direct way out", code("ana", "https://example.com", "--noproxy '*'") === "000");
check("no way to another environment", code("ana", `http://${other3}:3773/`, "--noproxy '*'") === "000" && code("ana", `http://${other3}:3773/`) !== "200");
check("no way to the server itself or its machine's metadata through the exit", ["http://169.254.169.254/", "http://127.0.0.1:8080/healthz"].every((u) => code("ana", u, "--noproxy ''") === "502"));
const realKey = readFileSync(new URL("../.env", import.meta.url), "utf8").match(/^OPENROUTER_API_KEY=(.*)$/m)![1]!;
check("the real key is not inside", !inside("ana", "env; cat /proc/1/environ").includes(realKey));
check("the pass of one person is not accepted if changed", code("ana", "http://platform:8090/api/v1/models", "-H \"Authorization: Bearer $(echo $OPENROUTER_API_KEY | sed 's/^[0-9]*/" + id.bruno + "/')\"") === "401");
check("the catalog cannot be changed from inside", inside("ana", "echo x >> /catalog/RULES.md").startsWith("exit"));
check("a model outside the list is refused", code("ana", "http://platform:8090/api/v1/chat/completions", `-X POST -H "Authorization: Bearer $OPENROUTER_API_KEY" -d '{"model":"openai/gpt-x","messages":[]}'`) === "403");
check("T3 Code's own web is left out, but not what it looks for when it starts", inside("ana", "test -s /opt/t3/client/index.html && test -s /opt/t3/client/.vite/manifest.json && test ! -e /opt/t3/client/assets && echo so") === "so", inside("ana", "ls -A /opt/t3/client"));

// Catalog.
const put = (who: Person, body) => who.api("catalog", "POST", body);
const skill = { everyone: true, groupId: null, kind: "skill", slug: "invoice-check", description: "Check an invoice", body: "Say BLUE.", publish: true };
check("a member's skill waits for approval", (await put(bruno, skill)).status === 204 && (await ana.api("catalog")).body.items.every((i) => i.slug !== "invoice-check" || i.revision === 0));
const proposal = (await ana.api("catalog")).body.proposals.find((p) => p.slug === "invoice-check");
check("a member cannot approve it", (await bruno.api(`revisions/${proposal.id}/publish`, "POST")).status === 403);
check("an administrator publishes it", (await ana.api(`revisions/${proposal.id}/publish`, "POST")).status === 204);
await bruno.api(`catalog/${proposal.itemId}/mine`, "PUT");
check("it reaches running environments", inside("bruno", "cat /etc/opencode/skills/invoice-check/SKILL.md /etc/codex/skills/invoice-check/SKILL.md /etc/claude-code/.claude/skills/invoice-check/SKILL.md").split("Say BLUE.").length === 4);
await put(ana, { ...skill, body: "Say GREEN." });
check("a change replaces it", inside("bruno", "cat /catalog/skills/invoice-check/SKILL.md").includes("GREEN"));
await ana.api(`revisions/${proposal.id}/publish`, "POST");
check("going back to an older version works", inside("bruno", "cat /catalog/skills/invoice-check/SKILL.md").includes("BLUE"));
check("a bad name is refused", (await put(ana, { ...skill, slug: "../x" })).status === 400);
await put(ana, { groupId: null, kind: "context", slug: "", description: "", body: "The office closes at six.", publish: true });
check("the company context arrives", inside("ana", "cat /etc/claude-code/CLAUDE.md /etc/codex/config.toml").split("closes at six").length === 3);

const group = async (name: string) => { await ana.api("admin/groups", "POST", { name }); return (await ana.api("admin/people")).body.groups.find((g) => g.name === name).id; };
const finance = await group("Finance");
await ana.api(`admin/people/${id.bruno}`, "PATCH", { join: finance, lead: { id: finance, on: true } });
check("an editor publishes in their group", (await put(bruno, { ...skill, groupId: finance, slug: "month-close" })).status === 204 && inside("bruno", "ls /catalog/skills").includes("month-close"));
check("others do not get it", !inside("ana", "ls /catalog/skills").includes("month-close") && !JSON.stringify((await carla.api("catalog")).body).includes("month-close"));
check("nor can they write to that group", (await put(carla, { ...skill, groupId: finance, slug: "sneaky" })).status === 403);
check("an editor cannot publish for the company", (await put(bruno, { ...skill, slug: "wide" })).status === 204 && !inside("bruno", "ls /catalog/skills").includes("wide"));
await ana.api(`admin/people/${id.bruno}`, "PATCH", { leave: finance });
check("leaving the group takes it away", !inside("bruno", "ls /catalog/skills").includes("month-close"));

// Limits.
const limit = (kind: string, refId, usd) => ana.api("admin/limits", "PUT", { kind, refId, period: "month", usd });
check("spending is written down", Number(sql(`select sum(usd) from usage where user_id=${id.ana}`)) > 0);
await a.client.addAssistant("mine", "opencode");
const spent = () => Number(sql(`select sum(usd) from usage where user_id=${id.ana}`));
const before = spent();
check("an assistant they add can use the company's models", (await a.ask("from my own", undefined, "mine")).text.includes("from my own"));
check("and its spending counts", spent() > before);
await limit("user", id.ana, 0.001);
const mine = await a.ask("my own over the limit", undefined, "mine");
check("the limit stops it too", mine.error !== undefined && mine.error.includes("Spending limit"), mine);
const direct = (path: string) => code("ana", `http://platform:8090${path}`, "-X POST -d '{}' -H \"Authorization: Bearer $OPENROUTER_API_KEY\"");
check("no other way to the models takes the pass", direct("/api/v1/responses") === "404" && direct("/api/v1/messages") === "404", [direct("/api/v1/responses"), direct("/api/v1/messages")]);
const over = await a.ask("over the limit");
check("the limit stops the next call", over.error !== undefined && over.error.includes("Spending limit"), over);
check("others go on", (await b.ask("still here")).text.includes("still here"));
await limit("user", id.ana, null);
check("lifting it lets work go on", (await a.ask("back again", first.id)).text.includes("back again"));
await limit("company", 0, 0.001);
check("the company limit stops everyone", (await b.ask("all stopped")).error !== undefined);
await limit("company", 0, null);

// An environment that went down by itself, like one without memory.
docker("stop", "-t", "1", environment(id.ana));
check("one that went down is on again for whoever asks", (await a.fetch("/api/projects")).status === 200);


const usage = (await ana.api("admin/usage?days=30")).body;
check("administrators see spending by day, person and model", usage.days.length === 1 && usage.people.length >= 2 && usage.models.length === 1, usage);
check("and actions, never conversations", !JSON.stringify([usage, (await ana.api("admin/audit")).body, (await ana.api("admin/people")).body]).includes("hello from"));
check("the last administrator cannot leave", (await ana.api(`admin/people/${id.ana}`, "PATCH", { role: "member" })).status === 409);

// Shutting someone out.
const pass = inside("bruno", "echo $OPENROUTER_API_KEY");
await ana.api(`admin/people/${id.bruno}`, "PATCH", { disabled: true });
check("shutting out ends the session and the environment", (await bruno.api("me")).status === 401 && !docker("ps", "--format", "{{.Names}}").split("\n").includes(environment(id.bruno)));
check("the old pass no longer works", code("ana", "http://platform:8090/api/v1/models", `-H 'Authorization: Bearer ${pass}'`) === "401");
check("and they cannot come back", (await login("bruno@example.test")).status === 403);
await ana.api(`admin/people/${id.bruno}`, "PATCH", { disabled: false });
b.client.close();
const back = await login("bruno@example.test");
const b2 = t3For(back.cookie);
await b2.online;
const kept = await threads(b2.client);
check("let in again, their work is still there", kept.length >= 1, kept);
a.client.close(); b2.client.close();
setTimeout(() => process.exit(), 200);
