import { useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { QRCodeSvg } from "../../components/ui/qr-code";
import { api } from "../shared/api";
import { copy, done, failed, List, Row, Section, useApi } from "../shared/parts";

type Code = { link: string; open: string; until: string };

/** T3 Code's own apps for computers and phones, connected to this account. */
export function Apps() {
  const [apps, reload] = useApi<{
    offered: boolean;
    on: boolean;
    mail: { title: string; address: string }[];
  }>("apps");
  const [code, setCode] = useState<Code>();
  const [busy, setBusy] = useState(false);
  if (!apps || (!apps.offered && apps.mail.length === 0)) return null;
  const connect = () => {
    setBusy(true);
    void api<Code>("apps", "POST")
      .then((next) => {
        setCode(next);
        return reload();
      }, failed)
      .finally(() => setBusy(false));
  };
  const disconnect = () =>
    confirm("Disconnect every app? Each one needs a new code to come back.") &&
    void api("apps", "DELETE").then(() => {
      done("Disconnected");
      return reload();
    }, failed);
  return (
    <Section title="Desktop, phone and email">
      <List>
        {apps.mail.map(({ title, address }) => (
          <Row key={address}>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{title}</p>
              <p className="truncate text-muted-foreground text-xs">
                Write to {address} and get the answer by email.
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={() => void copy(address)}>
              Copy address
            </Button>
          </Row>
        ))}
        {apps.offered ? (
          <Row>
            <div className="min-w-48 flex-1">
              <p className="font-medium">Desktop and phone apps</p>
              <p className="text-muted-foreground text-xs">
                T3 Code for Mac, Windows, Linux, iPhone and Android.
              </p>
            </div>
            {apps.on ? (
              <Button size="sm" variant="ghost" onClick={disconnect}>
                Disconnect all
              </Button>
            ) : null}
            <Button size="sm" variant="outline" disabled={busy} onClick={connect}>
              {busy ? "One moment…" : "Connect"}
            </Button>
          </Row>
        ) : null}
      </List>
      {code ? (
        <Dialog open onOpenChange={(open) => open || setCode(undefined)}>
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>Connect T3 Code</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <div className="flex flex-col items-center gap-4 text-center text-sm">
                <QRCodeSvg
                  value={code.link}
                  size={184}
                  marginSize={2}
                  className="rounded-lg"
                  title="Code"
                />
                <p>On your phone, scan it with the T3 Code app.</p>
                <p className="text-muted-foreground text-xs">
                  It works once, until{" "}
                  {new Date(code.until).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                  . Do not send it to anyone: it opens your account.
                </p>
              </div>
            </DialogPanel>
            <DialogFooter>
              <Button variant="outline" onClick={() => void copy(code.link)}>
                Copy link
              </Button>
              <Button render={<a href={code.open} />}>Open on this computer</Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      ) : null}
    </Section>
  );
}
