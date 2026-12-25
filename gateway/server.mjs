import http from "node:http";
import { readFileSync } from "node:fs";
import { randomBytes, timingSafeEqual, createHash } from "node:crypto";
import * as oidc from "openid-client";
import { sendMessage, tokenOf } from "./t3.mjs";

// Who may enter, and which container is theirs. The browser never names a container.
const PEOPLE = { "ana@example.test": "ana", "bruno@example.test": "bruno" };
const PUBLIC_URL = "http://localhost:48080";
const page = readFileSync("index.html");

// ---- Sign-in ----------------------------------------------------------------
// ponytail: sessions live in memory, so a gateway restart signs everyone out. Postgres if this goes on.
const sessions = new Map();
const pending = new Map();
let provider;
const getProvider = async () =>
  (provider ??= await oidc.discovery(
    new URL("http://dex.localhost:45556"),
    "gateway",
    process.env.OIDC_CLIENT_SECRET,
    undefined,
    { execute: [oidc.allowInsecureRequests] }, // local test provider only
  ));

const cookie = (req, name) =>
  req.headers.cookie?.split("; ").find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);
const personOf = (req) => {
  const session = sessions.get(cookie(req, "gw"));
  return session && session.expires > Date.now() ? session.person : undefined;
};
const setCookie = (name, value, maxAge) =>
  `${name}=${value}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`;

async function login(res) {
  const [state, nonce, verifier] = [oidc.randomState(), oidc.randomNonce(), oidc.randomPKCECodeVerifier()];
  pending.set(state, { nonce, verifier });
  setTimeout(() => pending.delete(state), 600_000).unref();
  const url = oidc.buildAuthorizationUrl(await getProvider(), {
    redirect_uri: `${PUBLIC_URL}/callback`,
    scope: "openid email",
    state,
    nonce,
    code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
    code_challenge_method: "S256",
  });
  res.writeHead(302, { location: url.href, "set-cookie": setCookie("gw_state", state, 600) }).end();
}

async function callback(req, res, url) {
  const state = cookie(req, "gw_state");
  const flow = pending.get(state);
  pending.delete(state);
  if (!flow) return res.writeHead(400).end("Sign in again.");
  const tokens = await oidc.authorizationCodeGrant(await getProvider(), url, {
    expectedState: state,
    expectedNonce: flow.nonce,
    pkceCodeVerifier: flow.verifier,
  });
  const claims = tokens.claims();
  const person = claims.email_verified ? PEOPLE[claims.email] : undefined;
  if (!person) return res.writeHead(403).end("No access.");
  const id = randomBytes(32).toString("base64url");
  sessions.set(id, { person, expires: Date.now() + 8 * 3600_000 });
  res.writeHead(302, { location: "/", "set-cookie": setCookie("gw", id, 8 * 3600) }).end();
}

const readBody = async (req, limit) => {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    if ((size += chunk.length) > limit) throw Object.assign(new Error("Too large"), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
};

// A page on another origin must not act with this person's cookie. Ports share cookies.
const sameOrigin = (req) => !req.headers.origin || req.headers.origin === `http://${req.headers.host}`;

const guard = (handler) => async (req, res) => {
  try {
    await handler(req, res, new URL(req.url, PUBLIC_URL));
  } catch (error) {
    console.error(error.message);
    if (!res.headersSent) res.writeHead(error.status ?? 502);
    res.end();
  }
};

// ---- Simple screen ----------------------------------------------------------
http
  .createServer(guard(async (req, res, url) => {
    if (url.pathname === "/healthz") return res.end("ok");
    if (url.pathname === "/callback") return callback(req, res, url);
    const person = personOf(req);
    if (!person) return req.method === "GET" ? login(res) : res.writeHead(401).end();
    if (req.method === "GET" && url.pathname === "/") {
      return res.writeHead(200, { "content-type": "text/html; charset=utf-8" }).end(page);
    }
    if (req.method === "GET" && url.pathname === "/api/me") return res.end(person);
    if (req.method === "POST" && url.pathname === "/api/message") {
      if (!sameOrigin(req)) return res.writeHead(403).end();
      const { text, threadId } = JSON.parse(await readBody(req, 100_000));
      if (typeof text !== "string" || !text.trim()) return res.writeHead(400).end();
      res.writeHead(200, { "content-type": "application/x-ndjson", "cache-control": "no-store" });
      const write = (item) => res.write(`${JSON.stringify(item)}\n`);
      try {
        write({ threadId: await sendMessage(person, { text, threadId }, (piece) => write({ text: piece })) });
      } catch (error) {
        console.error(person, error.message);
        write({ error: true });
      }
      return res.end();
    }
    res.writeHead(404).end();
  }))
  .listen(8080);

// ---- T3 Code's own interface, proxied to the person's container ---------------
async function upstream(req, person) {
  const headers = { ...req.headers, authorization: `Bearer ${await tokenOf(person)}` };
  // The container belongs to the person: never hand it the gateway's own session.
  headers.cookie = (req.headers.cookie ?? "")
    .split("; ").filter((c) => c && !/^gw(_state)?=/.test(c)).join("; ");
  if (!headers.cookie) delete headers.cookie;
  return { host: person, port: 3773, method: req.method, path: req.url, headers };
}
http
  .createServer(guard(async (req, res) => {
    const person = personOf(req);
    if (!person) return res.writeHead(302, { location: PUBLIC_URL }).end();
    if (!sameOrigin(req)) return res.writeHead(403).end();
    const forward = http.request(await upstream(req, person), (reply) => {
      const headers = { ...reply.headers };
      // Nor let it overwrite that session.
      const own = headers["set-cookie"]?.filter((c) => !/^\s*gw(_state)?\s*=/i.test(c));
      if (own?.length) headers["set-cookie"] = own; else delete headers["set-cookie"];
      res.writeHead(reply.statusCode, headers);
      reply.pipe(res);
    });
    forward.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
    req.pipe(forward);
  }))
  .on("upgrade", async (req, socket, head) => {
    socket.on("error", () => socket.destroy());
    const person = personOf(req);
    if (!person || !sameOrigin(req)) return socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    try {
      const forward = http.request(await upstream(req, person));
      forward.on("upgrade", (reply, other, otherHead) => {
        const lines = [];
        for (let i = 0; i < reply.rawHeaders.length; i += 2) lines.push(`${reply.rawHeaders[i]}: ${reply.rawHeaders[i + 1]}`);
        socket.write(`HTTP/1.1 101 Switching Protocols\r\n${lines.join("\r\n")}\r\n\r\n`);
        if (otherHead.length) socket.write(otherHead);
        if (head.length) other.write(head);
        other.on("error", () => socket.destroy());
        socket.pipe(other).pipe(socket);
      });
      forward.on("response", (reply) => socket.end(`HTTP/1.1 ${reply.statusCode} Refused\r\n\r\n`));
      forward.on("error", () => socket.destroy());
      forward.end();
    } catch { socket.destroy(); }
  })
  .listen(8081);

// ---- Model calls: containers hold a personal token, only the gateway holds the real key --------
const LIMIT = Number(process.env.SPEND_LIMIT_USD);
const spent = { ana: 0, bruno: 0 }; // ponytail: in memory, resets on restart. Postgres if this goes on.
const digest = (value) => createHash("sha256").update(value).digest();
const LLM = [["ana", digest(process.env.LLM_TOKEN_ANA)], ["bruno", digest(process.env.LLM_TOKEN_BRUNO)]];
http
  .createServer(guard(async (req, res, url) => {
    const given = digest((req.headers.authorization ?? "").replace(/^Bearer /i, ""));
    const person = LLM.find(([, token]) => timingSafeEqual(token, given))?.[0];
    if (!person) return res.writeHead(401).end();
    if (url.pathname === "/spent") return res.end(String(spent[person]));
    const allowed = req.method === "POST" ? "/api/v1/chat/completions" : "/api/v1/models";
    if (url.pathname !== allowed) return res.writeHead(404).end();
    if (spent[person] >= LIMIT) return res.writeHead(402).end('{"error":{"message":"Spending limit reached"}}');
    const reply = await fetch(`https://openrouter.ai${allowed}`, {
      method: req.method,
      headers: { authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, "content-type": "application/json" },
      body: req.method === "POST" ? await readBody(req, 20_000_000) : undefined,
    });
    res.writeHead(reply.status, { "content-type": reply.headers.get("content-type") ?? "application/json" });
    let tail = "";
    for await (const chunk of reply.body ?? []) {
      res.write(chunk);
      tail = (tail + Buffer.from(chunk).toString("latin1")).slice(-20_000);
    }
    res.end();
    // OpenRouter reports the price of the call in the last usage block.
    const cost = [...tail.matchAll(/"cost":\s*([\d.eE+-]+)/g)].at(-1)?.[1];
    if (req.method === "POST") {
      if (cost === undefined) console.error(person, "call without a reported cost", reply.status);
      spent[person] += Number(cost ?? 0);
      console.log(person, "spent", spent[person].toFixed(6));
    }
  }))
  .listen(8090);
