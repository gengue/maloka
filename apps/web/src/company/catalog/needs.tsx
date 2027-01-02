import { api, isUnverified, type Catalog, type Item } from "../shared/api";
import { type ReactNode, useState } from "react";

import { Toggle } from "../../components/ui/toggle-group";
import { FEW, Search } from "../shared/parts";

/** Which skills something uses. */
export const Needs = ({
  items,
  value,
  onChange,
}: {
  items: Item[];
  value: string[];
  onChange: (needs: string[]) => void;
}) => (
  <Choices
    label="Skills"
    all={items
      .filter((item) => item.kind === "skill")
      .map(({ slug, title, description }) => ({
        id: slug,
        name: title || slug,
        about: `${slug} ${description}`,
      }))}
    value={value}
    onChange={onChange}
  />
);

/** Some of what there is, to turn on and off. */
export function Choices<T extends string | number>({
  label,
  all,
  value,
  onChange,
}: {
  label: string;
  /** What is said about each is only looked through. */
  all: { id: T; name: string; about: string; look?: ReactNode }[];
  value: T[];
  onChange: (value: T[]) => void;
}) {
  const [text, setText] = useState("");
  if (all.length === 0) return null;
  const many = all.length > FEW;
  const words = text.trim().toLowerCase();
  const matches = all
    .filter(
      (one) => !value.includes(one.id) && `${one.name} ${one.about}`.toLowerCase().includes(words),
    )
    .slice(0, FEW);
  // Of many, those that are on and the first that match.
  const shown = many ? [...all.filter((one) => value.includes(one.id)), ...matches] : all;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="font-medium text-sm">{label}</span>
      {many ? (
        <Search label={`Search ${label.toLowerCase()}`} value={text} onChange={setText} />
      ) : null}
      <div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
        {shown.map(({ id, name, look }) => (
          <Toggle
            key={id}
            size="sm"
            variant="outline"
            pressed={value.includes(id)}
            onPressedChange={(on) =>
              onChange(on ? [...value, id] : value.filter((one) => one !== id))
            }
          >
            {look}
            {name}
          </Toggle>
        ))}
      </div>
    </div>
  );
}

/** Asks before something is added that nobody who looks after the company's has seen. */
const trusted = (item: Item) =>
  item.mine ||
  item.role === "own" ||
  !(item.private || isUnverified(item)) ||
  confirm(
    `A colleague made this. It works with your files and connections${item.kind === "routine" ? "" : ", and they can change it later"}. Add it?`,
  );

/** Adds something, if one trusts it as it is now: the list can be from a while ago. */
export async function add(id: number): Promise<boolean> {
  if (!trusted(await api<Item>(`catalog/${id}`))) return false;
  await api(`catalog/${id}/mine`, "PUT");
  return true;
}

/** The names of the skills that something uses. */
export const needsOf = (item: Item, catalog: Catalog) =>
  item.needs.map(
    (slug) => catalog.items.find((one) => one.kind === "skill" && one.slug === slug)?.title || slug,
  );
