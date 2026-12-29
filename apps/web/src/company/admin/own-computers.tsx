import { Switch } from "../../components/ui/switch";
import { api } from "../shared/api";
import { failed, List, Row, useApi } from "../shared/parts";

/** Whether people may use their own computers from their other devices. */
export function OwnComputers() {
  const [settings, reload] = useApi<{ ownComputers: boolean | null }>("admin/settings");
  // Without an address for them there is nothing to turn on.
  if (typeof settings?.ownComputers !== "boolean") return null;
  return (
    <List>
      <Row>
        <label className="flex flex-1 cursor-pointer items-center justify-between gap-4">
          <span>
            <span className="block font-medium">Use computers from other devices</span>
            <span className="block text-muted-foreground">
              Each person allows it on their own computer.
            </span>
          </span>
          <Switch
            checked={settings.ownComputers}
            onCheckedChange={(ownComputers) =>
              void api("admin/settings", "PUT", { ownComputers }).then(reload, failed)
            }
          />
        </label>
      </Row>
    </List>
  );
}
