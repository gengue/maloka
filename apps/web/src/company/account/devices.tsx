import { connectionStatusText } from "@t3tools/client-runtime/connection";
import { useMessages } from "gt-react";
import { PlusIcon, RefreshCwIcon, ServerIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { environmentCatalog } from "../../connection/catalog";
import { useAtomCommand } from "../../state/use-atom-command";
import { AddDevice } from "../chat/add-device";
import { useDevices } from "../chat/devices";
import { Hint, List, Row, Section } from "../shared/parts";

/** The person's own servers and computers, as this app or browser knows them. */
export function Devices() {
  const devices = useDevices();
  const words = useMessages();
  const [adding, setAdding] = useState(false);
  const remove = useAtomCommand(environmentCatalog.remove);
  const retry = useAtomCommand(environmentCatalog.retryNow);
  return (
    <Section title="My devices">
      {devices.length > 0 ? (
        <List>
          {devices.map(({ environmentId, label, connection }) => (
            <Row key={environmentId}>
              <ServerIcon className="size-4 text-muted-foreground" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{label}</p>
                <p className="break-words text-muted-foreground text-xs">
                  {connectionStatusText(connection, words)}
                </p>
              </div>
              {connection.phase === "connected" ? null : (
                <Hint text="Try again">
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    aria-label={`Try again: ${label}`}
                    onClick={() => void retry(environmentId)}
                  >
                    <RefreshCwIcon />
                  </Button>
                </Hint>
              )}
              <Hint text="Remove">
                <Button
                  size="icon-sm"
                  variant="ghost-destructive"
                  aria-label={`Remove ${label}`}
                  onClick={() =>
                    confirm(`Remove ${label}? Its chats stay on it.`) && void remove(environmentId)
                  }
                >
                  <Trash2Icon />
                </Button>
              </Hint>
            </Row>
          ))}
        </List>
      ) : null}
      <Button className="self-start" size="sm" variant="outline" onClick={() => setAdding(true)}>
        <PlusIcon />
        Add device
      </Button>
      {adding ? <AddDevice onClose={() => setAdding(false)} /> : null}
    </Section>
  );
}
