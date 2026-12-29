import { Days } from "../shared/days";
import { size } from "../shared/format";
import { me } from "../shared/me";
import { Section, useApi } from "../shared/parts";

const WHOSE: Record<string, string> = { company: "Company", group: "Your group" };
const PERIOD: Record<string, string> = { day: "Daily", week: "Weekly", month: "Monthly" };

/** What this person, or this team, has spent and stored, and how close it is to its limits. */
export function UsageOf() {
  const [days] = useApi<{ day: string; usd: number }[]>("usage");
  const [room] = useApi<{ used: number; total: number }>("room");
  return (
    <>
      {days ? (
        <Section title="Usage">
          <Days days={days} />
          {me.limits.map((limit) => {
            const whose = WHOSE[limit.kind] ?? (me.space ? "Team" : "Your");
            return (
              <Level
                key={limit.kind + limit.period}
                name={`${whose} ${PERIOD[limit.period]?.toLowerCase()} limit`}
                used={limit.used}
                text={`${Math.round(limit.used * 100)}% used`}
              />
            );
          })}
        </Section>
      ) : null}
      {room && room.used > 0 ? (
        <Section title="Files">
          {room.total > 0 ? (
            <Level
              name="Space"
              used={room.used / room.total}
              text={`${size(room.used)} of ${size(room.total)}`}
            />
          ) : (
            <p className="text-sm">{size(room.used)}</p>
          )}
        </Section>
      ) : null}
    </>
  );
}

const Level = ({ name, used, text }: { name: string; used: number; text: string }) => (
  <div className="flex items-center gap-3 text-sm">
    <span className="sm:w-44">{name}</span>
    <meter className="h-2 min-w-0 flex-1" aria-label={name} high={0.8} max={1} value={used} />
    <span className="text-right sm:w-32 tabular-nums">{text}</span>
  </div>
);
