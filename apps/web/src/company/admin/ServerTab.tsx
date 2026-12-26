import { useEffect } from "react";

import { Button } from "../../components/ui/button";
import { api } from "../shared/api";
import { when } from "../shared/format";
import { done, failed, List, Row, Section, useApi } from "../shared/parts";
import { usePeople } from "./PeopleTab";

type Room = { free: number; total: number };
type Server = {
  memory: Room;
  disk: Room;
  running: number;
  homeGb: number;
  /** Whose files take more than they may. */
  full: number[];
  backup: { on: boolean; working: boolean; last: string; problem: string };
};

const gigabytes = (bytes: number) => `${Math.round(bytes / 2 ** 30)} GB`;

/** How much room is left on the server, and whether its copies are being made. */
export function ServerTab() {
  const [data, reload] = useApi<Server>("admin/server");
  const [people] = usePeople();
  useEffect(() => {
    const timer = setInterval(() => void reload(), 10_000);
    return () => clearInterval(timer);
  }, [reload]);
  if (!data) return null;
  const { memory, disk, running, homeGb, full, backup } = data;
  return (
    <>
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
      {full.length > 0 ? (
        <Section
          title="Out of space"
          about={`Their files take more than ${homeGb} GB. The assistant waits until they delete some.`}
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
