// Makes an issue of each feedback, in any issue tracker that Maloka is connected to. For another one, change this part,
// and the name of the connection here and in app.json.
const CONNECTION = "tracker";
const TOOL = "create_issue";
const issue = (feedback) => ({ title: titleOf(feedback), body: bodyOf(feedback) });

const { DatabaseSync } = require("node:sqlite");
const { createServer } = require("node:http");
const db = new DatabaseSync(`${process.env.DATA_DIR}/sent.db`);
db.exec("create table if not exists sent (id text primary key, url text not null)");

createServer(async (req, res) => {
  // Only Maloka can send this header. Visitors of the app cannot.
  if (req.method !== "POST" || req.headers["x-platform-event"] !== "feedback") return res.end("This app passes feedback on.");
  try {
    let text = "";
    for await (const part of req.setEncoding("utf8")) text += part;
    const url = await pass(JSON.parse(text));
    res.setHeader("content-type", "application/json").end(JSON.stringify({ url }));
  } catch (error) {
    console.error(error);
    res.writeHead(502).end(error.message); // administrators see it, and Maloka tries again later
  }
}).listen(process.env.PORT);

async function pass(feedback) {
  // The same one can come twice, if its first answer got lost.
  const before = db.prepare("select url from sent where id = ?").get(feedback.id);
  if (before) return before.url;
  const said = await call(TOOL, issue(feedback));
  const url = said.match(/"(?:html_)?url":\s*"(https?:[^"]+)"/)?.[1] ?? said.match(/https?:\/\/[^\s"'<>)\\]+/)?.[0] ?? "";
  db.prepare("insert into sent values (?, ?)").run(feedback.id, url);
  return url;
}

const titleOf = ({ text }) => (text.length > 80 ? `${text.slice(0, 79)}…` : text).replace(/\s+/g, " ");

const bodyOf = ({ text, name, context, images, link }) =>
  [
    text,
    images.map((image) => `[${image.name}](${image.link})`).join("\n"),
    [name, context.page, context.space, context.model, context.device, context.version].filter(Boolean).join(" · "),
    `[Open in Maloka](${link})`,
  ].filter(Boolean).join("\n\n");

/** Uses a tool of the connection, which is an MCP server, and gives back the text it answers. */
async function call(name, args) {
  let session = {};
  const ask = async (method, params, id) => {
    const res = await fetch(`${process.env.PLATFORM_URL}/connectors/${CONNECTION}`, {
      method: "POST",
      headers: { authorization: `Bearer ${process.env.PLATFORM_KEY}`, "content-type": "application/json", accept: "application/json, text/event-stream", ...session },
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`${CONNECTION} answered ${res.status}: ${text.slice(0, 200)}`);
    const started = res.headers.get("mcp-session-id");
    if (started) session = { "mcp-session-id": started };
    if (id === undefined) return;
    const lines = res.headers.get("content-type")?.includes("event-stream") ? text.split(/\r?\n/).filter((line) => line.startsWith("data:")).map((line) => line.slice(5)) : [text];
    const answer = lines.filter((line) => line.trim()).map((line) => JSON.parse(line)).find((one) => one.id === id);
    if (!answer || answer.error) throw new Error(answer?.error?.message ?? `${CONNECTION} did not answer`);
    return answer.result;
  };
  const { protocolVersion } = await ask("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "feedback", version: "1" } }, 1);
  session = { ...session, "mcp-protocol-version": protocolVersion };
  await ask("notifications/initialized");
  const result = await ask("tools/call", { name, arguments: args }, 2);
  const text = (result.content ?? []).map((part) => part.text ?? "").join("\n");
  if (result.isError) throw new Error(text || `${name} failed`);
  return text || JSON.stringify(result.structuredContent ?? "");
}
