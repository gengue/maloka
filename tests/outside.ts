// Stand-ins for Google Chat, Gmail, Slack and ClickUp: they check what they are asked with, and remember what was written.
// "/said" gives that back to the tests, and "/sign" signs a request the way Google does.
import net from "node:net";
import { createSign, createVerify, generateKeyPairSync } from "node:crypto";

const google = generateKeyPairSync("rsa", { modulusLength: 2048 });
const account = generateKeyPairSync("rsa", { modulusLength: 2048 });
const base = "http://llm:8090/google";
const part = (value) => Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
const said: any[] = [], mails: any[] = [], groups = {}, channels = {}, webhooks = new Map();
const CLICKUP = { token: "pk_test", bot: 7001, secret: "whsec" };

export function outside(req, res, body) {
  const url = new URL(req.url, base);
  const send = (value, status = 200) => (res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value)), true);
  const json = () => JSON.parse(body || "{}");
  const path = url.pathname;
  if (path === "/said") return send({ said, webhooks: [...webhooks] });
  if (path === "/account") return send({ type: "service_account", client_email: "bot@project.iam.gserviceaccount.com", token_uri: `${base}/token`, private_key: account.privateKey.export({ type: "pkcs8", format: "pem" }) });
  if (path === "/sign") {
    const now = Math.floor(Date.now() / 1000);
    const content = `${part({ alg: "RS256", kid: "1", typ: "JWT" })}.${part({ iss: base, iat: now, exp: now + 300, email_verified: true, ...json() })}`;
    return send({ token: `${content}.${createSign("RSA-SHA256").update(content).sign(google.privateKey, "base64url")}` });
  }

  // An API that tells how it was asked.
  if (path.startsWith("/api/v3")) return send({ method: req.method, path: req.url, key: req.headers["x-key"] ?? req.headers.authorization ?? null, body });

  if (path === "/google/.well-known/openid-configuration") return send({ issuer: base, jwks_uri: `${base}/keys`, authorization_endpoint: `${base}/x`, token_endpoint: `${base}/token`, id_token_signing_alg_values_supported: ["RS256"] });
  if (path === "/google/keys") return send({ keys: [{ ...google.publicKey.export({ format: "jwk" }), kid: "1", alg: "RS256", use: "sig" }] });
  if (path === "/google/token") {
    const [head, claims, signature] = new URLSearchParams(body).get("assertion")!.split(".");
    const { iss, scope } = JSON.parse(Buffer.from(claims!, "base64url").toString());
    const ok = createVerify("RSA-SHA256").update(`${head}.${claims}`).verify(account.publicKey, signature, "base64url") && iss.startsWith("bot@") && scope.endsWith("/chat.bot");
    return ok ? send({ access_token: "google-token", token_type: "Bearer", expires_in: 3600 }) : send({ error: "invalid_grant" }, 400);
  }
  // People's own Google Chat, with the groups that a test puts there.
  if (path === "/groups") return Object.assign(groups, json()), send({});
  if (req.method === "GET" && path.startsWith("/google/v1/spaces")) {
    if (req.headers.authorization !== "Bearer persons-token") return send({}, 401);
    const [, name, messages] = path.match(/^\/google\/v1\/(?:(spaces\/[^/]+)(\/messages)?|spaces)$/)!;
    const about = ({ messages: _, accessSettings, ...rest }: any) => rest;
    if (!name) return send({ spaces: Object.values(groups).map(about) }); // the list does not say who can join
    const group = groups[name];
    if (!group) return send({}, 403);
    if (!messages) return send({ ...about(group), accessSettings: group.accessSettings });
    const filter = url.searchParams.get("filter"), [, after] = filter!.match(/createTime > "([^"]+)"/) ?? [], [, before] = filter!.match(/createTime < "([^"]+)"/) ?? [], [, thread] = filter!.match(/thread\.name = (\S+)/) ?? [];
    const found = group.messages.filter((m) => (after ? Date.parse(m.createTime) > Date.parse(after) && Date.parse(m.createTime) < Date.parse(before) : m.thread.name === thread));
    const from = Number(url.searchParams.get("pageToken") || 0); // two at a time
    return send({ messages: found.slice(from, from + 2), ...(from + 2 < found.length && { nextPageToken: String(from + 2) }) });
  }
  // People's Gmail, with the emails that a test puts there. It finds what is after a moment, by its sender's domain and by its subject.
  if (path === "/mails") return mails.push(...json()), send({});
  if (path.startsWith("/gmail/v1/users/me/")) {
    if (req.headers.authorization !== "Bearer mail-token") return send({}, 401);
    const at = path.slice("/gmail/v1/users/me/".length), one = mails.find((m) => at === `messages/${m.id}`);
    if (at === "profile") return send({ emailAddress: "ana@example.test" });
    if (one) return send(one);
    const q = url.searchParams.get("q")!, after = Number(q.match(/after:(\d+)/)![1]) * 1000, subject = q.match(/subject:"([^"]*)"/)?.[1], from = q.match(/ from:\(([^)]*)\)/)?.[1]?.split(" OR ");
    const head = (m, name: string) => m.payload.headers.find((h) => h.name === name).value;
    const found = mails.filter((m) => Number(m.internalDate) >= after && (!subject || head(m, "Subject").includes(subject)) && (!from || from.some((f) => head(m, "From").includes(f)))).reverse();
    return send(found.length ? { messages: found.map(({ id }) => ({ id })) } : { resultSizeEstimate: 0 });
  }
  // Slack says everything with 200, the newest first, and a thread's answers only when asked for that thread.
  if (path === "/channels") return Object.assign(channels, json()), send({});
  if (path.startsWith("/slack/api/")) {
    const method = path.slice("/slack/api/".length), ask = Object.fromEntries(url.searchParams);
    if (req.headers.authorization !== "Bearer slack-token") return send({ ok: false, error: "invalid_auth" });
    const about = ({ messages: _, ...rest }: any) => rest;
    const pageOf = (name: string, all) => { // two at a time
      const from = Number(ask.cursor || 0);
      return send({ ok: true, [name]: all.slice(from, from + 2), response_metadata: { next_cursor: from + 2 < all.length ? String(from + 2) : "" } });
    };
    if (method === "auth.test") return send({ ok: true, url: "https://harbor.slack.test/" });
    if (method === "users.info") return send(ask.user === "U1" ? { ok: true, user: { name: "bruno", real_name: "Bruno Sailor" } } : { ok: false, error: "user_not_found" });
    if (method === "users.conversations") return pageOf("channels", Object.values(channels).map(about));
    const channel = channels[ask.channel];
    if (!channel) return send({ ok: false, error: "channel_not_found" });
    if (method === "conversations.info") return send({ ok: true, channel: about(channel) });
    const inTime = (m) => Number(m.ts) > Number(ask.oldest ?? 0) && Number(m.ts) < Number(ask.latest ?? Infinity);
    const isReply = (m) => m.thread_ts && m.thread_ts !== m.ts;
    if (method === "conversations.history") return pageOf("messages", channel.messages.filter((m) => !isReply(m) && inTime(m)).toReversed());
    if (method === "conversations.replies") return pageOf("messages", channel.messages.filter((m) => m.ts === ask.ts || (m.thread_ts === ask.ts && inTime(m))));
    return send({ ok: false, error: "unknown_method" });
  }
  const place = path.match(/^\/google\/v1\/(spaces\/[^/]+)\/messages$/);
  if (place) {
    if (req.headers.authorization !== "Bearer google-token") return send({}, 401);
    const id = url.searchParams.get("requestId");
    // The same number twice is the same message.
    if (!said.some((one) => one.id === id)) said.push({ service: "google", id, place: place[1], thread: json().thread?.name, text: json().text });
    return send({ name: `${place[1]}/messages/${said.length}` });
  }

  if (!path.startsWith("/clickup/api/v2/")) return false;
  if (req.headers.authorization !== CLICKUP.token) return send({ err: "Token invalid" }, 401);
  const at = path.slice("/clickup/api/v2/".length), way = `${req.method} ${at}`;
  if (way === "GET user") return send({ user: { id: CLICKUP.bot, username: "Helper" } });
  if (way === "GET team") return send({ teams: [{ id: "1", name: "Harbor" }, { id: "2", name: "Other" }] });
  if (way === "POST team/1/webhook") { webhooks.set("w1", json()); return send({ id: "w1", webhook: { id: "w1", secret: CLICKUP.secret } }); }
  if (way === "PUT webhook/w1") { webhooks.set("w1", json()); return send({}); }
  if (way === "DELETE webhook/w1") { webhooks.delete("w1"); return send({}); }
  if (way === "GET task/t1") return send({ id: "t1", name: "Paint the lighthouse", status: { status: "open" }, url: "https://example.test/t1", markdown_description: "It has to be **white**." });
  if (way === "GET task/t1/comment") return send({ comments: [
    { id: "2", date: String(Date.now() - 1000), comment_text: "@Helper what color?", user: { id: 1, username: "Bruno" } },
    { id: "1", date: String(Date.now() - 90_000), comment_text: "The ladder is broken", user: { id: 2, username: "Carla" } }] });
  if (way === "GET task/t2") return send({ id: "t2", name: "Sweep the pier", status: { status: "open" }, url: "https://example.test/t2", markdown_description: "" });
  if (way === "GET task/t2/comment") return send({ comments: [] });
  const comment = at.match(/^(task|comment)\/([^/]+)\/(comment|reply)$/);
  if (req.method === "POST" && comment) { said.push({ service: "clickup", place: comment[2], thread: comment[1] === "comment", comment: json().comment }); return send({ id: said.length }); }
  return send({ err: way }, 404);
}

// A mail server that takes everything.
net.createServer((socket) => {
  let data = "", reading = false;
  socket.on("error", () => {});
  socket.write("220 mail\r\n");
  socket.on("data", (chunk) => {
    data += chunk;
    for (let end; (end = data.indexOf(reading ? "\r\n.\r\n" : "\r\n")) >= 0; ) {
      const line = data.slice(0, end);
      data = data.slice(end + (reading ? 5 : 2));
      if (reading) { said.push({ service: "email", place: line.match(/^To: (.*)$/m)![1].trim(), text: line }); reading = false; socket.write("250 ok\r\n"); }
      else if (/^DATA/i.test(line)) { reading = true; socket.write("354 go on\r\n"); }
      else if (/^QUIT/i.test(line)) socket.end("221 bye\r\n");
      else socket.write("250 ok\r\n");
    }
  });
}).listen(8025);
