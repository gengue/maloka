import { useState } from "react";

import { Switch } from "../../components/ui/switch";
import { api } from "../shared/api";
import { me } from "../shared/me";
import { failed, List, Row } from "../shared/parts";

const possible = () => me.notices.how !== "" || me.notices.first !== "";

/** Whether the assistant writes to the person: what an automation answered, and when a chat waits for them. */
export function NotifyMe() {
  const { how, first } = me.notices;
  const [on, setOn] = useState(me.notices.on);
  if (!possible()) return null;
  const change = (next: boolean) =>
    api("notices", "PUT", { on: next }).then(() => {
      me.notices.on = next;
      setOn(next);
    }, failed);
  return (
    <Row>
      <div className="min-w-0 flex-1">
        <p>Notify me</p>
        <p className="text-muted-foreground text-xs">
          {how === ""
            ? `First write to "${first}" in Google Chat, so it can write to you.`
            : `By ${how}`}
        </p>
      </div>
      <Switch aria-label="Notify me" checked={on} onCheckedChange={(next) => void change(next)} />
    </Row>
  );
}

export const NotifyMeAlone = () =>
  possible() ? (
    <List>
      <NotifyMe />
    </List>
  ) : null;
