// Turning off alone, routines that keep an environment on, and changing T3 Code's version and back. Takes about three minutes.
import { execFileSync } from "node:child_process";
import { APP, check, environment, docker, login, t3For } from "./client.mjs";

const NEW = execFileSync(new URL("../scripts/version.sh", import.meta.url).pathname, ["image"], { encoding: "utf8" }).trim(), OLD = "workspace-env:0.1.17";
const [ana, bruno, carla] = await Promise.all(["ana", "bruno", "carla"].map((n) => login(`${n}@example.test`)));
const people = (await ana.api("admin/people")).body.people;
const id = Object.fromEntries(people.map((p) => [p.email.split("@")[0], p.id]));
const on = (who) => docker("ps", "--format", "{{.Names}}").split("\n").includes(environment(id[who]));
const inside = (who, cmd) => docker("exec", environment(id[who]), "sh", "-c", cmd);
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));
const threads = (c) => new Promise((r) => { const stop = c.threads((l) => { r(l); setTimeout(() => stop()); }); });

async function call(who, tag, payload) {
  const ws = new WebSocket(`${APP.replace("http", "ws")}/ws?orchestrationProtocol=2`, { headers: { cookie: who.cookie } });
  await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  ws.send(JSON.stringify({ _tag: "Request", id: "1", tag, payload, headers: [] }));
  const frame = await new Promise((r) => (ws.onmessage = ({ data }) => { const f = [JSON.parse(data)].flat().find((x) => x.requestId === "1"); if (f) r(f); }));
  ws.close();
  return frame;
}

async function idle() {
  const { client, online, ask } = t3For(ana.cookie);
  await online;
  const { id: thread } = await ask("before the pause");
  client.close();
  for (let i = 0; on("ana") && i < 50; i++) await sleep(4);
  check("an unused environment turns off alone", !on("ana"));
  const start = performance.now();
  const next = t3For(ana.cookie);
  await next.online;
  console.log(`     on again in ${Math.round(performance.now() - start)} ms`);
  const reply = await next.ask("after the pause", thread);
  check("and goes on where it was", reply.text.includes("after the pause"), reply);
  next.client.close();
}

async function routine() {
  const { client, online, ask } = t3For(bruno.cookie);
  await online;
  await ask("set up");
  const made = await call(bruno, "scheduledTasks.upsert", {
    id: "tick", title: "Tick", enabled: true, projectId: "work", prompt: 'CALL shell {"command":"date +%s >> /home/node/work/tick.txt","description":"x"}', schedule: { type: "interval", everyMs: 60000 },
    workspaceStrategy: { type: "root" }, modelSelection: { instanceId: "opencode", model: "openrouter/deepseek/deepseek-v4.1-flash" }, runtimeMode: "full-access", interactionMode: "default" });
  check("a routine is made", made.exit?._tag === "Success", made);
  client.close();
  await sleep(150);
  check("a routine keeps its environment on with nobody there", on("bruno"));
  const ticks = Number(inside("bruno", "wc -l < /home/node/work/tick.txt || echo 0"));
  check("and it runs", ticks >= 2, ticks);
  docker("stop", "-t", "5", environment(id.bruno));
  for (let i = 0; !on("bruno") && i < 20; i++) await sleep(4);
  check("if it goes down it comes back alone", on("bruno"));
}

async function version() {
  const use = (image) => ana.api(`admin/people/${id.carla}`, "PATCH", { image });
  await use(OLD);
  const old = t3For(carla.cookie);
  await old.online;
  check("a person can be on another version", inside("carla", "t3 --version").includes("0.1.17"));
  const { id: thread } = await old.ask("from the old version");
  old.client.close();
  await use(NEW);
  const updated = t3For(carla.cookie);
  await updated.online;
  check("updating keeps the conversation", (await updated.ask("from the new one", thread)).text.includes("from the new one") && inside("carla", "t3 --version").includes("nightly"));
  updated.client.close();
  await use(OLD);
  const back = t3For(carla.cookie);
  await back.online;
  check("going back works, with the data from before", (await threads(back.client)).some((t) => t.id === thread) && (await back.ask("back", thread)).text.includes("back"));
  back.client.close();
  await use("");
}

// Each uses its own person. They start one after another, so that the machine is not busy when each one measures.
const work = [version()];
await sleep(25);
work.push(routine());
await sleep(12);
work.push(idle());
for (const r of await Promise.allSettled(work)) if (r.status === "rejected") check("finished", false, String(r.reason?.stack));
process.exit();
