// Signs people in through the real pages, the way a browser would, and gives them the web's own T3 module.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { T3 } from "./t3.ts";

// The same variables compose.yaml takes, to test a second setup.
export const PREFIX = process.env.PREFIX ?? "workspace", SUBNET = process.env.SUBNET ?? "213";
export const APP = `http://localhost:${process.env.PORT ?? 48180}`;
export const environment = (id) => `${PREFIX}-env-${id}`;
const PASSWORD = readFileSync(new URL("../.env", import.meta.url), "utf8").match(/^TEST_PASSWORD=(.*)$/m)[1];

/** Signs in, starting at a page if one is given. `landed` is where it ends. */
export async function login(email, page = "/") {
  const jar = {};
  const go = async (url, init = {}) => {
    const { host } = new URL(url);
    const cookie = Object.entries((jar[host] ??= {})).map(([k, v]) => `${k}=${v}`).join("; ");
    const reply = await realFetch(url, { ...init, redirect: "manual", headers: { ...init.headers, cookie } });
    for (const line of reply.headers.getSetCookie()) {
      const [, name, value] = line.match(/^([^=]+)=([^;]*)/);
      jar[host][name] = value;
    }
    const next = reply.headers.get("location");
    if (next && new URL(next, url).href !== `${APP}${page}`) return go(new URL(next, url).href);
    if (next) jar.landed = new URL(next, url).href;
    return { reply, url, body: await reply.text() };
  };
  let step = await go(`${APP}${page}`);
  if (!/(^|\.)localhost$/.test(new URL(step.url).hostname)) throw new Error(`${APP} signs in elsewhere: the test password stays here`);
  const action = step.body.match(/<form[^>]*action="([^"]+)"/)[1].replaceAll("&amp;", "&");
  step = await go(new URL(action, step.url).href, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ login: email, password: PASSWORD }),
  });
  const cookie = `ws_session=${jar[new URL(APP).host]?.ws_session}`;
  return {
    status: step.reply.status, cookie, landed: jar.landed,
    api: async (path, method = "GET", body, space) => {
      const r = await realFetch(`${APP}/company/${path}`, { method, headers: { cookie, "content-type": "application/json", ...(space && { "x-space": String(space) }) }, body: body && JSON.stringify(body) });
      const text = await r.text();
      return { status: r.status, body: text.startsWith("{") || text.startsWith("[") || text === "null" ? JSON.parse(text) : text };
    },
  };
}

// Under a second name for the suites that have a "fetch" of their own.
export const realFetch = globalThis.fetch;
export const RealSocket = globalThis.WebSocket;

/** T3 Code as one person sees it, in their own environment or in a team space. Several can be open at once. */
export function t3For(cookie, space) {
  const within = (path) => {
    const address = new URL(path, APP);
    if (space) address.searchParams.set("space", space);
    return address;
  };
  const net = {
    fetch: (path, init = {}) => fetch(within(path), { ...init, headers: { ...init.headers, cookie } }),
    open: (path) => new WebSocket(String(within(path)).replace("http", "ws"), { headers: { cookie } }),
  };
  let up;
  const online = new Promise((resolve) => (up = resolve));
  const client = new T3((on) => on && up(), net);
  return { client, online, fetch: net.fetch, ask: (text, threadId, assistant) => ask(client, text, threadId, assistant) };
}

/** One call to a person's T3 Code, and its first answer, for what the module has no words for. */
export async function call(who, tag, payload = {}) {
  const ws = new WebSocket(`${APP.replace("http", "ws")}/ws?orchestrationProtocol=2`, { headers: { cookie: who.cookie } });
  await new Promise((r, no) => { ws.onopen = r; ws.onerror = no; });
  const answer = new Promise((r) => (ws.onmessage = ({ data }) => { const f = [JSON.parse(data)].flat().find((x) => x.requestId === "1"); if (f) r(f); }));
  ws.send(JSON.stringify({ _tag: "Request", id: "1", tag, payload, headers: [] }));
  return answer.finally(() => ws.close());
}

/** Sends a message and waits for the finished answer. */
async function ask(client, text, threadId, assistant) {
  const model = "deepseek/deepseek-v4.1-flash";
  const seen = threadId ? await new Promise((r) => { const stop = client.thread(threadId, (c) => { r(c.messages.length); setTimeout(() => stop()); }); }) : 0;
  const id = threadId ? (await client.send(threadId, text, model), threadId) : await client.start(text, model, undefined, assistant);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`no answer to ${text.slice(0, 80)}`)), 60_000);
    const stop = client.thread(id, (c) => {
      if (c.working || (c.messages.length < seen + 2 && c.error === undefined)) return;
      clearTimeout(timer);
      setTimeout(() => stop());
      resolve({ id, text: c.messages.at(-1).text, error: c.error });
    });
  });
}

export const docker = (...args) => execFileSync("docker", args, { encoding: "utf8" }).trim();
export const sql = (query) => docker("exec", `${PREFIX}-postgres-1`, "psql", "-U", "postgres", "-Atc", query);
let failed = 0;
export function check(name, ok, detail) {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : `: ${JSON.stringify(detail)?.slice(0, 600)}`}`);
  if (!ok) { failed++; process.exitCode = 1; }
}
