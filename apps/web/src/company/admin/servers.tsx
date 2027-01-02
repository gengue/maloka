import {
  ArrowRightLeftIcon,
  CopyIcon,
  PlusIcon,
  RotateCcwIcon,
  TerminalIcon,
  TrashIcon,
  UsersIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { DialogFooter, DialogHeader, DialogPanel, DialogTitle } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { api, type Group, type Server } from "../shared/api";
import {
  Check,
  copy,
  count,
  FormDialog,
  Labeled,
  List,
  Section,
  useAction,
  useApi,
  useEvery,
} from "../shared/parts";
import { TeamQuestion } from "./people";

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
  const [selected, setSelected] = useState<Server | "new">();
  useEvery(selected ? 3 : 10, reload);
  const close = () => setSelected(undefined);
  /** The list is up to date when it ends, also if it fails. */
  const change = async (work: () => Promise<unknown>) => {
    try {
      await work();
    } finally {
      await reload();
    }
  };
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
      <Button variant="outline" className="self-start" onClick={() => setSelected("new")}>
        <PlusIcon />
        Add server
      </Button>
      {selected === "new" ? (
        <AddServer servers={servers ?? []} groups={groups} change={change} onClose={close} />
      ) : selected ? (
        <ManageServer
          server={servers?.find((one) => one.id === selected.id) ?? selected}
          servers={servers ?? []}
          groups={groups}
          copies={copies}
          change={change}
          onClose={close}
        />
      ) : null}
    </Section>
  );
}

type Dialog = Teams & {
  servers: Server[];
  change: (work: () => Promise<unknown>) => Promise<void>;
  onClose: () => void;
};

function AddServer({ servers, groups, change, onClose }: Dialog) {
  const [value, setValue] = useState<Asked>({ name: "", groupId: null, paused: false });
  const [made, setMade] = useState<Command>();
  return (
    <FormDialog
      title="Add server"
      submit="Save"
      disabled={!value.name.trim()}
      onSubmit={() =>
        change(() =>
          api<Command>("admin/servers", "POST", { ...value, name: value.name.trim() }).then(
            setMade,
          ),
        )
      }
      onClose={onClose}
      step={
        made ? (
          <>
            <DialogHeader>
              <DialogTitle>Add server</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <Connecting
                command={made.command}
                where="the new server"
                server={servers.find((one) => one.id === made.id)}
              />
            </DialogPanel>
            <DialogFooter>
              <Button variant="ghost" onClick={onClose}>
                Done
              </Button>
            </DialogFooter>
          </>
        ) : undefined
      }
    >
      <Fields value={value} groups={groups} onChange={setValue} />
    </FormDialog>
  );
}

function ManageServer({
  server,
  servers,
  groups,
  copies,
  change,
  onClose,
}: Dialog & { server: Server; copies: boolean }) {
  const [value, setValue] = useState<Asked>(server);
  const [command, setCommand] = useState("");
  const [busy, act] = useAction();
  const { id, memory, disk, cpus, people, state } = server;
  const path = `admin/servers/${id}`;
  /** This one, where the company's own part runs too. */
  const main = id === 1;
  const run = (work: () => Promise<unknown>) => void act(() => change(work));
  const move = (how: "empty" | "recover", question: string) => {
    if (!confirm(question)) return;
    run(async () => {
      await api(`${path}/${how}`, "POST");
      setValue((now) => ({ ...now, paused: true }));
    });
  };
  return (
    <FormDialog
      title={server.name}
      submit="Save"
      disabled={busy || !value.name.trim()}
      onSubmit={() => {
        const { name, groupId, paused } = value;
        return change(() =>
          api(path, "PATCH", { name: name.trim(), groupId, paused }).then(onClose),
        );
      }}
      onClose={onClose}
    >
      <Fields value={value} groups={groups} disabled={busy} onChange={setValue}>
        <Check
          label="New assistants"
          on={!value.paused}
          onChange={(on) => setValue({ ...value, paused: !on })}
        />
      </Fields>
      {memory.total > 0 ? (
        <dl className="grid grid-cols-2 gap-3 rounded-xl bg-muted/50 p-3 text-sm">
          {[
            ["Memory", `${gb(memory.free)} / ${gb(memory.total)} free`],
            ["Disk", `${gb(disk.free)} / ${gb(disk.total)} free`],
            ["Processors", cpus],
            ["People", people],
          ].map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-muted-foreground text-xs">{label}</dt>
              <dd className="tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      <Connecting command={command} where="the server" server={server} />
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="outline"
          disabled={
            busy ||
            people === 0 ||
            state !== "on" ||
            !servers.some((one) => one.id !== id && one.state === "on" && !one.paused)
          }
          onClick={() =>
            move(
              "empty",
              "Everyone goes to the other servers, each when their assistant has nothing to do.",
            )
          }
        >
          <ArrowRightLeftIcon />
          Move everyone
        </Button>
        {main ? null : (
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                run(async () => setCommand((await api<Command>(`${path}/command`, "POST")).command))
              }
            >
              <TerminalIcon />
              Connect again
            </Button>
            {people > 0 && state === "away" && copies ? (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() =>
                  move(
                    "recover",
                    "Everyone goes to the other servers with their files from the last copy. What they did since then is lost.",
                  )
                }
              >
                <RotateCcwIcon />
                Bring people back
              </Button>
            ) : null}
            {people === 0 ? (
              <Button
                size="sm"
                variant="destructive-outline"
                disabled={busy}
                onClick={() =>
                  confirm(`Remove ${server.name}?`) && run(() => api(path, "DELETE").then(onClose))
                }
              >
                <TrashIcon />
                Remove
              </Button>
            ) : null}
          </>
        )}
      </div>
    </FormDialog>
  );
}

type Asked = Pick<Server, "name" | "groupId" | "paused">;

const Fields = ({
  value,
  groups,
  disabled = false,
  onChange,
  children,
}: Teams & {
  value: Asked;
  disabled?: boolean;
  onChange: (value: Asked) => void;
  children?: ReactNode;
}) => (
  <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-3">
    <Labeled label="Name">
      <Input
        autoFocus
        required
        maxLength={60}
        value={value.name}
        onChange={(event) => onChange({ ...value, name: event.target.value })}
      />
    </Labeled>
    <TeamQuestion
      label="For"
      teams={groups}
      value={value.groupId}
      disabled={disabled}
      onChange={(groupId) => onChange({ ...value, groupId })}
    />
    {children}
  </fieldset>
);

/** What connects it, if that was asked for, and how it is. One that was just added is not in the list for a moment. */
const Connecting = ({
  command,
  where,
  server,
}: {
  command: string;
  where: string;
  server: Server | undefined;
}) => (
  <>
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
            size="icon-sm"
            variant="ghost"
            aria-label="Copy command"
            onClick={() => void copy(command)}
          >
            <CopyIcon />
          </Button>
        </div>
        <p className="text-muted-foreground text-sm">
          Run this on {where}. It works once, for 10 minutes.
        </p>
      </div>
    ) : null}
    <p role="status" className="flex items-center gap-2 text-sm">
      <State state={server?.state ?? "new"} />
      {STATES[server?.state ?? "new"][0]}
    </p>
    {server?.problem ? (
      <p role="alert" className="break-words text-destructive text-sm">
        {server.problem}
      </p>
    ) : null}
  </>
);
