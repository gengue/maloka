// A second server, which here is a Docker inside Docker: connecting it, moving someone there and back with everything they have,
// what happens when it goes away in the middle, its copies, and losing it, with a third one that takes its people.
import { spawnSync } from "node:child_process";
import { APP, PREFIX, check, docker, environment, login, realFetch, t3For } from "./client.ts";

const FAR = `${PREFIX}-far`, THIRD = `${PREFIX}-far-2`, WORKER = `${PREFIX}-worker`;
const sleep = (s: number) => new Promise((r) => setTimeout(r, s * 1000));
const until = async (what, tries = 60, every = 1) => { for (let i = 0; i < tries; i++) { if (await what()) return true; await sleep(every); } return false; };
const tried = (f) => { try { return f(); } catch { return ""; } };
const farOn = (host: string) => (...args: string[]) => docker("exec", host, "docker", ...args);
const far = farOn(FAR);
const there = (id, cmd: string, host = FAR) => farOn(host)("exec", "-u", "node", environment(id), "bash", "-c", cmd);
const here = (id, cmd: string) => docker("exec", "-u", "node", environment(id), "bash", "-c", cmd);

const [ana, bruno] = await Promise.all(["ana", "bruno"].map((n) => login(`${n}@example.test`)));
const servers = async () => (await ana.api("admin/servers")).body;
const people = async () => (await ana.api("admin/people")).body.people;
const id = Object.fromEntries((await people()).map((p) => [p.email.split("@")[0], p.id]));
const opened = async () => { const r = await realFetch(`${APP}/.well-known/t3/environment`, { headers: { cookie: bruno.cookie } }); return `${r.status} ${await r.text()}`; };
const where = async (who) => (await people()).find((p) => p.id === who);

const b = t3For(bruno.cookie);
await b.online;
const { id: chat } = await b.ask("before the move");
// Whatever a copy could lose: attributes, holes, two names of one file, links, dates and strange names.
here(id.bruno, `cd ~/work && mkdir -p odd/empty && echo kept > odd/kept && ln odd/kept odd/twice && ln -s /nowhere odd/link && chmod 640 odd/kept
  truncate -s 300M odd/holes && echo end >> odd/holes && printf x > $'odd/a\\nb' && touch -d '2001-02-03 04:05:06.789' odd/kept && mkfifo odd/pipe
  python3 -c "import os; os.setxattr('odd/kept', 'user.note', b'mine')"; head -c 400M /dev/urandom > big.bin`);
const list = `cd ~/work && { find odd big.bin -printf '%y %m %U %G %n %T@ %l %p\\0' | grep -zv '^d' | sort -z; sha256sum odd/kept big.bin; du -k odd/holes; python3 -c "import os; print(os.getxattr('odd/kept', 'user.note'))"; } | base64 -w0`;
const before = here(id.bruno, list);
const sums = "cd ~/work && cat odd/kept && sha256sum big.bin", summed = here(id.bruno, sums);

// ---- Connecting ----
// Here the platform's program is not in its image, and the other server gets the image.
docker("tag", `${PREFIX}-platform`, `${PREFIX}-platform:plain`); // or the engine would delete it, and it is in use
spawnSync("docker", ["build", "-q", "-t", `${PREFIX}-platform`, "-f", "-", ".dev"], { cwd: new URL("..", import.meta.url), input: `FROM ${PREFIX}-platform\nCOPY platform /platform\n` });
const started = async (host: string, pool: string) => {
  tried(() => docker("rm", "-fv", host));
  docker("run", "-d", "--privileged", "--name", host, "--network", `${PREFIX}_main`, "docker:29-dind", "--bip", "192.168.77.1/24", "--default-address-pool", `base=${pool},size=24`);
  await until(() => tried(() => farOn(host)("version", "--format", "{{.Server.Version}}")), 60);
  docker("exec", host, "apk", "add", "-q", "curl");
};
const address = (name) => docker("inspect", "-f", `{{(index .NetworkSettings.Networks "${PREFIX}_main").IPAddress}}`, `${PREFIX}-${name}-1`);
const knowsCopies = (host: string) => docker("exec", host, "docker", "exec", WORKER, "sh", "-c", `echo "${address("copies")} copies" >> /etc/hosts`);
const inside = (text: string) => text.replaceAll(APP, `http://${address("platform")}:8080`);
await started(FAR, "192.168.80.0/20");
check("a member cannot add a server", (await bruno.api("admin/servers", "POST", { name: "Mine" })).status === 403);
const added = (await ana.api("admin/servers", "POST", { name: "Large" })).body;
const large = added.id;
const script = await realFetch(added.command.match(/http\S+/)[0]).then((r) => r.text());
const joined = spawnSync("docker", ["exec", "-i", FAR, "sh"], { input: inside(script), encoding: "utf8" });
check("one command connects a server", joined.status === 0 && joined.stdout.includes("Connected"), joined.stdout + joined.stderr);
const again = spawnSync("docker", ["exec", "-i", FAR, "sh"], { input: inside(script), encoding: "utf8" });
check("and works only once", again.status !== 0 && again.stderr.includes("no longer valid"), again.stderr);
const state = async (server = large) => (await servers()).find((s) => s.id === server)?.state;
check("it gets ready by itself", await until(async () => (await state()) === "on", 300), (await servers())[1]);
knowsCopies(FAR);

// ---- Moving ----
const move = (who, server) => ana.api(`admin/people/${who}/move`, "POST", { server });
const arrived = (who, server, tries = 180) => until(async () => { const p = await where(who); return p.serverId === server && !p.movingTo; }, tries);
check("a member moves nobody", (await bruno.api(`admin/people/${id.bruno}/move`, "POST", { server: large })).status === 403);
const began = Date.now();
check("a move begins", (await move(id.bruno, large)).status === 204);
check("only once", (await move(id.bruno, large)).status === 409);
const held = await until(async () => /^503.*moving/.test(await opened()), 600, 0.1);
check("meanwhile they are told", held);
check("it ends", await arrived(id.bruno, large), await where(id.bruno));
console.log(`700 MB of files moved in ${Math.round((Date.now() - began) / 1000)} s`);
const on = t3For(bruno.cookie);
await on.online;
const after = await on.ask("after the move", chat);
check("the chat goes on there", after.text.includes("after the move"), after);
check("on the other server", far("inspect", "-f", "{{.State.Running}}", environment(id.bruno)) === "true" && !docker("ps", "-a", "--format", "{{.Names}}").split("\n").includes(environment(id.bruno)));
check("every file is the same", there(id.bruno, list) === before, there(id.bruno, list));
check("the old ones are kept for some days", docker("volume", "ls", "-q").split("\n").includes(`${PREFIX}-home-${id.bruno}`));
check("the way out works from there", there(id.bruno, "curl -s -o /dev/null -w '%{http_code}' http://platform:8090/api/v1/models") === "401");
check("and nothing else is in reach", there(id.bruno, `curl -s --noproxy '*' -m 3 http://${address("platform")}:8080/healthz && echo reached || echo no`).endsWith("no"));
await realFetch(`${APP}/company/work/sent.txt`, { method: "PUT", body: "sent", headers: { cookie: bruno.cookie, origin: APP } });
check("a file can be sent there", there(id.bruno, "cat ~/work/sent.txt; rm ~/work/sent.txt") === "sent");

// ---- Going away in the middle ----
on.client.close();
await sleep(1);
check("a move back begins", (await move(id.bruno, 1)).status === 204);
await until(() => far("ps", "--format", "{{.Names}}").includes(`${PREFIX}-move-`), 100, 0.1);
docker("network", "disconnect", "-f", `${PREFIX}_main`, FAR);
check("a server that goes away stops the move", await until(async () => { const p = await where(id.bruno); return !p.movingTo && p.moveProblem; }, 60), await where(id.bruno));
check("and they stay where they were", (await where(id.bruno)).serverId === large);
check("it is seen", (await state()) === "away", await state());
const waiting = await opened();
check("they are told to wait", /^503.*does not answer/.test(waiting), waiting);
docker("network", "connect", `${PREFIX}_main`, FAR);
check("it connects again by itself", await until(async () => (await state()) === "on", 90), await state());
const back = t3For(bruno.cookie);
await back.online;
check("with everything", (await back.ask("still there", chat)).text.includes("still there") && there(id.bruno, list) === before);

// ---- Copies, and losing it ----
const server = async () => (await ana.api("admin/server")).body;
const asked = Date.now();
await ana.api("admin/backup", "POST");
check("its files are in the copies too", await until(async () => { const { backup } = await server(); return !backup.working && Date.parse(backup.last) >= asked - 1000 && !backup.problem; }, 60, 2), (await server()).backup);
check("nobody stays paused there", !far("ps", "--format", "{{.Status}}").includes("Paused"));
check("it does not know the database", !far("inspect", WORKER).includes("DATABASE_URL"));
await back.ask("after the copy", chat);
back.client.close();
// Someone who came after the last copy.
const carla = await login("carla@example.test");
id.carla = (await people()).find((p) => p.email === "carla@example.test").id;
await move(id.carla, large);
await arrived(id.carla, large);
const c = t3For(carla.cookie);
await c.online;
there(id.carla, "echo only > ~/work/only");
c.client.close();
check("a server that answers is not given up", (await ana.api(`admin/servers/${large}/recover`, "POST")).status === 409);
const next = (await ana.api("admin/servers", "POST", { name: "Next" })).body;
await started(THIRD, "192.168.96.0/20");
spawnSync("docker", ["exec", "-i", THIRD, "sh"], { input: inside(await realFetch(next.command.match(/http\S+/)[0]).then((r) => r.text())) });
check("a third one connects", await until(async () => (await state(next.id)) === "on", 300), (await servers())[2]);
await ana.api("admin/servers/1", "PATCH", { name: "Main", paused: true }); // so that they go to the third
docker("stop", "-t", "1", FAR);
await until(async () => (await state()) === "away", 60);
const empty = (who) => ana.api(`admin/people/${who}/move`, "POST", { empty: true });
await empty(id.bruno);
check("nobody starts empty who has a copy", await until(async () => { const p = await where(id.bruno); return !p.movingTo && p.serverId === large && p.moveProblem.includes("There is a copy"); }, 60), await where(id.bruno));
check("someone without one can", (await empty(id.carla)).status === 204 && await arrived(id.carla, next.id), await where(id.carla));
const anew = t3For(carla.cookie);
await anew.online;
check("and has no files", there(id.carla, "cat ~/work/only 2> /dev/null || echo none", THIRD) === "none");
anew.client.close();
check("a lost one is", (await ana.api(`admin/servers/${large}/recover`, "POST")).status === 204);
check("its people are on another", await arrived(id.bruno, next.id), await where(id.bruno));
const saved = t3For(bruno.cookie);
await saved.online;
check("with their files from the last copy", there(id.bruno, sums, THIRD) === summed);
check("and their chats", (await saved.ask("rescued", chat)).text.includes("rescued"));
check("whose server knows no other's copies", !farOn(THIRD)("ps", "-a", "--format", "{{.Names}} {{.Image}} {{.Labels}}").includes(`${PREFIX}=backup`) && !docker("volume", "ls", "-q").includes(`${PREFIX}-move-`));
saved.client.close();

// If it comes back, it has nobody.
docker("start", FAR);
check("it can come back", await until(async () => (await state()) === "on", 90), await state());
check("without its old containers", !far("ps", "-a", "--format", "{{.Names}}").includes(environment(id.bruno)), far("ps", "-a", "--format", "{{.Names}}"));
check("and still has the only files of someone", far("run", "--rm", "-v", `${PREFIX}-home-${id.carla}:/f`, "--entrypoint", "cat", far("images", "-q").split("\n")[0], "/f/work/only") === "only");
const people2 = (await servers()).find((s) => s.id === large);
check("and takes nobody until someone says so", people2.paused && people2.people === 0, people2);
check("an empty one can be removed", (await ana.api(`admin/servers/${large}`, "DELETE")).status === 204 && !(await servers()).some((s) => s.id === large));
await ana.api("admin/servers/1", "PATCH", { name: "Main", paused: false });
await sleep(1);
check("everyone can be moved at once", (await ana.api(`admin/servers/${next.id}/empty`, "POST")).status === 204 && await arrived(id.bruno, 1) && await arrived(id.carla, 1), await where(id.bruno));
check("and the last copies of an empty server stay for some time", await (async () => {
  const from = Date.now();
  await ana.api("admin/backup", "POST");
  return until(async () => { const { backup } = await server(); return !backup.working && Date.parse(backup.last) >= from - 1000 && !backup.problem; }, 60, 2);
})(), (await server()).backup);
await ana.api(`admin/servers/${next.id}`, "DELETE");
docker("rm", "-fv", FAR, THIRD);
process.exit();
