// The only web module that knows T3 Code's internal protocol. Checked against 0.1.18-nightly.20261225.6787.

const PROJECT = "work";
const FOLDER = "/home/node/work";
const WORKING = new Set(["preparing", "queued", "starting", "running", "waiting"]);

export type Thread = { id: string; title: string; working: boolean; asks: boolean; at: string };
export type Message = { id: string; role: "user" | "assistant"; text: string };
export type Entry = { path: string; folder: boolean };
export type Conversation = { messages: Message[]; working: boolean; runId?: string; error?: string; asked?: any };

type Listener = (value: any) => void;
type Call = { tag: string; payload: unknown; onValue?: Listener; done: (error?: Error, value?: any) => void };

export class T3 {
  #socket?: WebSocket;
  #calls = new Map<string, Call>();
  #next = 0;
  #wait = 500;
  #closed = false;
  #paused = false;

  #onOnline: (online: boolean) => void;

  constructor(onOnline: (online: boolean) => void) {
    this.#onOnline = onOnline;
    this.#open();
  }

  close() {
    this.#closed = true;
    this.#socket?.close();
  }

  /** Lets go of the connection while nobody looks, so the environment can turn off. */
  pause(paused: boolean) {
    if (paused === this.#paused) return;
    this.#paused = paused;
    if (paused) this.#socket?.close();
    else if (this.#socket?.readyState === WebSocket.CLOSED) this.#open();
  }

  /** Conversations, newest first, now and on every change. */
  threads(onChange: (threads: Thread[]) => void) {
    const all = new Map<string, any>();
    return this.#subscribe("orchestration.subscribeShell", {}, (item) => {
      if (item.kind === "snapshot") {
        // With this field it only refreshes projects, and brings no conversations.
        if (item.resolvedRepositoryIdentityRoots) return;
        all.clear();
        for (const thread of item.snapshot.threads) all.set(thread.id, thread);
      } else if (item.kind === "thread.updated" && item.location === "active") all.set(item.thread.id, item.thread);
      else if (item.kind === "thread.updated" || item.kind === "thread.removed") {
        if (item.kind === "thread.removed" && item.location === "archive") return;
        all.delete(item.threadId ?? item.thread.id);
      } else if (item.kind === "thread.patched" && all.has(item.threadId)) {
        all.set(item.threadId, { ...all.get(item.threadId), ...item.patch });
      } else return;
      onChange(
        [...all.values()]
          .filter((thread) => thread.lineage?.relationshipToParent !== "subagent")
          .map((thread) => ({
            id: thread.id,
            title: thread.title,
            working: WORKING.has(thread.status),
            asks: Boolean(thread.pendingRuntimeRequest),
            at: String(thread.latestRunRequestedAt ?? thread.updatedAt ?? thread.createdAt ?? ""),
          }))
          .sort((a, b) => b.at.localeCompare(a.at)),
      );
    });
  }

  /** One conversation, now and on every change. */
  thread(threadId: string, onChange: (conversation: Conversation) => void) {
    let messages = new Map<string, Message>();
    let runs = new Map<string, any>();
    let failure: string | undefined;
    const asked = new Map<string, any>();
    const addMessage = (m: any) => {
      if ((m.role === "user" || m.role === "assistant") && m.text) messages.set(m.id, { id: m.id, role: m.role, text: m.text });
    };
    return this.#subscribe("orchestration.subscribeThread", { threadId }, (item) => {
      if (item.kind === "snapshot") {
        messages = new Map();
        runs = new Map();
        failure = undefined;
        item.projection.messages.forEach(addMessage);
        for (const run of item.projection.runs) runs.set(run.id, run);
        for (const one of item.projection.runtimeRequests) asked.set(one.id, one);
        failure = item.projection.turnItems?.findLast?.((turn: any) => turn.type === "error")?.failure?.message;
      } else if (item.kind === "event") {
        const { type, payload } = item.event;
        if (type === "message.updated") addMessage(payload);
        else if (type.startsWith("run.") && payload?.id) runs.set(payload.id, payload);
        else if (type === "runtime-request.updated") asked.set(payload.id, payload);
        else if (type === "turn-item.updated" && payload.type === "error") failure = payload.failure?.message;
        else return;
      } else return;
      const last = [...runs.values()].at(-1);
      onChange({
        messages: [...messages.values()],
        working: [...runs.values()].some((run) => WORKING.has(run.status)),
        asked: [...asked.values()].findLast((one) => one.status === "pending"),
        runId: [...runs.values()].findLast((run) => WORKING.has(run.status))?.id,
        error: last?.status === "failed" ? (failure ?? "") : undefined,
      });
    });
  }

  /** What Settings > Connections does with "Add account". */
  addAssistant(instanceId: string, driver: string) {
    const instance = { driver, enabled: true, config: {} };
    return this.#call("server.updateSettings", { patch: {}, providerInstanceMutation: { operation: "create", instanceId, instance } });
  }

  async start(text: string, model: string, runtimeMode = "full-access", instanceId = "opencode") {
    const threadId = crypto.randomUUID();
    await this.#ensureProject();
    await this.#call("orchestration.launchThread", {
      commandId: crypto.randomUUID(),
      threadId,
      projectId: PROJECT,
      title: text.replace(/\s+/g, " ").slice(0, 60),
      modelSelection: { ...selection(model), instanceId },
      // The container is the boundary, and it is the person's own.
      runtimeMode,
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: { messageId: crypto.randomUUID(), text, attachments: [] },
    });
    return threadId;
  }

  send(threadId: string, text: string, model: string) {
    return this.#dispatch({
      type: "message.dispatch",
      threadId,
      messageId: crypto.randomUUID(),
      text,
      attachments: [],
      createdBy: "user",
      creationSource: "web",
      modelSelection: selection(model),
      dispatchMode: { type: "start_immediately" },
    });
  }

  /** Answers what an agent asked: a permission, or the fields of a form. */
  answer(threadId: string, requestId: string, said: { decision?: string; answers?: object }) {
    return this.#dispatch({ type: "runtime-request.respond", threadId, requestId, ...said });
  }

  archive(threadId: string) {
    return this.#dispatch({ type: "thread.archive", threadId });
  }

  stop(threadId: string, runId: string) {
    return this.#dispatch({ type: "run.interrupt", threadId, runId });
  }

  /** What a folder of the person's work holds, folders first. "" is the work folder itself. */
  async files(folder: string): Promise<Entry[]> {
    await this.#ensureProject();
    const { entries } = await this.#call("projects.listEntries", { cwd: FOLDER, directoryPath: folder });
    return entries
      .map((entry: any) => ({ path: entry.path, folder: entry.kind === "directory" }))
      .sort((a: Entry, b: Entry) => Number(b.folder) - Number(a.folder) || a.path.localeCompare(b.path));
  }

  /** A signed address for a file, on T3 Code's own interface. Refused if a browser cannot show it and it is not a download. */
  async fileAddress(path: string, download: boolean): Promise<string> {
    const full = /^[/~]/.test(path) ? path : `${FOLDER}/${path.replace(/^\.\//, "")}`;
    const resource = { _tag: "draft-workspace-file", cwd: FOLDER, path: full, ...(download && { disposition: "attachment" }) };
    return (await this.#call("assets.createUrl", { resource })).relativeUrl;
  }

  #dispatch(command: object) {
    return this.#call("orchestration.dispatchCommand", { commandId: crypto.randomUUID(), ...command });
  }

  async #ensureProject() {
    const list = await (await fetch("/api/projects")).json();
    if (list.projects?.some((project: { id: string }) => project.id === PROJECT)) return;
    const response = await fetch("/api/projects/mutate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: "project.create",
        commandId: crypto.randomUUID(),
        projectId: PROJECT,
        title: "Work",
        workspaceRoot: FOLDER,
        createWorkspaceRootIfMissing: true,
      }),
    });
    if (!response.ok) throw new Error("project");
  }

  // ---- Connection: opens again by itself and repeats the subscriptions ----

  #open() {
    const socket = new WebSocket(`${location.origin.replace("http", "ws")}/ws?orchestrationProtocol=2`);
    this.#socket = socket;
    socket.onopen = () => {
      this.#wait = 500;
      this.#onOnline(true);
      for (const [id, call] of this.#calls) this.#request(id, call);
    };
    socket.onmessage = ({ data }) => {
      for (const frame of [JSON.parse(data)].flat()) this.#receive(frame);
    };
    socket.onclose = () => {
      if (this.#closed) return;
      this.#onOnline(false);
      for (const [id, call] of this.#calls) {
        if (call.onValue) continue;
        // It may have reached T3 Code, so it is not sent twice.
        this.#calls.delete(id);
        call.done(new Error("offline"));
      }
      if (!this.#paused) setTimeout(() => !this.#closed && !this.#paused && this.#open(), this.#wait);
      this.#wait = Math.min(this.#wait * 2, 15_000);
    };
  }

  #receive(frame: any) {
    const id = String(frame.requestId);
    const call = this.#calls.get(id);
    if (frame._tag === "Chunk") {
      for (const value of frame.values) call?.onValue?.(value);
      this.#write({ _tag: "Ack", requestId: id });
    } else if (frame._tag === "Exit") {
      this.#calls.delete(id);
      if (frame.exit._tag === "Success") call?.done(undefined, frame.exit.value);
      else call?.done(new Error(JSON.stringify(frame.exit.cause).slice(0, 500)));
    } else if (frame._tag === "Defect" || frame._tag === "ClientProtocolError") {
      console.error(frame);
      this.#socket?.close();
    }
  }

  #write(frame: object) {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#socket.send(JSON.stringify(frame));
  }

  #request(id: string, { tag, payload }: Call) {
    this.#write({ _tag: "Request", id, tag, payload, headers: [] });
  }

  #add(call: Call) {
    const id = String(++this.#next);
    this.#calls.set(id, call);
    this.#request(id, call);
    return id;
  }

  #call(tag: string, payload: object) {
    return new Promise<any>((resolve, reject) => this.#add({ tag, payload, done: (error, value) => (error ? reject(error) : resolve(value)) }));
  }

  #subscribe(tag: string, payload: object, onValue: Listener) {
    const id = this.#add({ tag, payload, onValue, done: (error) => error && console.error(tag, error) });
    return () => {
      this.#calls.delete(id);
      this.#write({ _tag: "Interrupt", requestId: id });
    };
  }
}

const selection = (model: string) => ({ instanceId: "opencode", model: `openrouter/${model}` });
