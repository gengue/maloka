import { useState } from "react";

import { Button } from "../../components/ui/button";
import { DialogFooter, DialogHeader, DialogPanel, DialogTitle } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { api, type Hook } from "../shared/api";
import { when } from "../shared/format";
import { copy, failed, FormDialog, Labeled, List, Row, Section, useApi } from "../shared/parts";

/** Work that starts when another system calls (a webhook), instead of at a time. */
export function Hooks() {
  const [hooks, reload] = useApi<Hook[]>("hooks");
  const [adding, setAdding] = useState(false);
  if (!hooks) return null;
  return (
    <Section
      title="Start from another app"
      about="Let another app, such as a form or a shop, start a task."
    >
      {hooks.length > 0 ? (
        <List>
          {hooks.map((hook) => (
            <Row key={hook.id}>
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{hook.title}</p>
                <p className="text-muted-foreground text-xs">
                  {Date.parse(hook.usedAt) > 0
                    ? `Last call: ${when(hook.usedAt)}`
                    : "Not called yet"}
                </p>
              </div>
              <Button
                size="sm"
                variant="ghost-destructive"
                aria-label={`Delete: ${hook.title}`}
                onClick={() =>
                  confirm(`Delete ${hook.title}? The other app can no longer call it.`) &&
                  void api(`hooks/${hook.id}`, "DELETE").then(reload, failed)
                }
              >
                Delete
              </Button>
            </Row>
          ))}
        </List>
      ) : null}
      <Button className="self-start" size="sm" variant="outline" onClick={() => setAdding(true)}>
        Set up
      </Button>
      {adding ? (
        <NewHook
          onClose={() => {
            setAdding(false);
            void reload();
          }}
        />
      ) : null}
    </Section>
  );
}

function NewHook({ onClose }: { onClose: () => void }) {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [made, setMade] = useState<{ address: string; secret: string }>();
  return (
    <FormDialog
      title="New webhook"
      submit="Create"
      onSubmit={async () => setMade(await api("hooks", "POST", { title, text }))}
      onClose={onClose}
      step={
        made ? (
          <>
            <DialogHeader>
              <DialogTitle>Paste these in the other app</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <Once label="Address" value={made.address} />
              <Once label="Secret" value={made.secret} />
              <p className="text-muted-foreground text-sm">They are shown only now.</p>
            </DialogPanel>
            <DialogFooter>
              <Button onClick={onClose}>Done</Button>
            </DialogFooter>
          </>
        ) : undefined
      }
    >
      <Labeled label="Name">
        <Input
          autoFocus
          required
          maxLength={100}
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
      </Labeled>
      <Labeled label="What should the assistant do?">
        <Textarea
          required
          rows={5}
          maxLength={20_000}
          placeholder="Read the new request and draft an answer."
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </Labeled>
    </FormDialog>
  );
}

const Once = ({ label, value }: { label: string; value: string }) => (
  <Labeled label={label}>
    <span className="flex gap-2">
      <Input
        readOnly
        data-broadcast-field
        value={value}
        onFocus={(event) => event.target.select()}
      />
      <Button type="button" variant="outline" onClick={() => void copy(value)}>
        Copy
      </Button>
    </span>
  </Labeled>
);
