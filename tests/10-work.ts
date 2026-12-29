// Files, pages, webhooks and the assistant's own browser.
import { createHmac } from "node:crypto";
import { APP, check, docker, environment, login, realFetch, sql, type Person } from "./client.ts";

const [ana, bruno] = await Promise.all(["ana", "bruno"].map((n) => login(`${n}@example.test`)));
const id = sql("select id from users where email = 'bruno@example.test'");
const inside = (command: string) => { try { return docker("exec", environment(id), "sh", "-c", command); } catch (e) { return `${e.stdout}${e.stderr}`; } };
const put = (path: string, body, who = bruno) => realFetch(`${APP}/company/work/${path}`, { method: "PUT", headers: { cookie: who.cookie, origin: APP }, body });

// Files.
check("a file arrives in the work folder", (await put("in/a%20b.txt", "tide")).status === 200 && inside("cat '/home/node/work/in/a b.txt'") === "tide");
check("the assistant may change it", inside("echo x >> '/home/node/work/in/a b.txt' && echo ok").includes("ok"));
const again = await put("in/a%20b.txt", "ebb");
check("another with the same name gets a number and replaces nothing", (await again.json()) === "in/a b (2).txt" && inside("cd /home/node/work/in && cat 'a b.txt' 'a b (2).txt' && ls -A | wc -l") === "tidex\nebb2", again.status);
for (const path of ["..%2fx", ".ssh/x", "a/..%2f..%2fx"]) check(`nothing is written at ${path}`, (await put(path, "x")).status === 400);
check("it can be deleted", (await bruno.api("work/in", "DELETE")).status === 200 && inside("ls /home/node/work/in 2>&1").includes("No such file"));
check("what is not there cannot", (await bruno.api("work/in", "DELETE")).status === 409);

// Pages.
inside("mkdir -p /home/node/work/report && cd /home/node/work/report && echo '<script src=app.js></script>' > index.html && echo 'document.title=1' > app.js");
const made = JSON.parse(inside('sh /catalog/publish /home/node/work/report "Tide report"'));
check("the assistant puts a page behind a link, only for its person", made.version === 1 && made.access === "private", made);
const see = (who: Person | null, url = made.link) => realFetch(url, { redirect: "manual", headers: who ? { cookie: who.cookie } : {} });
check("nobody else opens it, not even an administrator", (await see(ana)).status === 404 && [302, 303].includes((await see(null)).status));
const at = (await (await see(bruno)).text()).match(/<iframe src="([^"]+)"/)![1];
const file = await see(null, `${at}app.js`);
const policy = file.headers.get("content-security-policy");
check("its files load only through the frame, shut in", (await file.text()).includes("title=1") && policy!.startsWith("sandbox") && policy!.includes("default-src 'none'") && !policy!.includes("same-origin"), policy);
check("the same folder keeps its link", JSON.parse(inside('sh /catalog/publish /home/node/work/report "Tide report"')).link === made.link);
const page = (await bruno.api("shares")).body.mine.find((s) => made.link.endsWith(s.id));
await bruno.api(`shares/${page.id}`, "PATCH", { access: "company", people: [] });
check("a person opens it to the company", (await see(ana)).status === 200);
await bruno.api(`shares/${page.id}`, "DELETE");
check("deleted, it is gone, also for a frame that is open", (await see(bruno)).status === 404 && (await see(null, `${at}app.js`)).status === 404);

// Webhooks.
const hook = (await bruno.api("hooks", "POST", { title: "New order", text: "Say what arrived" })).body;
check("the list does not repeat the secret", !JSON.stringify((await bruno.api("hooks")).body).includes(hook.secret));
const call = (body, secret = hook.secret) => realFetch(hook.address, { method: "POST", body, headers: { "x-hub-signature-256": `sha256=${createHmac("sha256", secret).update(body).digest("hex")}` } });
check("a call that is not signed right does nothing", (await call('{"n":1}', "another secret")).status === 401);
check("a signed one is taken", (await call('{"order":"lantern-7"}')).status === 202);
let state = "";
for (let i = 0; i < 60 && state !== "done"; i++) { await new Promise((r) => setTimeout(r, 500)); state = sql(`select state from hook_calls where hook_id = ${hook.id}`); }
check("and the assistant works on it", state === "done", state);
await call('{"order":"lantern-7"}');
check("the same delivery is not done twice", sql(`select count(*) from hook_calls where hook_id = ${hook.id}`) === "1");
await bruno.api(`hooks/${hook.id}`, "DELETE");
check("deleted, its address stops", (await call("{}")).status === 404);

// What the harnesses may do.
check("only the company's models are offered", !/^opencode\//m.test(inside("opencode models")) && inside("opencode models").includes("openrouter/"), inside("opencode models"));
check("a person's own ChatGPT apps are off", /^apps\s+\S+\s+false/m.test(inside("codex features list")));
check("T3 Code itself reaches the internet through the exit", inside(`node -e 'fetch("https://example.com").then(r=>console.log(r.status),e=>console.log(e.message))'`).trim() === "200");
check("and so does a browser, which has no pass", inside("env -u HTTPS_PROXY -u https_proxy curl -s -o /dev/null -w '%{http_code}' -x http://platform:8091 https://example.com") === "200");
check("but not the server's own network", inside("curl -s -o /dev/null -w '%{http_connect}' -x http://platform:8091 https://postgres:5432; true").startsWith("502"));
process.exit();
