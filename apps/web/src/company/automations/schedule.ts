import {
  type ScheduledTask,
  scheduledTaskThreadMode,
  type ScheduledTaskThreadMode,
} from "@t3tools/contracts/scheduledTask";

import type { FixedTime, Schedule } from "../shared/api";
import { when } from "../shared/format";

// T3 Code's schedules know one time and days of the week. An automation with several times is one of T3 Code's for each, and
// one on a day of the month runs every day and has a check that ends it on the others (T3 Code's gate script).

/** What the page shows as one: the first also says its name and its instructions. */
export type Automation = {
  id: string;
  tasks: [ScheduledTask, ...ScheduledTask[]];
  schedule: Schedule;
  /** When it runs next, to show. */
  next: string | undefined;
};

export const MOST_TIMES = 8;

const onDay = (day: number) => `[ "$(date +%-d)" = ${day} ]`;
const LAST = `[ "$(date -d 'tomorrow 12:00' +%-d)" = 1 ]`;
const gateOf = ({ monthDay }: FixedTime) =>
  monthDay === undefined ? undefined : monthDay === 0 ? LAST : onDay(monthDay);

/** The day of the month that our check is for, 0 for the last one. With days of the week too, it is not ours alone. */
function monthDayOf({ gateScript: gate, schedule }: ScheduledTask): number | undefined {
  if (schedule.type !== "fixed_time" || schedule.weekdays?.length) return undefined;
  if (gate === LAST) return 0;
  const day = Number(/= (\d+) \]$/.exec(gate ?? "")?.[1]);
  return gate === onDay(day) ? day : undefined;
}

/** Those of one automation have the same beginning. */
export const idOf = (id: string) => id.replace(/~\d+$/, "");

export function freeId(id: string, taken: ReadonlySet<string>): string {
  let free = id;
  for (let part = 2; taken.has(free); part++) free = `${id}~${part}`;
  return free;
}

export const isOneChat = (task: ScheduledTask) => scheduledTaskThreadMode(task) !== "new_thread";

/** Where it runs. Its times that have no chat yet get the one of the others. In another project it starts one. */
export function chatOf(
  one: boolean,
  projectId: string,
  old: ScheduledTask | undefined,
  tasks: ScheduledTask[],
): Pick<ScheduledTask, "threadId"> & { threadMode: ScheduledTaskThreadMode } {
  if (!one) return { threadId: null, threadMode: "new_thread" };
  if (!old || !isOneChat(old)) return { threadId: null, threadMode: "continue" };
  const has = tasks.find((task) => task.threadId && task.projectId === projectId);
  return { threadId: has?.threadId ?? null, threadMode: scheduledTaskThreadMode(old) };
}

/** One that was changed on T3 Code's own page, and does not fit the others any more, stands alone. As in automation_chats.go. */
const together = (task: ScheduledTask) =>
  task.schedule.type === "fixed_time"
    ? JSON.stringify([
        idOf(task.id),
        task.title,
        task.prompt,
        task.schedule.weekdays ?? [],
        task.gateScript ?? "",
        scheduledTaskThreadMode(task),
        task.projectId,
      ])
    : task.id;

const timesOf = ({ timeOfDay, more = [] }: FixedTime) =>
  [...new Set([timeOfDay, ...more].filter(Boolean))].toSorted();

/** What T3 Code is told: a schedule for each of its tasks, and the gate script of all of them. One that is not ours stays. */
export function partsOf(
  schedule: Schedule,
  old: ScheduledTask | undefined,
): { gateScript: string | null; parts: ScheduledTask["schedule"][] } {
  const own = old && monthDayOf(old) === undefined ? old.gateScript : undefined;
  if (schedule.type !== "fixed_time") return { gateScript: own ?? null, parts: [schedule] };
  const gate = gateOf(schedule);
  if (gate && own) throw new Error("It has a gate script. Change its days on T3 Code's own page.");
  const { weekdays } = schedule;
  return {
    gateScript: gate ?? own ?? null,
    parts: timesOf(schedule).map((timeOfDay) => ({
      type: "fixed_time",
      timeOfDay,
      ...(weekdays ? { weekdays } : {}),
    })),
  };
}

export function automationsOf(tasks: readonly ScheduledTask[], zone: string | undefined) {
  return [...Map.groupBy(tasks, together).values()].flatMap((some): Automation[] => {
    const all = some.toSorted((one, other) =>
      one.id.localeCompare(other.id, "en", { numeric: true }),
    );
    const [first, ...others] = all;
    if (!first) return [];
    const { id, schedule } = first;
    const monthDay = monthDayOf(first);
    const times = all
      .flatMap((task) => (task.schedule.type === "fixed_time" ? [task.schedule.timeOfDay] : []))
      .toSorted();
    const next = all
      .flatMap((task) => (task.enabled && task.nextRunAt ? [task.nextRunAt] : []))
      .toSorted()[0];
    return [
      {
        id,
        tasks: [first, ...others],
        next:
          next &&
          (monthDay !== undefined
            ? onThatDay(next, monthDay, zone)
            : // As the times it is shown with, which are the server's.
              when(next, schedule.type === "fixed_time" ? zone : undefined)),
        schedule:
          schedule.type === "fixed_time"
            ? {
                ...schedule,
                timeOfDay: times[0] ?? schedule.timeOfDay,
                ...(times.length > 1 ? { more: times.slice(1) } : {}),
                ...(monthDay === undefined ? {} : { monthDay }),
              }
            : schedule,
      },
    ];
  });
}

/** T3 Code says when it looks again, which is every day. These are days of the server's calendar, without a time. */
function onThatDay(iso: string, monthDay: number, zone: string | undefined): string {
  const [year = 0, month = 1, first = 1] = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  })
    .format(new Date(iso))
    .split("-")
    .map(Number);
  // Day 0 of a month is the last one of the month before.
  const of = (later: number) =>
    new Date(Date.UTC(year, month - 1 + later + (monthDay === 0 ? 1 : 0), monthDay));
  const day = of(0).getTime() < Date.UTC(year, month - 1, first) ? of(1) : of(0);
  return day.toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" });
}
