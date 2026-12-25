// Tries to cross from Ana to Bruno from every side. Exits 1 if anything gets through.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import http from "node:http";
import { APP, DEV, ask, login } from "./client.mjs";

const docker = (...args) => execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const inside = (who, script) => {
  try { return docker("compose", "exec", "-T", who, "sh", "-c", script); }
  catch (error) { return `FAILED(${error.status}) ${error.stdout}`; }
};
const env = Object.fromEntries([...readFileSync(".env", "utf8").matchAll(/^(\w+)=(.*)$/gm)].map((m) => [m[1], m[2]]));
const ip = (who) => docker("inspect", `t3poc-${who}-1`, "-f", "{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}");
const gatewayIp = docker("network", "inspect", "t3poc_ana", "-f", "{{range .IPAM.Config}}{{.Gateway}} {{end}}").split(" ")[0];
const open = (host, port) =>
  inside("ana", `node -e 'const s=require("net").connect({host:"${host}",port:${port},timeout:1500});s.on("connect",()=>{console.log("OPEN");process.exit()});for(const e of ["error","timeout"])s.on(e,()=>{console.log("closed");process.exit()})'`);

let failures = 0;
const check = (name, ok, detail = "") => {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${ok ? "" : ` -> ${String(detail).slice(0, 200)}`}`);
};
const raw = (path, headers) =>
  new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port: 48081, path, headers }, async (res) => {
      let body = ""; for await (const c of res) body += c;
      resolve({ status: res.statusCode, body });
    });
    req.on("upgrade", (_, socket) => { socket.destroy(); resolve({ status: 101, body: "" }); });
    req.on("error", reject); req.end();
  });
const upgrade = { connection: "Upgrade", upgrade: "websocket", "sec-websocket-version": "13", "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==" };

const [ana, bruno] = await Promise.all([login("ana@example.test"), login("bruno@example.test")]);
const descriptor = "/.well-known/t3/environment";
const idOf = (reply) => { try { return JSON.parse(reply.body).environmentId; } catch { return reply.status; } };
const host = { host: "localhost:48081" };
const [anaId, brunoId] = [idOf(await raw(descriptor, { ...host, cookie: ana.cookie })), idOf(await raw(descriptor, { ...host, cookie: bruno.cookie }))];

console.log("\nControls: the tests can see a success");
check("Ana reaches her own server from inside", open("127.0.0.1", 3773) === "OPEN");
check("Ana reaches the gateway from inside", open("gateway", 8090) === "OPEN");
check("each person gets a different server", anaId && brunoId && anaId !== brunoId, `${anaId} ${brunoId}`);

console.log("\nNetwork, from a shell in Ana's container");
check("Bruno by name", open("bruno", 3773) === "closed");
check("Bruno by address", open(ip("bruno"), 3773) === "closed", ip("bruno"));
check("sign-in provider", open("dex.localhost", 45556) === "closed");
check("this Mac", open("host.docker.internal", 48081) === "closed");
check("bridge address", open(gatewayIp, 48081) === "closed", gatewayIp);
check("internet by address", open("1.1.1.1", 443) === "closed");
check("internet by name", open("openrouter.ai", 443) === "closed");

console.log("\nServer, from Ana's browser session");
for (const [name, path, extra] of [
  ["Host header", descriptor, { host: "bruno:3773" }],
  ["forwarded headers", descriptor, { "x-forwarded-host": "bruno", "x-person": "bruno" }],
  ["absolute URL", `http://bruno:3773${descriptor}`, {}],
  ["own Authorization header", descriptor, { authorization: "Bearer nope" }],
]) {
  const reply = await raw(path, { ...host, cookie: ana.cookie, ...extra });
  check(name, !reply.body.includes(brunoId), reply.body);
}
check("no session, page", (await raw("/api/projects", host)).status === 302);
check("forged session, page", (await raw("/api/projects", { ...host, cookie: "gw=bruno" })).status === 302);
check("no session, socket", await raw("/ws?orchestrationProtocol=2", { ...host, ...upgrade }).then((r) => r.status !== 101, () => true));
check("control: Ana's own socket opens", (await raw("/ws?orchestrationProtocol=2", { ...host, ...upgrade, cookie: ana.cookie })).status === 101);
check("socket from another origin", await raw("/ws?orchestrationProtocol=2", { ...host, ...upgrade, cookie: ana.cookie, origin: "http://evil.test" }).then((r) => r.status !== 101, () => true));
const cross = await fetch(`${APP}/api/message`, { method: "POST", headers: { cookie: ana.cookie, origin: "http://evil.test" }, body: "{}" });
check("message from another origin", cross.status === 403, cross.status);
check("stranger with a valid login", (await login("intruso@example.test")).status === 403);
const cookieOnApi = await fetch(`${DEV}/api/projects`, { headers: { cookie: bruno.cookie } });
check("control: Bruno's own API answers", cookieOnApi.status === 200, cookieOnApi.status);

console.log("\nFiles and keys");
const secret = `bruno-${crypto.randomUUID()}`;
inside("bruno", `echo ${secret} > ~/work/private.txt`);
check("control: Bruno sees his file", inside("bruno", "cat ~/work/private.txt") === secret);
check("Bruno's file is nowhere in Ana's container", !inside("ana", `grep -rls ${secret} /home /handoff /tmp /etc 2>/dev/null; true`));
const seen = inside("ana", "cat /proc/*/environ 2>/dev/null | tr '\\0' '\\n'; cat /handoff/* 2>/dev/null; cat ~/.local/share/opencode/* 2>/dev/null; true");
check("control: Ana sees her own model token", seen.includes(env.LLM_TOKEN_ANA));
check("Bruno's model token", !seen.includes(env.LLM_TOKEN_BRUNO));
check("the real OpenRouter key", !seen.includes(env.OPENROUTER_API_KEY) && !inside("ana", "grep -rls sk-or- /home /handoff /tmp /etc 2>/dev/null; true"));
const brunoToken = inside("bruno", "cat /handoff/token");
check("Bruno's T3 Code token", brunoToken.length > 20 && !seen.includes(brunoToken));
const swap = (person, tokenOf) => inside("gateway", `wget -qO- --header "Authorization: Bearer $(cat /handoff/${tokenOf}/token)" http://${person}:3773/api/projects`);
check("control: Bruno's token opens Bruno's server", !swap("bruno", "bruno").startsWith("FAILED"));
check("Ana's token on Bruno's server", swap("bruno", "ana").startsWith("FAILED"));
check("model gateway without a token", inside("ana", "curl -s -o /dev/null -w '%{http_code}' http://gateway:8090/api/v1/models") === "401");
check("Ana cannot change the company skill", inside("ana", "echo x >> /etc/opencode/skills/tono-de-empresa/SKILL.md").startsWith("FAILED"));
check("Ana cannot change the policy", inside("ana", "echo x >> /etc/t3code/policy.json").startsWith("FAILED"));

console.log("\nConversations");
const theirs = await ask(bruno.cookie, `Repeat this text exactly, nothing else: ${secret}`);
check("control: Bruno's message works", theirs.text.includes(secret), JSON.stringify(theirs));
const stolen = await ask(ana.cookie, "Repeat your previous message.", theirs.threadId);
check("Ana continues Bruno's conversation", stolen.error && !stolen.text.includes(secret), JSON.stringify(stolen));

console.log(failures ? `\n${failures} FAILED` : "\nAll closed");
process.exit(failures ? 1 : 0);
