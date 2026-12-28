import { AppWindowIcon } from "lucide-react";
import { useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { api, type Audience, type RunningApp } from "../shared/api";
import {
  done,
  Empty,
  failed,
  FEW,
  FindPeople,
  List,
  Note,
  Search,
  Tile,
  useApi,
  useSome,
} from "../shared/parts";

/** Every app of the company. An administrator can stop one, or pass it on when its owner left. */
export function AppsTab() {
  const [apps, reload] = useApi<RunningApp[]>("admin/programs");
  const [text, setText] = useState("");
  const words = text.trim().toLowerCase();
  const [some, more] = useSome(
    (apps ?? []).filter((app) =>
      `${app.title} ${app.owner} ${app.ownerEmail}`.toLowerCase().includes(words),
    ),
    words,
  );
  if (!apps) return null;
  if (apps.length === 0) {
    return (
      <Empty icon={AppWindowIcon} title="No apps yet">
        People ask the assistant for one, such as a sign-up list or a small tracker. It appears
        here.
      </Empty>
    );
  }
  const act = (app: RunningApp, method: string, body: object | undefined, said: string) =>
    void api(`admin/programs/${app.id}`, method, body)
      .then(() => done(said), failed)
      .then(reload);
  return (
    <>
      {apps.length > FEW ? (
        <Search label="Search by app or person" value={text} onChange={setText} />
      ) : null}
      {some.length === 0 ? <Note>Nothing found.</Note> : null}
      <List>
        {some.map((app) => (
          <AppRow key={app.id} app={app} act={act} />
        ))}
      </List>
      {more}
    </>
  );
}

const OPENS: Record<Audience, string> = {
  private: "Only its owner opens it",
  people: "Chosen people open it",
  company: "Everyone in the company opens it",
  anyone: "",
};

function AppRow({
  app,
  act,
}: {
  app: RunningApp;
  act: (app: RunningApp, method: string, body: object | undefined, said: string) => void;
}) {
  const [giving, setGiving] = useState(false);
  const uses = [...app.reaches, ...(app.ai ? ["AI"] : [])].join(", ");
  return (
    <li className="px-4 text-sm">
      <details>
        <summary className="flex min-h-15 cursor-pointer items-center gap-3">
          <Tile icon={AppWindowIcon} name={app.title} hue={140} />
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{app.title}</span>
            <span className="block truncate text-muted-foreground text-xs">
              {app.owner || app.ownerEmail}
            </span>
          </span>
          {app.gone ? (
            <Badge variant="warning">Owner left</Badge>
          ) : app.off ? (
            <Badge variant="secondary">Off</Badge>
          ) : app.on ? (
            <Badge variant="success">Running</Badge>
          ) : null}
        </summary>
        <div className="flex flex-col gap-3 pb-4">
          <p className="text-muted-foreground">
            {OPENS[app.access]}. {uses ? `Uses ${uses}.` : "Uses nothing outside itself."}
            {app.alwaysOn ? " Always on." : ""} {app.off ? app.note : ""}
          </p>
          {giving ? (
            <FindPeople
              without={[app.ownerEmail]}
              onAdd={({ email, name }) => {
                setGiving(false);
                act(app, "PATCH", { owner: email }, `${name || email} has it now`);
              }}
            />
          ) : null}
          <div className="flex justify-end gap-2">
            <Button
              size="sm"
              variant="ghost-destructive"
              onClick={() =>
                confirm(`Delete ${app.title} and its data? This cannot be undone.`) &&
                act(app, "DELETE", undefined, "Deleted")
              }
            >
              Delete
            </Button>
            <Button size="sm" variant="outline" onClick={() => setGiving(!giving)}>
              Give to someone
            </Button>
            {app.gone ? null : (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  act(app, "PATCH", { off: !app.off }, app.off ? "Turned on" : "Turned off")
                }
              >
                {app.off ? "Turn on" : "Turn off"}
              </Button>
            )}
          </div>
        </div>
      </details>
    </li>
  );
}
