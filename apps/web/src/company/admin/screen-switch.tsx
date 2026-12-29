import { Switch } from "../../components/ui/switch";
import type { Person } from "../shared/api";
import type { Act } from "./people";

/** An administrator's switch for someone's screen. */
export function ScreenSwitch({ person, act }: { person: Person; act: Act }) {
  if (person.space) return null;
  return (
    <label className="flex cursor-pointer items-center gap-3">
      <Switch
        checked={person.screen}
        onCheckedChange={(on) => void act(`people/${person.id}/screen`, "PUT", { on })}
      />
      <span>
        Virtual screen (optional)
        <span className="block text-muted-foreground text-xs">
          Lets their assistant use a browser and office programs. Uses much more memory.
        </span>
      </span>
    </label>
  );
}
