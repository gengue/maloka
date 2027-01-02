import { money } from "./format";
import { Hint, useNow } from "./parts";

/** Spending of the last 30 days: the sum, and a bar for each day. */
export function Days({ days }: { days: { day: string; usd: number }[] }) {
  const spent = new Map(days.map((day) => [day.day.slice(0, 10), day.usd]));
  const top = Math.max(...days.map((day) => day.usd), 0.0001);
  const now = useNow();
  const before = (many: number) => new Date(now - many * 86_400_000).toISOString().slice(0, 10);
  const shown = Array.from({ length: 30 }, (_, index) => before(29 - index));
  const name = (day: string) =>
    new Date(day).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" });
  return (
    <div className="rounded-2xl border bg-card p-5">
      <p className="font-semibold text-3xl tabular-nums tracking-tight">
        {money(days.reduce((sum, day) => sum + day.usd, 0))}
      </p>
      <p className="text-muted-foreground text-sm">in the last 30 days</p>
      <div className="mt-4 flex h-32 items-end gap-1">
        {shown.map((day) => {
          const usd = spent.get(day) ?? 0;
          return (
            <Hint key={day} text={`${name(day)}: ${money(usd)}`}>
              <span
                className={`flex-1 rounded-t-md ${usd > 0 ? "bg-primary" : "bg-muted"}`}
                style={{ height: `${Math.max(3, (usd / top) * 100)}%` }}
              />
            </Hint>
          );
        })}
      </div>
      <p className="mt-2 flex justify-between text-muted-foreground text-xs">
        <span>{name(before(29))}</span>
        <span>Today</span>
      </p>
    </div>
  );
}
