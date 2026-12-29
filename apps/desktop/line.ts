// The line on which this computer is reached from the person's others. It calls the company and stays on, so no port is opened here:
// the company asks for connections on it, and each is one more call from here to T3 Code.
import net from "node:net";
import { createWebSocketStream, WebSocket } from "ws";

type Options = {
  company: string;
  key: string;
  /** T3 Code's own name for this computer. */
  environment: string;
  port: number;
  /** A code of T3 Code that lets one browser in. */
  code: () => Promise<string>;
  /** Not allowed any more: the key does not work, or only this does not. */
  refused: (signedOut: boolean) => void;
};
export type Line = { again(): void; end(): void };

export function call({ company, key, environment, port, code, refused }: Options): Line {
  const at = `${company.replace("http", "ws")}/desktop/link`;
  const settings = { headers: { authorization: `Bearer ${key}`, "x-environment": environment }, perMessageDeflate: false, handshakeTimeout: 20_000 };
  const open = new Set<WebSocket>();
  let ended = false;
  let wait = 1000;
  let line: WebSocket | undefined;
  let next: NodeJS.Timeout | undefined;

  function connect() {
    clearTimeout(next);
    const mine = (line = new WebSocket(at, settings));
    // The company says something every 20 seconds. Without it, the network went away and nobody told us.
    let silence: NodeJS.Timeout;
    const heard = () => {
      clearTimeout(silence);
      silence = setTimeout(() => mine.terminate(), 50_000);
    };
    mine.on("open", () => (heard(), (wait = 1000)));
    mine.on("ping", heard);
    mine.on("error", () => {}); // closing follows
    mine.on("unexpected-response", (request, answer) => {
      const status = answer.statusCode;
      request.destroy();
      if (mine === line && !ended && (status === 401 || status === 403)) {
        end();
        refused(status === 401);
      }
      mine.emit("close");
    });
    mine.once("close", () => {
      clearTimeout(silence);
      if (ended || mine !== line) return;
      next = setTimeout(connect, wait * (0.5 + Math.random()));
      wait = Math.min(2 * wait, 30_000);
    });
    mine.on("message", async (text) => {
      const said: { open?: string; pair?: string } = JSON.parse(String(text));
      if (said.open) carry(said.open);
      if (said.pair) mine.send(JSON.stringify({ id: said.pair, code: await code().catch(() => "") }), () => {});
    });
  }

  /** One connection of someone's browser, from the company to T3 Code. */
  function carry(id: string) {
    const outside = new WebSocket(`${at}/${encodeURIComponent(id)}`, settings);
    open.add(outside);
    const far = createWebSocketStream(outside);
    const near = net.connect(port, "127.0.0.1").setNoDelay(true);
    const over = () => (far.destroy(), near.destroy(), outside.terminate(), open.delete(outside));
    far.on("error", over).on("close", over);
    near.on("error", over).on("close", () => far.end()); // what it said last still has to go
    far.pipe(near);
    near.pipe(far);
  }

  function end() {
    ended = true;
    clearTimeout(next);
    line?.terminate();
    for (const one of open) one.terminate();
  }

  connect();
  return {
    end,
    /** After sleeping, without waiting for the silence to be noticed. */
    again() {
      if (ended) return;
      const old = line;
      wait = 1000;
      connect();
      old?.terminate();
    },
  };
}
