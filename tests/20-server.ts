// One server for everyone: what each environment may take, what goes off when memory is short, and bringing everything back on another server.
// Needs tests/compose.yaml. The other server is a third setup, which is removed at the end. Takes about six minutes.
import { spawnSync } from "node:child_process";
import { APP, PREFIX, check, docker, environment, login, realFetch, t3For, type Person } from "./client.ts";

if (PREFIX === "workspace") throw new Error("not on the setup in use: it leaves little memory and space to everyone in it");
const files = ["compose.yaml", "tests/compose.yaml", "tests/compose.dev.yaml"].flatMap((one) => ["-f", one]);
const compose = (env, ...args) => spawnSync("docker", ["compose", ...files, ...args], { cwd: new URL("..", import.meta.url), encoding: "utf8", env: { ...process.env, ...env } });
const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
const until = async (what, tries = 60, every = 2) => { for (let i = 0; i < tries; i++) { if (await what()) return true; await sleep(every); } return false; };
const healthy = () => until(() => realFetch(`${APP}/healthz`).then((r) => r.ok, () => false), 60, 1);
const state = (id: string | number) => docker("inspect", "-f", "{{.State.Status}}", environment(id));
const inside = (id: string | number, cmd: string) => docker("exec", "-u", "node", environment(id), "sh", "-c", cmd);
const server = async (who: Person) => (await who.api("admin/server")).body;

// The platform is not turned off in the middle of a copy: the next one would wait half an hour for its lock.
const copied = async () => { const ana = await login("ana@example.test"); return until(async () => !(await server(ana)).backup.working, 100, 3); };

const { PORT = "48190", SUBNET = "214" } = process.env, port = (more) => String(Number(PORT) + 100 + more);
const OTHER = { PREFIX: `other${PREFIX}`, PORT: port(0), DEX_PORT: port(2), SUBNET: String(Number(SUBNET) + 20), OUTSIDE_PORT: port(4), MAIL_PORT: port(6), MAIL_API_PORT: port(7), GITLAB_PORT: port(8) };
if (process.argv[2] === "restored") {
  await restored(process.argv[3]);
  process.exit();
}

// Everything is short: a whole workday without use, but almost no memory to spare, and little space for files.
const tight = { IDLE_MINUTES: "600", MEMORY_FREE_PERCENT: "90", HOME_GB: "1" };
const early = await login("bruno@example.test"), first = t3For(early.cookie);
await first.online;
const brunos = Number((await login("ana@example.test").then((one) => one.api("admin/people"))).body.people.find((p) => p.email.startsWith("bruno")).id);
inside(brunos, "fallocate -l 1100M /home/node/work/big.bin"); // files are counted when the platform starts, and then every ten minutes
first.client.close();
await copied();
compose(tight, "up", "-d", "--no-build", "--no-deps", "platform");
await healthy();

const [ana, bruno] = await Promise.all(["ana", "bruno"].map((n) => login(`${n}@example.test`)));
const people = (await ana.api("admin/people")).body.people;
const id = Object.fromEntries(people.map((p) => [p.email.split("@")[0], p.id]));

const a = t3For(ana.cookie);
await a.online;
const { id: chat } = await a.ask("before the fire");
inside(id.ana, "echo kept > /home/node/work/kept.txt && mkdir -p /home/node/.cache && echo x > /home/node/.cache/x");
const made = JSON.parse(docker("inspect", environment(id.ana)))[0].HostConfig;
check("an environment has a limit of processors", made.NanoCpus > 0 && made.NanoCpus <= 2e9 && made.CpuShares === 512, made.NanoCpus);

const b = t3For(bruno.cookie);
await b.online;
await until(async () => (await server(ana)).full.includes(id.bruno), 80, 3);
check("an administrator sees whose files take too much", (await server(ana)).full.includes(id.bruno));
const refused = await b.ask("one more").catch((e) => ({ error: String(e) }));
check("whoever has no space left is told what to do", JSON.stringify(refused).includes("Delete some in Files"), refused);
inside(id.bruno, "rm /home/node/work/big.bin");
await sleep(4);
check("and goes on after deleting some", (await b.ask("and now")).text.includes("and now"));

// Another size, for one person: the assistant gets it as soon as it has nothing to do, and the chat stays.
const sizes = (await server(ana)).sizes;
check("a member does not change the sizes", (await bruno.api("admin/sizes", "PUT", sizes)).status === 403);
await ana.api("admin/sizes", "PUT", { ...sizes, power: { memoryGb: 3, cpus: 1, filesGb: 2 } });
await ana.api(`admin/people/${id.ana}`, "PATCH", { size: "power" });
const limits = () => { const at = docker("inspect", environment(id.ana)); return at.startsWith("[") ? JSON.parse(at)[0].HostConfig : {}; };
check("a change of size reaches the assistant", await until(async () => limits()?.Memory === 3 * 2 ** 30 && limits()?.NanoCpus === 1e9, 80, 3), limits());
await healthy();
check("and it goes on with its chat", (await a.ask("after the change", chat)).text.includes("after the change"));

a.client.close();
check("without memory to spare, what nobody uses goes off", await until(() => state(id.ana) === "exited", 100, 3), state(id.ana));
check("and what someone has open stays on", state(id.bruno) === "running", state(id.bruno));

await copied();
compose({}, "up", "-d", "--no-build", "--no-deps", "platform");
await healthy();
const on = t3For(ana.cookie);
await on.online;
await on.ask("while it is on", chat);
check("only administrators see the server", (await bruno.api("admin/server")).status === 403);
const asked = Date.now();
await ana.api("admin/backup", "POST");
check("a copy is made", await until(async () => { const { backup } = await server(ana); return Date.parse(backup.last) >= asked - 1000 && !backup.working && !backup.problem; }, 100, 2), (await server(ana)).backup);
check("and nobody stays paused", !docker("ps", "--format", "{{.Status}}").includes("Paused"));
check("a second later the assistant answers", (await on.ask("after the copy", chat)).text.includes("after the copy"));
on.client.close();
b.client.close();

const soon = compose({}, "run", "--rm", "--no-deps", "platform", "restore");
check("it does not restore over a platform that is on", soon.status !== 0 && soon.stderr.includes("stop it first"), soon.stderr);
compose({}, "stop", "platform");
const over = compose({}, "run", "--rm", "--no-deps", "platform", "restore");
check("nor over people", over.status !== 0 && over.stderr.includes("has people already"), over.stderr);

// Another server, with nothing but the settings and the way to the copies.
compose({}, "up", "-d", "--no-build", "--no-deps", "platform");
await healthy();
const there = (...args) => compose(OTHER, ...args);
there("up", "-d", "--no-build", "--no-deps", "postgres", "dex", "llm");
docker("tag", `${PREFIX}-platform`, `${OTHER.PREFIX}-platform`);
docker("network", "connect", "--alias", "copies", `${OTHER.PREFIX}_main`, `${PREFIX}-copies-1`);
await until(() => spawnSync("docker", ["exec", `${OTHER.PREFIX}-postgres-1`, "pg_isready", "-h", "127.0.0.1"]).status === 0, 30, 1);
const back = there("run", "--rm", "--no-deps", "platform", "restore");
check("everything comes back on another server", back.status === 0, back.stderr.slice(-600));
there("up", "-d", "--no-build", "--no-deps", "platform");
const rest = spawnSync("node", ["--no-warnings", process.argv[1], "restored", chat], { encoding: "utf8", env: { ...process.env, ...OTHER } });
process.stdout.write(rest.stdout + rest.stderr);
if (rest.status !== 0) process.exitCode = 1;
docker("network", "disconnect", "-f", `${OTHER.PREFIX}_main`, `${PREFIX}-copies-1`);
spawnSync("scripts/reset.sh", [], { cwd: new URL("..", import.meta.url), env: { ...process.env, ...OTHER } });
process.exit();

async function restored(chat: string) {
  await healthy();
  const ana = await login("ana@example.test");
  const signed = await ana.api("admin/people");
  check("the same people sign in there", signed.status === 200, [ana.status, ana.landed, signed]);
  const id = signed.body.people.find((one) => one.email === "ana@example.test").id;
  const { client, online, ask } = t3For(ana.cookie);
  await online;
  check("with the files", inside(id, "cat /home/node/work/kept.txt") === "kept");
  check("but not what programs can make again", inside(id, "ls /home/node/.cache 2>/dev/null | grep -c '^x$' || true") === "0");
  const answer = await ask("after the fire", chat);
  check("and the chat goes on where it was", answer.text.includes("after the fire"), answer);
  const said = await new Promise<any>((r) => { const stop = client.thread(chat, (t) => { r(JSON.stringify(t.messages)); setTimeout(() => stop()); }); });
  check("with what was said before", said.includes("before the fire") && said.includes("while it is on"), said);
  const asked = Date.now();
  await ana.api("admin/backup", "POST");
  check("and the next copy goes to the same place", await until(async () => { const { backup } = await server(ana); return Date.parse(backup.last) >= asked - 1000 && !backup.working; }, 100, 2), (await server(ana)).backup);
  client.close();
}
