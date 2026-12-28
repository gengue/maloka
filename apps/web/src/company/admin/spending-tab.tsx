import type { Usage } from "../shared/api";
import { hueOf } from "../shared/avatar";
import { Days } from "../shared/days";
import { money, shortModel } from "../shared/format";
import { Amount, List, monthly, Section, useApi, useSome } from "../shared/parts";
import { usePeople } from "./people";

export function SpendingTab() {
  const [data, act] = usePeople();
  const [usage] = useApi<Usage>("admin/usage?days=30");
  if (!data || !usage) return null;
  const places = [
    { kind: "person", refId: 0, name: "Each person" },
    ...data.groups.map((group) => ({ kind: "group", refId: group.id, name: group.name })),
    { kind: "company", refId: 0, name: "Whole company" },
  ];
  return (
    <>
      <Days days={usage.days} />
      <div className="grid gap-6 sm:grid-cols-2">
        <Totals
          name="People and team spaces"
          rows={usage.people.map((p) => [p.name || p.email, p.usd])}
        />
        <Totals name="Teams" rows={usage.groups.map((group) => [group.name, group.usd])} />
        <Totals name="Models" rows={usage.models.map((m) => [shortModel(m.model), m.usd])} />
      </div>
      <Section
        title="Monthly limits"
        about="At the limit the assistant stops until the next month. Empty means no limit."
      >
        <List>
          {places.map((place) => (
            <li key={`${place.kind}${place.refId}`} className="px-4 py-2 text-sm">
              <Amount
                label={place.name}
                value={monthly(data, place.kind, place.refId)}
                onChange={(usd) =>
                  void act("limits", "PUT", {
                    kind: place.kind,
                    refId: place.refId,
                    period: "month",
                    usd,
                  })
                }
              />
            </li>
          ))}
        </List>
      </Section>
    </>
  );
}

function Totals({ name, rows }: { name: string; rows: [string, number][] }) {
  const top = Math.max(...rows.map(([, usd]) => usd), 0.0001);
  const [some, more] = useSome(rows, "", 10);
  return rows.length === 0 ? null : (
    <Section title={name}>
      <ul className="company-card flex flex-col gap-3 rounded-2xl border bg-card p-4 text-sm">
        {some.map(([label, usd]) => (
          <li key={label}>
            <span className="flex justify-between gap-3">
              <span className="truncate">{label}</span>
              <span className="tabular-nums">{money(usd)}</span>
            </span>
            <span className="mt-1.5 block h-1.5 overflow-hidden rounded-full bg-muted">
              <span
                className="block h-full rounded-full"
                style={{
                  width: `${Math.max(2, (usd / top) * 100)}%`,
                  background: `oklch(0.72 0.14 ${hueOf(label)})`,
                }}
              />
            </span>
          </li>
        ))}
      </ul>
      {more}
    </Section>
  );
}
