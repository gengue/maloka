import { HandIcon, MonitorIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import { api } from "../shared/api";

type Control = "me" | "other" | null;
type State = { control: Control; chat: string | null };
type Viewer = EventTarget & {
  viewOnly: boolean;
  scaleViewport: boolean;
  background: string;
  disconnect(): void;
  focus(): void;
};
type Channel = Pick<WebSocket, "send" | "close" | "protocol" | "readyState" | "binaryType"> & {
  onopen: (() => void) | null;
  onmessage: ((event: { data: ArrayBuffer }) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
};

// noVNC, as it comes. It is in the web's files because it loads by itself, only for who opens the screen.
const VIEWER = "/novnc/core/rfb.js";
const NOBODY: State = { control: null, chat: null };

/** The assistant's screen, to watch or to use. It fills what holds it, and leaving it gives control back. */
export function ScreenView({
  chat,
  onOpenChat,
  onState,
}: {
  /** The chat beside it, if there is one. */
  chat: string | null;
  onOpenChat: (chat: string) => void;
  onState?: (state: State) => void;
}) {
  const place = useRef<HTMLDivElement>(null);
  const viewer = useRef<Viewer>(null);
  const socket = useRef<WebSocket>(null);
  const [phase, setPhase] = useState<"starting" | "on" | "off">("starting");
  const [state, setState] = useState<State>(NOBODY);
  const [attempt, setAttempt] = useState(0);
  const using = useChat(state.chat, chat);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the connection to the screen
  useEffect(() => {
    const target = place.current;
    if (!target) return;
    let left = false;
    let again: ReturnType<typeof setTimeout> | undefined;
    const ws = new WebSocket(`${location.origin.replace(/^http/, "ws")}/company/screen`);
    ws.binaryType = "arraybuffer";
    socket.current = ws;
    const channel = channelOf(ws, (next) => {
      setState(next);
      if (viewer.current) viewer.current.viewOnly = next.control !== "me";
      if (next.control === "me") viewer.current?.focus();
    });
    let opened = false;
    ws.addEventListener("open", () => (opened = true));
    ws.addEventListener("close", () => {
      if (left) return;
      setState(NOBODY);
      // One that was open comes back by itself. One that never opened waits for the person.
      setPhase(opened ? "starting" : "off");
      if (opened) again = setTimeout(() => setAttempt((n) => n + 1), 2000);
    });
    void (async () => {
      const { default: RFB } = (await import(/* @vite-ignore */ VIEWER)) as {
        default: new (target: HTMLElement, channel: Channel) => Viewer;
      };
      if (left) return;
      const rfb = new RFB(target, channel);
      rfb.viewOnly = true;
      rfb.scaleViewport = true;
      rfb.background = "transparent";
      rfb.addEventListener("connect", () => setPhase("on"));
      viewer.current = rfb;
    })().catch(() => {
      if (!left) setPhase("off");
      ws.close();
    });
    return () => {
      left = true;
      clearTimeout(again);
      viewer.current?.disconnect();
      viewer.current = null;
      ws.close();
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- each attempt connects again
  }, [attempt]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the panel around it what the connection says
  useEffect(() => onState?.(state), [onState, state]);

  const mine = state.control === "me";
  const control = (yes: boolean) => socket.current?.send(JSON.stringify({ control: yes }));
  return (
    <section aria-label="Assistant's screen" className="flex h-full min-h-0 w-full flex-col">
      <div className="flex min-h-12 items-center gap-3 px-3 py-2 text-sm">
        <p aria-live="polite" className="min-w-0 flex-1 text-muted-foreground">
          {phase === "off" ? (
            "The screen did not open."
          ) : phase === "starting" ? (
            "Opening the screen…"
          ) : mine ? (
            "You have control. The assistant's screen tools are paused."
          ) : state.control === "other" ? (
            "You have control in another window."
          ) : using === "here" ? (
            "This chat is using the screen."
          ) : using ? (
            <>
              In use by{" "}
              <button
                type="button"
                className="font-medium text-foreground underline underline-offset-2"
                onClick={() => onOpenChat(using.id)}
              >
                {using.title}
              </button>
            </>
          ) : state.chat ? (
            "Another chat is using the screen."
          ) : (
            "Not in use."
          )}
        </p>
        {phase === "off" ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => {
              setPhase("starting");
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </Button>
        ) : (
          <Button
            size="sm"
            variant={mine ? "default" : "outline"}
            disabled={phase !== "on"}
            title={
              mine
                ? "The assistant can use the screen again"
                : "Pauses the assistant's screen tools. It can still work with files and commands."
            }
            onClick={() => control(!mine)}
          >
            {mine ? <MonitorIcon /> : <HandIcon />}
            {mine ? "Give back control" : "Take control"}
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 px-2 pb-2">
        {/* As wide as there is room, in the shape of the screen. */}
        <div
          ref={place}
          data-control={mine || undefined}
          className="aspect-[8/5] max-h-full w-full overflow-hidden rounded-lg bg-muted outline-2 outline-transparent data-control:outline-primary"
        />
      </div>
    </section>
  );
}

/** The two things that travel in one connection: the picture, for noVNC, and who is using the screen, for us. */
function channelOf(ws: WebSocket, told: (state: State) => void): Channel {
  const early: ArrayBuffer[] = [];
  let listener: Channel["onmessage"] = null;
  const channel: Channel = {
    get protocol() {
      return ws.protocol;
    },
    get readyState() {
      return ws.readyState;
    },
    binaryType: "arraybuffer",
    send: (data) => ws.send(data),
    close: () => ws.close(),
    onopen: null,
    onclose: null,
    onerror: null,
    get onmessage() {
      return listener;
    },
    // The first message may come before noVNC has loaded.
    set onmessage(next) {
      listener = next;
      if (next) queueMicrotask(() => early.splice(0).forEach((data) => next({ data })));
    },
  };
  ws.addEventListener("open", () => channel.onopen?.());
  ws.addEventListener("close", (event) => channel.onclose?.(event));
  ws.addEventListener("error", (event) => channel.onerror?.(event));
  ws.addEventListener("message", ({ data }: MessageEvent<string | ArrayBuffer>) => {
    if (typeof data === "string") told(JSON.parse(data) as State);
    else if (listener) listener({ data });
    else early.push(data);
  });
  return channel;
}

/** Which chat has the screen: "here" if it is the one beside it. */
function useChat(name: string | null, beside: string | null) {
  const [found, setFound] = useState<{ name: string; id: string; title: string } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the chat's title from the company's server
  useEffect(() => {
    if (name === null || name === beside) return;
    let left = false;
    api<{ id: string; title: string }>(`screen/chat/${encodeURIComponent(name)}`).then(
      (is) => left || setFound({ name, ...is }),
      () => {}, // a chat that is gone has no title to show
    );
    return () => {
      left = true;
    };
  }, [name, beside]);
  if (name === null) return null;
  if (name === beside) return "here" as const;
  if (found?.name !== name) return null;
  return found.id === beside ? ("here" as const) : found;
}
