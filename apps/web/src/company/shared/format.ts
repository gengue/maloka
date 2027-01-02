import type { Schedule } from "./api";

export const money = (usd: number): string =>
  new Intl.NumberFormat(navigator.language, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: usd > 0 && usd < 0.1 ? 4 : 2,
  }).format(usd);

/** How much something takes. */
export const size = (bytes: number): string =>
  bytes < 2 ** 20
    ? `${Math.ceil(bytes / 2 ** 10)} KB`
    : bytes < 2 ** 30
      ? `${Math.ceil(bytes / 2 ** 20)} MB`
      : `${Math.round((bytes / 2 ** 30) * 10) / 10} GB`;

export const when = (iso: string, zone?: string): string =>
  new Date(iso).toLocaleString("en", {
    dateStyle: "medium",
    timeStyle: "short",
    hour12: false,
    timeZone: zone,
  });

export const day = (iso: string): string =>
  new Date(iso).toLocaleDateString("en", { month: "short", day: "numeric" });

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Since when a computer is off, in as little as possible: the time if it is today, a weekday, or a date. */
export function offlineSince(iso: string | null): string {
  if (iso === null) return "Offline";
  const at = new Date(iso);
  const days = (new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 86_400_000;
  const since =
    days < 1
      ? at.toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", hour12: false })
      : days < 7
        ? weekday(at.getDay())
        : day(iso);
  return `Offline since ${since}`;
}

/** 0 is Sunday, as in T3 Code's schedules. */
export const weekday = (day: number): string => DAYS[day] ?? "";

/** A file's path, to put in an address. */
export const address = (path: string) => path.split("/").map(encodeURIComponent).join("/");

export const shortModel = (model: string) => model.split("/").at(-1) ?? model;

/** When an automation runs. */
export function describe(schedule: Schedule): string {
  switch (schedule.type) {
    case "once":
      return `Once, ${when(schedule.runAt)}`;
    case "webhook":
      return "When another program calls it";
    case "interval": {
      const hours = schedule.everyMs / 3_600_000;
      return hours === 1 ? "Every hour" : `${Math.round(hours * 100) / 100} h`;
    }
    case "fixed_time": {
      const { timeOfDay, more = [], weekdays = [], monthDay } = schedule;
      return `${daysOf(weekdays, monthDay)}, ${[timeOfDay, ...more].join(", ")}`;
    }
  }
}

function daysOf(weekdays: readonly number[], monthDay: number | undefined): string {
  if (monthDay !== undefined)
    return `Every month, ${monthDay === 0 ? "last day" : `day ${monthDay}`}`;
  if (weekdays.length % 7 === 0) return "Every day";
  return weekdays.join() === "1,2,3,4,5" ? "Monday to Friday" : weekdays.map(weekday).join(", ");
}
