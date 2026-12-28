import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { DesktopDiscoveredSshHost } from "@t3tools/contracts/ipc";
import { useMessages } from "gt-react";
import { ServerIcon } from "lucide-react";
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
import { Labeled } from "../shared/parts";
import { sshBridge } from "./computer";
import { useConnectDevice } from "./devices";

const FEW_HOSTS = 6;

/** Asks for one more device of the person's own, and connects it. */
export function AddDevice({
  onClose,
  onAdded,
}: {
  onClose: () => void;
  onAdded?: (environment: EnvironmentId) => void;
}) {
  const connect = useConnectDevice();
  const [written, setWritten] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const closed = useRef(false);
  const close = () => {
    closed.current = true;
    onClose();
  };
  const add = async (device: string) => {
    if (busy || device.trim() === "") return;
    setWritten(device);
    setBusy(true);
    setProblem("");
    try {
      const added = await connect(device);
      if (added === undefined || closed.current) return;
      close();
      onAdded?.(added);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  return (
    // The question for a password opens over this one, and a click there is not a reason to close it.
    <Dialog open disablePointerDismissal onOpenChange={(open) => open || close()}>
      <DialogPopup>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void add(written);
          }}
        >
          <DialogHeader>
            <DialogTitle>Add a device</DialogTitle>
          </DialogHeader>
          <DialogPanel className="flex flex-col gap-4">
            <Labeled label={sshBridge ? "SSH host or T3 Code link" : "T3 Code link"}>
              <Input
                autoFocus
                dir="ltr"
                spellCheck={false}
                disabled={busy}
                value={written}
                placeholder={sshBridge ? "me@example.com" : "https://…"}
                onChange={(event) => setWritten(event.target.value)}
              />
            </Labeled>
            {sshBridge && !busy ? (
              <Hosts written={written} onChoose={(one) => void add(one)} />
            ) : null}
            {problem ? (
              <p role="alert" className="whitespace-pre-wrap break-words text-destructive text-sm">
                {problem}
              </p>
            ) : (
              <p className="text-muted-foreground text-sm">
                {busy
                  ? "The first time takes a minute or two."
                  : "Works with the assistants you use there, like Claude Code or Codex."}
              </p>
            )}
          </DialogPanel>
          <DialogFooter>
            <Button type="submit" disabled={busy || written.trim() === ""}>
              {busy ? "Connecting…" : "Connect"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/** What this computer already knows: from ssh's own settings, and what is on in the person's Tailscale network. */
function Hosts({ written, onChoose }: { written: string; onChoose: (host: string) => void }) {
  const { data } = useEnvironmentQuery(desktopSshHostsStateAtom, useMessages());
  const hosts = filterDiscoveredSshHosts(data ?? [], written).slice(0, FEW_HOSTS);
  if (hosts.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {hosts.map((one) => (
        <Button
          key={`${one.alias}:${one.port}`}
          type="button"
          size="sm"
          variant="outline"
          title={one.hostname}
          onClick={() => onChoose(addressOf(one))}
        >
          <ServerIcon />
          {one.alias.replace(/\.[^.]+\.ts\.net$/, "")}
        </Button>
      ))}
    </div>
  );
}

const addressOf = ({ alias, port, source }: DesktopDiscoveredSshHost) =>
  port === null || source === "ssh-config" ? alias : `${alias}:${port}`;
