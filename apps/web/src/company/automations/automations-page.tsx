import { useAtomValue } from "@effect/atom-react";
import { scheduledTaskDefaultModel } from "@t3tools/client-runtime/scheduled-task-model";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScheduledTask, ScheduledTaskUpsertInput } from "@t3tools/contracts/scheduledTask";
import { AlarmClockIcon, EllipsisIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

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
import { api, type Catalog, type Content, type Item, type Schedule } from "../shared/api";
import { hueOf } from "../shared/avatar";
import { BLANK, ItemEditor } from "../catalog/item-editor";
import { ItemView } from "../catalog/item-view";
import { Hooks } from "./hooks";
import { me } from "../shared/me";
import { Needs } from "../catalog/needs";
import { Reviews } from "../admin/reviews";
import {
  Choice,
  Empty,
  failed,
  Labeled,
  List,
  Page,
  Row,
  Section,
  Tile,
  useApi,
} from "../shared/parts";
import { weekday, when } from "../shared/format";

type Draft = {
  task?: ScheduledTask;
  title: string;
  prompt: string;
  needs: string[];
  schedule: ScheduledTask["schedule"];
};

const MORNING: Schedule = { type: "fixed_time", timeOfDay: "09:00", weekdays: [1, 2, 3, 4, 5] };

/** Work that repeats. T3 Code runs it; this page only makes it easy to set up and share. */
export function AutomationsPage() {
  const environmentId = usePrimaryEnvironmentId();
  return environmentId === null ? (
    <Page title="Automations" icon={AlarmClockIcon}>
      {null}
    </Page>
  ) : (
    <Automations environmentId={environmentId} />
  );
}

function Automations({ environmentId }: { environmentId: EnvironmentId }) {
  const [catalog, reload] = useApi<Catalog>("catalog");
  const query = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
  );
  const project = useProjects().find((one) => one.id === "work");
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
  const [shared, setShared] = useState<Content & { id?: number }>();
  const [shown, setShown] = useState<Item>();

  const tasks = query.data?.tasks ?? [];
  const zone = query.data?.timeZone;
  const offered = (catalog?.items ?? []).filter(
    (item) => item.kind === "routine" && (item.revision > 0 || item.canPublish),
  );
  const proposals = (catalog?.proposals ?? []).filter((proposal) => proposal.kind === "routine");
  const check = (result: { _tag: string }) => {
    if (result._tag === "Failure") failed(squashAtomCommandFailure(result as never));
    return result._tag === "Success";
  };

  const save = async (next: Draft) => {
    const model = scheduledTaskDefaultModel(
      { settings, providers, managedPolicy },
      project ?? null,
    );
    if (!project || (!next.task && !model))
      throw new Error("The assistant is still starting. Try again.");
    // What an automation requires has to be there when it runs.
    for (const item of catalog?.items ?? []) {
      if (item.kind === "skill" && next.needs.includes(item.slug) && !item.mine) {
        await api(`catalog/${item.id}/mine`, "PUT");
      }
    }
    const old = next.task;
    const input = {
      ...(old ? { id: old.id, requireExisting: true } : {}),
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
      setDraft(undefined);
      void reload();
    }
  };

  const draftOf = (task: ScheduledTask): Draft => ({
    task,
    title: task.title,
    ...splitNeeds(task.prompt),
    schedule: task.schedule,
  });

  return (
    <Page
      title="Automations"
      icon={AlarmClockIcon}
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
        {query.isSuccess && tasks.length === 0 ? (
          <Empty
            icon={AlarmClockIcon}
            title="Tasks that run on their own"
            actions={<Examples onPick={setDraft} />}
          >
            For example a summary every morning. Start from one of these, or write your own.
          </Empty>
        ) : null}
        {tasks.length > 0 ? (
          <List>
            {tasks.map((task) => (
              <Row key={task.id}>
                <Tile icon={AlarmClockIcon} name="Automations" hue={hueOf(task.title)} />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{task.title}</p>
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
                    {isOurs(task.schedule) ? (
                      <MenuItem
                        onClick={() => {
                          const { title, prompt, needs, schedule } = draftOf(task);
                          if (!isOurs(schedule)) return;
                          setShared({
                            ...BLANK,
                            kind: "routine",
                            title,
                            body: prompt,
                            needs,
                            schedule,
                          });
                        }}
                      >
                        Share
                      </MenuItem>
                    ) : null}
                    <MenuItem
                      variant="destructive"
                      onClick={() =>
                        void remove({ environmentId, input: { id: task.id } }).then(check)
                      }
                    >
                      Delete
                    </MenuItem>
                  </MenuPopup>
                </Menu>
              </Row>
            ))}
            <TellMe />
          </List>
        ) : null}
      </Section>
      {me.space?.role === "viewer" ? null : <Hooks />}
      {proposals.length > 0 ? (
        <Section title="In review">
          <Reviews proposals={proposals} onChanged={() => void reload()} onEdit={setShared} />
        </Section>
      ) : null}
      {offered.length > 0 ? (
        <Section title="Templates from your company">
          <List>
            {offered.map((item) => (
              <Row key={item.id}>
                <Tile icon={AlarmClockIcon} name="Automations" hue={hueOf(item.title)} />
                <button
                  type="button"
                  className="min-w-0 flex-1 cursor-pointer text-left"
                  onClick={() => setShown(item)}
                >
                  <p className="truncate font-medium">{item.title}</p>
                  <p className="truncate text-muted-foreground text-xs">
                    {[item.schedule ? describe(item.schedule) : "", item.description, ...item.needs]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </button>
                {item.revision > 0 ? (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setDraft({
                        title: item.title,
                        prompt: item.body,
                        needs: item.needs,
                        schedule: item.schedule ?? MORNING,
                      })
                    }
                  >
                    Use template
                  </Button>
                ) : null}
              </Row>
            ))}
          </List>
        </Section>
      ) : null}
      {draft && catalog ? (
        <Editor
          draft={draft}
          items={catalog.items.filter((item) => item.revision > 0)}
          zone={zone}
          onClose={() => setDraft(undefined)}
          onSave={save}
        />
      ) : null}
      {shared && catalog ? (
        <ItemEditor
          draft={shared}
          catalog={catalog}
          onClose={(saved) => {
            setShared(undefined);
            if (saved) void reload();
          }}
        />
      ) : null}
      {shown ? (
        <ItemView
          item={shown}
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

const Examples = ({ onPick }: { onPick: (example: Draft) => void }) => (
  <div className="flex flex-wrap gap-2">
    {EXAMPLES.map((example) => (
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

function TellMe() {
  const { how, first } = me.notices;
  const [on, setOn] = useState(me.notices.on);
  if (how === "" && first === "") return null;
  const change = (next: boolean) =>
    api("notices", "PUT", { on: next }).then(() => {
      me.notices.on = next;
      setOn(next);
    }, failed);
  return (
    <Row>
      <div className="min-w-0 flex-1">
        <p>Notify me when done</p>
        <p className="text-muted-foreground text-xs">
          {how === ""
            ? `First write to "${first}" in Google Chat, so it can write to you.`
            : `By ${how}`}
        </p>
      </div>
      <Switch
        aria-label="Notify me when done"
        checked={on}
        onCheckedChange={(next) => void change(next)}
      />
    </Row>
  );
}

function Editor({
  draft,
  items,
  zone,
  onClose,
  onSave,
}: {
  draft: Draft;
  items: Item[];
  zone: string | undefined;
  onClose: () => void;
  onSave: (draft: Draft) => Promise<void>;
}) {
  const [value, setValue] = useState(draft);
  const [busy, setBusy] = useState(false);
  const { schedule } = value;
  const set = (part: Partial<Draft>) => setValue({ ...value, ...part });
  const time = schedule.type === "fixed_time" ? schedule.timeOfDay : "09:00";
  const rhythm = rhythmOf(schedule);
  const change = (next: string) =>
    set({
      schedule:
        next === "own"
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
    <Dialog open onOpenChange={(open) => open || onClose()}>
      <DialogPopup className="max-w-2xl">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            setBusy(true);
            onSave(value)
              .catch(failed)
              .finally(() => setBusy(false));
          }}
        >
          <DialogHeader>
            <DialogTitle>{value.task ? value.title : "New automation"}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            {!value.task && value.title === "" && value.prompt === "" ? (
              <Examples onPick={setValue} />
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
            <Needs items={items} value={value.needs} onChange={(needs) => set({ needs })} />
            <div className="flex flex-col gap-1.5">
              <span className="font-medium text-sm">When</span>
              <div className="flex flex-wrap gap-2">
                <div className="min-w-48 flex-1">
                  <Choice
                    label="When"
                    value={rhythm}
                    options={[
                      ["work", "Monday to Friday"],
                      ["day", "Every day"],
                      ["week", "Every week"],
                      ["hour", "Every hour"],
                      ...(rhythmOf(draft.schedule) === "own"
                        ? [["own", describe(rhythm === "own" ? schedule : draft.schedule)] as const]
                        : []),
                    ]}
                    onChange={change}
                  />
                </div>
                {schedule.type === "fixed_time" && rhythm === "week" ? (
                  <div className="min-w-36">
                    <Choice
                      label="Day"
                      value={String(schedule.weekdays?.[0])}
                      options={[1, 2, 3, 4, 5, 6, 0].map((day) => [String(day), weekday(day)])}
                      onChange={(day) =>
                        set({ schedule: { ...schedule, weekdays: [Number(day)] } })
                      }
                    />
                  </div>
                ) : null}
                {schedule.type === "fixed_time" ? (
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
              {zone && zone !== new Intl.DateTimeFormat().resolvedOptions().timeZone ? (
                <span className="text-muted-foreground text-xs">{zone}</span>
              ) : null}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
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

function describe(schedule: ScheduledTask["schedule"]): string {
  if (schedule.type === "once") return `Once, ${when(schedule.runAt)}`;
  if (schedule.type === "webhook") return "When another program calls it";
  if (schedule.type === "interval") {
    const hours = schedule.everyMs / 3_600_000;
    return hours === 1 ? "Every hour" : `${Math.round(hours * 100) / 100} h`;
  }
  const days = schedule.weekdays ?? [];
  const name =
    days.length === 0 || days.length === 7
      ? "Every day"
      : days.join() === "1,2,3,4,5"
        ? "Monday to Friday"
        : days.map(weekday).join(", ");
  return `${name}, ${schedule.timeOfDay}`;
}
