import { TerminalIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import {
  api,
  type CompanyConnector,
  type Group,
  Refused,
  type Team,
  type UploadedProgram,
} from "../shared/api";
import { day } from "../shared/format";
import { Look } from "../shared/look";
import {
  count,
  done,
  Empty,
  FormDialog,
  Labeled,
  List,
  NotConnected,
  PickFiles,
  Question,
  Row,
  useAction,
  useApi,
} from "../shared/parts";
import { ACCESS, Remove, SignIn, SignInApp, signsIn, Steps, WAYS } from "./connectors-tab";
import { TeamQuestion } from "./people";

/** The files of a program, and what else the server has to know. */
type Source = { address: string; key: string; seen?: string | undefined };
type Origin = { files: File[]; source?: Source | undefined };

const packed = ({ files, source }: Origin, more?: object) => {
  const form = new FormData();
  if (more || source) form.append("form", JSON.stringify({ ...more, source }));
  for (const file of files) form.append("file", file);
  return form;
};

type Program = Extract<CompanyConnector, { command: string }>;
/** The dialog that is open: where one comes from, for a new one or one that is there, or the rest about a new one. */
type Asking =
  | { about: "address"; program?: Program }
  | { about: "rest"; from: Origin; found: UploadedProgram };

export function ProgramsTab() {
  const [connectors, reload] = useApi<CompanyConnector[]>("admin/connectors");
  const [teams] = useApi<Team[]>("teams");
  const [asking, setAsking] = useState<Asking>();
  const [busy, run] = useAction();
  if (!connectors) return null;
  const all = connectors.filter((one) => one.command !== undefined);
  const programs = all.filter((one) => !one.partOf);
  const read = async ({ files, source }: Origin) => {
    await run(async () => {
      const found = await api<UploadedProgram>(
        "admin/tools/read",
        "POST",
        packed({ files, source }),
      );
      const from = { files, source: source && { ...source, seen: found.seen } };
      setAsking({ about: "rest", from, found });
    });
  };
  const tell = async (path: string, method: string, body?: object) => {
    await run(async () => {
      await api(path, method, body);
      setAsking(undefined);
      done("Up to date");
    });
    await reload();
  };
  const change = (id: number, files: File[]) =>
    run(async () => {
      const send = (reconnect: boolean) =>
        api(`admin/tools/${id}`, "PUT", packed({ files }, { reconnect }));
      try {
        await send(false);
      } catch (error) {
        if (!(error instanceof Refused && error.status === 428)) throw error;
        if (!confirm(`${error.message} Go on?`)) return;
        await send(true);
      }
      done("Updated");
      await reload();
    });
  const upload = (
    <div className="flex flex-wrap gap-2">
      <PickFiles
        label={busy ? "Uploading…" : "Upload program"}
        disabled={busy}
        onPick={(files) => files.length > 0 && void read({ files })}
      />
      <Button
        size="sm"
        variant="outline"
        disabled={busy}
        onClick={() => setAsking({ about: "address" })}
      >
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
            {programs.map((one) => {
              const places = [one, ...all.filter((other) => other.partOf === one.id)];
              return (
                <Row key={one.id}>
                  <Look icon={one.icon} name={one.title} fallback={TerminalIcon} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">
                      {one.title}{" "}
                      <code className="text-muted-foreground text-xs">
                        {places.map((each) => each.command).join(", ")}
                      </code>
                    </p>
                    <p className="text-muted-foreground text-xs">
                      {[
                        one.groupId === null
                          ? "Everyone"
                          : `Only ${teams?.find((team) => team.id === one.groupId)?.name ?? "one team"}`,
                        ACCESS.get(one.access),
                        one.access === "account" || one.access === "key"
                          ? `${count(one.people)} connected`
                          : "",
                        `Updated ${day(one.updatedAt)}`,
                        one.source ? "Updates by itself" : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                    {one.trouble ? (
                      <p className="text-destructive text-xs">Not updated: {one.trouble}</p>
                    ) : null}
                  </div>
                  {one.access === "shared" && places.some((each) => each.people === 0) ? (
                    <SignIn id={one.id} />
                  ) : null}
                  <PickFiles
                    label="New version"
                    disabled={busy}
                    onPick={(files) => files.length > 0 && void change(one.id, files)}
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    aria-label={`Updates: ${one.title}`}
                    disabled={busy}
                    onClick={() => setAsking({ about: "address", program: one })}
                  >
                    Updates
                  </Button>
                  <Remove one={one} reload={reload} />
                </Row>
              );
            })}
          </List>
          <div>{upload}</div>
        </>
      )}
      {asking?.about === "address" ? (
        <FromAddress
          program={asking.program}
          busy={busy}
          onClose={() => setAsking(undefined)}
          onNow={(id) => void tell(`admin/tools/${id}/update`, "POST")}
          onSave={(source) =>
            asking.program
              ? tell(`admin/tools/${asking.program.id}/source`, "PUT", source)
              : read({ files: [], source })
          }
        />
      ) : null}
      {asking?.about === "rest" ? (
        <NewProgram
          from={asking.from}
          found={asking.found}
          groups={teams ?? []}
          onClose={() => {
            setAsking(undefined);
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
  program: Program | undefined;
  busy: boolean;
  onClose: () => void;
  onNow: (id: number) => void;
  onSave: (source: Source) => Promise<void>;
}) {
  const source = program?.source;
  const [address, setAddress] = useState(source ?? "");
  const [key, setKey] = useState("");
  return (
    <FormDialog
      title={program ? `Updates of ${program.title}` : "From an address"}
      about="A new version there reaches everyone within the hour."
      submit={busy ? "Looking…" : program ? "Save" : "Next"}
      disabled={busy}
      instead={source ? "Update now" : null}
      onInstead={() => program && !busy && onNow(program.id)}
      onSubmit={() => onSave({ address, key })}
      onClose={onClose}
    >
      <Labeled label="Address of the zip">
        <Input
          autoFocus
          type="url"
          required={!source}
          placeholder="https://example.com/latest/program.zip"
          value={address}
          onChange={(event) => setAddress(event.target.value)}
        />
      </Labeled>
      <Labeled label="Key to download it, if it needs one">
        <Input
          type="password"
          autoComplete="off"
          placeholder={address.trim() === source ? "Unchanged" : ""}
          value={key}
          onChange={(event) => setKey(event.target.value)}
        />
      </Labeled>
    </FormDialog>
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
  groups: Pick<Group, "id" | "name">[];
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
  const set = (part: Partial<typeof value>) => setValue({ ...value, ...part });
  /** Only its program.yaml can say where people sign in. */
  const ways = WAYS.filter(
    ([access]) => !signsIn(access) || (found.entry.authorize && found.entry.token),
  );
  const steps = found.steps ?? [];
  const environments = found.environments ?? [];
  return (
    <FormDialog
      title="New program"
      about={
        <>
          The assistant runs it as <code>{value.command}</code>
          {environments.map((one) => (
            <span key={one.command}>
              , or <code>{one.command}</code> for {one.title}
            </span>
          ))}
          .
        </>
      }
      submit="Add"
      working="Adding…"
      onSubmit={() => {
        const hosts = value.hosts.split(/\s+/).filter(Boolean);
        return api("admin/tools", "POST", packed(from, { ...value, hosts })).then(onClose);
      }}
      onClose={onClose}
    >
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
          <Question
            label="How do people connect?"
            value={value.access}
            options={ways}
            onChange={(access) => set({ access })}
          />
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
          <Steps steps={steps} />
          <SignInApp
            how={
              steps.length > 0
                ? ""
                : "Create an app where people sign in, with this redirect address."
            }
            entry={value.entry}
            onChange={(entry) => set({ entry })}
          />
        </>
      ) : null}
      {groups.length > 0 ? (
        <TeamQuestion
          label="Who gets it?"
          teams={groups}
          value={value.groupId}
          onChange={(groupId) => set({ groupId })}
        />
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
    </FormDialog>
  );
}
