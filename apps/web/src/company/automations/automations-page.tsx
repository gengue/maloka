import { useAtomValue } from "@effect/atom-react";
import { scheduledTaskDefaultModel } from "@t3tools/client-runtime/scheduled-task-model";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask, ScheduledTaskUpsertInput } from "@t3tools/contracts/scheduledTask";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { AlarmClockIcon, EllipsisIcon, PlusIcon, UsersIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Switch } from "../../components/ui/switch";
import { Textarea } from "../../components/ui/textarea";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useProjects } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useManagedPolicy } from "../../state/managedPolicy";
import { useEnvironmentQuery } from "../../state/query";
import { providersIgnoringCheckedAtAtom, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  api,
  type Catalog,
  type Content,
  type Copied,
  type FixedTime,
  type Item,
  isWhole,
  type Schedule,
  type Whole,
} from "../shared/api";
import { hueOf } from "../shared/avatar";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { isOurs as isOurProject } from "../chat/my-projects";
import { BLANK, ItemEditor } from "../catalog/item-editor";
import { ItemPeople } from "../catalog/item-people";
import { ItemView } from "../catalog/item-view";
import { Hooks } from "./hooks";
import {
  type Automation,
  automationsOf,
  freeId,
  gateOf,
  idOf,
  monthDayOf,
  MOST_TIMES,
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

type Draft = {
  /** What it changes. */
  old?: Automation;
  title: string;
  prompt: string;
  needs: string[];
  schedule: Automation["schedule"];
  /** What it is a copy of. */
  from?: Whole;
  /** Where it works, if it is not among one's own chats. */
  project?: string | null;
  /** It starts when an email arrives, and not by its schedule. */
  mail?: MailFilter & { id?: number };
};

const MORNING: Schedule = { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2, 3, 4, 5] };

const NEW: Draft = { title: "", prompt: "", needs: [], schedule: MORNING };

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
  const settings = useEnvironmentSettings(environmentId);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const managedPolicy = useManagedPolicy(environmentId);
  const upsert = useAtomCommand(serverEnvironment.upsertScheduledTask, { reportFailure: false });
  const enable = useAtomCommand(serverEnvironment.setScheduledTaskEnabled, {
    reportFailure: false,
  });
  const remove = useAtomCommand(serverEnvironment.deleteScheduledTask, { reportFailure: false });
  const run = useAtomCommand(serverEnvironment.runScheduledTaskNow, { reportFailure: false });
  const [draft, setDraft] = useState<Draft>();
  const [shared, setShared] = useState<Content & { id?: number; task?: string }>();
  // Who gets it is asked once it is there, for the automation with this id.
  const [giving, setGiving] = useState<{ task: string; isNew: boolean }>();
  const [shownId, setShown] = useState<number>();

  const zone = query.data?.timeZone;
  // Those of a project that was put away wait with it.
  const tasks = automationsOf(
    (query.data?.tasks ?? []).filter(({ projectId }) => !projectId || !away.has(projectId)),
    zone,
  );
  const mails = mail?.automations ?? [];
  const whole = (catalog?.items ?? []).filter(isWhole);
  const itemOf = (id: number | undefined) => whole.find((item) => item.id === id);
  const shown = itemOf(shownId);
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
  const offered = whole.filter(
    (item) =>
      item.kind === "routine" && item.revision > 0 && item.role !== "own" && !running.has(item.id),
  );
  // The Marketplace sends here with what to add.
  const adding = itemOf(Number(/^add-(\d+)$/.exec(hash)?.[1]));
  // So does a project that wants one.
  const inProject = projects.find(({ id }) => hash === `in-${id}`);
  const open =
    draft ??
    (adding?.kind === "routine" && adding.revision > 0 ? copy(adding) : undefined) ??
    (inProject && { ...NEW, project: inProject.id });
  const close = () => {
    setDraft(undefined);
    if (hash) void navigate({ to: "/automations", hash: "", replace: true });
  };
  const givenTask = tasks.find((task) => task.id === giving?.task);
  const given = itemOf(givenTask && copyOf(givenTask)?.item);
  const proposals = (catalog?.proposals ?? []).filter((proposal) => proposal.kind === "routine");
  const check = (result: { _tag: string }) => {
    if (result._tag === "Failure") failed(squashAtomCommandFailure(result as never));
    return result._tag === "Success";
  };

  /** What an automation requires has to be there when it runs. */
  const addNeeded = async (needs: string[]) => {
    for (const item of catalog?.items ?? []) {
      if (item.kind === "skill" && needs.includes(item.slug) && !item.mine) {
        if (!(await add(item.id))) return false;
      }
    }
    return true;
  };
  const save = async (next: Draft & Progress) => {
    if (next.mail) {
      if (!(await addNeeded(next.needs))) return;
      const { id, from, subject } = next.mail;
      await saveMail(
        {
          title: next.title,
          text: withNeeds(next.prompt, next.needs),
          mail: { from, subject },
        },
        id,
      );
      close();
      void reloadMail();
      return;
    }
    const model = scheduledTaskDefaultModel(
      { settings, providers, managedPolicy },
      project ?? null,
    );
    if (!project || (!next.old && !model))
      throw new Error("The assistant is still starting. Try again.");
    if (!(await addNeeded(next.needs))) return;
    const { there, ids, schedule } = next;
    const known = query.data?.tasks ?? [];
    there.push(
      ...known.filter(({ id }) => ids.includes(id) && !there.some((task) => task.id === id)),
    );
    const before = [...there];
    const [like] = before;
    const base = idOf(like?.id ?? (ids[0] ??= crypto.randomUUID() as ScheduledTask["id"]));
    const fixed = schedule.type === "fixed_time" ? (schedule as FixedTime) : undefined;
    const gate = fixed && gateOf(fixed);
    const ownGate = like && monthDayOf(like) === undefined ? like.gateScript : undefined;
    if (gate && ownGate)
      throw new Error("It has a gate script. Change its days on T3 Code's own page.");
    const parts: ScheduledTask["schedule"][] = fixed
      ? timesOf(fixed).map((timeOfDay) => ({
          type: "fixed_time",
          timeOfDay,
          ...(fixed.weekdays ? { weekdays: fixed.weekdays } : {}),
        }))
      : [schedule];
    for (const [part, schedule] of parts.entries()) {
      const old = before[part];
      const from = old ?? like;
      const taken = new Set([...[...known, ...there].map((task) => task.id), ...ids]);
      const input = {
        id: old?.id ?? (ids[part] ??= freeId(base, taken) as ScheduledTask["id"]),
        ...(old ? { requireExisting: true } : {}),
        title: next.title,
        prompt: withNeeds(next.prompt, next.needs),
        enabled: old?.enabled ?? (like ? before.some((task) => task.enabled) : true),
        schedule,
        projectId: next.project ?? project.id,
        threadId: from?.threadId ?? null,
        threadMode: from?.threadMode ?? "new_thread",
        ...(from ? { sendMode: from.sendMode } : {}),
        workspaceStrategy: from?.workspaceStrategy ?? { type: "root" },
        modelSelection: from?.modelSelection ?? model,
        runtimeMode: from?.runtimeMode ?? "full-access",
        interactionMode: from?.interactionMode ?? "default",
        creationSource: "web",
        gateScript: gate ?? ownGate ?? null,
      } as ScheduledTaskUpsertInput;
      if (!check(await upsert({ environmentId, input }))) return;
      there[part] = { ...from, ...input } as ScheduledTask;
    }
    // Also one that it tried to save before and may be there. T3 Code does not mind if it is not.
    const extra = [
      ...before.slice(parts.length).map((task) => task.id),
      ...ids.slice(parts.length),
    ];
    for (const id of extra) {
      if (!check(await remove({ environmentId, input: { id } }))) return;
      const at = there.findIndex((task) => task.id === id);
      if (at >= 0) there.splice(at, 1);
    }
    close();
    if (next.from)
      await note((next.old && copyOf(next.old)?.task) ?? there[0]?.id ?? base, next.from);
    void reload();
  };
  /** Remembers which version of the shared one it says now. */
  const note = (task: string, item: Item) =>
    api(`automations/${encodeURIComponent(task)}`, "PUT", {
      item: item.id,
      revision: item.revision,
    }).catch(failed);

  const nameOf = ({ tasks: [task] }: Automation) =>
    projects.find(({ id }) => id === task.projectId)?.title;
  const draftOf = (task: Automation): Draft => ({
    old: task,
    title: task.tasks[0].title,
    ...splitNeeds(task.tasks[0].prompt),
    schedule: task.schedule,
    project: task.tasks[0].projectId,
  });

  const share = (task: Automation, again?: Item) => {
    const { title, prompt, needs, schedule } = draftOf(task);
    if (!isOurs(schedule)) return;
    setShared({
      ...BLANK,
      ...again,
      kind: "routine",
      title,
      body: prompt,
      needs,
      schedule,
      task: copyOf(task)?.task ?? task.id,
    });
  };

  return (
    <Page
      title="Automations"
      about="Tasks the assistant does on its own."
      actions={
        <Button size="sm" onClick={() => setDraft(NEW)}>
          <PlusIcon /> New
        </Button>
      }
    >
      <Section title="Your automations">
        {query.isSuccess && mail && tasks.length + mails.length === 0 ? (
          <Empty
            icon={AlarmClockIcon}
            title="Tasks that run on their own"
            actions={<Examples mail={newMail} onPick={setDraft} />}
          >
            For example a summary every morning. Start from one of these, or write your own.
          </Empty>
        ) : null}
        {tasks.length + mails.length > 0 ? (
          <List>
            {tasks.map((task) => {
              const { title } = task.tasks[0];
              const enabled = task.tasks.some((one) => one.enabled);
              const last = task.tasks.toSorted((one, other) =>
                (other.lastRunAt ?? "").localeCompare(one.lastRunAt ?? ""),
              )[0];
              const from = copyOf(task);
              const item = itemOf(from?.item);
              const newer = from?.newer && item;
              return (
                <Row key={task.id}>
                  {item ? (
                    <Look icon={item.icon} name={item.slug} fallback={AlarmClockIcon} />
                  ) : (
                    <Tile icon={AlarmClockIcon} hue={hueOf(title)} />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 font-medium">
                      <span className="truncate">{title}</span>
                      {item && from?.shared ? (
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
                      {nameOf(task) ? `${nameOf(task)} · ` : ""}
                      {describe(task.schedule)}
                      {!enabled ? ` · Paused` : task.next ? ` · Next: ${task.next}` : ""}
                    </p>
                    {last?.lastRunStatus === "failed" ? (
                      <p className="text-destructive text-xs">The last run failed.</p>
                    ) : null}
                  </div>
                  {newer ? (
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={`Update: ${title}`}
                      onClick={() =>
                        setDraft({
                          ...draftOf(task),
                          prompt: item.body,
                          needs: item.needs,
                          from: item,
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
                      for (const { id } of task.tasks)
                        void enable({ environmentId, input: { id, enabled } }).then(check);
                    }}
                  />
                  <Menu>
                    <MenuTrigger
                      render={
                        <Button size="icon-sm" variant="ghost" aria-label={`Menu: ${title}`} />
                      }
                    >
                      <EllipsisIcon />
                    </MenuTrigger>
                    <MenuPopup align="end">
                      <MenuItem
                        onClick={() =>
                          void run({ environmentId, input: { id: task.tasks[0].id } }).then(check)
                        }
                      >
                        Run now
                      </MenuItem>
                      <MenuItem onClick={() => setDraft(draftOf(task))}>Edit</MenuItem>
                      {item && from?.shared ? (
                        <>
                          {item.role === "own" && item.revision > 0 ? (
                            <MenuItem onClick={() => setGiving({ task: task.id, isNew: false })}>
                              Share
                            </MenuItem>
                          ) : null}
                          {isOurs(task.schedule) ? (
                            <MenuItem onClick={() => share(task, item)}>Share changes</MenuItem>
                          ) : null}
                        </>
                      ) : isOurs(task.schedule) ? (
                        <MenuItem onClick={() => share(task)}>Share</MenuItem>
                      ) : null}
                      <MenuItem
                        variant="destructive"
                        onClick={() =>
                          void Promise.all(
                            task.tasks.map(({ id }) => remove({ environmentId, input: { id } })),
                          ).then((results) => {
                            if (results.map(check).every(Boolean) && from)
                              void api(
                                `automations/${encodeURIComponent(from.task)}`,
                                "DELETE",
                              ).then(reload, failed);
                          })
                        }
                      >
                        Delete
                      </MenuItem>
                    </MenuPopup>
                  </Menu>
                </Row>
              );
            })}
            {mails.map((one) => (
              <MailRow
                key={one.id}
                one={one}
                connector={mail?.connector ?? 0}
                environmentId={environmentId}
                onEdit={() =>
                  setDraft({
                    title: one.title,
                    ...splitNeeds(one.text),
                    schedule: MORNING,
                    mail: { ...one.mail, id: one.id },
                  })
                }
                onChanged={() => void reloadMail()}
              />
            ))}
            <NotifyMe />
          </List>
        ) : null}
      </Section>
      {me.space?.role === "viewer" || !me.ai ? null : <Hooks />}
      {proposals.length > 0 ? (
        <Section title="In review">
          <Reviews proposals={proposals} onChanged={() => void reload()} onEdit={setShared} />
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
                  onClick={() => setShown(item.id)}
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
                  onClick={() => setDraft(copy(item))}
                >
                  Add
                </Button>
              </Row>
            ))}
          </List>
        </Section>
      ) : null}
      {open && catalog ? (
        <Editor
          key={open.from?.id}
          draft={open}
          mail={open.mail ? mail : newMail}
          items={catalog.items.filter((item) => item.revision > 0)}
          zone={zone}
          projects={projects}
          onClose={close}
          onSave={save}
          onKeep={(task, item) => {
            close();
            void note(copyOf(task)?.task ?? task.id, item).then(reload);
          }}
        />
      ) : null}
      {shared && catalog ? (
        <ItemEditor
          draft={shared}
          catalog={catalog}
          onClose={(saved) => {
            setShared(undefined);
            if (!saved) return;
            void reload().then(() => {
              if (shared.id === undefined && shared.task !== undefined)
                setGiving({ task: shared.task, isNew: true });
            });
          }}
        />
      ) : null}
      {giving && given && (given.private || !giving.isNew) ? (
        <ItemPeople
          item={given}
          open={catalog?.open ?? false}
          onClose={(saved) => {
            setGiving(undefined);
            // Shared with nobody, it is not shared.
            if (!saved && giving.isNew)
              void api(`catalog/${given.id}`, "DELETE").then(reload, failed);
            else void reload();
          }}
        />
      ) : null}
      {shown && catalog ? (
        <ItemView
          item={shown}
          uses={needsOf(shown, catalog)}
          onChoose={() => {
            setShown(undefined);
            setDraft(copy(shown));
          }}
          onClose={() => setShown(undefined)}
          onChanged={() => void reload()}
          onEdit={(whole) => {
            setShared(whole);
            setShown(undefined);
          }}
        />
      ) : null}
    </Page>
  );
}

/** One's own, made from a shared one. */
const copy = (item: Whole): Draft => ({
  title: item.title,
  prompt: item.body,
  needs: item.needs,
  schedule: item.schedule ?? MORNING,
  from: item,
});

// What the person has to add stands at the end.
const EXAMPLES: Draft[] = [
  {
    title: "Morning summary",
    prompt: "Summarize what is on for today and what is still open from yesterday.",
    needs: [],
    schedule: MORNING,
  },
  {
    title: "Weekly report",
    prompt:
      "Write a short report of what was done this week, what is still open and what comes next.",
    needs: [],
    schedule: { type: "fixed_time", timeOfDay: "16:00", weekdays: [5] },
  },
  {
    title: "Follow the news",
    prompt:
      "Search for news from the last day about the topic below. Give me the five that matter, with links.\n\nTopic: ",
    needs: [],
    schedule: MORNING,
  },
  {
    title: "Watch a page",
    prompt:
      "Open the page below and compare it with the copy you saved last time in the folder watched-pages. Tell me what changed, and save the new copy.\n\nPage: ",
    needs: [],
    schedule: MORNING,
  },
];

const NEW_MAIL = { from: "", subject: "" };
const DRAFTS: Draft = {
  title: "Draft answers",
  prompt:
    "If this email asks me for something, tell me what in one sentence and leave a draft of the answer in Gmail.",
  needs: [],
  schedule: MORNING,
  mail: NEW_MAIL,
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
  onSave: (draft: Draft & Progress) => Promise<void>;
  /** Stays as it is although there is a newer version. */
  onKeep: (task: Automation, item: Item) => void;
}) {
  // Trying again after a failure goes on with the same one.
  const [progress] = useState((): Progress => ({ there: [...(draft.old?.tasks ?? [])], ids: [] }));
  const [first] = useState(draft);
  const [value, setValue] = useState(first);
  const { schedule } = value;
  const { old: task, from } = draft;
  const now = task && from ? splitNeeds(task.tasks[0].prompt).prompt : undefined;
  const set = (part: Partial<Draft>) => setValue({ ...value, ...part });
  const fixed = schedule.type === "fixed_time" ? (schedule as FixedTime) : undefined;
  const times = fixed ? [fixed.timeOfDay, ...(fixed.more ?? [])] : ["09:00"];
  const setTimes = ([timeOfDay = "09:00", ...more]: string[]) =>
    fixed && set({ schedule: { ...fixed, timeOfDay, more } });
  const rhythm = rhythmOf(schedule);
  const change = (next: string) =>
    setValue({
      ...without(value),
      ...(next === "mail" ? { mail: NEW_MAIL } : {}),
      schedule:
        next === "own" || next === "mail"
          ? draft.schedule
          : next === "hour"
            ? { type: "interval", everyMs: 3_600_000 }
            : {
                type: "fixed_time",
                timeOfDay: times[0] ?? "09:00",
                more: times.slice(1),
                ...(next === "work" ? { weekdays: [1, 2, 3, 4, 5] } : {}),
                ...(next === "week" ? { weekdays: [1] } : {}),
                ...(next === "month" ? { monthDay: 1 } : {}),
              },
    });
  return (
    <FormDialog
      className="max-w-2xl"
      title={task ? value.title : "New automation"}
      submit={task && from ? "Update" : from ? "Add" : "Save"}
      disabled={value.mail !== undefined && !mail?.connected}
      {...(task && from ? { instead: "Keep mine", onInstead: () => onKeep(task, from) } : {})}
      dirty={differs(value, first)}
      onSubmit={() => onSave({ ...value, ...progress })}
      onClose={onClose}
    >
      {!task && value.title === "" && value.prompt === "" ? (
        <Examples
          mail={mail}
          onPick={(example) => setValue({ ...example, project: value.project ?? null })}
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
      {projects.length > 0 && !value.mail ? (
        <div className="flex flex-col gap-1.5">
          <span className="font-medium text-sm">Project</span>
          <Choice
            label="Project"
            value={projects.some(({ id }) => id === value.project) ? value.project! : ""}
            options={[["", "None"], ...projects.map(({ id, title }) => [id, title] as const)]}
            onChange={(project) => set({ project: project || null })}
          />
        </div>
      ) : null}
      <div className="flex flex-col gap-1.5">
        <span className="font-medium text-sm">When</span>
        <div className="flex flex-wrap gap-2">
          <div className="min-w-48 flex-1">
            <Choice
              label="When"
              value={value.mail ? "mail" : rhythm}
              disabled={draft.mail?.id !== undefined}
              options={[
                ["work", "Monday to Friday"],
                ["day", "Every day"],
                ["week", "Every week"],
                ["month", "Every month"],
                ["hour", "Every hour"],
                ...(value.mail || (mail?.connector && !task && !from)
                  ? [["mail", "When an email arrives"] as const]
                  : []),
                ...(rhythmOf(draft.schedule) === "own"
                  ? [["own", describe(rhythm === "own" ? schedule : draft.schedule)] as const]
                  : []),
              ]}
              onChange={change}
            />
          </div>
          {!value.mail && schedule.type === "fixed_time" && rhythm === "week" ? (
            <div className="min-w-36">
              <Choice
                label="Day"
                value={String(schedule.weekdays?.[0])}
                options={[1, 2, 3, 4, 5, 6, 0].map((day) => [String(day), weekday(day)])}
                onChange={(day) => set({ schedule: { ...schedule, weekdays: [Number(day)] } })}
              />
            </div>
          ) : null}
          {!value.mail && fixed?.monthDay !== undefined ? (
            <div className="min-w-36">
              <Choice
                label="Day"
                value={String(fixed.monthDay)}
                options={[
                  ...Array.from(
                    { length: 28 },
                    (_, day) => [`${day + 1}`, `Day ${day + 1}`] as const,
                  ),
                  ["0", "Last day"] as const,
                ]}
                onChange={(day) => set({ schedule: { ...fixed, monthDay: Number(day) } })}
              />
            </div>
          ) : null}
          {!value.mail && fixed
            ? times.map((time, at) => (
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
              ))
            : null}
          {!value.mail && fixed && times.length < MOST_TIMES ? (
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
        </div>
        {value.mail && mail ? (
          <MailFields
            mail={mail}
            value={value.mail}
            onChange={(filter) => set({ mail: { ...NEW_MAIL, ...value.mail, ...filter } })}
          />
        ) : null}
        {!value.mail && zone && zone !== new Intl.DateTimeFormat().resolvedOptions().timeZone ? (
          <span className="text-muted-foreground text-xs">{zone}</span>
        ) : null}
      </div>
    </FormDialog>
  );
}

const without = ({ mail: _, ...rest }: Draft): Draft => rest;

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

const timesOf = ({ timeOfDay, more = [] }: FixedTime) =>
  [...new Set([timeOfDay, ...more].filter(Boolean))].toSorted();

/** Four hours after the last one, if that is still the same day. */
const later = (time = "09:00") =>
  `${String(Math.min(Number(time.slice(0, 2)) + 4, 23)).padStart(2, "0")}:${time.slice(3) || "00"}`;

/** T3 Code also knows single dates and webhooks (the company does not allow those). They stay as they are, and are not shared. */
const isOurs = (schedule: Automation["schedule"]): schedule is Schedule =>
  schedule.type === "fixed_time" || schedule.type === "interval";

/** Which of the choices it is. "own" is anything else that an assistant, or T3 Code's own page, made. */
function rhythmOf(
  schedule: Automation["schedule"],
): "hour" | "day" | "week" | "month" | "work" | "own" {
  if (schedule.type === "interval") return schedule.everyMs === 3_600_000 ? "hour" : "own";
  if (schedule.type !== "fixed_time") return "own";
  if ("monthDay" in schedule) return "month";
  const days = schedule.weekdays ?? [];
  if (days.length === 0 || days.length === 7) return "day";
  if (days.length === 1) return "week";
  return days.join() === "1,2,3,4,5" ? "work" : "own";
}
