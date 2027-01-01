import { LockIcon, LockOpenIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { api } from "../shared/api";
import { failed, Hint, List, Row, useApi } from "../shared/parts";

type Lab = { on: boolean; locked: boolean };

/** As T3 Code calls them. */
const LABS = [
  ["threadGroupsEnabled", "Chat groups", "Related chats together in the advanced view."],
  [
    "backgroundCompactionEnabled",
    "Background compaction",
    "Long chats go on without a pause. Uses some more tokens.",
  ],
  [
    "deleteOldToolCalls",
    "Delete old steps",
    "Over 1 GB of chats, the details of old steps are deleted for good. Messages stay.",
  ],
] as const;

/** T3 Code's experiments: what each person starts with, and whether they may change it. */
export function ChatsTab() {
  const [settings, reload] = useApi<{ labs: Record<string, Lab> }>("admin/settings");
  const [saving, setSaving] = useState(false);
  if (!settings) return null;
  const save = (name: string, lab: Lab) => {
    setSaving(true);
    void api("admin/settings", "PUT", { labs: { [name]: lab } })
      .then(reload, failed)
      .finally(() => setSaving(false));
  };
  return (
    <List>
      {LABS.map(([name, title, about]) => {
        const lab = settings.labs[name]!;
        const who = lab.locked ? "Same for everyone" : "People can change it";
        return (
          <Row key={name}>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{title}</span>
              <span className="block text-muted-foreground">{about}</span>
            </span>
            <Hint text={who}>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label={`Same for everyone: ${title}`}
                aria-pressed={lab.locked}
                disabled={saving}
                onClick={() => save(name, { ...lab, locked: !lab.locked })}
              >
                {lab.locked ? <LockIcon /> : <LockOpenIcon className="opacity-60" />}
              </Button>
            </Hint>
            <Switch
              aria-label={title}
              checked={lab.on}
              disabled={saving}
              onCheckedChange={(on) => save(name, { ...lab, on })}
            />
          </Row>
        );
      })}
    </List>
  );
}
