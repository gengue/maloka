import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { DesktopDiscoveredSshHost } from "@t3tools/contracts/ipc";
import { useMessages } from "gt-react";
import { LinkIcon, ServerIcon, TerminalIcon } from "lucide-react";
import { useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { desktopSshHostsStateAtom, filterDiscoveredSshHosts } from "../../state/desktopSshHosts";
import { useEnvironmentQuery } from "../../state/query";
import { me } from "../shared/me";
import { sshBridge } from "./computer";
import { useConnectDevice } from "./devices";

const FEW_HOSTS = 6;

type Now = { state: "asking" | "connecting" } | { state: "failed"; problem: string };

/** Asks for a server of the person's own, and connects it. */
export function ConnectServer({
  onClose,
  onAdded,
}: {
  onClose: () => void;
  onAdded?: (environment: EnvironmentId) => void;
}) {
  const connect = useConnectDevice();
  const [byLink, setByLink] = useState(!sshBridge);
  const [written, setWritten] = useState("");
  const [now, setNow] = useState<Now>({ state: "asking" });
  const busy = now.state === "connecting";
  const closed = useRef(false);
  const close = () => {
    closed.current = true;
    onClose();
  };
  const change = () => {
    setByLink(!byLink);
    setWritten("");
    setNow({ state: "asking" });
  };
  const add = async (server: string) => {
    if (busy || server.trim() === "") return;
    setWritten(server);
    setNow({ state: "connecting" });
    try {
      const added = await connect(server);
      setNow({ state: "asking" });
      if (added === undefined || closed.current) return;
      close();
      onAdded?.(added);
    } catch (error) {
      setNow({ state: "failed", problem: error instanceof Error ? error.message : String(error) });
    }
  };
  return (
    // The question for a password opens over this one, and a click there is not a reason to close it.
    <Dialog open disablePointerDismissal onOpenChange={(open) => open || close()}>
      <DialogPopup className="max-w-md">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void add(written);
          }}
        >
          <DialogHeader>
            <DialogTitle>Connect a server</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <Input
              key={String(byLink)}
              autoFocus
              dir="ltr"
              spellCheck={false}
              autoCapitalize="none"
              disabled={busy}
              aria-label={byLink ? "Link" : "Server"}
              value={written}
              placeholder={byLink ? "Link from T3 Code" : "me@server"}
              onChange={(event) => setWritten(event.target.value)}
            />
            {now.state === "failed" ? (
              <p role="alert" className="whitespace-pre-wrap break-words text-destructive text-sm">
                {now.problem}
              </p>
            ) : busy ? (
              <p role="status" className="text-muted-foreground text-sm">
                The first time takes a minute or two.
              </p>
            ) : sshBridge ? null : (
              <p className="text-muted-foreground text-sm">SSH needs the {me.product} app.</p>
            )}
            {byLink || busy ? null : <Hosts written={written} onChoose={(one) => void add(one)} />}
          </DialogPanel>
          <DialogFooter className="flex-row flex-wrap items-center justify-between sm:justify-between">
            {sshBridge ? (
              <Button
                type="button"
                size="sm"
                variant="ghost-muted"
                disabled={busy}
                onClick={change}
              >
                {byLink ? <TerminalIcon /> : <LinkIcon />}
                {byLink ? "Use SSH" : "Use a link"}
              </Button>
            ) : (
              <span />
            )}
            <Button type="submit" disabled={busy || written.trim() === ""}>
              {busy ? "Connecting…" : "Connect"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/** Where the app knows a server from. */
const SOURCES: Record<string, string> = {
  tailscale: "Tailscale",
  "ssh-config": "SSH settings",
  "known-hosts": "SSH settings",
};

/** What this computer already knows: from ssh's own settings, and what is on in the person's Tailscale network. */
function Hosts({ written, onChoose }: { written: string; onChoose: (host: string) => void }) {
  const { data } = useEnvironmentQuery(desktopSshHostsStateAtom, useMessages());
  const hosts = filterDiscoveredSshHosts(data ?? [], written).slice(0, FEW_HOSTS);
  if (hosts.length === 0) return null;
  return (
    <section aria-labelledby="found-servers">
      <h3 id="found-servers" className="mb-1 text-muted-foreground text-sm">
        Found on your network
      </h3>
      <ul>
        {hosts.map((one) => {
          const name = one.alias.replace(/\.[^.]+\.ts\.net$/, "");
          return (
            <li key={`${one.alias}:${one.port}`} className="flex items-center gap-3 py-1.5 text-sm">
              <ServerIcon className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1">
                <span className="block truncate">{name}</span>
                {SOURCES[one.source] ? (
                  <span className="block text-muted-foreground text-xs">{SOURCES[one.source]}</span>
                ) : null}
              </span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label={`Connect ${name}`}
                onClick={() => onChoose(addressOf(one))}
              >
                Connect
              </Button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const addressOf = ({ alias, port, source }: DesktopDiscoveredSshHost) =>
  port === null || source === "ssh-config" ? alias : `${alias}:${port}`;
