import { Link, useLocation } from "@tanstack/react-router";
import {
  ArrowLeftIcon,
  FileTextIcon,
  FolderIcon,
  ShieldIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { type FormEvent, type ReactNode, useState } from "react";

import { Button } from "../../components/ui/button";
import { DraftInput } from "../../components/ui/draft-input";
import { Input } from "../../components/ui/input";
import { ActivityTab } from "./ActivityTab";
import { api, type Catalog, type CompanyFile, type People, type Usage } from "../shared/api";
import { myAdmin } from "./admin";
import { AppsTab } from "./AppsTab";
import { hueOf } from "../shared/Avatar";
import { ChatAppsTab } from "./ChatAppsTab";
import { CompanyMessages } from "./CompanyMessages";
import { ConnectorsTab } from "./ConnectorsTab";
import { InstructionsTab } from "./ContextTab";
import { Days } from "../shared/Days";
import { FeedbackList } from "../account/Feedback";
import { me } from "../shared/me";
import { MemoryTab } from "./MemoryTab";
import { ModelsTab } from "./ModelsTab";
import { type Act, PeopleTab, teamsWith, usePeople } from "./PeopleTab";
import { Reviews } from "./Reviews";
import { ProgramsTab } from "./ProgramsTab";
import { ServerTab } from "./ServerTab";
import {
  Amount,
  Check,
  Empty,
  failed,
  List,
  monthly,
  Note,
  Page,
  PickFiles,
  PickPeople,
  Row,
  Search,
  Section,
  Tile,
  useApi,
  useSome,
} from "../shared/parts";
import { money } from "../shared/format";

const SHOW: Record<string, () => ReactNode> = {
  people: PeopleTab,
  teams: TeamsTab,
  reviews: ReviewsTab,
  instructions: InstructionsTab,
  memory: MemoryTab,
  files: CompanyFilesTab,
  welcome: CompanyMessages,
  integrations: ConnectorsTab,
  programs: ProgramsTab,
  "chat-apps": ChatAppsTab,
  models: ModelsTab,
  apps: AppsTab,
  usage: SpendingTab,
  server: ServerTab,
  activity: ActivityTab,
};

export function AdminPage() {
  const id = useLocation({ select: (location) => location.hash });
  const part = myAdmin()
    .flatMap(({ parts }) => parts)
    .find((one) => one.id === id);
  const Show = SHOW[id];
  if (!part || !Show) {
    return (
      <Page title="Admin" icon={ShieldIcon} about={`How ${me.product} works for your company.`}>
        <Overview />
      </Page>
    );
  }
  return (
    <Page
      key={id}
      title={part.name}
      icon={part.icon}
      hue={part.hue}
      about={part.about}
      actions={
        <Button
          size="sm"
          variant="ghost"
          className="md:hidden"
          render={<Link to="/admin" hash="" />}
        >
          <ArrowLeftIcon />
          All of Admin
        </Button>
      }
    >
      <Show />
    </Page>
  );
}

function Numbers() {
  const [data] = usePeople();
  const persons = data?.people.filter((one) => !one.space && !one.disabled) ?? [];
  const numbers: [string, string, string][] = [
    [String(persons.length), persons.length === 1 ? "person" : "people", "people"],
    [
      String(data?.running.length ?? 0),
      data?.running.length === 1 ? "assistant running" : "assistants running",
      "people",
    ],
    [
      money((data?.people ?? []).reduce((sum, one) => sum + one.monthUsd, 0)),
      "spent this month",
      "usage",
    ],
    [String(me.waiting), "to review", "reviews"],
  ];
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {numbers.map(([number, name, to]) => (
        <li key={name}>
          <Link
            to="/admin"
            hash={to}
            className="company-card company-lift flex flex-col rounded-2xl border bg-card px-4 py-3.5 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span className="font-semibold text-2xl tabular-nums tracking-tight">
              {data ? number : "…"}
            </span>
            <span className="text-muted-foreground text-sm">{name}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Overview() {
  return (
    <>
      {me.admin ? <Numbers /> : null}
      {myAdmin().map(({ name, parts }) => (
        <Section key={name} title={name}>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {parts.map((part) => (
              <li key={part.id}>
                <Link
                  to="/admin"
                  hash={part.id}
                  aria-label={part.name}
                  className="company-card company-lift flex h-full items-start gap-3.5 rounded-2xl border bg-card p-4 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Tile icon={part.icon} name={part.name} hue={part.hue} className="size-10" />
                  <span className="min-w-0">
                    <span className="block font-semibold text-sm">{part.name}</span>
                    <span className="block text-muted-foreground text-sm">{part.about}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ))}
    </>
  );
}

function ReviewsTab() {
  const [catalog, reload] = useApi<Catalog>("catalog");
  const waiting = catalog?.proposals.filter((one) => one.canPublish && one.state === "proposed");
  if (!waiting) return null;
  return (
    <>
      {waiting.length === 0 ? (
        <Note>Nothing to review. What people want to share with the company appears here.</Note>
      ) : (
        <Reviews proposals={waiting} onChanged={() => void reload()} />
      )}
      {me.admin ? <FeedbackList /> : null}
    </>
  );
}

/** Longer lists than this can be searched. */
const FEW = 8;

/** Groups of people to share with and to give models to. */
function TeamsTab() {
  const [data, act] = usePeople();
  const [text, setText] = useState("");
  const words = text.trim().toLowerCase();
  const [some, more] = useSome(
    (data?.groups ?? []).filter((one) => one.name.toLowerCase().includes(words)),
    words,
  );
  if (!data) return null;
  return (
    <>
      {data.groups.length > FEW ? (
        <Search label="Search teams" value={text} onChange={setText} />
      ) : null}
      {data.groups.length > 0 && some.length === 0 ? <Note>Nothing found.</Note> : null}
      {some.length > 0 ? (
        <List>
          {some.map((group) => (
            <li key={group.id} className="px-4 text-sm">
              <details>
                <summary className="flex min-h-15 cursor-pointer items-center gap-3">
                  <Tile icon={UsersIcon} name={group.name} hue={hueOf(group.name)} />
                  <span className="flex-1 font-medium">{group.name}</span>
                  <span className="text-muted-foreground">
                    {people(data.people.filter((one) => one.groups.includes(group.id)).length)}
                  </span>
                  <span className="truncate text-muted-foreground">
                    {group.models.length > 0
                      ? group.models.map(shortModel).join(", ")
                      : "All models"}
                  </span>
                </summary>
                <div className="flex flex-col gap-3 pb-4">
                  <p className="font-medium">Team name</p>
                  <DraftInput
                    required
                    aria-label="Team name"
                    maxLength={80}
                    value={group.name}
                    onCommit={(name) =>
                      name.trim() && void act(`groups/${group.id}`, "PATCH", { name })
                    }
                  />
                  <p className="font-medium">People</p>
                  <Members group={group.id} data={data} act={act} />
                  <p className="font-medium">Models they can use</p>
                  {data.models.map((model) => (
                    <Check
                      key={model}
                      label={shortModel(model)}
                      on={group.models.length === 0 || group.models.includes(model)}
                      disabled={
                        (group.models.length === 0 ? data.models : group.models).length === 1 &&
                        (group.models.length === 0 || group.models.includes(model))
                      }
                      onChange={(on) => {
                        const now = group.models.length === 0 ? data.models : group.models;
                        const next = on ? [...now, model] : now.filter((one) => one !== model);
                        // An empty list allows all of them, also those added later.
                        const all = data.models.every((one) => next.includes(one));
                        void act(`groups/${group.id}`, "PATCH", { models: all ? [] : next });
                      }}
                    />
                  ))}
                  <Button
                    className="self-end"
                    size="sm"
                    variant="ghost-destructive"
                    onClick={() =>
                      confirm(
                        `Delete the team ${group.name}? What is shared with it stays with its owners.`,
                      ) && void act(`groups/${group.id}`, "DELETE")
                    }
                  >
                    Delete team
                  </Button>
                </div>
              </details>
            </li>
          ))}
        </List>
      ) : null}
      {more}
      {data.groups.length === 0 ? (
        <Empty icon={UsersIcon} title="No teams yet">
          Give it a name, such as Sales, and add people. Then share a bot with the whole team at
          once.
        </Empty>
      ) : null}
      <form
        className="flex gap-2"
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          const form = event.currentTarget;
          void act("groups", "POST", { name: new FormData(form).get("name") }).then(() =>
            form.reset(),
          );
        }}
      >
        <Input
          required
          name="name"
          className="flex-1"
          maxLength={80}
          aria-label="Name"
          placeholder="Name of a new team"
        />
        <Button type="submit" variant="outline">
          Add team
        </Button>
      </form>
    </>
  );
}

const people = (many: number) => (many === 1 ? "1 person" : `${many || "No"} people`);

/** Who is in a team. What is shared with it follows them in and out. */
function Members({ group, data, act }: { group: number; data: People; act: Act }) {
  const inside = data.people.filter((one) => !one.space && one.groups.includes(group));
  const move = (email: string, member: boolean) => {
    const person = data.people.find((one) => one.email === email);
    if (person)
      void act(`people/${person.id}`, "PATCH", { groups: teamsWith(person, group, member, false) });
  };
  return (
    <>
      <ul className="flex flex-wrap gap-1.5">
        {inside.map((one) => (
          <li key={one.id}>
            <Button
              size="xs"
              variant="secondary"
              title="Remove"
              onClick={() => move(one.email, false)}
            >
              {one.name || one.email}
              {one.editorOf.includes(group) ? " · Team lead" : null}
              <XIcon />
            </Button>
          </li>
        ))}
      </ul>
      <PickPeople
        value={[]}
        without={inside.map((one) => one.email)}
        onChange={([email]) => email && move(email, true)}
      />
    </>
  );
}

function CompanyFilesTab() {
  const [files, reloadFiles] = useApi<CompanyFile[]>("files");
  const [text, setText] = useState("");
  const words = text.trim().toLowerCase();
  const [some, more] = useSome(
    (files ?? []).filter((file) => file.path.toLowerCase().includes(words)),
    words,
  );
  if (!files) return null;
  const upload = async (list: File[]) => {
    try {
      for (const file of list) {
        const name = file.webkitRelativePath.split("/").slice(1).join("/") || file.name;
        if (name.split("/").some((part) => part.startsWith("."))) continue;
        await api(`files/${address(name)}`, "PUT", new Blob([file]));
      }
    } catch (error) {
      failed(error);
    }
    await reloadFiles();
  };
  const add = (
    <>
      <PickFiles label="Add files" onPick={(list) => void upload(list)} />
      <PickFiles folder label="Add a folder" onPick={(list) => void upload(list)} />
    </>
  );
  return (
    <>
      {files.length === 0 ? (
        <Empty icon={FolderIcon} title="Nothing here yet" actions={add}>
          Add what people keep asking for, such as a price list or the holiday policy.
        </Empty>
      ) : null}
      {files.length > FEW ? <Search label="Search files" value={text} onChange={setText} /> : null}
      {files.length > 0 && some.length === 0 ? <Note>Nothing found.</Note> : null}
      {some.length > 0 ? (
        <List>
          {some.map((file) => (
            <Row key={file.path}>
              <Tile icon={FileTextIcon} name={file.path} hue={200} />
              <a
                className="min-w-0 flex-1 truncate hover:underline"
                href={`/company/files/${address(file.path)}`}
              >
                {file.path}
              </a>
              <span className="text-muted-foreground text-xs tabular-nums">
                {new Intl.NumberFormat(navigator.language, {
                  style: "unit",
                  unit: "kilobyte",
                  maximumFractionDigits: 0,
                }).format(Math.ceil(file.size / 1000))}
              </span>
              <Button
                size="sm"
                variant="ghost-destructive"
                aria-label={`Remove: ${file.path}`}
                onClick={() =>
                  void api(`files/${address(file.path)}`, "DELETE").then(reloadFiles, failed)
                }
              >
                Remove
              </Button>
            </Row>
          ))}
        </List>
      ) : null}
      {more}
      {files.length > 0 ? <div className="flex gap-2">{add}</div> : null}
    </>
  );
}

function SpendingTab() {
  const [data, act] = usePeople();
  const [usage] = useApi<Usage>("admin/usage?days=30");
  if (!data || !usage) return null;
  const places = [
    { kind: "person", refId: 0, name: "Each person" },
    ...data.groups.map((group) => ({ kind: "group", refId: group.id, name: group.name })),
    { kind: "company", refId: 0, name: "Whole company" },
  ];
  return (
    <>
      <Days days={usage.days} />
      <div className="grid gap-6 sm:grid-cols-2">
        <Totals
          name="People and team spaces"
          rows={usage.people.map((p) => [p.name || p.email, p.usd])}
        />
        <Totals name="Teams" rows={usage.groups.map((group) => [group.name, group.usd])} />
        <Totals name="Models" rows={usage.models.map((m) => [shortModel(m.model), m.usd])} />
      </div>
      <Section
        title="Monthly limits"
        about="At the limit the assistant stops until the next month. Empty means no limit."
      >
        <List>
          {places.map((place) => (
            <li key={`${place.kind}${place.refId}`} className="px-4 py-2 text-sm">
              <Amount
                label={place.name}
                value={monthly(data, place.kind, place.refId)}
                onChange={(usd) =>
                  void act("limits", "PUT", {
                    kind: place.kind,
                    refId: place.refId,
                    period: "month",
                    usd,
                  })
                }
              />
            </li>
          ))}
        </List>
      </Section>
    </>
  );
}

function Totals({ name, rows }: { name: string; rows: [string, number][] }) {
  const top = Math.max(...rows.map(([, usd]) => usd), 0.0001);
  const [some, more] = useSome(rows, "", 10);
  return rows.length === 0 ? null : (
    <Section title={name}>
      <ul className="company-card flex flex-col gap-3 rounded-2xl border bg-card p-4 text-sm">
        {some.map(([label, usd]) => (
          <li key={label}>
            <span className="flex justify-between gap-3">
              <span className="truncate">{label}</span>
              <span className="tabular-nums">{money(usd)}</span>
            </span>
            <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-muted">
              <span
                className="block h-full rounded-full"
                style={{
                  width: `${Math.max(2, (usd / top) * 100)}%`,
                  background: `oklch(0.72 0.14 ${hueOf(label)})`,
                }}
              />
            </span>
          </li>
        ))}
      </ul>
      {more}
    </Section>
  );
}

const address = (path: string) => path.split("/").map(encodeURIComponent).join("/");
const shortModel = (model: string) => model.split("/").at(-1) ?? model;
