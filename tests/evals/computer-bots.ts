// Whether a real model gives work to bots on a person's own computer, with T3 Code's own tool. Costs money: run it against a setup
// with a real provider. With DOUBLES=1 it only asks for two bots at once, eight times. The computer is a container.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { APP, docker, login, PREFIX, wait } from "../client.ts";
import { T3 } from "../t3.ts";

const PORT = Number(process.env.LAPTOP_PORT ?? 48199), TOKEN = "b".repeat(64), laptop = `${PREFIX}-laptop`;
const home = fs.mkdtempSync(path.join(os.tmpdir(), "maloka-laptop-"));
const clean = () => { try { docker("rm", "-fv", laptop); } catch {} fs.rmSync(home, { recursive: true, force: true }); };
clean(); process.on("exit", clean);
const ana = await login("ana@example.test");
await ana.api("admin/limits", "PUT", { kind: "company", refId: 0, period: "month", usd: 1 });
const bot = (title: string, description: string, body: string, files = {}) => ana.api("catalog", "POST", { groupId: null, kind: "bot", slug: title.toLowerCase().replaceAll(" ", "-"), title, description, body, files, private: true, publish: true });
if (!(await ana.api("catalog")).body.items.some((i: any) => i.title === "Code reviewer")) {
  await bot("Quotes", "Works out what a boat trip costs. Every question about prices of boat trips is its job.", "Use only prices.md. Add the harbor fee. Always end with the line: Valid for 9 days.", { "prices.md": "Boat trip: 40 EUR for each person. Harbor fee: 13 EUR for each group, once." });
  await bot("Code reviewer", "Reviews code.", "Read the files you are asked about. Say for each problem the file and the line. Start every answer with the word REVIEWED. Change nothing.");
}
const post = (to: string, body?: object, cookie = "") => fetch(`${APP}${to}`, { method: "POST", headers: { cookie, origin: APP, "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
const asked = await (await post("/desktop/ask")).json();
await post(`/desktop/allow/${asked.id ?? asked.ID}`, {}, ana.cookie);
const session = (await post("/desktop/session", { id: asked.id ?? asked.ID, secret: asked.secret ?? asked.Secret })).headers.getSetCookie()[0]!.split(";")[0]!;
const setup = await (await fetch(`${APP}/company/computer`, { headers: { cookie: session } })).json();
for (const [name, text] of Object.entries<string>(setup.files)) {
  const to = path.join(home, "catalog", name);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, text.replaceAll("{catalog}", "/catalog").replaceAll("{work}", "/home/node/Maloka").replaceAll(APP, "http://platform:8080"));
}
const t3: any = {};
for (const [name, value] of Object.entries({ ...setup.defaults, ...setup.settings })) { const steps = name.split("."), last = steps.pop()!; steps.reduce((at, step) => (at[step] ??= {}), t3)[last] = value; }
const image = docker("inspect", "-f", "{{range .Config.Env}}{{println .}}{{end}}", `${PREFIX}-platform-1`).match(/^ENVIRONMENT_IMAGES=([^,\n]+)/m)![1]!;
const child = spawn("docker", ["run", "-i", "--name", laptop, "--network", `${PREFIX}_main`, "-p", `127.0.0.1:${PORT}:${PORT}`, "-v", `${home}/catalog:/catalog:ro`,
  "-e", `OPENROUTER_API_KEY=${setup.pass}`, "-e", "OPENCODE_CONFIG_DIR=/catalog", "-e", `SETTINGS=${JSON.stringify(t3)}`, image, "sh", "-c",
  `mkdir -p Maloka/shop .t3/userdata && touch Maloka/.memory.md && printf 'function total(items) {\\n  let sum = 0;\\n  for (let i = 0; i <= items.length; i++) sum += items[i].price;\\n  return sum;\\n}\\n' > Maloka/shop/total.js && printf %s "$SETTINGS" > .t3/userdata/settings.json && cd Maloka && exec t3 --bootstrap-fd 0`], { stdio: ["pipe", "ignore", "ignore"] });
child.stdin.end(JSON.stringify({ mode: "desktop", noBrowser: true, port: PORT, t3Home: "/home/node/.t3", host: "0.0.0.0", desktopBootstrapToken: TOKEN, tailscaleServeEnabled: false, tailscaleServePort: 443 }) + "\n");
const local = `http://127.0.0.1:${PORT}`;
if (!(await wait(() => fetch(`${local}/.well-known/t3/environment`).then((r) => r.ok, () => false)))) throw new Error("T3 Code did not start");
const kind = "urn:ietf:params:oauth";
const access = (await (await fetch(`${local}/oauth/token`, { method: "POST", body: new URLSearchParams({ grant_type: `${kind}:grant-type:token-exchange`, subject_token: TOKEN, subject_token_type: "urn:t3:params:oauth:token-type:environment-bootstrap", requested_token_type: `${kind}:token-type:access_token` }) })).json()).access_token;
const headers = { authorization: `Bearer ${access}` };
await fetch(`${local}/api/projects/mutate`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ type: "project.create", commandId: crypto.randomUUID(), projectId: "work", title: "Maloka", workspaceRoot: "/home/node/Maloka" }) });
const online = Promise.withResolvers<void>();
const client = new T3((on) => on && online.resolve(), { fetch: (to, init) => fetch(`${local}${to}`, { ...init, headers: { ...init?.headers, ...headers } }), open: (to) => new WebSocket(`${local.replace("http", "ws")}${to}`, { headers } as never) });
await online.promise;
const model = "deepseek/deepseek-v4.1-flash";

const now = (id: string) => new Promise<any>((r) => { const stop = client.thread(id, (c) => { r(c); setTimeout(() => stop()); }); });
const quiet = async (id: string, seconds = 100) => { let calm = 0; for (let i = 0; i < seconds && calm < 25; i++) { await new Promise((r) => setTimeout(r, 1000)); const c = await now(id); calm = c.working ? 0 : calm + 1; if (c.asked) { console.log(`     asks: ${await lastItems(id)}`); break; } } return now(id); };
/** The first picture T3 Code gives of a list or a chat. */
const snapshot = async (tag: string, payload: object): Promise<any> => {
  const ws = new WebSocket(`${local.replace("http", "ws")}/ws?orchestrationProtocol=2`, { headers } as never);
  await new Promise((r) => (ws.onopen = r));
  const found = await new Promise((r) => {
    ws.onmessage = ({ data }) => { for (const f of [JSON.parse(data)].flat()) for (const v of f.values ?? []) if (v.kind === "snapshot" && (v.snapshot ?? v.projection)) r(v.snapshot ?? v.projection); };
    ws.send(JSON.stringify({ _tag: "Request", id: "1", tag, payload, headers: [] }));
  });
  ws.close();
  return found;
};
/** What a chat was doing, for when it waits for a permission. */
const lastItems = async (threadId: string) => {
  const { turnItems } = await snapshot("orchestration.subscribeThread", { threadId });
  return JSON.stringify(turnItems.slice(-9).map(({ type, title, input, prompt, status }: any) => ({ type, title, input, prompt, status })));
};
/** The chats that were given to a bot: their id, their title and the chat that asked. */
const children = async (): Promise<[string, string, string][]> => {
  const { threads } = await snapshot("orchestration.subscribeShell", {});
  return threads.filter((one: any) => one.id.startsWith("thread:delegated-task:")).map((one: any) => [one.id, one.title, one.lineage.parentThreadId]);
};
const DOUBLE: [string, string[], RegExp] = ["@Quotes 3 people, and @Code reviewer shop/total.js", ["Quotes", "Code reviewer"], /133[^]*REVIEWED|REVIEWED[^]*133/];
const ASKS: [string, string[], RegExp][] = process.env.DOUBLES ? Array(8).fill(DOUBLE) : [
  ["How much is a boat trip for 6 people?", ["Quotes"], /253[^]*9 days/],
  ["@Code reviewer look at shop/total.js", ["Code reviewer"], /REVIEWED/],
  ["How many minutes are there in 7 hours?", [], /420/],
  DOUBLE,
  ["We are 8 friends. What would the boat trip cost us?", ["Quotes"], /333/],
  ["Is there a bug in shop/total.js? Do not fix it.", ["Code reviewer"], /REVIEWED/],
  ["List the files in the folder shop.", [], /total\.js/],
  ["@Quotes", ["Quotes"], /./],
];
let right = 0;
await Promise.all(ASKS.map(async ([text, bots, good]) => {
  const start = Date.now(), id = await client.start(text, model, "auto");
  let c = await quiet(id, 150);
  // An answer that comes late wakes the chat again.
  for (let i = 0; i < 60 && !c.asked; i++) {
    const mine = await Promise.all((await children()).filter(([, , parent]) => parent === id).map(([child]) => now(child)));
    if (mine.some((one) => one.asked) || !mine.some((one) => one.working)) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  c = await quiet(id, 60);
  for (const [child, title, parent] of await children()) {
    if (parent !== id) continue;
    const one = await now(child);
    if (one.working || one.asked || one.error !== undefined) console.log(`     ${title} is ${one.asked ? "asking" : one.working ? "working" : "failed"}: ${one.error ?? ""} ${await lastItems(child)}`);
  }
  const shown = await now(id), given = (await children()).filter(([, , parent]) => parent === id).map(([, title]) => title);
  const said = shown.messages.filter((m: any) => m.role === "assistant").map((m: any) => m.text).join("\n");
  const ok = given.toSorted().join() === bots.toSorted().join() && good.test(said);
  if (ok) right++;
  console.log(`${ok ? "ok  " : "FAIL"} ${text} (${Math.round((Date.now() - start) / 1000)} s) given to: ${given.join(", ") || "nobody"}${ok ? "" : `\n${said.slice(-900)}\n${c.error ?? ""} working: ${shown.working}`}`);
}));
console.log(`${right} of ${ASKS.length}`);
process.exit(right === ASKS.length ? 0 : 1);
