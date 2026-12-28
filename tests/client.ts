// Signs people in through the real pages, the way a browser would, and gives them the web's own T3 module.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { T3, type Net } from "./t3.ts";

// The same variables compose.yaml takes, to test a second setup.
export const PREFIX = process.env.PREFIX ?? "workspace", SUBNET = process.env.SUBNET ?? "213";
export const APP = `http://localhost:${process.env.PORT ?? 48180}`;
export const environment = (id: string | number) => `${PREFIX}-env-${id}`;
const PASSWORD = readFileSync(new URL("../.env", import.meta.url), "utf8").match(/^TEST_PASSWORD=(.*)$/m)![1];

/** What the company's server answers. Each suite knows what it asked for. */
export type Reply = { status: number; body: any };
export type Person = Awaited<ReturnType<typeof login>>;
type Assistant = Parameters<T3["start"]>[3];
type Answer = { id: string; text: string; error?: string };

/** Signs in, starting at a page if one is given. `landed` is where it ends. */
export async function login(email: string, page = "/") {
  const jar: Record<string, Record<string, string>> = {};
  let landed: string | undefined;
  const go = async (url: string, init: RequestInit & { headers?: Record<string, string> } = {}): Promise<{ reply: Response; url: string; body: string }> => {
    const { host } = new URL(url);
    const cookie = Object.entries((jar[host] ??= {})).map(([k, v]) => `${k}=${v}`).join("; ");
    const reply = await realFetch(url, { ...init, redirect: "manual", headers: { ...init.headers, cookie } });
    for (const line of reply.headers.getSetCookie()) {
      const [, name, value] = line.match(/^([^=]+)=([^;]*)/)!;
      jar[host]![name!] = value;
    }
    const next = reply.headers.get("location");
    if (next && new URL(next, url).href !== `${APP}${page}`) return go(new URL(next, url).href);
    if (next) landed = new URL(next, url).href;
    return { reply, url, body: await reply.text() };
  };
  let step = await go(`${APP}${page}`);
  if (!/(^|\.)localhost$/.test(new URL(step.url).hostname)) throw new Error(`${APP} signs in elsewhere: the test password stays here`);
  const action = step.body.match(/<form[^>]*action="([^"]+)"/)![1]!.replaceAll("&amp;", "&");
  step = await go(new URL(action, step.url).href, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ login: email, password: PASSWORD }),
  });
  const cookie = `ws_session=${jar[new URL(APP).host]?.ws_session}`;
  return {
    status: step.reply.status, cookie, landed,
    api: async (path: string, method = "GET", body?: unknown, space?: string | number): Promise<Reply> => {
      const r = await realFetch(`${APP}/company/${path}`, { method, headers: { cookie, "content-type": "application/json", ...(space && { "x-space": String(space) }) } as Record<string, string>, body: body ? JSON.stringify(body) : undefined });
      const text = await r.text();
      return { status: r.status, body: text.startsWith("{") || text.startsWith("[") || text === "null" ? JSON.parse(text) : text };
    },
  };
}

// Under a second name for the suites that have a "fetch" of their own.
export const realFetch = globalThis.fetch;
export const RealSocket = globalThis.WebSocket;

/** T3 Code as one person sees it, in their own environment or in a team space. Several can be open at once. */
export function t3For(cookie: string, space?: string) {
  const within = (path: string) => {
    const address = new URL(path, APP);
    if (space) address.searchParams.set("space", space);
    return address;
  };
  const net: Net = {
    fetch: (path, init) => fetch(within(String(path)), { ...init, headers: { ...init?.headers, cookie } }),
    open: (path) => socket(String(within(path)).replace("http", "ws"), cookie),
  };
  let up: () => void;
  const online = new Promise<void>((resolve) => (up = resolve));
  const client = new T3((on) => on && up(), net);
  return { client, online, fetch: net.fetch, ask: (text: string, threadId?: string, assistant?: Assistant) => ask(client, text, threadId, assistant) };
}

/** Node's WebSocket takes headers, which a browser's does not. */
export const socket = (address: string | URL, cookie: string) => new RealSocket(address, { headers: { cookie } } as never);

/** One call to a person's T3 Code, and its first answer, for what the module has no words for. */
export async function call(who: { cookie: string }, tag: string, payload: object = {}): Promise<any> {
  const ws = socket(`${APP.replace("http", "ws")}/ws?orchestrationProtocol=2`, who.cookie);
  await new Promise<any>((r, no) => { ws.onopen = r; ws.onerror = no; });
  const answer = new Promise<any>((r) => (ws.onmessage = ({ data }) => { const f = [JSON.parse(data)].flat().find((x) => x.requestId === "1"); if (f) r(f); }));
  ws.send(JSON.stringify({ _tag: "Request", id: "1", tag, payload, headers: [] }));
  return answer.finally(() => ws.close());
}

/** Sends a message and waits for the finished answer. */
async function ask(client: T3, text: string, threadId?: string, assistant?: Assistant): Promise<Answer> {
  const model = "deepseek/deepseek-v4.1-flash";
  const seen = threadId ? await new Promise<number>((r) => { const stop = client.thread(threadId, (c) => { r(c.messages.length); setTimeout(() => stop()); }); }) : 0;
  const id = threadId ? (await client.send(threadId, text, model), threadId) : await client.start(text, model, undefined, assistant);
  return new Promise<any>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer to ${text.slice(0, 80)}`)), 60_000);
    const stop = client.thread(id, (c) => {
      if (c.working || (c.messages.length < seen + 2 && c.error === undefined)) return;
      clearTimeout(timer);
      setTimeout(() => stop());
      resolve({ id, text: c.messages.at(-1)!.text, error: c.error });
    });
  });
}

// An assistant is paused for some seconds while its files are copied, and Docker runs nothing in it then.
export function docker(...args: string[]): string {
  for (let tries = 0; ; tries++) {
    try { return execFileSync("docker", args, { encoding: "utf8" }).trim(); } catch (e) {
      if (tries >= 60 || !String(e.stderr).includes("is paused, unpause")) throw e;
      execFileSync("sleep", ["0.5"]);
    }
  }
}
export const sql = (query: string) => docker("exec", `${PREFIX}-postgres-1`, "psql", "-U", "postgres", "-Atc", query);
let failed = 0;
export function check(name: string, ok: unknown, detail?: unknown): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${JSON.stringify(detail)?.slice(0, 600)}`}`);
  if (!ok) { failed++; process.exitCode = 1; }
}
