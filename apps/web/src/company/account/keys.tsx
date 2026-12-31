import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { api, type Key } from "../shared/api";
import { when } from "../shared/format";
import { copy, failed, List, Row, Section, useApi } from "../shared/parts";

/** Keys with which other programs talk to this account's assistant and use its models. */
export function Keys() {
  const [keys, reload] = useApi<Key[]>("keys");
  const [name, setName] = useState("");
  const [fresh, setFresh] = useState("");
  const [busy, setBusy] = useState(false);
  if (!keys) return null;
  return (
    <Section title="API keys">
      <p className="text-muted-foreground text-sm">
        For other programs, at <code>{location.origin}/v1</code>
      </p>
      {fresh === "" ? null : (
        <div className="flex items-center gap-2">
          <Input
            readOnly
            data-broadcast-field
            aria-label="New key"
            value={fresh}
            onFocus={(event) => event.target.select()}
          />
          <Button onClick={() => void copy(fresh)}>Copy</Button>
        </div>
      )}
      {fresh === "" ? null : (
        <p className="text-muted-foreground text-xs">Copy it now. It is not shown again.</p>
      )}
      {keys.length > 0 ? (
        <List>
          {keys.map((key) => (
            <Row key={key.id}>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{key.name}</p>
                <p className="truncate text-muted-foreground text-xs">
                  {key.author} · {key.usedAt ? `Last used: ${when(key.usedAt)}` : "Not used yet"}
                </p>
              </div>
              <Button
                size="sm"
                variant="ghost-destructive"
                aria-label={`Delete key: ${key.name}`}
                onClick={() =>
                  confirm(`Delete the key "${key.name}"? Programs that use it stop working.`) &&
                  void api(`keys/${key.id}`, "DELETE").then(reload, failed)
                }
              >
                Delete
              </Button>
            </Row>
          ))}
        </List>
      ) : null}
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          void api<{ key: string }>("keys", "POST", { name })
            .then(({ key }) => {
              setFresh(key);
              setName("");
              return reload();
            }, failed)
            .finally(() => setBusy(false));
        }}
      >
        <Input
          required
          maxLength={80}
          aria-label="Name of the new key"
          placeholder="What is it for?"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Button type="submit" variant="outline" disabled={busy}>
          Create key
        </Button>
      </form>
    </Section>
  );
}
