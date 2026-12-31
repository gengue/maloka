import { api, isUnverified, type Catalog, type Item } from "../shared/api";
import { useState } from "react";

import { Toggle } from "../../components/ui/toggle-group";
import { FEW, Search } from "../shared/parts";

/** Which skills something uses. */
export function Needs({
  items,
  value,
  onChange,
}: {
  items: Item[];
  value: string[];
  onChange: (needs: string[]) => void;
}) {
  const [text, setText] = useState("");
  const skills = items.filter((item) => item.kind === "skill");
  if (skills.length === 0) return null;
  const many = skills.length > FEW;
  const words = text.trim().toLowerCase();
  const matches = skills
    .filter(
      (skill) =>
        !value.includes(skill.slug) &&
        `${skill.title} ${skill.slug} ${skill.description}`.toLowerCase().includes(words),
    )
    .slice(0, FEW);
  // Of many, those it uses and the first that match.
  const shown = many
    ? [...skills.filter((skill) => value.includes(skill.slug)), ...matches]
    : skills;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="font-medium text-sm">Skills</span>
      {many ? <Search label="Search skills" value={text} onChange={setText} /> : null}
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Skills">
        {shown.map((skill) => (
          <Toggle
            key={skill.slug}
            size="sm"
            variant="outline"
            pressed={value.includes(skill.slug)}
            onPressedChange={(on) =>
              onChange(on ? [...value, skill.slug] : value.filter((slug) => slug !== skill.slug))
            }
          >
            {skill.title || skill.slug}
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
