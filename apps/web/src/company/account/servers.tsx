import { connectionStatusText } from "@t3tools/client-runtime/connection";
import { useMessages } from "gt-react";
import { PlusIcon, RefreshCwIcon, ServerIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { environmentCatalog } from "../../connection/catalog";
import { useAtomCommand } from "../../state/use-atom-command";
import { ConnectServer } from "../chat/connect-server";
import { useDevices } from "../chat/devices";
import { Hint, List, Row, Section } from "../shared/parts";

/** The person's own servers, as this app or browser knows them. */
export function Servers() {
  const servers = useDevices();
  const words = useMessages();
  const [adding, setAdding] = useState(false);
  const remove = useAtomCommand(environmentCatalog.remove);
  const retry = useAtomCommand(environmentCatalog.retryNow);
  return (
    <Section title="Servers" about="Uses the assistants installed there.">
      {servers.length > 0 ? (
        <List>
          {servers.map(({ environmentId, label, connection }) => (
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
        Connect a server
      </Button>
      {adding ? <ConnectServer onClose={() => setAdding(false)} /> : null}
    </Section>
  );
}
