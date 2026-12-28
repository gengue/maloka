import { useState } from "react";

import { Button } from "../../components/ui/button";
import { DraftInput } from "../../components/ui/draft-input";
import { api, type Size } from "../shared/api";
import { when } from "../shared/format";
import { done, failed, List, Row, Section, useApi, useEvery } from "../shared/parts";
import { usePeople } from "./people";
import { Servers } from "./servers";

type Room = { free: number; total: number };
type Server = {
  memory: Room;
  disk: Room;
  running: number;
  sizes: { normal: Size; power: Size };
  /** Whose files take more than they may. */
  full: number[];
  backup: { on: boolean; working: boolean; last: string; problem: string };
};

const gigabytes = (bytes: number) => `${Math.round(bytes / 2 ** 30)} GB`;
const FIELDS = [
  ["memoryGb", "Memory (GB)"],
  ["cpus", "Processors"],
  ["filesGb", "Files (GB)"],
] as const;

/** How much room is left on the server, and whether its copies are being made. */
export function ServerTab() {
  const [data, reload] = useApi<Server>("admin/server");
  const [people] = usePeople();
  const [saving, setSaving] = useState(false);
  useEvery(10, reload);
  if (!data) return null;
  const { memory, disk, running, sizes, full, backup } = data;
  const change = (kind: keyof Server["sizes"], field: keyof Size, text: string) => {
    const value = Number(text);
    if (!Number.isInteger(value) || value < 1 || value === sizes[kind][field]) return;
    setSaving(true);
    void api("admin/sizes", "PUT", { [kind]: { [field]: value } })
      .then(reload, failed)
      .finally(() => setSaving(false));
  };
  return (
    <>
      <Servers groups={people?.groups ?? []} copies={backup.on} />
      <Section title="Room left">
        <List>
          <Room name="Memory" room={memory} />
          <Room name="Disk" room={disk} />
          <Row>
            <span className="flex-1 font-medium">Assistants on</span>
            <span className="tabular-nums">{running}</span>
          </Row>
        </List>
      </Section>
      <Section
        title="Sizes"
        about="The most one assistant can take. Changes reach each assistant when it finishes what it is doing."
      >
        <List>
          <li className="grid grid-cols-[3.5rem_repeat(3,minmax(0,1fr))] items-center gap-2 px-4 py-2 text-muted-foreground text-xs">
            <span />
            {FIELDS.map(([field, label]) => (
              <span key={field} id={`size-${field}`}>
                {label}
              </span>
            ))}
          </li>
          {(["normal", "power"] as const).map((kind) => (
            <li
              key={kind}
              className="grid grid-cols-[3.5rem_repeat(3,minmax(0,1fr))] items-center gap-2 px-4 py-2 text-sm"
            >
              <span id={`size-${kind}`} className="font-medium">
                {kind === "normal" ? "Normal" : "Power"}
              </span>
              {FIELDS.map(([field]) => (
                <DraftInput
                  key={field}
                  type="number"
                  min={1}
                  size="sm"
                  disabled={saving}
                  aria-labelledby={`size-${kind} size-${field}`}
                  value={String(sizes[kind][field])}
                  onCommit={(text) => change(kind, field, text)}
                />
              ))}
            </li>
          ))}
        </List>
      </Section>
      {full.length > 0 ? (
        <Section
          title="Out of space"
          about="Their files take more than they may. The assistant waits until they delete some."
        >
          <List>
            {full.map((id) => {
              const person = people?.people.find((one) => one.id === id);
              return <Row key={id}>{person?.name || person?.email || id}</Row>;
            })}
          </List>
        </Section>
      ) : null}
      <Section title="Backups">
        <List>
          <Row>
            <span className="min-w-0 flex-1">
              <span className="block font-medium">{lastCopy(backup)}</span>
              {!backup.on ? (
                <span className="block text-muted-foreground">
                  If this server is lost, everything on it is lost too.
                </span>
              ) : backup.problem && !backup.working ? (
                <span className="block break-words text-destructive">{backup.problem}</span>
              ) : null}
            </span>
            {backup.on ? (
              <Button
                size="sm"
                variant="outline"
                disabled={backup.working}
                onClick={() =>
                  void api("admin/backup", "POST").then(
                    () => done("A copy starts in a moment"),
                    failed,
                  )
                }
              >
                Back up now
              </Button>
            ) : null}
          </Row>
        </List>
      </Section>
    </>
  );
}

function lastCopy({ on, working, last }: Server["backup"]): string {
  if (!on) return "Not set up";
  if (working) return "Making a copy…";
  // The server says year 1 for never.
  return new Date(last).getFullYear() < 2000 ? "No copy yet" : `Last copy: ${when(last)}`;
}

function Room({ name, room }: { name: string; room: Room }) {
  const used = room.total > 0 ? 1 - room.free / room.total : 0;
  return (
    <Row>
      <span className="flex-1 font-medium">{name}</span>
      <span aria-hidden className="h-1.5 w-28 overflow-hidden rounded-full bg-muted">
        <span
          className={`block h-full rounded-full ${used > 0.9 ? "bg-destructive" : "bg-primary"}`}
          style={{ width: `${used * 100}%` }}
        />
      </span>
      <span className="w-36 text-right tabular-nums">
        {gigabytes(room.free)} of {gigabytes(room.total)} free
      </span>
    </Row>
  );
}
