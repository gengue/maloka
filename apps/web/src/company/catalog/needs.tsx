import type { Item } from "../shared/api";
import { Toggle } from "../../components/ui/toggle-group";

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
  const skills = items.filter((item) => item.kind === "skill");
  if (skills.length === 0) return null;
  return (
    <div className="flex flex-col gap-1.5">
      <span className="font-medium text-sm">Skills</span>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Skills">
        {skills.map((skill) => (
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
