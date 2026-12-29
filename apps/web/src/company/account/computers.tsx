import { EllipsisIcon, LaptopIcon, PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Switch } from "../../components/ui/switch";
import { AddComputer } from "../chat/add-computer";
import { canServeOthers } from "../chat/computer";
import {
  allowHere,
  type Computer,
  type Computers as Listed,
  lookForComputers,
  useComputers,
} from "../chat/computers";
import { useStartOn } from "../chat/devices";
import { api } from "../shared/api";
import { offlineSince, when } from "../shared/format";
import { me } from "../shared/me";
import { Dot, failed, List, Row, Section, useApi } from "../shared/parts";

const lastUse = ({ usedAt, createdAt }: Computer) =>
  usedAt ? `Last used: ${when(usedAt)}` : `Signed in: ${when(createdAt)}`;

const signOut = (path: string, reload: () => Promise<void>) =>
  confirm("Sign out this computer? The assistant stops working there.") &&
  void api(path, "DELETE").then(reload, failed);

/** The computers where one is signed in to the app. */
export function Computers() {
  const { offered, list } = useComputers();
  const [adding, setAdding] = useState(false);
  const start = useStartOn();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the company's server when the page opens
  useEffect(() => void lookForComputers(), []);
  if (!offered && list.length === 0) return null;
  return (
    <Section title="Computers">
      {list.length > 0 ? (
        <List>
          {list
            .toSorted((a, b) => Number(b.this) - Number(a.this))
            .map((one) => (
              <Mine key={one.id} computer={one} offered={offered} />
            ))}
        </List>
      ) : null}
      {offered ? (
        <Button className="self-start" size="sm" variant="outline" onClick={() => setAdding(true)}>
          <PlusIcon />
          Add a computer
        </Button>
      ) : null}
      {adding ? <AddComputer onClose={() => setAdding(false)} onStart={start} /> : null}
    </Section>
  );
}

function Mine({ computer, offered }: { computer: Computer; offered: boolean }) {
  const { id, name, remote, ready } = computer;
  const [renaming, setRenaming] = useState(false);
  const [busy, setBusy] = useState(false);
  const patch = (what: Partial<Computer>) =>
    api(`computers/${id}`, "PATCH", what).then(lookForComputers, failed);
  const rename = (next: string) => {
    setRenaming(false);
    if (next !== "" && next !== name) void patch({ name: next });
  };
  const allow = (on: boolean) => {
    setBusy(true);
    void allowHere(computer, on)
      .catch(failed)
      .finally(() => setBusy(false));
  };
  const used = offered && remote && !computer.this;
  return (
    <Row>
      <LaptopIcon className="size-4 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        {renaming ? (
          <Input
            autoFocus
            size="sm"
            aria-label="Name"
            defaultValue={name}
            maxLength={60}
            onFocus={(event) => event.target.select()}
            onBlur={(event) => rename(event.target.value.trim())}
            onKeyDown={(event) => {
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key === "Escape") setRenaming(false);
            }}
          />
        ) : (
          <p className="truncate font-medium">{name}</p>
        )}
        <p className="truncate text-muted-foreground text-xs">
          {computer.this
            ? "This computer"
            : offered && !ready
              ? `Update ${me.product} there`
              : used
                ? computer.online
                  ? "Online"
                  : offlineSince(computer.usedAt)
                : lastUse(computer)}
        </p>
      </div>
      {computer.this && offered && ready && canServeOthers ? (
        <label className="flex cursor-pointer items-center gap-3 text-muted-foreground text-xs">
          Use from other devices
          <Switch checked={remote} disabled={busy} onCheckedChange={allow} />
        </label>
      ) : null}
      {used ? <Dot on={computer.online} /> : null}
      <Menu>
        <MenuTrigger
          render={<Button size="icon-sm" variant="ghost" aria-label={`Menu: ${name}`} />}
        >
          <EllipsisIcon />
        </MenuTrigger>
        <MenuPopup align="end">
          <MenuItem onClick={() => setRenaming(true)}>Rename</MenuItem>
          {used ? (
            <MenuItem onClick={() => void patch({ remote: false })}>Turn off</MenuItem>
          ) : null}
          <MenuItem
            variant="destructive"
            onClick={() => signOut(`computers/${id}`, lookForComputers)}
          >
            Sign out
          </MenuItem>
        </MenuPopup>
      </Menu>
    </Row>
  );
}

/** Those of another person, for an administrator. */
export function ComputersOf({ person }: { person: number }) {
  const path = `admin/people/${person}/computers`;
  const [computers, reload] = useApi<Listed>(path);
  if (!computers?.list.length) return null;
  return (
    <Section title="Computers">
      <List>
        {computers.list.map((one) => (
          <Row key={one.id}>
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{one.name}</p>
              <p className="truncate text-muted-foreground text-xs">{lastUse(one)}</p>
            </div>
            <Button
              size="sm"
              variant="ghost-destructive"
              onClick={() => signOut(`${path}/${one.id}`, reload)}
            >
              Sign out
            </Button>
          </Row>
        ))}
      </List>
    </Section>
  );
}
