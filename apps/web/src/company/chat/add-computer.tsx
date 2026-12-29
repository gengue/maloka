import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { CheckIcon, CopyIcon, LaptopIcon, ServerIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Spinner } from "../../components/ui/spinner";
import { me } from "../shared/me";
import { copy, failed, Hint, Tile, useEvery } from "../shared/parts";
import { isInProgram } from "./computer";
import { type Computer, lookForComputers, reachable, useComputers } from "./computers";
import { ConnectServer } from "./connect-server";

const isOn = (now: Parameters<typeof reachable>[0]) => reachable(now).filter((one) => one.online);

/** Says how to add another computer, and waits until it is there. */
export function AddComputer({
  onClose,
  onStart,
  onServer,
}: {
  onClose: () => void;
  /** Starts a chat on the computer that was added. */
  onStart: (computer: Computer) => Promise<void>;
  /** What to do with a server that was connected instead. */
  onServer?: (environment: EnvironmentId) => void;
}) {
  const now = useComputers();
  const [server, setServer] = useState(false);
  const [before, setBefore] = useState<number[]>();
  const [busy, setBusy] = useState(false);
  useEvery(2, lookForComputers);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the company's server which computers are there already
  useEffect(() => {
    void lookForComputers().then(() =>
      setBefore(isOn(useComputers.getState()).map((one) => one.id)),
    );
  }, []);
  if (server || !now.offered)
    return <ConnectServer onClose={onClose} {...(onServer ? { onAdded: onServer } : {})} />;
  const added = before && isOn(now).find((one) => !before.includes(one.id));
  const start = async (computer: Computer) => {
    setBusy(true);
    try {
      await onStart(computer);
      onClose();
    } catch (error) {
      failed(error);
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(open) => open || onClose()}>
      <DialogPopup className={added ? "max-w-sm" : "max-w-md"}>
        {added ? (
          <DialogPanel className="flex flex-col items-center gap-4 py-9 text-center">
            <span className="relative">
              <Tile icon={LaptopIcon} hue={165} className="size-18 rounded-3xl" />
              <span className="absolute -right-1 -bottom-1 flex size-6 items-center justify-center rounded-full bg-success text-background">
                <CheckIcon className="size-4" />
              </span>
            </span>
            <DialogTitle>{added.name} is ready</DialogTitle>
            <Button autoFocus disabled={busy} onClick={() => void start(added)}>
              {busy ? <Spinner /> : null}
              Start a chat
            </Button>
          </DialogPanel>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>Add a computer</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <p className="text-muted-foreground text-sm">
                {isInProgram
                  ? "On your other computer"
                  : "On the computer to use, this one or another"}
              </p>
              <ol className="flex flex-col gap-2 text-sm">
                <Step number={1}>
                  Get {me.product} at{" "}
                  <a
                    href="/get"
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold underline underline-offset-4"
                  >
                    {location.host}/get
                  </a>
                  <Hint text="Copy">
                    <Button
                      size="icon-xs"
                      variant="outline"
                      aria-label="Copy the address"
                      onClick={() => void copy(`${location.origin}/get`)}
                    >
                      <CopyIcon />
                    </Button>
                  </Hint>
                </Step>
                <Step number={2}>
                  Sign in as <b className="font-semibold">{me.email}</b>
                </Step>
                <Step number={3}>
                  Choose <b className="font-semibold">Allow</b>
                </Step>
              </ol>
            </DialogPanel>
            <DialogFooter className="flex-row flex-wrap items-center justify-between sm:justify-between">
              <span role="status" className="flex items-center gap-2 text-muted-foreground text-sm">
                <Spinner size="md" role="presentation" aria-hidden />
                Waiting for it…
              </span>
              <Button size="sm" variant="ghost-muted" onClick={() => setServer(true)}>
                <ServerIcon />
                Connect a server
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}

const Step = ({ number, children }: { number: number; children: ReactNode }) => (
  <li className="flex min-h-9 items-center gap-3.5">
    <span
      aria-hidden
      className="flex size-6.5 shrink-0 items-center justify-center rounded-full bg-primary/16 font-semibold text-primary text-xs"
    >
      {number}
    </span>
    <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 wrap-anywhere">
      {children}
    </span>
  </li>
);
