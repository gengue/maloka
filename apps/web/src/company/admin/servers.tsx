import {
  ArrowRightLeftIcon,
  CopyIcon,
  PlusIcon,
  RotateCcwIcon,
  TerminalIcon,
  TrashIcon,
  UsersIcon,
} from "lucide-react";
import { useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { api, type Group, type Server } from "../shared/api";
import {
  Check,
  Choice,
  copy,
  count,
  failed,
  Labeled,
  List,
  Section,
  useApi,
  useEvery,
} from "../shared/parts";

const STATES = {
  on: ["Connected", "bg-success"],
  preparing: ["Preparing", "bg-amber-500"],
  away: ["Away", "bg-destructive"],
  new: ["New", "bg-zinc-400"],
} as const;
export const gb = (bytes: number) => `${Math.round(bytes / 2 ** 30)} GB`;
type Command = { id: number; command: string };
type Teams = { groups: Group[] };

function State({ state }: { state: Server["state"] }) {
  return (
    <span
      role="img"
      aria-label={STATES[state][0]}
      className={`size-2 shrink-0 rounded-full ${STATES[state][1]}`}
    />
  );
}

export function Servers({ groups, copies }: Teams & { copies: boolean }) {
  const [servers, reload] = useApi<Server[]>("admin/servers");
  const [selected, setSelected] = useState<Server | null>();
  useEvery(selected === undefined ? 10 : 3, reload);
  return (
    <Section title="Servers">
      <List>
        {servers?.map((server) => (
          <li key={server.id}>
            <button
              type="button"
              className="flex min-h-15 w-full items-center gap-3 rounded-xl px-4 py-3 text-left text-sm hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => setSelected(server)}
            >
              <State state={server.state} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{server.name}</span>
                {server.groupId !== null || server.paused ? (
                  <span className="mt-1 flex flex-wrap gap-1">
                    {server.groupId !== null ? (
                      <Badge variant="secondary" className="max-w-full truncate">
                        {groups.find((group) => group.id === server.groupId)?.name ?? "Team"}
                      </Badge>
                    ) : null}
                    {server.paused ? <Badge variant="outline">Paused</Badge> : null}
                  </span>
                ) : null}
              </span>
              <span
                role="meter"
                aria-label="Room used"
                aria-valuemin={0}
                aria-valuemax={Math.max(server.room, server.used, 1)}
                aria-valuenow={server.used}
                aria-valuetext={`${server.used} of ${server.room}`}
                className="h-1.5 w-14 shrink-0 overflow-hidden rounded-full bg-muted sm:w-24"
              >
                <span
                  className={`block h-full rounded-full ${server.used > server.room * 0.9 ? "bg-destructive" : "bg-primary"}`}
                  style={{
                    width: `${server.room > 0 ? Math.min(100, (server.used / server.room) * 100) : 0}%`,
                  }}
                />
              </span>
              <span
                aria-label={count(server.people)}
                className="flex shrink-0 items-center gap-1.5 tabular-nums"
              >
                <UsersIcon aria-hidden className="size-4 text-muted-foreground" />
                {server.people}
              </span>
            </button>
          </li>
        ))}
      </List>
      <Button variant="outline" className="self-start" onClick={() => setSelected(null)}>
        <PlusIcon />
        Add server
      </Button>
      {selected !== undefined ? (
        <ServerDialog
          server={selected}
          servers={servers ?? []}
          groups={groups}
          copies={copies}
          reload={reload}
          onClose={() => setSelected(undefined)}
        />
      ) : null}
    </Section>
  );
}

function ServerDialog({
  server,
  servers,
  groups,
  copies,
  reload,
  onClose,
}: Teams & {
  server: Server | null;
  servers: Server[];
  copies: boolean;
  reload: () => Promise<void>;
  onClose: () => void;
}) {
  const [id, setId] = useState(server?.id ?? 0);
  const [name, setName] = useState(server?.name ?? "");
  const [group, setGroup] = useState(String(server?.groupId ?? ""));
  const [paused, setPaused] = useState(server?.paused ?? false);
  const [command, setCommand] = useState("");
  const [busy, setBusy] = useState(false);
  const current = servers.find((one) => one.id === id) ?? server;
  const created = !server && id !== 0;
  const path = `admin/servers/${id}`;
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } catch (error) {
      failed(error);
    } finally {
      await reload();
      setBusy(false);
    }
  };
  const save = () =>
    run(async () => {
      const body = { name: name.trim(), groupId: group ? Number(group) : null, paused };
      if (id) {
        await api(path, "PATCH", body);
        onClose();
      } else {
        const next = await api<Command>("admin/servers", "POST", body);
        setId(next.id);
        setCommand(next.command);
      }
    });
  const move = (recover: boolean) => {
    if (
      !confirm(
        recover
          ? "Everyone goes to the other servers with their files from the last copy. What they did since then is lost."
          : "Everyone goes to the other servers, each when their assistant has nothing to do.",
      )
    )
      return;
    void run(async () => {
      await api(`${path}/${recover ? "recover" : "empty"}`, "POST");
      setPaused(true);
    });
  };
  return (
    <Dialog open onOpenChange={(open) => open || onClose()}>
      <DialogPopup>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <DialogHeader>
            <DialogTitle>{server ? server.name : "Add server"}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            {!created ? (
              <fieldset disabled={busy} className="flex min-w-0 flex-col gap-3">
                <Labeled label="Name">
                  <Input
                    autoFocus
                    required
                    maxLength={60}
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                  />
                </Labeled>
                <Labeled label="For">
                  <Choice
                    label="For"
                    value={group}
                    disabled={busy}
                    options={[
                      ["", "Everyone"],
                      ...groups.map((one) => [String(one.id), one.name] as const),
                    ]}
                    onChange={setGroup}
                  />
                </Labeled>
                {server ? (
                  <Check label="New assistants" on={!paused} onChange={(on) => setPaused(!on)} />
                ) : null}
              </fieldset>
            ) : null}
            {server && current && current.memory.total > 0 ? (
              <dl className="grid grid-cols-2 gap-3 rounded-xl bg-muted/50 p-3 text-sm">
                {[
                  ["Memory", `${gb(current.memory.free)} / ${gb(current.memory.total)} free`],
                  ["Disk", `${gb(current.disk.free)} / ${gb(current.disk.total)} free`],
                  ["Processors", current.cpus],
                  ["People", current.people],
                ].map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <dt className="text-muted-foreground text-xs">{label}</dt>
                    <dd className="tabular-nums">{value}</dd>
                  </div>
                ))}
              </dl>
            ) : null}
            {command ? (
              <div className="flex min-w-0 flex-col gap-2">
                <div className="flex items-start gap-2 rounded-xl border bg-muted/50 p-3">
                  <code
                    data-broadcast-private
                    className="min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-xs"
                  >
                    {command}
                  </code>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    aria-label="Copy command"
                    onClick={() => void copy(command)}
                  >
                    <CopyIcon />
                  </Button>
                </div>
                <p className="text-muted-foreground text-sm">
                  {server ? "Run this on the server." : "Run this on the new server."} It works
                  once, for 10 minutes.
                </p>
              </div>
            ) : null}
            {current || command ? (
              <p role="status" className="flex items-center gap-2 text-sm">
                <State state={current?.state ?? "new"} />
                {STATES[current?.state ?? "new"][0]}
              </p>
            ) : null}
            {current?.problem ? (
              <p role="alert" className="break-words text-destructive text-sm">
                {current.problem}
              </p>
            ) : null}
            {server && current ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={
                    busy ||
                    current.people === 0 ||
                    current.state !== "on" ||
                    !servers.some((one) => one.id !== id && one.state === "on" && !one.paused)
                  }
                  onClick={() => move(false)}
                >
                  <ArrowRightLeftIcon />
                  Move everyone
                </Button>
                {id !== 1 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const next = await api<Command>(`${path}/command`, "POST");
                        setCommand(next.command);
                      })
                    }
                  >
                    <TerminalIcon />
                    Connect again
                  </Button>
                ) : null}
                {id !== 1 && current.state === "away" && current.people > 0 && copies ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busy}
                    onClick={() => move(true)}
                  >
                    <RotateCcwIcon />
                    Bring people back
                  </Button>
                ) : null}
                {id !== 1 && current.people === 0 ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive-outline"
                    disabled={busy}
                    onClick={() => {
                      if (confirm(`Remove ${current.name}?`))
                        void run(async () => {
                          await api(path, "DELETE");
                          onClose();
                        });
                    }}
                  >
                    <TrashIcon />
                    Remove
                  </Button>
                ) : null}
              </div>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {created ? "Done" : "Cancel"}
            </Button>
            {!created ? (
              <Button type="submit" disabled={busy || !name.trim()}>
                Save
              </Button>
            ) : null}
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
