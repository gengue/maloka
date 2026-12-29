import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ThreadId } from "@t3tools/contracts/baseSchemas";
import { Link } from "@tanstack/react-router";
import { EllipsisIcon, MailIcon } from "lucide-react";
import { useEffect } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Switch } from "../../components/ui/switch";
import { api, currentSpace } from "../shared/api";
import { hueOf } from "../shared/avatar";
import { failed, Labeled, Row, Tile, useApi, useEvery } from "../shared/parts";

/** Which emails. Empty is all of them. */
export type MailFilter = { from: string; subject: string };
export type MailAutomation = {
  id: number;
  title: string;
  text: string;
  mail: MailFilter;
  on: boolean;
  trouble: string;
  state: "" | "working" | "done" | "failed";
  /** Of its last run. */
  chat: string;
};
export type Mail = {
  /** 0 if the company has no Gmail. */
  connector: number;
  connected: boolean;
  automations: MailAutomation[];
};

const inWords = ({ from, subject }: MailFilter) =>
  `${from ? `Emails from ${from}` : "Every email"}${subject ? ` with "${subject}"` : ""}`;

export const saveMail = (one: Pick<MailAutomation, "title" | "text" | "mail">, id?: number) =>
  api(id === undefined ? "mail" : `mail/${id}`, id === undefined ? "POST" : "PUT", {
    title: one.title,
    text: one.text,
    ...one.mail,
  });

/** In a tab of its own: what one was writing stays here. */
function Connect({ connector, label }: { connector: number; label: string }) {
  const space = currentSpace();
  return (
    <Button
      size="sm"
      variant="outline"
      render={
        <a
          href={`/company/connectors/${connector}/sign-in${space === null ? "" : `?space=${space}`}`}
          target="_blank"
          rel="noreferrer"
        />
      }
    >
      {label}
    </Button>
  );
}

/** Whoever comes back from signing in finds it done. */
export function useMail() {
  const [mail, reload] = useApi<Mail>("mail");
  useEvery(30, reload);
  const waits = mail !== undefined && mail.connector !== 0 && !mail.connected;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sign-in is in another tab, and coming back is how the browser tells
  useEffect(() => {
    if (!waits) return;
    const look = () => void reload();
    addEventListener("focus", look);
    return () => removeEventListener("focus", look);
  }, [waits, reload]);
  return [mail, reload] as const;
}

export function MailRow({
  one,
  connector,
  environmentId,
  onEdit,
  onChanged,
}: {
  one: MailAutomation;
  connector: number;
  environmentId: EnvironmentId;
  onEdit: () => void;
  onChanged: () => void;
}) {
  const chat = one.chat ? { environmentId, threadId: ThreadId.make(one.chat) } : undefined;
  return (
    <Row>
      <Tile icon={MailIcon} hue={hueOf(one.title)} />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{one.title}</p>
        <p className="truncate text-muted-foreground text-xs">
          {inWords(one.mail)}
          {one.on ? "" : " · Paused"}
        </p>
        {one.trouble ? (
          <p className="text-destructive text-xs">{one.trouble}</p>
        ) : one.state === "failed" && chat ? (
          <Link
            to="/$environmentId/$threadId"
            params={chat}
            className="text-destructive text-xs underline"
          >
            The last run failed.
          </Link>
        ) : null}
      </div>
      {one.trouble && connector !== 0 ? <Connect connector={connector} label="Connect" /> : null}
      <Switch
        aria-label={one.title}
        checked={one.on}
        onCheckedChange={(on) =>
          void api(`mail/${one.id}/on`, "PUT", { on }).then(onChanged, failed)
        }
      />
      <Menu>
        <MenuTrigger
          render={<Button size="icon-sm" variant="ghost" aria-label={`Menu: ${one.title}`} />}
        >
          <EllipsisIcon />
        </MenuTrigger>
        <MenuPopup align="end">
          {chat ? (
            <MenuItem render={<Link to="/$environmentId/$threadId" params={chat} />}>
              Open last chat
            </MenuItem>
          ) : null}
          <MenuItem onClick={onEdit}>Edit</MenuItem>
          <MenuItem
            variant="destructive"
            onClick={() => void api(`hooks/${one.id}`, "DELETE").then(onChanged, failed)}
          >
            Delete
          </MenuItem>
        </MenuPopup>
      </Menu>
    </Row>
  );
}

/** Which emails start it. */
export function MailFields({
  mail,
  value,
  onChange,
}: {
  mail: Mail;
  value: MailFilter;
  onChange: (value: MailFilter) => void;
}) {
  if (!mail.connected) {
    return (
      <div>
        <Connect connector={mail.connector} label="Connect Gmail" />
      </div>
    );
  }
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Labeled label="From" className="min-w-48 flex-1">
          <Input
            maxLength={2000}
            placeholder="Anyone"
            value={value.from}
            onChange={(event) => onChange({ ...value, from: event.target.value })}
          />
        </Labeled>
        <Labeled label="Subject" className="min-w-48 flex-1">
          <Input
            maxLength={200}
            placeholder="Anything"
            value={value.subject}
            onChange={(event) => onChange({ ...value, subject: event.target.value })}
          />
        </Labeled>
      </div>
      <Whose />
    </>
  );
}

function Whose() {
  const [of] = useApi<{ emailAddress: string }>("mail/address");
  return <span className="min-h-4 text-muted-foreground text-xs">{of?.emailAddress}</span>;
}
