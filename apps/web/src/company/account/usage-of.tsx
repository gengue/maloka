import { useApi, Section } from "../shared/parts";
import { Days } from "../shared/days";
import { me } from "../shared/me";

const WHOSE: Record<string, string> = { company: "Company", group: "Your group" };
const PERIOD: Record<string, string> = { day: "Daily", week: "Weekly", month: "Monthly" };

/** What this person, or this team space, has spent, and how close it is to its limits. */
export function UsageOf() {
  const [days] = useApi<{ day: string; usd: number }[]>("usage");
  if (!days) return null;
  return (
    <Section title="Usage">
      <Days days={days} />
      {me.limits.map((limit) => {
        const whose = WHOSE[limit.kind] ?? (me.space ? "Team space" : "Your");
        const label = `${whose} ${PERIOD[limit.period]?.toLowerCase()} limit`;
        return (
          <div key={limit.kind + limit.period} className="flex items-center gap-3 text-sm">
            <span className="w-44">{label}</span>
            <meter
              className="h-2 flex-1"
              aria-label={label}
              high={0.8}
              max={1}
              value={limit.used}
            />
            <span className="w-24 text-right tabular-nums">
              {Math.round(limit.used * 100)}% used
            </span>
          </div>
        );
      })}
    </Section>
  );
}
