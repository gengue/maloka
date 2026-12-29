// Stand-ins for OpenAI, Anthropic, Gemini and a company's own server: each speaks its own language, takes only its own key, and
// remembers what it was asked. "CALL <tool> <json>" becomes a tool call, once.
const KEY = "good-key";
const calls: any[] = [];
const MODELS = { openai: ["wave-large", "wave-small", "gpt-6.1-sol", "text-embedding-3-small", "wave-unpriced"], anthropic: ["reef-large", "reef-small"], google: ["dune-large", "dune-small"], own: ["local/thing:7b", "local/other"] };
const cost = { input: 2, output: 10, cache_read: 0.2, cache_write: 2.5 };
const priced = (ids: string[]) => ({ models: Object.fromEntries(ids.map((id) => [id, { id, name: id.replace("-", " "), tool_call: true, reasoning: false, modalities: { input: ["text"], output: ["text"] }, cost, limit: { context: 200_000, output: 8000 }, ...(id.startsWith("text-embedding") && { type: "embedding", tool_call: false }) }])) });

export function providers(req, res, body) {
  const { pathname, searchParams } = new URL(req.url, "http://llm");
  if (pathname === "/direct/asked") return res.end(JSON.stringify(calls)), true;
  const [, kind, path] = pathname.match(/^\/direct\/(\w+)\/(.*)$/) ?? [];
  if (!kind) return false;
  const send = (value: object, status = 200) => (res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(value)), true);
  if (kind === "broken") return send({}, 500);
  if (kind === "prices") return send({ openai: priced(MODELS.openai.slice(0, 4)), anthropic: priced(MODELS.anthropic), google: priced(MODELS.google) });
  const key = kind === "anthropic" ? req.headers["x-api-key"] : kind === "google" && !path!.includes("openai") ? req.headers["x-goog-api-key"] : req.headers.authorization?.replace("Bearer ", "");
  if (key !== KEY) return send({ error: { message: "This key is not good" } }, 401);
  if (req.method === "GET") {
    const ids = MODELS[kind as keyof typeof MODELS];
    return send({ data: ids.map((id) => ({ id: kind === "google" ? `models/${id}` : id, object: "model" })) });
  }
  const asked = JSON.parse(body);
  calls.push({ kind, path, query: searchParams.toString(), model: asked.model, body: asked });
  if (path!.endsWith("embeddings")) return send({ data: [asked.input].flat().map((_, index) => ({ index, embedding: Array.from({ length: 1536 }, (_, at) => (at % 7) / 7) })), usage: { prompt_tokens: 5, total_tokens: 5 } });
  if (path!.endsWith("chat/completions")) return common(res, asked);
  if (path === "v1/responses") return openai(res, asked);
  if (path === "v1/messages") return anthropic(res, asked);
  return gemini(res, asked);
}

const words = (content): string => (typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("\n"));
const stream = (res, parts: object[], named = false) => {
  res.setHeader("content-type", "text/event-stream");
  for (const part of parts as any[]) res.write(`${named ? `event: ${part.type}\n` : ""}data: ${JSON.stringify(part)}\n\n`);
  return res.end(), true;
};
/** What to do with what the person said last: a call to a tool if that is what they want and it has not run, or words. */
function next(said: string, result: string | undefined, tools: string[]) {
  const [, tool, input] = said.match(/^CALL (\S+) (\{.*\})$/m) ?? [];
  if (tool && result === undefined && tools.length) return { tool: tools.find((name) => name.endsWith(tool)) ?? tool, input: input! };
  return { text: result === undefined ? `ECHO ${said.slice(-300)}` : `DONE ${result.slice(0, 500)}` };
}
const real = (said: string) => !/^<system/.test(said);

function openai(res, { input, tools = [] as any[], stream: flows }) {
  const items = typeof input === "string" ? [{ role: "user", content: input }] : input;
  const at = items.findLastIndex((one) => one.role === "user" && real(words(one.content)));
  const output = items.slice(at).findLast((one) => one.type === "function_call_output")?.output;
  const { tool, input: json, text } = next(words(items[at]?.content), output === undefined ? undefined : words(output), tools.map((one) => one.name));
  const item: any = tool
    ? { id: "fc_1", type: "function_call", status: "completed", call_id: `call_${Date.now()}`, name: tool, arguments: json }
    : { id: "msg_1", type: "message", status: "completed", role: "assistant", content: [{ type: "output_text", text, annotations: [] }] };
  const response = { id: "resp_1", object: "response", created_at: 1, model: "x", status: "completed", output: [item], usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 400 }, output_tokens: 100, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 1100 } };
  if (!flows) return res.setHeader("content-type", "application/json").end(JSON.stringify(response)), true;
  const place = { output_index: 0, item_id: item.id };
  return stream(res, [
    { type: "response.created", response: { ...response, status: "in_progress", output: [], usage: null } },
    { type: "response.output_item.added", output_index: 0, item: tool ? { ...item, arguments: "", status: "in_progress" } : { ...item, content: [], status: "in_progress" } },
    ...(tool
      ? [{ type: "response.function_call_arguments.delta", ...place, delta: json }, { type: "response.function_call_arguments.done", ...place, arguments: json }]
      : [{ type: "response.content_part.added", ...place, content_index: 0, part: { type: "output_text", text: "", annotations: [] } }, { type: "response.output_text.delta", ...place, content_index: 0, delta: text }, { type: "response.output_text.done", ...place, content_index: 0, text }]),
    { type: "response.output_item.done", output_index: 0, item },
    { type: "response.completed", response },
  ].map((one, sequence_number) => ({ ...one, sequence_number })), true);
}

function anthropic(res, { messages, tools = [] as any[], stream: flows }) {
  const own = (one) => one.role === "user" && (typeof one.content === "string" || one.content.some((part) => part.type === "text" && real(part.text)));
  const at = messages.findLastIndex(own);
  const said = [messages[at]?.content].flat().map((part) => part?.text ?? part ?? "").filter((part) => typeof part === "string" && real(part)).join("\n");
  const result = messages.slice(at).flatMap((one) => (Array.isArray(one.content) ? one.content : [])).findLast((part) => part.type === "tool_result");
  const { tool, input, text } = next(said, result && words(result.content), tools.map((one) => one.name));
  const block = tool ? { type: "tool_use", id: `toolu_${Date.now()}`, name: tool, input: JSON.parse(input!) } : { type: "text", text };
  const usage = { input_tokens: 500, cache_read_input_tokens: 400, cache_creation_input_tokens: 100, output_tokens: 100 };
  const message = { id: "msg_1", type: "message", role: "assistant", model: "x", content: [block], stop_reason: tool ? "tool_use" : "end_turn", stop_sequence: null, usage };
  if (!flows) return res.setHeader("content-type", "application/json").end(JSON.stringify(message)), true;
  return stream(res, [
    { type: "message_start", message: { ...message, content: [], stop_reason: null, usage: { ...usage, output_tokens: 1 } } },
    { type: "content_block_start", index: 0, content_block: tool ? { ...block, input: {} } : { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: tool ? { type: "input_json_delta", partial_json: input } : { type: "text_delta", text } },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: message.stop_reason, stop_sequence: null }, usage: { output_tokens: 100 } },
    { type: "message_stop" },
  ], true);
}

function gemini(res, { contents, tools = [] as any[] }) {
  const at = contents.findLastIndex((one) => one.role === "user" && one.parts.some((part) => part.text && real(part.text)));
  const result = contents.slice(at).flatMap((one) => one.parts).findLast((part) => part.functionResponse)?.functionResponse.response;
  const { tool, input, text } = next(contents[at].parts.map((part) => part.text ?? "").filter(real).join("\n"), result && JSON.stringify(result), tools.flatMap((one) => one.functionDeclarations ?? []).map((one) => one.name));
  const part = tool ? { functionCall: { name: tool, args: JSON.parse(input!) } } : { text };
  return stream(res, [{ candidates: [{ index: 0, content: { role: "model", parts: [part] }, finishReason: "STOP" }], usageMetadata: { promptTokenCount: 1000, cachedContentTokenCount: 400, candidatesTokenCount: 60, thoughtsTokenCount: 40, totalTokenCount: 1100 } }]);
}

function common(res, { messages, tools = [] as any[], stream: flows, stream_options }) {
  const at = messages.findLastIndex((one) => one.role === "user" && real(words(one.content)));
  const { tool, input, text } = next(words(messages[at]?.content), messages.slice(at).findLast((one) => one.role === "tool")?.content, tools.map((one) => one.function.name));
  const message = tool ? { role: "assistant", tool_calls: [{ index: 0, id: `call_${Date.now()}`, type: "function", function: { name: tool, arguments: input } }] } : { role: "assistant", content: text };
  const usage = { prompt_tokens: 1000, completion_tokens: 100, total_tokens: 1100 }, finish_reason = tool ? "tool_calls" : "stop";
  const base = { id: "x", created: 1, model: "x" };
  if (!flows) return res.setHeader("content-type", "application/json").end(JSON.stringify({ ...base, object: "chat.completion", choices: [{ index: 0, message, finish_reason }], usage })), true;
  return stream(res, [{ choices: [{ index: 0, delta: message, finish_reason: null }] }, { choices: [{ index: 0, delta: {}, finish_reason }] }, ...(stream_options?.include_usage ? [{ choices: [], usage }] : [])].map((one) => ({ ...base, object: "chat.completion.chunk", ...one })));
}
