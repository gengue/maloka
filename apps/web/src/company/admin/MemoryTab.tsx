import { Link } from "@tanstack/react-router";
import { MessagesSquareIcon } from "lucide-react";
import { useEffect } from "react";

import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { Notes } from "../account/Notes";
import { api } from "../shared/api";
import { hueOf } from "../shared/Avatar";
import { day, money } from "../shared/format";
import { failed, List, Row, Section, Tile, useApi, useSome } from "../shared/parts";

/** A group that is read, or was. The numbers are of the last 30 days. */
type Group = {
  id: number;
  place: string;
  name: string;
  active: boolean;
  readAt: string;
  trouble: string;
  notes: number;
  messages: number;
  usd: number;
};
type Read = { working: boolean; groups: Group[] };
/** A chat app that the company can learn from, and the groups that this administrator can choose there. */
type Source = {
  title: string;
  /** How the places of its groups begin. */
  places: string;
  /** 0: the company has not set it up. */
  connector: number;
  connected: boolean;
  trouble: string;
  groups: { place: string; name: string; everyone: boolean }[];
};
type Removed = { id: number; text: string; source: string; endedAt: string; name: string };

/** What the company remembers, and the chat groups it learns from. */
export function MemoryTab() {
  const [read, reload] = useApi<Read>("admin/listening");
  const [sources] = useApi<Source[]>("admin/listening/open");
  useEffect(() => {
    const timer = setInterval(() => void reload(), 5000);
    return () => clearInterval(timer);
  }, [reload]);
  if (!read || !sources) return null;
  const known = new Map(read.groups.map((group) => [group.place, group]));
  const act = (path: string, method: string, body?: object) =>
    api(path, method, body).then(reload, failed);
  const turn = (place: string, name: string, on: boolean) => {
    // Google Chat does not tell who can join some of them.
    const offered = sources.flatMap((source) => source.groups);
    const everyone = !on || (offered.find((one) => one.place === place)?.everyone ?? false);
    if (
      !everyone &&
      !confirm(`Can everyone in the company join ${name}? Everyone will see its notes.`)
    )
      return;
    void act("admin/listening", "PUT", { place, on, everyone: true });
  };
  const state = read.groups.map((one) => `${one.notes} ${one.readAt}`).join();
  return (
    <>
      <Section title="Learn from chats" about="Open groups that you are in. Read every night.">
        {sources.map((source) => (
          <List key={source.title}>
            <SourceRow source={source} />
            {rowsOf(source, read.groups).map(([place, name]) => (
              <GroupRow
                key={place}
                name={name}
                group={known.get(place)}
                onSwitch={(on) => turn(place, name, on)}
                onClear={(id) => void act(`admin/listening/${id}/notes`, "DELETE")}
              />
            ))}
          </List>
        ))}
        {read.groups.some((one) => one.active) ? (
          <Button
            size="sm"
            variant="outline"
            className="self-start"
            disabled={read.working}
            onClick={() => void act("admin/listening/read", "POST")}
          >
            {read.working ? "Reading…" : "Read now"}
          </Button>
        ) : null}
      </Section>
      <Section title="Notes">
        <Notes key={state} groupId={null} />
      </Section>
      <RemovedNotes key={`removed ${state}`} onRestore={reload} />
    </>
  );
}

/** Its groups by name. Also those that are on, or left notes, and that this administrator cannot choose now. */
function rowsOf(source: Source, all: Group[]) {
  const names = new Map(
    all
      .filter((one) => one.place.startsWith(source.places) && (one.active || one.notes > 0))
      .map((one) => [one.place, one.name]),
  );
  for (const { place, name } of source.groups) names.set(place, name);
  return [...names].toSorted(([, a], [, b]) => a.localeCompare(b));
}

/** Whose connection it is read with, and where to change it. */
function SourceRow({ source }: { source: Source }) {
  const { title, connector, connected, trouble, groups } = source;
  return (
    <Row>
      <Tile icon={MessagesSquareIcon} name={title} hue={hueOf(title)} />
      <span className="min-w-0 flex-1">
        <span className="block font-semibold">{title}</span>
        {trouble ? (
          <span className="block text-destructive text-sm">{trouble}</span>
        ) : connected && groups.length === 0 ? (
          <span className="block text-muted-foreground text-sm">No open groups.</span>
        ) : null}
      </span>
      {connected ? (
        <Button size="sm" variant="ghost" render={<Link to="/you" hash="connections" />}>
          Your connection
        </Button>
      ) : connector ? (
        <Button
          size="sm"
          variant="outline"
          aria-label={`Connect ${title}`}
          render={<a href={`/company/connectors/${connector}/sign-in`} />}
        >
          Connect
        </Button>
      ) : (
        <Button
          size="sm"
          variant="outline"
          aria-label={`Set up ${title}`}
          render={<Link to="/admin" hash="integrations" />}
        >
          Set up
        </Button>
      )}
    </Row>
  );
}

function GroupRow({
  name,
  group,
  onSwitch,
  onClear,
}: {
  name: string;
  group: Group | undefined;
  onSwitch: (on: boolean) => void;
  onClear: (id: number) => void;
}) {
  const on = group?.active ?? false;
  return (
    <Row>
      <span className="min-w-0 flex-1">
        <span className="block font-medium">{name}</span>
        {group && on ? <State group={group} /> : null}
      </span>
      {group && !on && group.notes > 0 ? (
        <Button size="sm" variant="ghost" onClick={() => onClear(group.id)}>
          Remove its {group.notes === 1 ? "note" : `${group.notes} notes`}
        </Button>
      ) : null}
      <Switch aria-label={name} checked={on} onCheckedChange={onSwitch} />
    </Row>
  );
}

function State({ group }: { group: Group }) {
  if (group.trouble !== "") {
    return <span className="block text-destructive text-sm">{group.trouble}</span>;
  }
  // The server says 1970 for never.
  const read = new Date(group.readAt).getFullYear() > 2000;
  return (
    <span className="block text-muted-foreground text-sm">
      {read
        ? `${day(group.readAt)} · ${group.messages} messages · ${group.notes} notes · ${money(group.usd)} in 30 days`
        : "Reading…"}
    </span>
  );
}

function RemovedNotes({ onRestore }: { onRestore: () => Promise<void> }) {
  const [all, reload] = useApi<Removed[]>("admin/listening/removed");
  const [some, more] = useSome(all ?? [], "", 10);
  if (!all || all.length === 0) return null;
  return (
    <Section title="Removed" about="Kept for 30 days.">
      <List>
        {some.map((note) => (
          <Row key={note.id}>
            <span className="min-w-0 flex-1">
              <span className="block wrap-break-word">{note.text}</span>
              <span className="block text-muted-foreground text-xs">
                {note.name} · {day(note.endedAt)}
              </span>
            </span>
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                void api(`notes/${note.id}/restore`, "POST").then(
                  () => Promise.all([reload(), onRestore()]),
                  failed,
                )
              }
            >
              Restore
            </Button>
          </Row>
        ))}
      </List>
      {more}
    </Section>
  );
}
