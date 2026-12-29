import { PlugIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { api, type Connector, currentSpace } from "../shared/api";
import { NewConnector } from "../admin/connectors-tab";
import { Look } from "../shared/look";
import { done, failed, families, List, NotConnected, Row, Section, useApi } from "../shared/parts";

/** Integrations of this account, and the company's that need something from it. */
export function Connections({
  title = "Connections",
  words = "",
  only = "needed",
  adds = true,
}: {
  title?: string;
  /** Only those with this in them. */
  words?: string;
  /** Those that need something from this account, all of them, or those that work already. */
  only?: "needed" | "all" | "ready";
  /** Whether one can add another here. */
  adds?: boolean;
}) {
  const [connectors, reload] = useApi<Connector[]>("connectors");
  const [asking, setAsking] = useState<number>();
  const [key, setKey] = useState("");
  const [adding, setAdding] = useState(false);
  if (!connectors) return null;
  const shown = connectors.filter(
    (one) =>
      (only === "all" ||
        (only === "ready"
          ? one.ready
          : one.mine || one.access === "key" || one.access === "account")) &&
      `${one.family} ${one.title} ${one.about}`.toLowerCase().includes(words),
  );
  if (shown.length === 0 && !adds) return null;
  const close = () => {
    setAsking(undefined);
    setKey("");
  };
  const save = (id: number) =>
    api(`connectors/${id}/key`, "PUT", { key }).then(() => {
      done("Connected");
      close();
      return reload();
    }, failed);
  // The browser goes there by itself, so the address says for which team space it is.
  const space = currentSpace();
  const signIn = (id: number) =>
    location.assign(`/company/connectors/${id}/sign-in${space === null ? "" : `?space=${space}`}`);
  return (
    <Section title={title} about="The assistant uses them with your permissions.">
      <NotConnected />
      {shown.length > 0 ? (
        <List>
          {families(shown).map(([family, parts]) => {
            const one = parts.find((part) => !part.ready) ?? parts[0];
            const ready = parts.filter((part) => part.ready).map((part) => part.title);
            return (
              <Row key={parts[0].id}>
                <Look icon={parts[0].icon} name={family} fallback={PlugIcon} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{family}</span>
                  <span className="block text-muted-foreground text-xs">
                    {!one.family
                      ? one.about
                      : ready.length > 0 && !one.ready
                        ? `Connected: ${ready.join(", ")}. Connect again to add the rest.`
                        : parts.map((part) => part.title).join(", ")}
                  </span>
                </span>
                {asking === one.id ? (
                  <form
                    className="flex flex-1 gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void save(one.id);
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
                      value={key}
                      onChange={(event) => setKey(event.target.value)}
                    />
                    <Button type="submit">Save</Button>
                    <Button type="button" variant="ghost" onClick={close}>
                      Cancel
                    </Button>
                  </form>
                ) : one.access !== "key" && one.access !== "account" ? (
                  <span className="text-muted-foreground text-xs">Ready to use</span>
                ) : (
                  <>
                    {ready.length > 0 ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() =>
                          void api(
                            `connectors/${parts.find((part) => part.ready)!.id}/key`,
                            "DELETE",
                          ).then(reload, failed)
                        }
                      >
                        Disconnect
                      </Button>
                    ) : null}
                    {one.ready ? null : (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => (one.access === "key" ? setAsking(one.id) : signIn(one.id))}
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
      ) : null}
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
