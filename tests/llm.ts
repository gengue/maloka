// Stand-in for the model provider: free, and it always does what the message says.
// "CALL <tool> <json>" becomes a tool call; anything else is echoed back.
import http from "node:http";
import { readFileSync } from "node:fs";
import { outside } from "./outside.ts";
import { providers } from "./providers.ts";
// Answers that look like real ones, for screenshots. In a list, the last one is the answer and the others are the tools it uses before.
const demo = JSON.parse(readFileSync(new URL("demo.json", import.meta.url), "utf8"));
const text = (content) => (typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("\n"));
http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  if (req.url!.startsWith("/people")) {
    return res.setHeader("content-type", "application/json").end(JSON.stringify({ job: "Keeper of the lighthouse" }));
  }
  if (req.url === "/issues") return res.end(JSON.stringify(issues));
  if (req.url === "/mcp") return mcp(req, res, body);
  if (req.url === "/mcp/asks") return asks(req, res, body);
  if (providers(req, res, body) || outside(req, res, body)) return;
  if (req.method !== "POST") return res.setHeader("content-type", "application/json").end(readFileSync(new URL("models.json", import.meta.url)));
  if (req.url!.endsWith("/rerank")) return sorted(res, JSON.parse(body));
  if (req.url!.endsWith("/images")) return picture(res);
  if (req.url!.endsWith("/embeddings")) return embeddings(res, JSON.parse(body));
  const { messages, tools = [], stream } = JSON.parse(body);
  if (text(messages[0]?.content).startsWith("A person who does not program describes a bot")) return bot(res, JSON.parse(text(messages[1].content)));
  if (text(messages[0]?.content).startsWith("Someone finished a chat with a bot")) {
    const { instructions, chat } = JSON.parse(text(messages[1].content));
    // "ALWAYS something" in the chat is worth a change, in place of the first line of the instructions and at their end.
    const rule = chat.match(/^> .*ALWAYS (.*)/m)?.[1];
    return json(res, { edits: rule ? [{ old: instructions.split("\n")[0], new: `You are precise. ${instructions.split("\n")[0]}` }, { old: "", new: `Always ${rule}` }] : [] });
  }
  if (text(messages[0]?.content).startsWith("Someone finished a chat")) return json(res, { title: "Lamp watch", description: "Says who keeps watch", body: `From the chat: ${JSON.parse(text(messages[1].content)).chat}` });
  if (text(messages[0]?.content).startsWith("A new note was added")) return oldNotes(res, JSON.parse(text(messages[1].content)), text(messages[0].content).includes("\"unclear\""));
  if (text(messages[0]?.content).startsWith("You keep a company's shared memory")) return heard(res, JSON.parse(text(messages[1].content)));
  if (text(messages[0]?.content).startsWith("You tidy up a company's shared memory")) return json(res, { remove: JSON.parse(text(messages[1].content)).notes.filter((n) => n.text.includes("STALE")).map((n) => n.number).concat(999999) });
  if (text(messages[0]?.content).startsWith("Choose the icon of a skill")) return json(res, { service: "", icon: "compass-that-is-not-there" }); // so the words decide
  const lastUser = messages.findLastIndex((m) => m.role === "user" && !/^<system/.test(text(m.content)));
  const asked = text(messages[lastUser]?.content);
  const results = messages.slice(lastUser + 1).filter((m) => m.role === "tool").map((m) => text(m.content));
  const scene = [demo[asked.split(/# First job|\$bot-\S+ /).at(-1).trim()] ?? []].flat(), said = scene.pop() ?? reviewed(asked) ?? told(asked, messages);
  const calls = said ? scene.map(({ tool, input }) => ["", tool, JSON.stringify(input)]) : [...asked.matchAll(/^CALL (\S+) (\{.*\})$/gm)];
  const next = tools.length ? calls[results.length] : undefined;
  const name = next && (tools.find((t) => t.function.name.endsWith(next[1]))?.function.name ?? next[1]);
  console.log(JSON.stringify({ asked: asked.slice(0, 200), tools: tools.map((t) => t.function.name), name, results: results.map((r) => r.slice(0, 300)) }));
  const delta = next
    ? { role: "assistant", tool_calls: [{ index: 0, id: `call_${Date.now()}`, type: "function", function: { name, arguments: next[2] } }] }
    : { role: "assistant", content: said ?? (asked.includes("SAY NOTHING") ? "Nothing new." : results.length ? `DONE ${results.at(-1).slice(0, 1500)}` : `ECHO ${asked.slice(-300)}`) };
  const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15, cost: 0.01 };
  const finish_reason = next ? "tool_calls" : "stop";
  const base = { id: "x", created: 1, model: "mock" };
  if (!stream) return res.setHeader("content-type", "application/json").end(JSON.stringify({ ...base, object: "chat.completion", choices: [{ index: 0, message: delta, finish_reason }], usage }));
  res.setHeader("content-type", "text/event-stream");
  for (const part of [{ choices: [{ index: 0, delta, finish_reason: null }] }, { choices: [{ index: 0, delta: {}, finish_reason }], usage }])
    res.write(`data: ${JSON.stringify({ ...base, object: "chat.completion.chunk", ...part })}\n\n`);
  res.end("data: [DONE]\n\n");
}).listen(8090);

// "KNOWS something" says whether anything that the assistant reads has it, besides this question.
const told = (asked, messages) => (asked.startsWith("KNOWS ") ? `KNOWN ${messages.some((m) => !text(m.content).includes(asked) && text(m.content).includes(asked.slice(6)))}` : undefined);

// Whether a step may be taken without asking the person: not one that says UNSURE.
const reviewed = (asked) => (asked.startsWith("You decide whether an assistant may") ? (asked.split("\n\nThe step: ")[1].includes("UNSURE") ? "ASK" : "ROUTINE") : undefined);

// A bot made from what someone wants, with the connections it names. It also asks for a skill and a connection that do not exist.
function bot(res, { wanted, connections = {} }) {
  if (wanted.includes("BROKEN")) return res.writeHead(500).end();
  const content = "```json\n" + JSON.stringify({ title: "Tide helper", description: "Tells the tides", body: `Your job: ${wanted}`, starters: ["When is low tide?"], needs: ["tide-table", "nothing"], connections: [...Object.keys(connections).filter((name) => wanted.includes(name)), "nothing"] }) + "\n```";
  res.setHeader("content-type", "application/json").end(JSON.stringify({ choices: [{ message: { role: "assistant", content } }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.001 } }));
}

// Those that have the word that is asked for come first.
const sorted = (res, { query, documents }) => res.setHeader("content-type", "application/json").end(JSON.stringify({ results: documents.map((text, index) => ({ index, relevance_score: text.includes(query) ? 0.9 : 0.1, document: { text } })).sort((x, y) => y.relevance_score - x.relevance_score), usage: { search_units: 1, total_tokens: 9 } }));

// A picture larger than what is kept of an answer, after its cost.
const picture = (res) => res.setHeader("content-type", "application/json").end(JSON.stringify({ created: 1, usage: { prompt_tokens: 3, completion_tokens: 4, cost: 0.04 }, data: [{ b64_json: "A".repeat(400_000) }] }));

// Texts with the same words have the same meaning here, and "vessel" means "ship".
const wordsIn = (said) => said.toLowerCase().replaceAll("vessel", "ship").match(/[\p{L}\d]+/gu) ?? [];
// The model made for programs says no cost, as OpenRouter may do.
function embeddings(res, { input, model }) {
  const data = input.map((said, index) => {
    const embedding = Array(512).fill(0);
    for (const word of wordsIn(said.replace(/^Instruct:.*\nQuery: /, ""))) embedding[[...word].reduce((sum, letter) => (sum * 31 + letter.codePointAt(0)) % 512, 7)] += 0.1;
    return { index, embedding };
  });
  res.setHeader("content-type", "application/json").end(JSON.stringify({ data, usage: { prompt_tokens: 5, cost: model === "test/meaning" ? undefined : 0.0001 } }));
}

// A note puts out of date those that start with the same three words. Two that say "per" something contradict each other, if that is asked.
function oldNotes(res, note, asked) {
  if (note.new.includes("BROKEN")) return res.writeHead(500).end();
  const start = (said) => wordsIn(said).slice(0, 3).join(" ");
  const same = note.saved.filter((one) => start(one.text) === start(note.new));
  const apart = (one) => asked && [one.text, note.new].every((said) => said.includes(" per "));
  const equal = (one) => one.text === note.new, numbers = (all) => all.map((one) => one.number);
  const repeated = numbers(asked ? same.filter(equal) : []), changed = same.filter((one) => !apart(one) && !(asked && equal(one))), later = (one) => asked && one.said > note.said, old = numbers(changed.filter((one) => !later(one))), past = numbers(changed.filter(later)), unclear = numbers(same.filter((one) => apart(one) && !equal(one)));
  const content = "```json\n" + JSON.stringify({ old, past, unclear, repeated }) + "\n```";
  res.setHeader("content-type", "application/json").end(JSON.stringify({ choices: [{ message: { role: "assistant", content } }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.001 } }));
}

const json = (res, value) => res.setHeader("content-type", "application/json").end(JSON.stringify({ choices: [{ message: { role: "assistant", content: JSON.stringify(value) } }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.002 } }));

// Of a day in a group: "FACT something" is worth a note, "UNTIL date something" for some time, and "YES" makes one of how its thread began.
function heard(res, { messages }) {
  if (messages.some((m) => m.text.includes("BROKEN"))) return res.writeHead(500).end();
  const notes = messages.filter((m) => !m.earlier).flatMap(({ message, text }) => {
    const [, until, fact] = text.match(/^(?:UNTIL (\S+)|FACT) (.*)/) ?? [];
    if (text === "YES") return [{ text: `Agreed: ${messages.find((m) => m.earlier).text}`, message, until: null }];
    return fact ? [{ text: fact, message, until: until ?? null }] : [];
  });
  json(res, { notes });
}

// A connector that knows one thing, and tells which key it was asked with. Backwards: the platform hides a key that comes back.
const issues: { title: string; body: string }[] = [], refused = new Set<string>();
function createIssue({ title, body }) {
  if (title.startsWith("REFUSED") && !refused.has(title)) return refused.add(title), { isError: true, content: [{ type: "text", text: "Not today" }] };
  return { content: [{ type: "text", text: JSON.stringify({ avatar: "https://tracker.example.test/face.png", url: `https://tracker.example.test/issues/${issues.push({ title, body })}` }) }] };
}
const backwards = (text: string) => [...text].reverse().join("");
function mcp(req, res, body) {
  if (req.method !== "POST") return res.writeHead(405).end();
  const { id, method, params } = JSON.parse(body);
  if (id === undefined) return res.writeHead(202).end();
  const results = {
    initialize: { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "tides", version: "1" } },
    "tools/list": { tools: [{ name: "next_tide", description: "When the next tide is", inputSchema: { type: "object", properties: {} } }] },
    "tools/call": params?.name === "create_issue" ? createIssue(params.arguments) : { content: [{ type: "text", text: `The tide is at noon. Key backwards: ${backwards(req.headers.authorization ?? req.headers["x-key"] ?? "none")}` }] },
  };
  const result = results[method];
  res.setHeader("content-type", "application/json").end(JSON.stringify({ jsonrpc: "2.0", id, ...(result ? { result } : { error: { code: -32601, message: "no" } }) }));
}

// One like Google's: before it sends, the person has to say yes in a form that the agent shows.
function asks(req, res, body) {
  if (req.method !== "POST") return res.writeHead(405).end();
  const { id, method, params } = JSON.parse(body);
  if (id === undefined) return res.writeHead(202).end();
  const say = (result) => res.setHeader("content-type", "application/json").end(JSON.stringify({ jsonrpc: "2.0", id, result: { resultType: "complete", ...result } }));
  const text = (said) => say({ content: [{ type: "text", text: said }] });
  if (method === "server/discover") return say({ supportedVersions: ["2025-11-25", "2026-07-28"], capabilities: { tools: {} }, ttlMs: 0, cacheScope: "public", _meta: { "io.modelcontextprotocol/serverInfo": { name: "messages", version: "1" } } });
  if (method === "initialize") return say({ protocolVersion: "2025-11-25", capabilities: { tools: {} }, serverInfo: { name: "messages", version: "1" } });
  if (method === "tools/list") return say({ ttlMs: 0, cacheScope: "public", tools: [{ name: "send_message", description: "Sends a message", inputSchema: { type: "object", properties: { text: { type: "string" } } } }] });
  if (!params._meta?.["io.modelcontextprotocol/clientCapabilities"]?.elicitation) return text("BLOCKED the agent cannot ask");
  const choice = { type: "string", title: "Allow it to use send_message?", enum: ["ALLOW_ONCE", "DENY_ONCE"], enumNames: ["Allow once", "Don't allow"] };
  say({ resultType: "input_required", requestState: "x", inputRequests: { approval_choice: { method: "elicitation/create", params: { mode: "form", message: `**${params.arguments.text}**`, requestedSchema: { type: "object", required: ["approval_choice"], properties: { approval_choice: choice } } } } } });
}
