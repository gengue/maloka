// T3 Code's own desktop and phone apps: their address, their code, and turning them off.
import { APP, login, sql } from "./client.ts";
const check = (name: string, ok) => (console.log(ok ? "ok" : "FAILED", name), ok || (process.exitCode = 1));
const [ana, bruno] = await Promise.all(["ana", "bruno"].map((name) => login(`${name}@example.test`)));

check("off until someone asks", (await bruno.api("apps")).body.on === false);
const { link, open } = (await ana.api("apps", "POST")).body;
const url = new URL(link), base = url.origin, code = new URLSearchParams(url.hash.slice(1)).get("token");
check("the address is one of its own", url.host !== new URL(APP).host && open.startsWith("t3code://pair?pairingUrl="));

const about = await fetch(`${base}/.well-known/t3/environment`);
check("the app learns which environment it is", about.ok && (await about.json()).environmentId);
check("nothing without a code", (await (await fetch(`${base}/api/auth/session`, { headers: { cookie: ana.cookie } })).json()).authenticated === false);
check("no company pages there", (await fetch(`${base}/company/me`, { headers: { cookie: ana.cookie } })).status === 404);
check("an unknown address leads nowhere", (await fetch(base.replace(/\/\/[a-z0-9]+/, "//" + "a".repeat(26)) + "/.well-known/t3/environment")).status === 404);

const exchange = (token: string) =>
  fetch(`${base}/oauth/token`, {
    method: "POST",
    headers: { origin: "t3code://app", "sec-fetch-site": "cross-site", "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      subject_token: token,
      subject_token_type: "urn:t3:params:oauth:token-type:environment-bootstrap",
      requested_token_type: "urn:ietf:params:oauth:token-type:access_token",
    }),
  });
const given = await exchange(code!), { access_token } = await given.json();
check("the code gives access", given.ok && access_token);
check("only once", !(await exchange(code!)).ok);
const bearer = { authorization: `Bearer ${access_token}`, origin: "t3code://app" };
check("the app is signed in", (await (await fetch(`${base}/api/auth/session`, { headers: bearer })).json()).authenticated === true);

const ticket = async () => (await (await fetch(`${base}/api/auth/websocket-ticket/rpc`, { method: "POST", headers: bearer })).json()).ticket;
const socket = new WebSocket(`${base.replace("http", "ws")}/ws?orchestrationProtocol=2&wsTicket=${await ticket()}`);
await new Promise<any>((good, bad) => ((socket.onopen = good), (socket.onerror = bad)));
check("its connection opens", true);

const closed = new Promise<any>((good) => (socket.onclose = good));
check("turned off", (await ana.api("apps", "DELETE")).status === 204);
check("what was open closes", await Promise.race([closed.then(() => true), new Promise((late) => setTimeout(late, 5000, false))]));
check("the old address is gone", (await fetch(`${base}/api/auth/session`, { headers: bearer })).status === 404);
const next = new URL((await ana.api("apps", "POST")).body.link).origin;
check("the next address is another", next !== base);
sql("update users set disabled_at = now() where email = 'ana@example.test'");
check("nobody without access gets in", (await fetch(`${next}/.well-known/t3/environment`)).status === 404);
sql("update users set disabled_at = null where email = 'ana@example.test'");
process.exit();
