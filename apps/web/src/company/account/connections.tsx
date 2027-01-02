import { PlugIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { api, type Connector, currentSpace } from "../shared/api";
import { NewConnector } from "../admin/connectors-tab";
import { Look } from "../shared/look";
import {
  Categories,
  done,
  failed,
  families,
  FEW,
  List,
  Note,
  NotConnected,
  Row,
  Search,
  Section,
  useApi,
} from "../shared/parts";

/** Integrations of this account, and the company's that need something from it. */
export function Connections({
  words,
  only = "needed",
  adds = true,
}: {
  /** Only those with this in them. Without it, a long list has a search of its own. */
  words?: string;
  /** Those that need something from this account, all of them, or those that work already. */
  only?: "needed" | "all" | "ready";
  /** Whether one can add another here. */
  adds?: boolean;
}) {
  const [connectors, reload] = useApi<Connector[]>("connectors");
  /** The one whose key is being written. */
  const [asking, setAsking] = useState<{ id: number; key: string }>();
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState("");
  if (!connectors) return null;
  const all = connectors.filter(
    (one) =>
      only === "all" ||
      (only === "ready" ? one.ready : one.mine || one.access === "key" || one.access === "account"),
  );
  const asked = words ?? text.trim().toLowerCase();
  // What shares a sign-in stays together, also if only one of it was asked for.
  const shown = families(all).filter(([family, parts]) =>
    [family, ...parts.flatMap((one) => [one.title, one.about, one.category ?? ""])]
      .join(" ")
      .toLowerCase()
      .includes(asked),
  );
  if (shown.length === 0 && !adds) return null;
  const save = ({ id, key }: { id: number; key: string }) =>
    api(`connectors/${id}/key`, "PUT", { key }).then(() => {
      done("Connected");
      setAsking(undefined);
      return reload();
    }, failed);
  // The browser goes there by itself, so the address says for which team space it is.
  const space = currentSpace();
  const signIn = (id: number) =>
    location.assign(`/company/connectors/${id}/sign-in${space === null ? "" : `?space=${space}`}`);
  return (
    <Section title="Connections" about="The assistant uses them with your permissions.">
      <NotConnected />
      {words === undefined && (text || families(all).length > FEW) ? (
        <Search label="Search connections" value={text} onChange={setText} />
      ) : null}
      {adds && asked && shown.length === 0 ? <Note>Nothing found.</Note> : null}
      <Categories all={shown} of={([, [one]]) => one.category}>
        {(some) => (
          <List>
            {some.map(([family, parts]) => {
              const one = parts.find((part) => !part.ready) ?? parts[0];
              const ready = parts.filter((part) => part.ready);
              const [connected] = ready;
              return (
                <Row key={parts[0].id}>
                  <Look icon={parts[0].icon} name={family} fallback={PlugIcon} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{family}</span>
                    <span className="block text-muted-foreground text-xs">
                      {!one.family
                        ? one.about
                        : connected && !one.ready
                          ? `Connected: ${ready.map((part) => part.title).join(", ")}. Connect again to add the rest.`
                          : parts.map((part) => part.title).join(", ")}
                    </span>
                  </span>
                  {asking?.id === one.id ? (
                    <form
                      className="flex flex-1 gap-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void save(asking);
                      }}
                    >
                      <Input
                        autoFocus
                        required
                        type="password"
                        autoComplete="off"
                        className="flex-1"
                        aria-label="Your key"
                        placeholder="Your key"
                        value={asking.key}
                        onChange={(event) => setAsking({ id: one.id, key: event.target.value })}
                      />
                      <Button type="submit">Save</Button>
                      <Button type="button" variant="ghost" onClick={() => setAsking(undefined)}>
                        Cancel
                      </Button>
                    </form>
                  ) : one.access !== "key" && one.access !== "account" ? (
                    <span className="text-muted-foreground text-xs">Ready to use</span>
                  ) : (
                    <>
                      {connected ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            void api(`connectors/${connected.id}/key`, "DELETE").then(
                              reload,
                              failed,
                            )
                          }
                        >
                          Disconnect
                        </Button>
                      ) : null}
                      {one.ready ? null : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            one.access === "key"
                              ? setAsking({ id: one.id, key: "" })
                              : signIn(one.id)
                          }
                        >
                          Connect
                        </Button>
                      )}
                    </>
                  )}
                  {one.mine ? (
                    <Button
                      size="sm"
                      variant="ghost-destructive"
                      aria-label={`Remove: ${one.title}`}
                      onClick={() =>
                        confirm(`Remove: ${one.title}?`) &&
                        void api(`connectors/${one.id}`, "DELETE").then(reload, failed)
                      }
                    >
                      Remove
                    </Button>
                  ) : null}
                </Row>
              );
            })}
          </List>
        )}
      </Categories>
      {adds ? (
        <Button className="self-start" size="sm" variant="outline" onClick={() => setAdding(true)}>
          Add connection
        </Button>
      ) : null}
      {adding ? (
        <NewConnector
          own
          onClose={() => {
            setAdding(false);
            void reload();
          }}
        />
      ) : null}
    </Section>
  );
}
