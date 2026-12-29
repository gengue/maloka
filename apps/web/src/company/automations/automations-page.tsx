import { useAtomValue } from "@effect/atom-react";
import { scheduledTaskDefaultModel } from "@t3tools/client-runtime/scheduled-task-model";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask, ScheduledTaskUpsertInput } from "@t3tools/contracts/scheduledTask";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { AlarmClockIcon, EllipsisIcon, PlusIcon, UsersIcon } from "lucide-react";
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
  type Item,
  type Schedule,
} from "../shared/api";
import { hueOf } from "../shared/avatar";
import { BLANK, ItemEditor } from "../catalog/item-editor";
import { ItemPeople } from "../catalog/item-people";
import { ItemView } from "../catalog/item-view";
import { Hooks } from "./hooks";
import { type Mail, type MailFilter, MailFields, MailRow, saveMail, useMail } from "./mail";
import { NotifyMe } from "../account/notify-me";
import { Look } from "../shared/look";
import { me } from "../shared/me";
import { Needs, needsOf, trusted } from "../catalog/needs";
import { Reviews } from "../admin/reviews";
import {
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
import { describe, weekday, when } from "../shared/format";

type Draft = {
  task?: ScheduledTask;
  title: string;
  prompt: string;
  needs: string[];
  schedule: ScheduledTask["schedule"];
  /** What it is a copy of. */
  from?: Item;
  /** It starts when an email arrives, and not by its schedule. */
  mail?: MailFilter & { id?: number };
};

const MORNING: Schedule = { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2, 3, 4, 5] };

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
  const project = useProjects().find(
    (one) => one.id === "work" && one.environmentId === environmentId,
  );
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

  const tasks = query.data?.tasks ?? [];
  const mails = mail?.automations ?? [];
  const zone = query.data?.timeZone;
  const shown = catalog?.items.find((item) => item.id === shownId);
  const itemOf = (id: number | undefined) => catalog?.items.find((item) => item.id === id);
  const copyOf = (task: ScheduledTask) => copied?.find((copy) => copy.task === task.id);
  const running = new Set(
    (copied ?? [])
      .filter((copy) => tasks.some((task) => task.id === copy.task))
      .map((copy) => copy.item),
  );
  const offered = (catalog?.items ?? []).filter(
    (item) =>
      item.kind === "routine" && item.revision > 0 && item.role !== "own" && !running.has(item.id),
  );
  // The Marketplace sends here with what to add.
  const adding = itemOf(Number(/^add-(\d+)$/.exec(hash)?.[1]));
  const open =
    draft ?? (adding?.kind === "routine" && adding.revision > 0 ? copy(adding) : undefined);
  const close = () => {
    setDraft(undefined);
    if (hash) void navigate({ to: "/automations", hash: "", replace: true });
  };
  const given = itemOf(copied?.find((copy) => copy.task === giving?.task)?.item);
  const proposals = (catalog?.proposals ?? []).filter((proposal) => proposal.kind === "routine");
  const check = (result: { _tag: string }) => {
    if (result._tag === "Failure") failed(squashAtomCommandFailure(result as never));
    return result._tag === "Success";
  };

  /** What an automation requires has to be there when it runs. */
  const addNeeded = async (needs: string[]) => {
    for (const item of catalog?.items ?? []) {
      if (item.kind === "skill" && needs.includes(item.slug) && !item.mine) {
        if (!trusted(item)) return false;
        await api(`catalog/${item.id}/mine`, "PUT");
      }
    }
    return true;
  };
  const save = async (next: Draft) => {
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
    if (!project || (!next.task && !model))
      throw new Error("The assistant is still starting. Try again.");
    if (!(await addNeeded(next.needs))) return;
    const old = next.task;
    const id = old?.id ?? crypto.randomUUID();
    const input = {
      id,
      ...(old ? { requireExisting: true } : {}),
      title: next.title,
      prompt: withNeeds(next.prompt, next.needs),
      enabled: old?.enabled ?? true,
      schedule: next.schedule,
      projectId: old?.projectId ?? project.id,
      threadId: old?.threadId ?? null,
      threadMode: old?.threadMode ?? "new_thread",
      workspaceStrategy: old?.workspaceStrategy ?? { type: "root" },
      modelSelection: old?.modelSelection ?? model,
      runtimeMode: old?.runtimeMode ?? "full-access",
      interactionMode: old?.interactionMode ?? "default",
      creationSource: "web",
    } as ScheduledTaskUpsertInput;
    if (check(await upsert({ environmentId, input }))) {
      close();
      if (next.from) await note(id, next.from);
      void reload();
    }
  };
  /** Remembers which version of the shared one it says now. */
  const note = (task: string, item: Item) =>
    api(`automations/${encodeURIComponent(task)}`, "PUT", {
      item: item.id,
      revision: item.revision,
    }).catch(failed);

  const draftOf = (task: ScheduledTask): Draft => ({
    task,
    title: task.title,
    ...splitNeeds(task.prompt),
    schedule: task.schedule,
  });

  const share = (task: ScheduledTask, again?: Item) => {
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
      task: task.id,
    });
  };

  return (
    <Page
      title="Automations"
      about="Tasks the assistant does on its own."
      actions={
        <Button
          size="sm"
          onClick={() => setDraft({ title: "", prompt: "", needs: [], schedule: MORNING })}
        >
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
              const from = copyOf(task);
              const item = itemOf(from?.item);
              const newer = from?.newer && item;
              return (
                <Row key={task.id}>
                  {item ? (
                    <Look icon={item.icon} name={item.slug} fallback={AlarmClockIcon} />
                  ) : (
                    <Tile icon={AlarmClockIcon} hue={hueOf(task.title)} />
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="flex items-center gap-1.5 font-medium">
                      <span className="truncate">{task.title}</span>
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
                      {describe(task.schedule)}
                      {!task.enabled
                        ? ` · Paused`
                        : task.nextRunAt
                          ? ` · Next: ${when(task.nextRunAt)}`
                          : ""}
                    </p>
                    {task.lastRunStatus === "failed" ? (
                      <p className="text-destructive text-xs">The last run failed.</p>
                    ) : null}
                  </div>
                  {newer ? (
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={`Update: ${task.title}`}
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
                    aria-label={task.title}
                    checked={task.enabled}
                    onCheckedChange={(enabled) =>
                      void enable({ environmentId, input: { id: task.id, enabled } }).then(check)
                    }
                  />
                  <Menu>
                    <MenuTrigger
                      render={
                        <Button size="icon-sm" variant="ghost" aria-label={`Menu: ${task.title}`} />
                      }
                    >
                      <EllipsisIcon />
                    </MenuTrigger>
                    <MenuPopup align="end">
                      <MenuItem
                        onClick={() =>
                          void run({ environmentId, input: { id: task.id } }).then(check)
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
                          void remove({ environmentId, input: { id: task.id } }).then((result) => {
                            if (check(result) && from)
                              void api(`automations/${encodeURIComponent(task.id)}`, "DELETE").then(
                                reload,
                                failed,
                              );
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
          onClose={close}
          onSave={save}
          onKeep={(task, item) => {
            close();
            void note(task.id, item).then(reload);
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
          onEdit={() => {
            setShared(shown);
            setShown(undefined);
          }}
        />
      ) : null}
    </Page>
  );
}

/** One's own, made from a shared one. */
const copy = (item: Item): Draft => ({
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
  onClose,
  onSave,
  onKeep,
}: {
  draft: Draft;
  mail: Mail | undefined;
  items: Item[];
  zone: string | undefined;
  onClose: () => void;
  onSave: (draft: Draft) => Promise<void>;
  /** Stays as it is although there is a newer version. */
  onKeep: (task: ScheduledTask, item: Item) => void;
}) {
  const [value, setValue] = useState(draft);
  const { schedule } = value;
  const { task, from } = draft;
  const now = task && from ? splitNeeds(task.prompt).prompt : undefined;
  const set = (part: Partial<Draft>) => setValue({ ...value, ...part });
  const time = schedule.type === "fixed_time" ? schedule.timeOfDay : "09:00";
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
                timeOfDay: time,
                ...(next === "work" ? { weekdays: [1, 2, 3, 4, 5] } : {}),
                ...(next === "week" ? { weekdays: [1] } : {}),
              },
    });
  return (
    <FormDialog
      className="max-w-2xl"
      title={value.task ? value.title : "New automation"}
      submit={task && from ? "Update" : from ? "Add" : "Save"}
      disabled={value.mail !== undefined && !mail?.connected}
      {...(task && from ? { instead: "Keep mine", onInstead: () => onKeep(task, from) } : {})}
      onSubmit={() => onSave(value)}
      onClose={onClose}
    >
      {!value.task && value.title === "" && value.prompt === "" ? (
        <Examples mail={mail} onPick={setValue} />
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
          {!value.mail && schedule.type === "fixed_time" ? (
            <Input
              required
              type="time"
              className="w-32"
              aria-label="Time"
              value={schedule.timeOfDay}
              onChange={(event) =>
                set({ schedule: { ...schedule, timeOfDay: event.target.value } })
              }
            />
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

/** T3 Code also knows single dates and webhooks (the company does not allow those). They stay as they are, and are not shared. */
const isOurs = (schedule: ScheduledTask["schedule"]): schedule is Schedule =>
  schedule.type === "fixed_time" || schedule.type === "interval";

/** Which of the choices it is. "own" is anything else that an assistant, or T3 Code's own page, made. */
function rhythmOf(schedule: ScheduledTask["schedule"]): "hour" | "day" | "week" | "work" | "own" {
  if (schedule.type === "interval") return schedule.everyMs === 3_600_000 ? "hour" : "own";
  if (schedule.type !== "fixed_time") return "own";
  const days = schedule.weekdays ?? [];
  if (days.length === 0 || days.length === 7) return "day";
  if (days.length === 1) return "week";
  return days.join() === "1,2,3,4,5" ? "work" : "own";
}
