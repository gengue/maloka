import { DownloadIcon, PlusIcon, XIcon } from "lucide-react";
import { type ReactNode, useDeferredValue, useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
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
import { api, type People, type Person } from "../shared/api";
import { Initial } from "../shared/avatar";
import { Computers } from "../account/computers";
import { day, money } from "../shared/format";
import { me } from "../shared/me";
import {
  Amount,
  Check,
  Choice,
  count,
  done,
  failed,
  Hint,
  Labeled,
  List,
  monthly,
  Note,
  Search,
  Section,
  useSome,
} from "../shared/parts";
import { type Act, teamsWith, usePeople } from "./people";
import { PersonServer } from "./person-server";
import { ScreenSwitch } from "./screen-switch";

const SHOW = [
  ["", "Everyone with access"],
  ["admins", "Owners and admins"],
  ["content", "Content editors"],
  ["leads", "Team leads"],
  ["new", "Not signed in yet"],
  ["on", "Assistant running"],
  ["limit", "Close to their limit"],
  ["gone", "No access"],
] as const;
const SORT = [
  ["name", "By name"],
  ["spend", "Most spent first"],
  ["used", "Last used first"],
] as const;

const ROLES = {
  member: ["Member", "Uses the assistant, and what is shared with them."],
  content: ["Content editor", "Also looks after instructions, company files, bots and skills."],
  admin: ["Admin", "Also looks after people, teams, connections, models and spending."],
  owner: ["Owner", "Also decides who is an admin, and deletes data."],
} as const;
type RoleName = keyof typeof ROLES;
const roleOf = (person: Person) => ROLES[person.role as RoleName];
const administers = (person: Person) => person.role === "admin" || person.role === "owner";
/** Admins do not decide about each other. */
const mayDecide = (person: Person) => me.owner || !administers(person);

const nameOf = (person: Person) => person.name || person.email;
const signedIn = (person: Person) => person.name !== "" || used(person);
/** 1970 is never. */
const used = (person: Person) => !person.lastAt.startsWith("1970");
const limitOf = (person: Person, data: People) =>
  monthly(data, "user", person.id) ?? monthly(data, "person", 0);

const SHOWS: Record<string, (person: Person, data: People) => boolean> = {
  "": (person) => !person.disabled,
  admins: (person) => administers(person) && !person.disabled,
  content: (person) => person.role === "content" && !person.disabled,
  leads: (person) => person.editorOf.length > 0 && !person.disabled,
  new: (person) => !signedIn(person) && !person.disabled,
  on: (person, data) => data.running.includes(person.id),
  limit: (person, data) => {
    const limit = limitOf(person, data);
    return limit !== null && person.monthUsd >= limit * 0.8;
  },
  gone: (person) => person.disabled,
};

export function PeopleTab() {
  const [data, act] = usePeople();
  const [text, setText] = useState("");
  const [show, setShow] = useState("");
  const [team, setTeam] = useState("");
  const [sort, setSort] = useState<string>("name");
  const [marked, setMarked] = useState<ReadonlySet<number>>(new Set());
  const [adding, setAdding] = useState(false);
  const words = useDeferredValue(text.trim().toLowerCase());
  const persons = (data?.people ?? []).filter((one) => !one.space);
  const found = persons
    .filter(
      (one) =>
        // Someone who lost access is still found by name.
        ((words !== "" && show === "") || SHOWS[show]!(one, data!)) &&
        (team === "" ||
          (team === "0" ? one.groups.length === 0 : one.groups.includes(Number(team)))) &&
        `${one.name} ${one.email}`.toLowerCase().includes(words),
    )
    .sort((a, b) =>
      sort === "spend"
        ? b.monthUsd - a.monthUsd
        : sort === "used"
          ? Date.parse(b.lastAt) - Date.parse(a.lastAt)
          : nameOf(a).localeCompare(nameOf(b)),
    );
  const [some, more] = useSome(found, `${words} ${show} ${team} ${sort}`);
  if (!data) return null;
  const chosen = found.filter((one) => marked.has(one.id));
  const spaces = data.people.filter((one) => one.space);
  return (
    <>
      <div className="flex flex-col gap-2">
        <div className="flex gap-2">
          <Search label="Search by name or email" value={text} onChange={setText} />
          <Button onClick={() => setAdding(true)}>
            <PlusIcon />
            Add people
          </Button>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
          <Choice label="Show" value={show} options={SHOW} onChange={setShow} />
          <Choice
            label="Team"
            value={team}
            options={[
              ["", "All teams"],
              ["0", "In no team"],
              ...data.groups.map((group) => [String(group.id), group.name] as const),
            ]}
            onChange={setTeam}
          />
          <Choice label="Order" value={sort} options={SORT} onChange={setSort} />
        </div>
      </div>
      {found.length === 0 ? (
        <Note>Nobody found.</Note>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="flex min-h-8 flex-wrap items-center gap-3 pl-4 text-muted-foreground text-sm">
            <Checkbox
              aria-label="Select all"
              checked={chosen.length === found.length}
              indeterminate={chosen.length > 0 && chosen.length < found.length}
              onCheckedChange={(on) => setMarked(new Set(on ? found.map((one) => one.id) : []))}
            />
            {chosen.length > 0 ? (
              <Together
                key={chosen.length}
                people={chosen}
                data={data}
                act={act}
                onClear={() => setMarked(new Set())}
              />
            ) : (
              <>
                <span className="flex-1">{count(found.length)}</span>
                <Button size="sm" variant="ghost" onClick={() => download(found, data)}>
                  <DownloadIcon />
                  Export
                </Button>
              </>
            )}
          </div>
          <List>
            {some.map((person) => (
              <PersonRow
                key={person.id}
                person={person}
                data={data}
                act={act}
                mark={
                  <Checkbox
                    aria-label={`Select ${nameOf(person)}`}
                    checked={marked.has(person.id)}
                    onCheckedChange={(on) => {
                      const next = new Set(marked);
                      if (on) next.add(person.id);
                      else next.delete(person.id);
                      setMarked(next);
                    }}
                  />
                }
              />
            ))}
          </List>
          {more}
        </div>
      )}
      {spaces.length > 0 && !words && !show && !team ? (
        <Section
          title="Team spaces"
          about="Each has its own assistant, chats and files, shared by its members."
        >
          <List>
            {spaces.map((space) => (
              <PersonRow key={space.id} person={space} data={data} act={act} />
            ))}
          </List>
        </Section>
      ) : null}
      {adding ? <AddPeople data={data} act={act} onClose={() => setAdding(false)} /> : null}
    </>
  );
}

/** Changes everyone selected at once. */
function Together({
  people,
  data,
  act,
  onClear,
}: {
  people: Person[];
  data: People;
  act: Act;
  onClear: () => void;
}) {
  const [limiting, setLimiting] = useState(false);
  const change = (body: object) =>
    void act("people", "PATCH", { ids: people.map((one) => one.id), ...body });
  const inside = data.groups.filter((group) => people.some((one) => one.groups.includes(group.id)));
  const outside = data.groups.filter((group) =>
    people.some((one) => !one.groups.includes(group.id)),
  );
  return (
    <>
      <span className="flex-1 text-foreground">{people.length} selected</span>
      {limiting ? (
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const usd = String(new FormData(event.currentTarget).get("usd")).trim();
            change({ limit: { usd: usd === "" ? null : Number(usd) } });
            setLimiting(false);
          }}
        >
          $
          <Input
            autoFocus
            name="usd"
            type="number"
            min={0}
            step="0.01"
            className="w-28"
            aria-label="Monthly limit for each"
            placeholder="No limit"
          />
          <Button size="sm" type="submit">
            Set
          </Button>
        </form>
      ) : (
        <>
          {outside.length > 0 ? (
            <PickTeam label="Add to team" teams={outside} onPick={(join) => change({ join })} />
          ) : null}
          {inside.length > 0 ? (
            <PickTeam
              label="Remove from team"
              teams={inside}
              onPick={(leave) => change({ leave })}
            />
          ) : null}
          <Button size="sm" variant="outline" onClick={() => setLimiting(true)}>
            Monthly limit
          </Button>
          <div className="w-44">
            <Choice
              label="Size"
              value={
                people.every((one) => one.size === people[0]?.size)
                  ? (people[0]?.size ?? "")
                  : "mixed"
              }
              options={[
                ["", "Automatic"],
                ["normal", "Normal"],
                ["power", "Power"],
              ]}
              onChange={(size) => change({ size })}
            />
          </div>
        </>
      )}
      <Button size="sm" variant="ghost" onClick={onClear}>
        Clear
      </Button>
    </>
  );
}

const PickTeam = ({
  label,
  teams,
  onPick,
}: {
  label: string;
  teams: { id: number; name: string }[];
  onPick: (id: number) => void;
}) => (
  <div className="w-44">
    <Choice
      label={label}
      value=""
      options={teams.map((team) => [String(team.id), team.name] as const)}
      onChange={(id) => onPick(Number(id))}
    />
  </div>
);

/** Puts people in their team, with their limits, before they sign in for the first time. */
function AddPeople({ data, act, onClose }: { data: People; act: Act; onClose: () => void }) {
  const [text, setText] = useState("");
  const [team, setTeam] = useState("");
  const [busy, setBusy] = useState(false);
  // Also as mail programs copy them: Ana Example <ana@example.test>
  const emails = [...new Set(text.toLowerCase().match(/[^\s,;<>"']+@[^\s,;<>"']+/g) ?? [])];
  return (
    <Dialog open onOpenChange={(open) => open || onClose()}>
      <DialogPopup>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            setBusy(true);
            api("admin/people", "POST", { emails, groupId: team ? Number(team) : null })
              .then(() => {
                done(`${count(emails.length)} added`);
                onClose();
                return act("people", "GET");
              }, failed)
              .finally(() => setBusy(false));
          }}
        >
          <DialogHeader>
            <DialogTitle>Add people</DialogTitle>
            <DialogDescription>
              They sign in with their company account. No invitation is sent.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <Labeled label="Email addresses">
              <Textarea
                autoFocus
                required
                rows={6}
                placeholder="Paste as many as you want"
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            </Labeled>
            {data.groups.length > 0 ? (
              <Labeled label="Team">
                <Choice
                  label="Team"
                  value={team}
                  options={[
                    ["", "None"],
                    ...data.groups.map((group) => [String(group.id), group.name] as const),
                  ]}
                  onChange={setTeam}
                />
              </Labeled>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || emails.length === 0}>
              {emails.length > 0 ? `Add ${count(emails.length)}` : "Add"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function PersonRow({
  person,
  data,
  act,
  mark,
}: {
  person: Person;
  data: People;
  act: Act;
  mark?: ReactNode;
}) {
  const on = data.running.includes(person.id);
  const [open, setOpen] = useState(false);
  const teams = data.groups.filter((group) => person.groups.includes(group.id));
  return (
    <li className={`flex gap-3 px-4 text-sm ${person.disabled ? "opacity-60" : ""}`}>
      {mark ? <span className="flex h-15 items-center">{mark}</span> : null}
      <details className="min-w-0 flex-1" onToggle={(event) => setOpen(event.currentTarget.open)}>
        <summary className="flex min-h-15 cursor-pointer items-center gap-3">
          <span className="relative">
            <Initial name={nameOf(person)} className="size-9 text-sm" />
            {on ? (
              <Hint text="Their assistant is running">
                <span
                  role="img"
                  aria-label="Running"
                  className="absolute right-0 bottom-0 size-2.5 rounded-full bg-success ring-2 ring-card"
                />
              </Hint>
            ) : null}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{nameOf(person)}</span>
            <span className="block truncate text-muted-foreground text-xs">
              {person.space
                ? "Team space"
                : [person.name ? person.email : "", ...teams.map((group) => group.name)]
                    .filter(Boolean)
                    .join(" · ")}
            </span>
          </span>
          {person.role !== "member" ? <Badge variant="secondary">{roleOf(person)[0]}</Badge> : null}
          {person.power ? <Badge variant="secondary">Power</Badge> : null}
          {person.disabled ? (
            <Badge variant="outline">{person.space ? "Not fully deleted" : "No access"}</Badge>
          ) : !person.space && !signedIn(person) ? (
            <Badge variant="outline">Not signed in yet</Badge>
          ) : null}
          <span className="w-24 shrink-0 text-right">
            <span className="block tabular-nums">{money(person.monthUsd)}</span>
            <span className="block text-muted-foreground text-xs">
              {used(person) ? `Used ${day(person.lastAt)}` : "Never used"}
            </span>
          </span>
        </summary>
        {open ? <PersonForm person={person} data={data} act={act} on={on} /> : null}
      </details>
    </li>
  );
}

function PersonForm({
  person,
  data,
  act,
  on,
}: {
  person: Person;
  data: People;
  act: Act;
  on: boolean;
}) {
  const label = person.space ? person.name : person.email;
  const change = (body: object) => void act(`people/${person.id}`, "PATCH", body);
  const join = (id: number, member: boolean, editor: boolean) =>
    change({ groups: teamsWith(person, id, member, editor) });
  const others = data.groups.filter((group) => !person.groups.includes(group.id));
  const power = data.groups.some((group) => group.power && person.groups.includes(group.id));
  return (
    <div className="flex flex-col gap-3 pb-4">
      {person.space ? null : (
        <div className="flex items-center justify-between gap-3">
          <span>
            <span className="block">Role</span>
            <span className="block text-muted-foreground text-xs">{roleOf(person)[1]}</span>
          </span>
          {mayDecide(person) ? (
            <div className="w-44 shrink-0">
              <Choice
                label="Role"
                value={person.role}
                options={(Object.keys(ROLES) as RoleName[])
                  .filter((role) => me.owner || role === "member" || role === "content")
                  .map((role) => [role, ROLES[role][0]] as const)}
                onChange={(role) => change({ role })}
              />
            </div>
          ) : (
            <span className="text-muted-foreground">{roleOf(person)[0]}</span>
          )}
        </div>
      )}
      {data.groups
        .filter((group) => person.groups.includes(group.id))
        .map((group) => (
          <div key={group.id} className="flex items-center gap-3">
            <span className="min-w-0 flex-1 truncate">{group.name}</span>
            <Check
              label="Team lead"
              on={person.editorOf.includes(group.id)}
              onChange={(yes) => join(group.id, true, yes)}
            />
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`Remove from ${group.name}`}
              onClick={() => join(group.id, false, false)}
            >
              <XIcon />
            </Button>
          </div>
        ))}
      {others.length > 0 ? (
        <PickTeam label="Add to team" teams={others} onPick={(id) => join(id, true, false)} />
      ) : null}
      <Amount
        label="Monthly limit"
        value={monthly(data, "user", person.id)}
        onChange={(usd) =>
          void act("limits", "PUT", { kind: "user", refId: person.id, period: "month", usd })
        }
      />
      <div className="flex items-center justify-between gap-3">
        Size
        <div className="w-64 max-w-full">
          <Choice
            label="Size"
            value={person.size}
            options={[
              ["", `Automatic (${power ? "Power" : "Normal"})`],
              ["normal", "Normal"],
              ["power", "Power"],
            ]}
            onChange={(size) => change({ size })}
          />
        </div>
      </div>
      <PersonServer person={person} act={act} />
      {data.images.length > 1 ? (
        <div className="flex items-center justify-between gap-3">
          Assistant version
          <div className="w-64">
            <Choice
              label="Assistant version"
              value={person.image ?? ""}
              options={[
                ["", "Default"],
                ...data.images.map((image) => [image, image.split(":").at(-1)!] as const),
              ]}
              onChange={(image) => change({ image })}
            />
          </div>
        </div>
      ) : null}
      {data.screens || person.screen ? <ScreenSwitch person={person} act={act} /> : null}
      {person.space ? null : <Computers of={person.id} />}
      <div className="flex justify-end gap-2">
        {on ? (
          <Button
            size="sm"
            variant="outline"
            onClick={() => void act(`people/${person.id}/stop`, "POST")}
          >
            Stop assistant
          </Button>
        ) : null}
        {person.disabled && me.owner ? (
          <Button
            size="sm"
            variant="destructive-outline"
            onClick={() =>
              prompt(
                `This deletes the chats, files and automations of ${label} for good. Type ${person.space ? "its name" : "their email"} to confirm.`,
              ) === label && void act(`people/${person.id}/data`, "DELETE")
            }
          >
            {person.space ? "Finish deleting" : "Delete their data"}
          </Button>
        ) : null}
        <Button
          hidden={person.space || !mayDecide(person)}
          size="sm"
          variant={person.disabled ? "outline" : "destructive-outline"}
          onClick={() =>
            (person.disabled || confirm(`Remove access for ${person.email}?`)) &&
            change({ disabled: !person.disabled })
          }
        >
          {person.disabled ? "Restore access" : "Remove access"}
        </Button>
      </div>
    </div>
  );
}

/** The people in the list, for a spreadsheet. */
function download(people: Person[], data: People) {
  const rows = [
    [
      "Name",
      "Email",
      "Role",
      "Teams",
      "Spent this month (USD)",
      "Monthly limit (USD)",
      "Last used",
    ],
    ...people.map((one) => [
      one.name,
      one.email,
      one.space ? "" : roleOf(one)[0],
      data.groups
        .filter((group) => one.groups.includes(group.id))
        .map((group) => group.name)
        .join(", "),
      one.monthUsd.toFixed(2),
      limitOf(one, data)?.toFixed(2) ?? "",
      used(one) ? one.lastAt.slice(0, 10) : "",
    ]),
  ];
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([`\uFEFF${rows.map((row) => row.map(cell).join(",")).join("\r\n")}`], {
      type: "text/csv",
    }),
  );
  link.download = "people.csv";
  link.click();
  URL.revokeObjectURL(link.href);
}

// A spreadsheet would run a name that starts like a formula.
const cell = (text: string) =>
  `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
