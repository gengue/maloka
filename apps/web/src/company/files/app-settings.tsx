import { type ReactNode, useState } from "react";

import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { type Audience, api, type Program } from "../shared/api";
import { when } from "../shared/format";
import { me } from "../shared/me";
import { done, failed, useApi } from "../shared/parts";

/** What an app may use, and its way back to an earlier version or earlier data. */
export function AppSettings({ id, access }: { id: string; access: Audience }) {
  const [app, reload] = useApi<Program>(`programs/${id}`);
  const [busy, setBusy] = useState(false);
  if (!app) return null;
  // One change at a time: each one sends all that is allowed, as it was when the page last asked.
  const change = (body: object, said = "Saved") => {
    setBusy(true);
    void api(`programs/${id}`, "PATCH", body)
      .then(() => done(said), failed)
      .then(reload)
      .then(() => setBusy(false));
  };
  const now = {
    hosts: app.hosts.filter((one) => one.allowed).map((one) => one.name),
    integrations: app.integrations.filter((one) => one.allowed).map((one) => one.name),
    ai: app.aiAllowed,
    alwaysOn: app.alwaysOnAllowed,
  };
  const allow = (more: Partial<typeof now>) => change({ allowed: { ...now, ...more } });
  const flip = (list: string[], name: string, on: boolean) =>
    on ? [...list, name] : list.filter((one) => one !== name);
  const asks = app.hosts.length + app.integrations.length > 0 || app.ai || app.alwaysOn;
  return (
    <>
      <div className="flex flex-col gap-1 text-sm">
        <Allow
          label="Turned on"
          detail={app.off ? app.note : ""}
          disabled={busy}
          on={!app.off}
          onChange={(on) => change({ off: !on }, on ? "Turned on" : "Turned off")}
        />
      </div>
      {asks ? (
        <div className="flex flex-col gap-1 text-sm">
          <span className="font-medium">What may it use?</span>
          {app.integrations.map((one) => (
            <Allow
              key={one.name}
              label={one.title}
              detail={
                one.private && access !== "private"
                  ? "Only works while nobody else can open the app"
                  : access === "private"
                    ? "Connection"
                    : "Everyone who opens the app uses it"
              }
              disabled={busy}
              on={one.allowed}
              onChange={(on) => allow({ integrations: flip(now.integrations, one.name, on) })}
            />
          ))}
          {app.hosts.map((one) => (
            <Allow
              key={one.name}
              label={one.name}
              detail="Can send data to this site"
              disabled={busy}
              on={one.allowed}
              onChange={(on) => allow({ hosts: flip(now.hosts, one.name, on) })}
            />
          ))}
          {app.ai ? (
            <Allow
              label="AI"
              detail={me.space ? "Counts as this team's usage" : "Counts as your usage"}
              disabled={busy}
              on={app.aiAllowed}
              onChange={(ai) => allow({ ai })}
            />
          ) : null}
          {app.alwaysOn ? (
            <Allow
              label="Always on"
              detail={(!app.off && app.note) || "Also runs while nobody has it open"}
              disabled={busy}
              on={app.alwaysOnAllowed}
              onChange={(alwaysOn) => allow({ alwaysOn })}
            />
          ) : null}
        </div>
      ) : null}
      {app.versions.length > 1 ? (
        <Earlier name="Earlier versions">
          {app.versions.map((one) => (
            <Back
              key={one.version}
              label={`Version ${one.version}`}
              at={one.at}
              current={one.version === app.version}
              action="Use"
              onClick={() =>
                confirm(`Use version ${one.version}? The data stays as it is now.`) &&
                change({ version: one.version }, `Version ${one.version} is in use`)
              }
            />
          ))}
        </Earlier>
      ) : null}
      {app.copies.length > 0 ? (
        <Earlier name="Earlier data">
          {app.copies.map((one) => (
            <Back
              key={one.name}
              label={COPIES[one.name] ?? "Daily copy"}
              at={one.at}
              action="Restore"
              onClick={() =>
                confirm(
                  `Go back to the data of ${when(one.at)}? What was entered since then goes away. You can undo this once.`,
                ) && change({ copy: one.name }, "Data restored")
              }
            />
          ))}
        </Earlier>
      ) : null}
    </>
  );
}

const COPIES: Record<string, string> = {
  "before-update": "Before the last update",
  "before-restore": "Before the last restore",
  "unfinished-restore": "Before the restore that did not finish",
};

const Allow = ({
  label,
  detail,
  disabled,
  on,
  onChange,
}: {
  label: string;
  detail: string;
  disabled: boolean;
  on: boolean;
  onChange: (on: boolean) => void;
}) => (
  <label className="flex min-h-10 items-center gap-3">
    <span className="min-w-0 flex-1">
      <span className="block truncate">{label}</span>
      {detail ? <span className="block text-muted-foreground text-xs">{detail}</span> : null}
    </span>
    <Switch aria-label={label} disabled={disabled} checked={on} onCheckedChange={onChange} />
  </label>
);

const Earlier = ({ name, children }: { name: string; children: ReactNode }) => (
  <details className="text-sm">
    <summary className="cursor-pointer font-medium">{name}</summary>
    <ul className="mt-1 max-h-52 overflow-y-auto">{children}</ul>
  </details>
);

const Back = ({
  label,
  at,
  current = false,
  action,
  onClick,
}: {
  label: string;
  at: string;
  current?: boolean;
  action: string;
  onClick: () => void;
}) => (
  <li className="flex min-h-9 items-center gap-3">
    <span className="flex-1">{label}</span>
    <span className="text-muted-foreground text-xs">{current ? "In use" : when(at)}</span>
    {current ? null : (
      <Button size="xs" variant="outline" aria-label={`${action}: ${label}`} onClick={onClick}>
        {action}
      </Button>
    )}
  </li>
);
