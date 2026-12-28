import { TerminalIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import {
  api,
  type Access,
  type Connector,
  type Group,
  type People,
  Refused,
  type UploadedProgram,
} from "../shared/api";
import { hueOf } from "../shared/avatar";
import { day } from "../shared/format";
import {
  Choice,
  count,
  done,
  Empty,
  failed,
  Labeled,
  List,
  NotConnected,
  PickFiles,
  Row,
  Tile,
  useApi,
} from "../shared/parts";
import { ACCESS, Callback, Step } from "./connectors-tab";

/** The files of a program, and what else the server has to know. */
type Source = { address: string; key: string; seen?: string };
type Origin = { files: File[]; source?: Source };

const packed = ({ files, source }: Origin, more?: object) => {
  const form = new FormData();
  if (more || source) form.append("form", JSON.stringify({ ...more, source }));
  for (const file of files) form.append("file", file);
  return form;
};

const signsIn = (access: Access) => access === "account" || access === "shared";

export function ProgramsTab() {
  const [connectors, reload] = useApi<Connector[]>("admin/connectors");
  const [mine, reloadMine] = useApi<Connector[]>("connectors");
  const [people] = useApi<People>("admin/people");
  const [adding, setAdding] = useState<{ from: Origin; found: UploadedProgram }>();
  const [asking, setAsking] = useState<Connector | true>();
  const [busy, setBusy] = useState(false);
  if (!connectors) return null;
  const programs = connectors.filter((one) => one.command && !one.partOf);
  const read = async (from: Origin) => {
    if (from.files.length === 0 && !from.source) return;
    setBusy(true);
    try {
      const found = await api<UploadedProgram>("admin/tools/read", "POST", packed(from));
      setAdding({
        from:
          from.source && found.seen
            ? { files: [], source: { ...from.source, seen: found.seen } }
            : from,
        found,
      });
      setAsking(undefined);
    } catch (error) {
      failed(error);
    }
    setBusy(false);
  };
  const tell = async (path: string, method: string, body?: object) => {
    setBusy(true);
    try {
      await api(path, method, body);
      setAsking(undefined);
      done("Up to date");
    } catch (error) {
      failed(error);
    }
    setBusy(false);
    await reload();
  };
  const change = async (id: number, files: File[], reconnect = false): Promise<void> => {
    if (files.length === 0) return;
    setBusy(true);
    try {
      await api(`admin/tools/${id}`, "PUT", packed({ files }, { reconnect }));
      done("Updated");
      await Promise.all([reload(), reloadMine()]);
    } catch (error) {
      if (error instanceof Refused && error.status === 428) {
        if (confirm(`${error.message} Go on?`)) return change(id, files, true);
      } else failed(error);
    }
    setBusy(false);
  };
  const upload = (
    <div className="flex flex-wrap gap-2">
      <PickFiles
        label={busy ? "Uploading…" : "Upload program"}
        disabled={busy}
        onPick={(files) => void read({ files })}
      />
      <Button size="sm" variant="outline" disabled={busy} onClick={() => setAsking(true)}>
        From an address
      </Button>
    </div>
  );
  return (
    <>
      <NotConnected />
      {programs.length === 0 ? (
        <Empty icon={TerminalIcon} title="No programs yet" actions={upload}>
          Pick a zip, or the program for Linux together with its SKILL.md.
        </Empty>
      ) : (
        <>
          <List>
            {programs.map((one) => (
              <Row key={one.id}>
                <Tile icon={TerminalIcon} name={one.title} hue={hueOf(one.title)} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">
                    {one.title}{" "}
                    <code className="text-muted-foreground text-xs">
                      {[one, ...connectors.filter((other) => other.partOf === one.id)]
                        .map((each) => each.command)
                        .join(", ")}
                    </code>
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {[
                      one.groupId === null
                        ? "Everyone"
                        : `Only ${people?.groups.find((group) => group.id === one.groupId)?.name ?? "one team"}`,
                      ACCESS[one.access],
                      one.access === "account" || one.access === "key"
                        ? `${count(one.people)} connected`
                        : "",
                      one.updatedAt ? `Updated ${day(one.updatedAt)}` : "",
                      one.source ? "Updates by itself" : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {one.trouble ? (
                    <p className="text-destructive text-xs">Not updated: {one.trouble}</p>
                  ) : null}
                </div>
                {one.access === "shared" &&
                mine?.some((my) => (my.id === one.id || my.partOf === one.id) && !my.ready) ? (
                  <Button
                    size="sm"
                    variant="outline"
                    render={<a href={`/company/connectors/${one.id}/sign-in`} />}
                  >
                    Connect
                  </Button>
                ) : null}
                <PickFiles
                  label="New version"
                  disabled={busy}
                  onPick={(files) => void change(one.id, files)}
                />
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`Updates: ${one.title}`}
                  disabled={busy}
                  onClick={() => setAsking(one)}
                >
                  Updates
                </Button>
                <Button
                  size="sm"
                  variant="ghost-destructive"
                  aria-label={`Remove: ${one.title}`}
                  onClick={() =>
                    confirm(`Remove ${one.title} for everyone?`) &&
                    void api(`admin/connectors/${one.id}`, "DELETE").then(reload, failed)
                  }
                >
                  Remove
                </Button>
              </Row>
            ))}
          </List>
          <div>{upload}</div>
        </>
      )}
      {asking ? (
        <FromAddress
          program={asking === true ? undefined : asking}
          busy={busy}
          onClose={() => setAsking(undefined)}
          onNow={(id) => void tell(`admin/tools/${id}/update`, "POST")}
          onSave={(source) =>
            asking === true
              ? void read({ files: [], source })
              : void tell(`admin/tools/${asking.id}/source`, "PUT", source)
          }
        />
      ) : null}
      {adding ? (
        <NewProgram
          {...adding}
          groups={people?.groups ?? []}
          onClose={() => {
            setAdding(undefined);
            void reload();
          }}
        />
      ) : null}
    </>
  );
}

/** Where a program comes from, for a new one or for one that is there. */
function FromAddress({
  program,
  busy,
  onClose,
  onNow,
  onSave,
}: {
  program: Connector | undefined;
  busy: boolean;
  onClose: () => void;
  onNow: (id: number) => void;
  onSave: (source: Source) => void;
}) {
  const [address, setAddress] = useState(program?.source ?? "");
  const [key, setKey] = useState("");
  const same = Boolean(program?.source) && address.trim() === program?.source;
  return (
    <Dialog open onOpenChange={(open) => open || onClose()}>
      <DialogPopup>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            onSave({ address, key });
          }}
        >
          <DialogHeader>
            <DialogTitle>{program ? `Updates of ${program.title}` : "From an address"}</DialogTitle>
            <DialogDescription>
              A new version there reaches everyone within the hour.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <Labeled label="Address of the zip">
              <Input
                autoFocus
                type="url"
                required={!program?.source}
                placeholder="https://example.com/latest/program.zip"
                value={address}
                onChange={(event) => setAddress(event.target.value)}
              />
            </Labeled>
            <Labeled label="Key to download it, if it needs one">
              <Input
                type="password"
                autoComplete="off"
                placeholder={same ? "Unchanged" : ""}
                value={key}
                onChange={(event) => setKey(event.target.value)}
              />
            </Labeled>
          </DialogPanel>
          <DialogFooter>
            {program?.source ? (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => onNow(program.id)}
              >
                Update now
              </Button>
            ) : null}
            <Button type="submit" disabled={busy}>
              {busy ? "Looking…" : program ? "Save" : "Next"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function NewProgram({
  from,
  found,
  groups,
  onClose,
}: {
  from: Origin;
  found: UploadedProgram;
  groups: Group[];
  onClose: () => void;
}) {
  const [value, setValue] = useState({
    title: found.title,
    about: found.about,
    command: found.command,
    access: found.access,
    env: found.env ?? "",
    hosts: (found.hosts ?? []).join("\n"),
    key: "",
    entry: found.entry,
    groupId: null as number | null,
  });
  const [busy, setBusy] = useState(false);
  const set = (part: Partial<typeof value>) => setValue({ ...value, ...part });
  /** Only its program.yaml can say where people sign in. */
  const accesses = (Object.entries(ACCESS) as [Access, string][]).filter(
    ([access]) => !signsIn(access) || (found.entry.authorize && found.entry.token),
  );
  const steps = found.steps ?? [];
  const environments = found.environments ?? [];
  return (
    <Dialog open onOpenChange={(open) => open || onClose()}>
      <DialogPopup>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            setBusy(true);
            const hosts = value.hosts.split(/\s+/).filter(Boolean);
            api("admin/tools", "POST", packed(from, { ...value, hosts })).then(onClose, (error) => {
              setBusy(false);
              failed(error);
            });
          }}
        >
          <DialogHeader>
            <DialogTitle>New program</DialogTitle>
            <DialogDescription>
              The assistant runs it as <code>{value.command}</code>
              {environments.map((one) => (
                <span key={one.command}>
                  , or <code>{one.command}</code> for {one.title}
                </span>
              ))}
              .
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <Labeled label="Name">
              <Input
                autoFocus
                required
                maxLength={40}
                value={value.title}
                onChange={(event) => set({ title: event.target.value })}
              />
            </Labeled>
            <Labeled label="Description">
              <Input
                maxLength={300}
                value={value.about}
                onChange={(event) => set({ about: event.target.value })}
              />
            </Labeled>
            {found.defined ? null : (
              <>
                <div className="flex flex-col gap-1.5 text-sm">
                  <span className="font-medium">How do people connect?</span>
                  <Choice
                    label="How do people connect?"
                    value={value.access}
                    options={accesses}
                    onChange={(access) => set({ access: access as Access })}
                  />
                </div>
                {value.access === "open" ? null : (
                  <>
                    <Labeled label="Variable it reads its key from">
                      <Input
                        required
                        placeholder="TOOL_TOKEN"
                        value={value.env}
                        onChange={(event) => set({ env: event.target.value })}
                      />
                    </Labeled>
                    <Labeled label="Addresses that get the key, one per line">
                      <Textarea
                        required
                        rows={2}
                        placeholder="https://api.example.com"
                        value={value.hosts}
                        onChange={(event) => set({ hosts: event.target.value })}
                      />
                    </Labeled>
                  </>
                )}
              </>
            )}
            {value.access === "company" ? (
              <Labeled label="Key">
                <Input
                  required
                  type="password"
                  autoComplete="off"
                  value={value.key}
                  onChange={(event) => set({ key: event.target.value })}
                />
              </Labeled>
            ) : null}
            {signsIn(value.access) ? (
              <>
                {steps.length > 0 ? (
                  <ol className="list-decimal space-y-2 pl-5 text-sm">
                    {steps.map((step) => (
                      <li key={step}>
                        <Step text={step} />
                      </li>
                    ))}
                  </ol>
                ) : (
                  <>
                    <p className="text-sm">
                      Create an app where people sign in, with this redirect address.
                    </p>
                    <Callback />
                  </>
                )}
                <Labeled label="Client ID">
                  <Input
                    required
                    value={value.entry.clientId ?? ""}
                    onChange={(event) =>
                      set({ entry: { ...value.entry, clientId: event.target.value } })
                    }
                  />
                </Labeled>
                <Labeled label="Client secret">
                  <Input
                    type="password"
                    autoComplete="off"
                    value={value.entry.clientSecret ?? ""}
                    onChange={(event) =>
                      set({ entry: { ...value.entry, clientSecret: event.target.value } })
                    }
                  />
                </Labeled>
              </>
            ) : null}
            {groups.length > 0 ? (
              <div className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium">Who gets it?</span>
                <Choice
                  label="Who gets it?"
                  value={String(value.groupId ?? "")}
                  options={[
                    ["", "Everyone"],
                    ...groups.map((group) => [String(group.id), group.name] as const),
                  ]}
                  onChange={(id) => set({ groupId: id === "" ? null : Number(id) })}
                />
              </div>
            ) : null}
            {found.defined && value.access !== "open" ? (
              <details className="text-muted-foreground text-xs">
                <summary className="cursor-pointer">Where people's keys go</summary>
                <ul className="mt-1.5 space-y-0.5 break-all">
                  {[found, ...environments]
                    .flatMap((one) => one.hosts ?? [])
                    .map((host) => (
                      <li key={host}>{host}</li>
                    ))}
                </ul>
              </details>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Adding…" : "Add"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
