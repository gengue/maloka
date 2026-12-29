import { LaptopIcon, LockIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { useEnvironments } from "../../state/environments";
import { me } from "../shared/me";
import { failed, Tile, useEvery } from "../shared/parts";
import { canServeOthers, serveOthers } from "./computer";
import {
  allowHere,
  answer,
  type Computer,
  hasAnswered,
  lookForComputers,
  useComputers,
} from "./computers";

/** On every page: keeps the person's computers connected, and asks on each whether the others may use it. */
export const MyComputers = () => (me.space ? null : <Mine />);

function Mine() {
  const { isReady } = useEnvironments();
  const { offered, list } = useComputers();
  const [answered, setAnswered] = useState(hasAnswered);
  useEvery(30, lookForComputers);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the company's server when the page opens and when somebody comes back to it
  useEffect(() => {
    if (!isReady) return;
    const look = () => void lookForComputers();
    look();
    addEventListener("focus", look);
    return () => removeEventListener("focus", look);
  }, [isReady]);
  const here = list.find((one) => one.this);
  const isCut = canServeOthers && offered && here?.remote === true && !here.online;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the app to call again after the company turned it off for a while. It does nothing if it is calling
  useEffect(() => {
    if (isCut) void serveOthers(true).catch((error) => console.error("computers", error));
  }, [isCut]);
  if (!canServeOthers || !offered || answered || !here?.ready || here.remote) return null;
  // Also answered in the settings meanwhile.
  return hasAnswered() ? null : <Allow computer={here} onAnswer={() => setAnswered(true)} />;
}

function Allow({ computer, onAnswer }: { computer: Computer; onAnswer: () => void }) {
  const [busy, setBusy] = useState(false);
  const refuse = () => {
    answer();
    onAnswer();
  };
  const allow = () => {
    setBusy(true);
    void allowHere(computer, true).catch(failed).finally(onAnswer);
  };
  return (
    <Dialog open disablePointerDismissal onOpenChange={(open) => open || busy || refuse()}>
      <DialogPopup showCloseButton={false} className="max-w-md">
        <DialogPanel className="flex flex-col items-center gap-3 py-8 text-center">
          <Tile icon={LaptopIcon} hue={52} className="size-18 rounded-3xl" />
          <DialogTitle className="text-balance">
            Use this computer from your other devices?
          </DialogTitle>
          <DialogDescription className="text-balance">
            When you ask from somewhere else, the assistant can open its files and run programs.
          </DialogDescription>
          <p className="flex items-center gap-2 text-sm">
            <LockIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="wrap-anywhere">
              Only for {me.email} at {me.company.name || me.product}
            </span>
          </p>
          <div className="mt-2 flex gap-2">
            <Button variant="outline" disabled={busy} onClick={refuse}>
              Not now
            </Button>
            <Button disabled={busy} onClick={allow}>
              {busy ? "One moment…" : "Allow"}
            </Button>
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
