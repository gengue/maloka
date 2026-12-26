import { useNavigate } from "@tanstack/react-router";
import { CheckIcon, ChevronsUpDownIcon, PlusIcon, UserIcon, UsersIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../components/ui/menu";
import { SidebarMenuButton, SidebarMenuItem } from "../../components/ui/sidebar";
import { api, enter } from "../shared/api";
import { me } from "../shared/me";
import { failed, Labeled } from "../shared/parts";

/** Goes from one's own chats to a team's and back. `row` is for T3 Code's own sidebar. */
export function SpaceMenu({ row = false }: { row?: boolean }) {
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const here = me.space?.id ?? null;
  const places = [{ id: null, name: "Personal" }, ...me.spaces];
  return (
    <SidebarMenuItem>
      <Menu>
        {row ? (
          <MenuTrigger render={<SidebarMenuButton aria-label="Switch team space" />}>
            {here === null ? <UserIcon /> : <UsersIcon />}
            <span className="flex-1 truncate">{me.space?.name ?? "Personal"}</span>
            <ChevronsUpDownIcon className="opacity-60" />
          </MenuTrigger>
        ) : (
          <MenuTrigger
            render={
              <button type="button" className="company-place mb-2" aria-label="Switch team space" />
            }
          >
            <span className="company-space relative flex size-10 items-center justify-center rounded-2xl font-semibold">
              {me.space ? me.space.name.slice(0, 2) : <UserIcon className="size-5" />}
              <ChevronsUpDownIcon className="-right-1 -bottom-1 absolute size-4 rounded-full bg-sidebar p-0.5" />
            </span>
            <span className="w-full truncate text-center">{me.space?.name ?? "Personal"}</span>
          </MenuTrigger>
        )}
        <MenuPopup align="start" className="min-w-56">
          {places.map((place) => (
            <MenuItem key={place.id} onClick={() => place.id === here || enter(place.id)}>
              {place.id === null ? <UserIcon /> : <UsersIcon />}
              <span className="flex-1 truncate">{place.name}</span>
              {place.id === here ? <CheckIcon aria-label="You are here" /> : null}
            </MenuItem>
          ))}
          <MenuSeparator />
          {me.space ? (
            <MenuItem onClick={() => void navigate({ to: "/team" })}>
              <UsersIcon />
              Members and settings
            </MenuItem>
          ) : null}
          <MenuItem onClick={() => setCreating(true)}>
            <PlusIcon />
            New team space
          </MenuItem>
        </MenuPopup>
      </Menu>
      {creating ? <NewSpace onClose={() => setCreating(false)} /> : null}
    </SidebarMenuItem>
  );
}

function NewSpace({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => open || onClose()}>
      <DialogPopup>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            setBusy(true);
            api<{ id: number }>("spaces", "POST", { name }).then(
              ({ id }) => enter(id, "/team"),
              (error) => {
                setBusy(false);
                failed(error);
              },
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>New team space</DialogTitle>
            <DialogDescription>
              One assistant for your team, with shared chats, files and automations.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <Labeled label="Name">
              <Input
                autoFocus
                required
                maxLength={80}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            </Labeled>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              Create
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
