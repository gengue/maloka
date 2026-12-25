// Signs a test person in through the real OIDC pages, the way a browser would.
import { readFileSync } from "node:fs";
export const APP = "http://localhost:48080";
export const DEV = "http://localhost:48081";
const env = readFileSync(new URL("../.env", import.meta.url), "utf8");
export const PASSWORD = env.match(/^TEST_PASSWORD=(.*)$/m)[1];

export async function login(email, password = PASSWORD) {
  const jar = {};
  const go = async (url, init = {}) => {
    const { host } = new URL(url);
    const cookies = Object.entries((jar[host] ??= {})).map(([k, v]) => `${k}=${v}`).join("; ");
    const reply = await fetch(url, { ...init, redirect: "manual", headers: { ...init.headers, cookie: cookies } });
    for (const line of reply.headers.getSetCookie()) {
      const [, name, value] = line.match(/^([^=]+)=([^;]*)/);
      jar[host][name] = value;
    }
    const next = reply.headers.get("location");
    if (next) return go(new URL(next, url).href);
    return { reply, url, body: await reply.text() };
  };
  let step = await go(APP);
  const action = step.body.match(/<form[^>]*action="([^"]+)"/)[1].replaceAll("&amp;", "&");
  step = await go(new URL(action, step.url).href, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ login: email, password }),
  });
  return { status: step.reply.status, cookie: `gw=${jar["localhost:48080"]?.gw}` };
}

export async function ask(cookie, text, threadId) {
  const start = performance.now();
  const reply = await fetch(`${APP}/api/message`, {
    method: "POST", headers: { cookie }, body: JSON.stringify({ text, threadId }),
  });
  const out = { status: reply.status, text: "", pieces: 0 };
  let rest = "";
  for await (const chunk of reply.body.pipeThrough(new TextDecoderStream())) {
    const lines = (rest + chunk).split("\n");
    rest = lines.pop();
    for (const line of lines) {
      const item = JSON.parse(line);
      if (item.text) { out.first ??= Math.round(performance.now() - start); out.text += item.text; out.pieces++; }
      if (item.threadId) out.threadId = item.threadId;
      if (item.error) out.error = true;
    }
  }
  out.total = Math.round(performance.now() - start);
  return out;
}
