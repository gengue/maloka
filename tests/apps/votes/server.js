// A small app as an assistant would write it: lunch votes, one per person, kept in SQLite.
const { DatabaseSync } = require("node:sqlite");
const { createServer } = require("node:http");
const db = new DatabaseSync(`${process.env.DATA_DIR}/votes.db`);
db.exec("create table if not exists votes (who text primary key, dish text not null)");
const page = `<!doctype html><title>Lunch</title><style>body{font:16px system-ui;padding:2rem}button{font:inherit;margin:.25rem}</style>
<h1>Lunch on Friday</h1><p id=me></p><button>Soup</button><button>Curry</button><ul></ul>
<script>
const show = async (r) => { const { me, votes } = await r.json(); document.querySelector("#me").textContent = "Hello, " + me;
  document.querySelector("ul").replaceChildren(...votes.map((v) => Object.assign(document.createElement("li"), { textContent: v.dish + ": " + v.n }))); };
document.querySelectorAll("button").forEach((b) => (b.onclick = () => fetch("/api/votes", { method: "POST", body: b.textContent }).then(show)));
fetch("/api/votes").then(show);
</script>`;
createServer(async (req, res) => {
  const who = req.headers["x-user-email"];
  if (req.url === "/") return res.setHeader("content-type", "text/html").end(page);
  if (req.url !== "/api/votes") return res.writeHead(404).end();
  if (req.method === "POST") {
    let dish = "";
    for await (const part of req) dish += part;
    db.prepare("insert into votes values (?, ?) on conflict (who) do update set dish = excluded.dish").run(who, dish.slice(0, 40));
  }
  const votes = db.prepare("select dish, count(*) n from votes group by dish order by dish").all();
  res.setHeader("content-type", "application/json").end(JSON.stringify({ me: decodeURIComponent(req.headers["x-user-name"]), votes }));
}).listen(process.env.PORT);
console.log("lunch is ready");
