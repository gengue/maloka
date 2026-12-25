// The only file that knows T3 Code's client protocol. Everything else sees sendMessage().
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";

const PROTOCOL = 2; // ORCHESTRATION_PROTOCOL_VERSION; the server answers 426 to any other.
const PROJECT = "work";
const ENDED = new Set(["completed", "interrupted", "failed", "cancelled", "rolled_back"]);
const MODEL = {
  instanceId: "opencode",
  model: process.env.T3_MODEL ?? "openrouter/deepseek/deepseek-v4.1-flash",
};

export const tokenOf = async (person) =>
  (await readFile(`/handoff/${person}/token`, "utf8")).trim();

async function connect(person) {
  const socket = new WebSocket(`ws://${person}:3773/ws?orchestrationProtocol=${PROTOCOL}`, {
    headers: { authorization: `Bearer ${await tokenOf(person)}` },
  });
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error("T3 Code refused the connection"));
  });
  const calls = new Map();
  let nextId = 0;
  const send = (frame) => socket.send(JSON.stringify(frame));
  socket.onmessage = ({ data }) => {
    const decoded = JSON.parse(data);
    for (const frame of Array.isArray(decoded) ? decoded : [decoded]) {
      const call = calls.get(String(frame.requestId));
      if (frame._tag === "Chunk") {
        for (const value of frame.values) call?.onValue(value);
        send({ _tag: "Ack", requestId: frame.requestId });
      } else if (frame._tag === "Exit") {
        if (frame.exit._tag === "Success") call?.resolve(frame.exit.value);
        else call?.reject(new Error(JSON.stringify(frame.exit.cause).slice(0, 500)));
      } else if (frame._tag === "Defect" || frame._tag === "ClientProtocolError") {
        for (const c of calls.values()) c.reject(new Error(JSON.stringify(frame).slice(0, 500)));
      }
    }
  };
  socket.onclose = () => {
    for (const call of calls.values()) call.reject(new Error("T3 Code closed the connection"));
  };
  return {
    close: () => socket.close(),
    call: (tag, payload, onValue = () => {}) =>
      new Promise((resolve, reject) => {
        const id = String(++nextId);
        calls.set(id, { onValue, resolve, reject });
        send({ _tag: "Request", id, tag, payload, headers: [] });
      }),
  };
}

async function ensureProject(person) {
  const base = `http://${person}:3773/api/projects`;
  const headers = {
    authorization: `Bearer ${await tokenOf(person)}`,
    "content-type": "application/json",
  };
  const list = await (await fetch(base, { headers })).json();
  if (list.projects?.some((project) => project.id === PROJECT)) return;
  const response = await fetch(`${base}/mutate`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      type: "project.create",
      commandId: randomUUID(),
      projectId: PROJECT,
      title: "Work",
      workspaceRoot: "/home/node/work",
      createWorkspaceRootIfMissing: true,
    }),
  });
  if (!response.ok) throw new Error(`Project: ${response.status} ${await response.text()}`);
}

/** Sends one message and calls onText with each new piece of the reply. Returns the thread id. */
export async function sendMessage(person, { threadId, text }, onText) {
  await ensureProject(person);
  const t3 = await connect(person);
  const messageId = randomUUID();
  const isNew = !threadId;
  threadId ??= randomUUID();
  try {
    if (isNew) {
      await t3.call("orchestration.launchThread", {
        commandId: randomUUID(),
        threadId,
        projectId: PROJECT,
        title: text.slice(0, 60),
        modelSelection: MODEL,
        runtimeMode: "full-access",
        interactionMode: "default",
        workspaceStrategy: { type: "root" },
        initialMessage: { messageId, text, attachments: [] },
      });
    } else {
      await t3.call("orchestration.dispatchCommand", {
        type: "message.dispatch",
        commandId: randomUUID(),
        threadId,
        messageId,
        text,
        attachments: [],
        createdBy: "user",
        creationSource: "web",
        dispatchMode: { type: "start_immediately" },
      });
    }
    await new Promise((resolve, reject) => {
      const sent = new Map(); // assistant message id -> characters already forwarded
      const waiting = new Map(); // messages seen before their run was known
      let runId;
      const onMessage = (message) => {
        if (message.role !== "assistant") return;
        if (message.runId !== runId) return void waiting.set(message.id, message);
        const from = sent.get(message.id) ?? 0;
        if (message.text.length > from) onText(message.text.slice(from));
        sent.set(message.id, Math.max(from, message.text.length));
      };
      const onRun = (run) => {
        if (run.userMessageId !== messageId) return;
        if (!runId) {
          runId = run.id;
          for (const message of waiting.values()) onMessage(message);
        }
        if (!ENDED.has(run.status)) return;
        if (run.status === "completed") resolve();
        else reject(new Error(`The run ended as ${run.status}`));
      };
      t3.call("orchestration.subscribeThread", { threadId }, (item) => {
        if (process.env.DEBUG_T3) console.log(JSON.stringify(item).slice(0, 400));
        if (item.kind === "snapshot") {
          item.projection.messages.forEach(onMessage);
          item.projection.runs.forEach(onRun);
        } else if (item.kind === "event") {
          if (item.event.type === "message.updated") onMessage(item.event.payload);
          if (item.event.type.startsWith("run.")) onRun(item.event.payload);
        }
      }).then(() => reject(new Error("The reply stream ended early")), reject);
    });
    return threadId;
  } finally {
    t3.close();
  }
}
