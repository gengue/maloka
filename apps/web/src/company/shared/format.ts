export const money = (usd: number): string =>
  new Intl.NumberFormat(navigator.language, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: usd > 0 && usd < 0.1 ? 4 : 2,
  }).format(usd);

export const when = (iso: string): string =>
  new Date(iso).toLocaleString("en", { dateStyle: "medium", timeStyle: "short", hour12: false });

export const day = (iso: string): string =>
  new Date(iso).toLocaleDateString("en", { month: "short", day: "numeric" });

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** 0 is Sunday, as in T3 Code's schedules. */
export const weekday = (day: number): string => DAYS[day] ?? "";
