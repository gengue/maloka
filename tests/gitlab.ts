// Stand-in for a company's own GitLab, at https://git.example.test. It has the project tides/tables, with the real git behind it,
// and the plain repository tides/charts.
// It takes only the keys it gives when someone signs in.
import https from "node:https";
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const site = "https://git.example.test", at = "/tmp/repos/tides/tables.git";
const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
mkdirSync("/tmp/keys", { recursive: true });
const cert = (...args) => execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "30", ...args], { stdio: "ignore" });
cert("-subj", "/CN=Tests", "-keyout", "/tmp/keys/ca.key", "-out", "/tmp/keys/ca.pem");
cert("-subj", "/CN=git.example.test", "-addext", "subjectAltName=DNS:git.example.test", "-addext", "basicConstraints=critical,CA:FALSE", "-CA", "/tmp/keys/ca.pem", "-CAkey", "/tmp/keys/ca.key", "-keyout", "/tmp/keys/key.pem", "-out", "/tmp/keys/cert.pem");
writeFileSync("/trust/ca.pem", readFileSync("/tmp/keys/ca.pem"), { mode: 0o644 }); // the server under test reads it from here

git("init", "-q", "--bare", "-b", "main", at);
git("-C", at, "config", "http.receivepack", "true");
git("clone", "-q", at, "/tmp/first");
mkdirSync("/tmp/first/skills/tide", { recursive: true });
writeFileSync("/tmp/first/skills/tide/SKILL.md", "---\nname: Tide\ndescription: When someone asks for tides.\n---\nLook it up.\n");
git("-C", "/tmp/first", "add", ".");
git("-C", "/tmp/first", "-c", "user.name=Carla", "-c", "user.email=carla@example.test", "commit", "-qm", "First tables");
git("-C", "/tmp/first", "push", "-q", "origin", "HEAD:main");
git("clone", "-q", "--bare", at, "/tmp/repos/tides/charts.git");
git("-C", "/tmp/repos/tides/charts.git", "config", "http.receivepack", "true");

const keys = new Map(), requests: any[] = [];
const project = {
  id: 7, name: "tables", path: "tables", path_with_namespace: "tides/tables", default_branch: "main", web_url: `${site}/tides/tables`, visibility: "private",
  http_url_to_repo: `${site}/tides/tables.git`, ssh_url_to_repo: "git@git.example.test:tides/tables.git", namespace: { id: 3, path: "tides", full_path: "tides", kind: "group" },
  merge_method: "merge", merge_requests_enabled: true, issues_enabled: true, permissions: { project_access: { access_level: 40 }, group_access: null },
};

https.createServer({ key: readFileSync("/tmp/keys/key.pem"), cert: readFileSync("/tmp/keys/cert.pem") }, async (req, res) => {
  const url = new URL(req.url!, site), path = url.pathname;
  const send = (value, status = 200) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value));
  const [kind, sent = ""] = (req.headers.authorization ?? "").split(" ");
  const basic = kind === "Basic" ? Buffer.from(sent, "base64").toString() : "";
  const who = keys.get(basic ? basic.slice(basic.indexOf(":") + 1) : sent); // not PRIVATE-TOKEN: GitLab takes no sign-in there

  if (/^\/tides\/(tables|charts)\.git\//.test(path)) {
    if (!who) return res.writeHead(401, { "www-authenticate": 'Basic realm="GitLab"' }).end();
    const cgi = spawn("git", ["http-backend"], { env: { ...process.env, GIT_PROJECT_ROOT: "/tmp/repos", GIT_HTTP_EXPORT_ALL: "1", REMOTE_USER: who, PATH_INFO: path, QUERY_STRING: url.search.slice(1), REQUEST_METHOD: req.method!,
      CONTENT_TYPE: req.headers["content-type"] ?? "", CONTENT_LENGTH: req.headers["content-length"] ?? "", HTTP_CONTENT_ENCODING: req.headers["content-encoding"] ?? "", GIT_PROTOCOL: req.headers["git-protocol"]?.toString() ?? "" } });
    req.pipe(cgi.stdin);
    const parts: any[] = []; for await (const part of cgi.stdout) parts.push(part);
    const all = Buffer.concat(parts), end = all.indexOf("\r\n\r\n");
    const headers = Object.fromEntries(all.subarray(0, end).toString().split("\r\n").map((line) => line.split(/: (.*)/s)));
    return res.writeHead(parseInt(headers.Status ?? "200"), headers).end(all.subarray(end + 4));
  }

  let body = ""; for await (const part of req) body += part;
  if (path === "/oauth/authorize") {
    const q = url.searchParams;
    if (q.get("client_id") !== "app-id" || q.get("scope") !== "api write_repository" || !q.get("code_challenge")) return send({ error: "wrong application" }, 400);
    const back = new URL(q.get("redirect_uri")!); back.searchParams.set("state", q.get("state")!); back.searchParams.set("code", "code-of-bruno");
    return res.writeHead(200, { "content-type": "text/html" }).end(`<h1>Authorize Maloka to use your account?</h1><a href="${back.href.replaceAll("&", "&amp;")}">Authorize</a>`);
  }
  if (path === "/oauth/token") {
    const form = new URLSearchParams(body);
    if (basic !== "app-id:app-secret" && (form.get("client_id") !== "app-id" || form.get("client_secret") !== "app-secret")) return send({ error: "invalid_client" }, 401);
    const key = `gitlab-key-of-bruno-${keys.size}`; keys.set(key, "bruno");
    return send({ access_token: key, refresh_token: "renew", token_type: "Bearer", expires_in: 7200 });
  }
  if (path === "/oauth/revoke") return keys.clear(), send({});
  if (!path.startsWith("/api/v4/")) return send({ error: "404 Not Found" }, 404);
  if (!who) return send({ message: "401 Unauthorized" }, 401);
  const user = { id: 1, username: who, name: "Bruno", state: "active", web_url: `${site}/${who}`, avatar_url: null };
  const way = `${req.method} ${path.slice("/api/v4/".length)}`.replace(/projects\/(tides%2Ftables|7)(?=\/|$)/i, "project");
  if (way === "GET user") return send(user);
  if (way === "GET version" || way === "GET metadata") return send({ version: "18.7.0", revision: "1" });
  if (way === "GET project") return send(project);
  if (way === "GET projects") return send([project, { ...project, id: 8, name: "charts", path: "charts", path_with_namespace: "tides/charts", web_url: `${site}/tides/charts` }].filter((one) => one.path_with_namespace.includes(url.searchParams.get("search") ?? "")));
  if (way === "GET project/repository/archive.tar.gz") {
    return res.writeHead(200, { "content-type": "application/octet-stream" }).end(execFileSync("git", ["-C", at, "archive", "--format=tar.gz", "--prefix=tables-main/", url.searchParams.get("sha") ?? "main"]));
  }
  if (way === "POST project/merge_requests") {
    const is = (req.headers["content-type"] ?? "").includes("json") ? JSON.parse(body) : Object.fromEntries(new URLSearchParams(body));
    const now = new Date().toISOString();
    requests.push({ id: 100 + requests.length, iid: requests.length + 1, project_id: 7, source_project_id: 7, target_project_id: 7, title: is.title, description: is.description ?? "", state: "opened", draft: false,
      source_branch: is.source_branch, target_branch: is.target_branch, sha: git("-C", at, "rev-parse", is.source_branch), web_url: `${site}/tides/tables/-/merge_requests/${requests.length + 1}`, author: user, reviewers: [], assignees: [], labels: [],
      created_at: now, updated_at: now, detailed_merge_status: "mergeable", merge_status: "can_be_merged", has_conflicts: false, changes_count: "1", head_pipeline: null, user: { can_merge: true }, references: { full: "tides/tables!1" } });
    return send(requests.at(-1), 201);
  }
  if (way === "GET project/merge_requests" || way === "GET merge_requests") {
    const state = url.searchParams.get("state"), from = url.searchParams.get("source_branch");
    return send(requests.filter((one) => (!state || state === "all" || state === one.state) && (!from || from === one.source_branch)));
  }
  const one = requests[Number(way.match(/^GET project\/merge_requests\/(\d+)$/)?.[1]) - 1];
  if (one) return send({ ...one, diff_refs: { base_sha: git("-C", at, "rev-parse", "main"), start_sha: git("-C", at, "rev-parse", "main"), head_sha: one.sha } });
  if (way.startsWith("GET project/")) return send([]);
  return send({ message: "404 Not Found" }, 404);
}).listen(443, () => console.log("ready"));
