import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  type EnvironmentId,
  type ProjectId,
  ScheduledTaskId,
} from "@t3tools/contracts/baseSchemas";
import {
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
} from "@t3tools/contracts/scheduledTask";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { AlarmClockIcon, EllipsisIcon, PlusIcon, UsersIcon, XIcon } from "lucide-react";
import { type ComponentProps, useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Switch } from "../../components/ui/switch";
import { Textarea } from "../../components/ui/textarea";
import { useProjects } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { runCommand } from "../chat/computers";
import {
  api,
  type Catalog,
  type Copied,
  type FixedTime,
  type Item,
  isWhole,
  type Schedule,
  type Whole,
} from "../shared/api";
import { hueOf } from "../shared/avatar";
import { isOurs as isOurProject } from "../chat/my-projects";
import { useOwnModel } from "../chat/own-model";
import { BLANK, ItemEditor } from "../catalog/item-editor";
import { ItemPeople } from "../catalog/item-people";
import { ItemView } from "../catalog/item-view";
import { Hooks } from "./hooks";
import {
  type Automation,
  automationsOf,
  chatOf,
  freeId,
  idOf,
  isOneChat,
  MOST_TIMES,
  partsOf,
} from "./schedule";
import { type Mail, type MailFilter, MailFields, MailRow, saveMail, useMail } from "./mail";
import { NotifyMe } from "../account/notify-me";
import { Look } from "../shared/look";
import { me } from "../shared/me";
import { Needs, needsOf, add } from "../catalog/needs";
import { Reviews } from "../admin/reviews";
import {
  differs,
  Choice,
  Empty,
  failed,
  FormDialog,
  Hint,
  Labeled,
  List,
  Page,
  Row,
  Section,
  Tile,
  useApi,
} from "../shared/parts";
import { describe, weekday } from "../shared/format";

/** How far saving got. It changes as it goes, so that trying again after a failure goes on from there. */
type Progress = {
  /** What T3 Code has of it. */
  there: ScheduledTask[];
  /** The ids it gave to new tasks, by their place, as T3 Code may have one although its answer never came. */
  ids: ScheduledTask["id"][];
};

/** What starts it: a time, or an email that arrives. The id is of one that is there already. */
type Start = Schedule | ({ type: "mail"; id?: number } & MailFilter);

type Draft = {
  /** What it changes. */
  old?: Automation;
  title: string;
  prompt: string;
  needs: string[];
  when: Start;
  /** What it is a copy of. */
  from?: Whole;
  /** Where it works, if it is not among one's own chats. */
  project?: ProjectId | null;
  /** All its runs go to one chat, where the assistant sees what it said before. Yes, if it does not say. */
  oneChat?: boolean;
};

/** What is open over the page. */
type Opened =
  | { kind: "edit"; draft: Draft }
  | { kind: "share"; draft: ComponentProps<typeof ItemEditor>["draft"] }
  /** Who gets the automation with this id. A new one is asked about once it is there. */
  | { kind: "people"; task: string; isNew: boolean }
  | { kind: "view"; id: number };

const MORNING: Schedule = { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2, 3, 4, 5] };

const NEW: Draft = { title: "", prompt: "", needs: [], when: MORNING };

/** Work that repeats. T3 Code runs it; this page only makes it easy to set up and share. */
export function AutomationsPage() {
  const environmentId = usePrimaryEnvironmentId();
  return environmentId === null ? (
    <Page title="Automations" />
  ) : (
    <Automations environmentId={environmentId} />
  );
}

function Automations({ environmentId }: { environmentId: EnvironmentId }) {
  const [catalog, reloadCatalog] = useApi<Catalog>("catalog");
  const [copied, reloadCopied] = useApi<Copied[]>("automations");
  const [mail, reloadMail] = useMail();
  const newMail = me.ai ? mail : undefined;
  const reload = () => Promise.all([reloadCatalog(), reloadCopied()]);
  const hash = useLocation({ select: (location) => location.hash });
  const navigate = useNavigate();
  const query = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  );
  const here = useProjects().filter((one) => one.environmentId === environmentId);
  const project = here.find((one) => one.id === "work");
  const ours = here.filter((one) => isOurProject(one, environmentId));
  const projects = ours.filter(({ archivedAt }) => !archivedAt);
  const away = new Set(ours.flatMap(({ id, archivedAt }) => (archivedAt ? [id] : [])));
  const model = useOwnModel(environmentId);
  const [chosen, setChosen] = useState<Opened>();

  const known = query.data?.tasks ?? [];
  const zone = query.data?.timeZone;
  // Those of a project that was put away wait with it.
  const tasks = automationsOf(
    known.filter(({ projectId }) => !away.has(projectId)),
    zone,
  );
  const many = tasks.length + (mail?.automations.length ?? 0);
  const items = catalog?.items ?? [];
  const whole = items.filter(isWhole);
  const itemOf = (id: number | undefined) => whole.find((item) => item.id === id);
  // It is kept by the first task. If that one is gone, the next that began with it has it.
  const copyOf = (one: Automation) =>
    copied?.find(
      (copy) =>
        one.id ===
        (
          tasks.find((all) => all.tasks.some((task) => task.id === copy.task)) ??
          tasks.find((all) => idOf(all.id) === idOf(copy.task))
        )?.id,
    );
  const running = new Set(tasks.map((task) => copyOf(task)?.item));
  const routines = whole.filter((item) => item.kind === "routine" && item.revision > 0);
  const offered = routines.filter((item) => item.role !== "own" && !running.has(item.id));
  const proposals = (catalog?.proposals ?? []).filter((proposal) => proposal.kind === "routine");
  /** What the address asks for: the Marketplace sends here with what to add, and a project that wants one too. */
  const asked = (): Opened | undefined => {
    const adding = routines.find(({ id }) => hash === `add-${id}`);
    if (adding) return { kind: "edit", draft: copy(adding) };
    const inProject = projects.find(({ id }) => hash === `in-${id}`);
    return inProject && { kind: "edit", draft: { ...NEW, project: inProject.id } };
  };
  const opened = chosen ?? asked();
  const edit = (draft: Draft) => setChosen({ kind: "edit", draft });
  const close = () => {
    setChosen((now) => (now === chosen ? undefined : now));
    if (hash) void navigate({ to: "/automations", hash: "", replace: true });
  };

  /** What an automation requires has to be there when it runs. */
  const addNeeded = async (needs: string[]) => {
    for (const item of items) {
      if (item.kind === "skill" && needs.includes(item.slug) && !item.mine) {
        if (!(await add(item.id))) return false;
      }
    }
    return true;
  };
  const save = async (next: Draft, progress: Progress) => {
    const { when } = next;
    if (when.type !== "mail") return saveTasks(next, when, progress);
    if (!(await addNeeded(next.needs))) return;
    const { id, from, subject } = when;
    await saveMail(
      { title: next.title, text: withNeeds(next.prompt, next.needs), from, subject },
      id,
    );
    close();
    void reloadMail();
  };
  const saveTasks = async (next: Draft, schedule: Schedule, { there, ids }: Progress) => {
    there.push(
      ...known.filter(({ id }) => ids.includes(id) && !there.some((task) => task.id === id)),
    );
    const before = [...there];
    const [first] = before;
    const enabled = !first || before.some((task) => task.enabled);
    const like = first ?? (model && { ...FRESH, modelSelection: model });
    if (!project || !like) throw new Error("The assistant is still starting. Try again.");
    if (!(await addNeeded(next.needs))) return;
    const base = idOf(first?.id ?? (ids[0] ??= ScheduledTaskId.make(crypto.randomUUID())));
    const { gateScript, parts } = partsOf(schedule, first);
    const projectId = next.project ?? project.id;
    const ofIt = known.filter((task) => before.some(({ id }) => id === task.id));
    const chat = chatOf(next.oneChat ?? true, projectId, first, ofIt);
    for (const [part, schedule] of parts.entries()) {
      const old = before[part];
      const taken = new Set([...[...known, ...there].map((task) => task.id), ...ids]);
      const from = old ?? { ...like, enabled };
      const input: ScheduledTaskUpsertInput = {
        id: old?.id ?? (ids[part] ??= ScheduledTaskId.make(freeId(base, taken))),
        ...(old ? { requireExisting: true } : {}),
        title: next.title,
        prompt: withNeeds(next.prompt, next.needs),
        enabled: from.enabled,
        schedule,
        projectId,
        ...chat,
        sendMode: from.sendMode,
        workspaceStrategy: from.workspaceStrategy,
        modelSelection: from.modelSelection,
        runtimeMode: from.runtimeMode,
        interactionMode: from.interactionMode,
        creationSource: "web",
        gateScript,
      };
      there[part] = (
        await runCommand(serverEnvironment.upsertScheduledTask, { environmentId, input })
      ).task;
    }
    // Also one that it tried to save before and may be there. T3 Code does not mind if it is not.
    const extra = [
      ...before.slice(parts.length).map((task) => task.id),
      ...ids.slice(parts.length),
    ];
    for (const id of extra) {
      await runCommand(serverEnvironment.deleteScheduledTask, { environmentId, input: { id } });
      const at = there.findIndex((task) => task.id === id);
      if (at >= 0) there.splice(at, 1);
    }
    close();
    if (next.from) await note((next.old && copyOf(next.old)?.task) ?? base, next.from);
    void reload();
  };
  /** Remembers which version of the shared one it says now. */
  const note = (task: string, item: Item) =>
    api(`automations/${encodeURIComponent(task)}`, "PUT", {
      item: item.id,
      revision: item.revision,
    }).catch(failed);

  const show = (opened: Opened, catalog: Catalog) => {
    switch (opened.kind) {
      case "edit": {
        const { draft } = opened;
        return (
          <Editor
            key={draft.from?.id}
            draft={draft}
            mail={draft.when.type === "mail" ? mail : newMail}
            items={items.filter((item) => item.revision > 0)}
            zone={zone}
            projects={projects}
            onClose={close}
            onSave={save}
            onKeep={(task, item) => {
              close();
              void note(copyOf(task)?.task ?? task.id, item).then(reload);
            }}
          />
        );
      }
      case "share": {
        const { id, task } = opened.draft;
        return (
          <ItemEditor
            draft={opened.draft}
            catalog={catalog}
            onClose={(saved) => {
              close();
              if (!saved) return;
              void reload().then(() => {
                if (id === undefined && task !== undefined)
                  setChosen((now) => now ?? { kind: "people", task, isNew: true });
              });
            }}
          />
        );
      }
      case "people": {
        const { isNew } = opened;
        const task = tasks.find(({ id }) => id === opened.task);
        const item = itemOf(task && copyOf(task)?.item);
        if (!item || (isNew && !item.private)) return null;
        return (
          <ItemPeople
            item={item}
            open={catalog.open}
            onClose={(saved) => {
              close();
              // Shared with nobody, it is not shared.
              if (!saved && isNew) void api(`catalog/${item.id}`, "DELETE").then(reload, failed);
              else void reload();
            }}
          />
        );
      }
      case "view": {
        const item = itemOf(opened.id);
        if (!item) return null;
        return (
          <ItemView
            item={item}
            open={catalog.open}
            uses={needsOf(item, catalog)}
            onChoose={() => edit(copy(item))}
            onClose={close}
            onChanged={() => void reload()}
            onEdit={(draft) => setChosen({ kind: "share", draft })}
          />
        );
      }
    }
  };

  return (
    <Page
      title="Automations"
      about="Tasks the assistant does on its own."
      actions={
        <Button size="sm" onClick={() => edit(NEW)}>
          <PlusIcon /> New
        </Button>
      }
    >
      <Section title="Your automations">
        {many > 0 ? (
          <List>
            {tasks.map((task) => {
              const from = copyOf(task);
              return (
                <TaskRow
                  key={task.id}
                  task={task}
                  from={from}
                  item={itemOf(from?.item)}
                  project={projects.find(({ id }) => id === task.tasks[0].projectId)?.title}
                  environmentId={environmentId}
                  onOpen={setChosen}
                  onChanged={() => void reload()}
                />
              );
            })}
            {mail?.automations.map((one) => (
              <MailRow
                key={one.id}
                one={one}
                connector={mail.connector}
                environmentId={environmentId}
                onEdit={() =>
                  edit({
                    title: one.title,
                    ...splitNeeds(one.text),
                    when: { type: "mail", ...one.mail, id: one.id },
                  })
                }
                onChanged={() => void reloadMail()}
              />
            ))}
            <NotifyMe />
          </List>
        ) : query.isSuccess && mail ? (
          <Empty
            icon={AlarmClockIcon}
            title="Tasks that run on their own"
            actions={<Examples mail={newMail} onPick={edit} />}
          >
            For example a summary every morning. Start from one of these, or write your own.
          </Empty>
        ) : null}
      </Section>
      {me.space?.role === "viewer" || !me.ai ? null : <Hooks />}
      {proposals.length > 0 ? (
        <Section title="In review">
          <Reviews
            proposals={proposals}
            onChanged={() => void reload()}
            onEdit={(draft) => setChosen({ kind: "share", draft })}
          />
        </Section>
      ) : null}
      {offered.length > 0 ? (
        <Section title="Shared with you">
          <List>
            {offered.map((item) => (
              <Row key={item.id}>
                <Look icon={item.icon} name={item.slug} fallback={AlarmClockIcon} />
                <button
                  type="button"
                  className="min-w-0 flex-1 cursor-pointer text-left"
                  onClick={() => setChosen({ kind: "view", id: item.id })}
                >
                  <p className="truncate font-medium">{item.title}</p>
                  <p className="truncate text-muted-foreground text-xs">
                    {[item.schedule ? describe(item.schedule) : "", item.author, item.description]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </button>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`Add: ${item.title}`}
                  onClick={() => edit(copy(item))}
                >
                  Add
                </Button>
              </Row>
            ))}
          </List>
        </Section>
      ) : null}
      {opened && catalog ? show(opened, catalog) : null}
    </Page>
  );
}

/** How a new one works. */
const FRESH = {
  threadId: null,
  threadMode: "new_thread",
  sendMode: undefined,
  workspaceStrategy: { type: "root" },
  runtimeMode: "full-access",
  interactionMode: "default",
} as const;

function TaskRow({
  task,
  from,
  item,
  project,
  environmentId,
  onOpen,
  onChanged,
}: {
  task: Automation;
  /** What it was made from, or is shared as. */
  from: Copied | undefined;
  item: Whole | undefined;
  /** The name of the one it works in. */
  project: string | undefined;
  environmentId: EnvironmentId;
  onOpen: (next: Opened) => void;
  onChanged: () => void;
}) {
  const { schedule, tasks } = task;
  const { id, title, prompt, projectId } = tasks[0];
  const enabled = tasks.some((one) => one.enabled);
  const last = tasks.toSorted((one, other) =>
    (other.lastRunAt ?? "").localeCompare(one.lastRunAt ?? ""),
  )[0];
  const shared = from?.shared ? item : undefined;
  const draft: Draft = {
    old: task,
    title,
    ...splitNeeds(prompt),
    when: schedule,
    project: projectId,
    oneChat: isOneChat(task.tasks[0]),
  };
  const share = () =>
    onOpen({
      kind: "share",
      draft: {
        ...BLANK,
        ...shared,
        kind: "routine",
        title,
        body: draft.prompt,
        needs: draft.needs,
        schedule,
        task: from?.task ?? task.id,
      },
    });
  const end = async () => {
    await Promise.all(
      tasks.map(({ id }) =>
        runCommand(serverEnvironment.deleteScheduledTask, { environmentId, input: { id } }),
      ),
    );
    if (!from) return;
    await api(`automations/${encodeURIComponent(from.task)}`, "DELETE");
    onChanged();
  };
  return (
    <Row>
      {item ? (
        <Look icon={item.icon} name={item.slug} fallback={AlarmClockIcon} />
      ) : (
        <Tile icon={AlarmClockIcon} hue={hueOf(title)} />
      )}
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-1.5 font-medium">
          <span className="truncate">{title}</span>
          {shared ? (
            <Hint text="Shared">
              <UsersIcon
                role="img"
                aria-label="Shared"
                className="size-3.5 shrink-0 text-muted-foreground"
              />
            </Hint>
          ) : null}
        </p>
        <p className="text-muted-foreground text-xs">
          {project ? `${project} · ` : ""}
          {describe(schedule)}
          {!enabled ? ` · Paused` : task.next ? ` · Next: ${task.next}` : ""}
        </p>
        {last?.lastRunStatus === "failed" ? (
          <p className="text-destructive text-xs">The last run failed.</p>
        ) : null}
      </div>
      {from?.newer && item ? (
        <Button
          size="sm"
          variant="outline"
          aria-label={`Update: ${title}`}
          onClick={() =>
            onOpen({
              kind: "edit",
              draft: { ...draft, prompt: item.body, needs: item.needs, from: item },
            })
          }
        >
          Update
        </Button>
      ) : null}
      <Switch
        aria-label={title}
        checked={enabled}
        onCheckedChange={(enabled) => {
          for (const { id } of tasks)
            void runCommand(serverEnvironment.setScheduledTaskEnabled, {
              environmentId,
              input: { id, enabled },
            }).catch(failed);
        }}
      />
      <Menu>
        <MenuTrigger
          render={<Button size="icon-sm" variant="ghost" aria-label={`Menu: ${title}`} />}
        >
          <EllipsisIcon />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem
            onClick={() =>
              void runCommand(serverEnvironment.runScheduledTaskNow, {
                environmentId,
                input: { id },
              }).catch(failed)
            }
          >
            Run now
          </MenuItem>
          <MenuItem onClick={() => onOpen({ kind: "edit", draft })}>Edit</MenuItem>
          {shared?.role === "own" && shared.revision > 0 ? (
            <MenuItem onClick={() => onOpen({ kind: "people", task: task.id, isNew: false })}>
              Share
            </MenuItem>
          ) : null}
          {repeats(schedule) ? (
            <MenuItem onClick={share}>{shared ? "Share changes" : "Share"}</MenuItem>
          ) : null}
          <MenuItem variant="destructive" onClick={() => void end().catch(failed)}>
            Delete
          </MenuItem>
        </MenuPopup>
      </Menu>
    </Row>
  );
}

/** One's own, made from a shared one. */
const copy = (item: Whole): Draft => ({
  title: item.title,
  prompt: item.body,
  needs: item.needs,
  when: item.schedule ?? MORNING,
  from: item,
});

// What the person has to add stands at the end.
const EXAMPLES: Draft[] = [
  {
    title: "Morning summary",
    prompt: "Summarize what is on for today and what is still open from yesterday.",
    needs: [],
    when: MORNING,
  },
  {
    title: "Weekly report",
    prompt:
      "Write a short report of what was done this week, what is still open and what comes next.",
    needs: [],
    when: { type: "fixed_time", timeOfDay: "16:00", weekdays: [5] },
  },
  {
    title: "Follow the news",
    prompt:
      "Search for news from the last day about the topic below. Give me the five that matter, with links.\n\nTopic: ",
    needs: [],
    when: MORNING,
  },
  {
    title: "Watch a page",
    prompt:
      "Open the page below and compare it with the copy you saved last time in the folder watched-pages. Tell me what changed, and save the new copy.\n\nPage: ",
    needs: [],
    when: MORNING,
  },
];

const NEW_MAIL: Start = { type: "mail", from: "", subject: "" };
const DRAFTS: Draft = {
  title: "Draft answers",
  prompt:
    "If this email asks me for something, tell me what in one sentence and leave a draft of the answer in Gmail.",
  needs: [],
  when: NEW_MAIL,
};

const Examples = ({
  mail,
  onPick,
}: {
  mail: Mail | undefined;
  onPick: (example: Draft) => void;
}) => (
  <div className="flex flex-wrap gap-2">
    {(mail?.connector ? [...EXAMPLES, DRAFTS] : EXAMPLES).map((example) => (
      <Button
        key={example.title}
        type="button"
        size="sm"
        variant="outline"
        onClick={() => onPick(example)}
      >
        {example.title}
      </Button>
    ))}
  </div>
);

function Editor({
  draft,
  mail,
  items,
  zone,
  projects,
  onClose,
  onSave,
  onKeep,
}: {
  draft: Draft;
  mail: Mail | undefined;
  items: Item[];
  zone: string | undefined;
  projects: EnvironmentProject[];
  onClose: () => void;
  onSave: (draft: Draft, progress: Progress) => Promise<void>;
  /** Stays as it is although there is a newer version. */
  onKeep: (task: Automation, item: Item) => void;
}) {
  const [first] = useState<Draft>({ oneChat: true, ...draft });
  const { old, from } = first;
  // Trying again after a failure goes on with the same one.
  const [progress] = useState((): Progress => ({ there: [...(old?.tasks ?? [])], ids: [] }));
  const [value, setValue] = useState(first);
  const { when } = value;
  const set = (part: Partial<Draft>) => setValue({ ...value, ...part });
  const now = old && from && splitNeeds(old.tasks[0].prompt).prompt;
  return (
    <FormDialog
      className="max-w-2xl"
      title={old ? value.title : "New automation"}
      submit={old && from ? "Update" : from ? "Add" : "Save"}
      {...(old && from ? { instead: "Keep mine", onInstead: () => onKeep(old, from) } : {})}
      disabled={when.type === "mail" && !mail?.connected}
      dirty={differs(value, first)}
      onSubmit={() => onSave(value, progress)}
      onClose={onClose}
    >
      {!old && value.title === "" && value.prompt === "" ? (
        <Examples
          mail={mail}
          onPick={(example) => setValue({ ...value, ...example, project: value.project ?? null })}
        />
      ) : null}
      <Labeled label="Name">
        <Input
          autoFocus
          required
          maxLength={100}
          value={value.title}
          onChange={(event) => set({ title: event.target.value })}
        />
      </Labeled>
      <Labeled label="What should the assistant do?">
        <Textarea
          required
          rows={6}
          value={value.prompt}
          onChange={(event) => set({ prompt: event.target.value })}
        />
      </Labeled>
      {now !== undefined && now !== from?.body ? (
        <details className="rounded-xl border px-4 py-2 text-sm">
          <summary className="cursor-pointer">What yours says now</summary>
          <p className="mt-2 whitespace-pre-wrap text-muted-foreground">{now}</p>
        </details>
      ) : null}
      <Needs items={items} value={value.needs} onChange={(needs) => set({ needs })} />
      {projects.length > 0 && when.type !== "mail" ? (
        <div className="flex flex-col gap-1.5">
          <span className="font-medium text-sm">Project</span>
          <Choice<ProjectId | "">
            label="Project"
            value={projects.find(({ id }) => id === value.project)?.id ?? ""}
            options={[["", "None"], ...projects.map(({ id, title }) => [id, title] as const)]}
            onChange={(project) => set({ project: project || null })}
          />
        </div>
      ) : null}
      <When
        value={when}
        first={first.when}
        isNew={!old && !from}
        mail={mail}
        zone={zone}
        onChange={(when) => set({ when })}
      />
      {when.type !== "mail" ? (
        <label className="flex items-center justify-between gap-3">
          <span className="font-medium text-sm">Always use the same chat</span>
          <Switch checked={value.oneChat ?? true} onCheckedChange={(oneChat) => set({ oneChat })} />
        </label>
      ) : null}
    </FormDialog>
  );
}

function When({
  value,
  first,
  isNew,
  mail,
  zone,
  onChange,
}: {
  value: Start;
  first: Start;
  isNew: boolean;
  mail: Mail | undefined;
  zone: string | undefined;
  onChange: (value: Start) => void;
}) {
  const own = [value, first].find(isOwn);
  return (
    <div className="flex flex-col gap-1.5">
      <span className="font-medium text-sm">When</span>
      <div className="flex flex-wrap gap-2">
        <div className="min-w-48 flex-1">
          <Choice<Rhythm>
            label="When"
            value={rhythmOf(value)}
            disabled={first.type === "mail" && first.id !== undefined}
            options={[
              ["work", "Monday to Friday"],
              ["day", "Every day"],
              ["week", "Every week"],
              ["month", "Every month"],
              ["hour", "Every hour"],
              ...(value.type === "mail" || (isNew && mail?.connector)
                ? [["mail", "When an email arrives"] as const]
                : []),
              ...(own ? [["own", describe(own)] as const] : []),
            ]}
            onChange={(rhythm) => onChange(startOf(rhythm, value, first))}
          />
        </div>
        {value.type === "fixed_time" ? <Times value={value} onChange={onChange} /> : null}
      </div>
      {value.type === "mail" ? (
        mail ? (
          <MailFields
            mail={mail}
            value={value}
            onChange={(filter) => onChange({ ...value, ...filter })}
          />
        ) : null
      ) : zone && zone !== new Intl.DateTimeFormat().resolvedOptions().timeZone ? (
        <span className="text-muted-foreground text-xs">{zone}</span>
      ) : null}
    </div>
  );
}

/** On which day, and at what times. */
function Times({ value, onChange }: { value: FixedTime; onChange: (value: FixedTime) => void }) {
  const times = [value.timeOfDay, ...(value.more ?? [])];
  const setTimes = ([timeOfDay = "09:00", ...more]: string[]) =>
    onChange({ ...value, timeOfDay, more });
  return (
    <>
      {rhythmOf(value) === "week" ? (
        <div className="min-w-36">
          <Choice
            label="Day"
            value={String(value.weekdays?.[0])}
            options={[1, 2, 3, 4, 5, 6, 0].map((day) => [String(day), weekday(day)])}
            onChange={(day) => onChange({ ...value, weekdays: [Number(day)] })}
          />
        </div>
      ) : null}
      {value.monthDay !== undefined ? (
        <div className="min-w-36">
          <Choice
            label="Day"
            value={String(value.monthDay)}
            options={[
              ...Array.from({ length: 28 }, (_, day) => [`${day + 1}`, `Day ${day + 1}`] as const),
              ["0", "Last day"] as const,
            ]}
            onChange={(day) => onChange({ ...value, monthDay: Number(day) })}
          />
        </div>
      ) : null}
      {times.map((time, at) => (
        // oxlint-disable-next-line react/no-array-index-key -- its place is all that it has
        <div key={at} className="flex items-center">
          <Input
            required
            type="time"
            className="w-32"
            aria-label={at === 0 ? "Time" : `Time ${at + 1}`}
            value={time}
            onChange={(event) => setTimes(times.with(at, event.target.value))}
          />
          {at > 0 ? (
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={`Remove: ${time}`}
              onClick={() => setTimes(times.toSpliced(at, 1))}
            >
              <XIcon />
            </Button>
          ) : null}
        </div>
      ))}
      {times.length < MOST_TIMES ? (
        <Hint text="Add a time">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            aria-label="Add a time"
            onClick={() => setTimes([...times, later(times.at(-1))])}
          >
            <PlusIcon />
          </Button>
        </Hint>
      ) : null}
    </>
  );
}

// An automation names its skills on the first line of what it says, the way a person would in a chat.

const withNeeds = (prompt: string, needs: string[]) =>
  needs.length > 0 ? `${needs.map((slug) => `$${slug}`).join(" ")}\n\n${prompt}` : prompt;

function splitNeeds(text: string): { prompt: string; needs: string[] } {
  const [, first, rest] = /^((?:\$[a-z0-9-]+ ?)+)\n\n([\s\S]*)$/.exec(text) ?? [];
  return first === undefined || rest === undefined
    ? { prompt: text, needs: [] }
    : {
        prompt: rest,
        needs: first
          .trim()
          .split(" ")
          .map((name) => name.slice(1)),
      };
}

/** Four hours after the last one, if that is still the same day. */
const later = (time = "09:00") =>
  `${String(Math.min(Number(time.slice(0, 2)) + 4, 23)).padStart(2, "0")}:${time.slice(3) || "00"}`;

/** T3 Code also knows single dates and webhooks (the company does not allow those). They stay as they are, and are not shared. */
const repeats = ({ type }: Schedule) => type === "fixed_time" || type === "interval";

/** The choices for when. "own" is anything else that an assistant, or T3 Code's own page, made. */
type Rhythm = "work" | "day" | "week" | "month" | "hour" | "mail" | "own";

function rhythmOf(when: Start): Rhythm {
  switch (when.type) {
    case "mail":
      return "mail";
    case "interval":
      return when.everyMs === 3_600_000 ? "hour" : "own";
    case "once":
    case "webhook":
      return "own";
    case "fixed_time": {
      const { weekdays = [], monthDay } = when;
      if (monthDay !== undefined) return "month";
      if (weekdays.length % 7 === 0) return "day";
      if (weekdays.length === 1) return "week";
      return weekdays.join() === "1,2,3,4,5" ? "work" : "own";
    }
  }
}

const isOwn = (when: Start): when is Schedule => rhythmOf(when) === "own";

/** What a choice begins with. The times stay, and "own" is what it was at first. */
function startOf(rhythm: Rhythm, now: Start, first: Start): Start {
  const { timeOfDay, more = [] } =
    now.type === "fixed_time" ? now : { timeOfDay: "09:00", more: [] };
  const daily: FixedTime = { type: "fixed_time", timeOfDay, more };
  switch (rhythm) {
    case "work":
      return { ...daily, weekdays: [1, 2, 3, 4, 5] };
    case "day":
      return daily;
    case "week":
      return { ...daily, weekdays: [1] };
    case "month":
      return { ...daily, monthDay: 1 };
    case "hour":
      return { type: "interval", everyMs: 3_600_000 };
    case "mail":
      return NEW_MAIL;
    case "own":
      return first;
  }
}
