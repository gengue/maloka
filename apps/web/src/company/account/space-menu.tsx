import { useNavigate } from "@tanstack/react-router";
import {
  CheckIcon,
  ChevronsUpDownIcon,
  PlusIcon,
  SettingsIcon,
  UserIcon,
  UsersIcon,
} from "lucide-react";
import { useState } from "react";

import { Input } from "../../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { SidebarMenuButton, SidebarMenuItem } from "../../components/ui/sidebar";
import { api, enter } from "../shared/api";
import { me } from "../shared/me";
import { failed, FormDialog, Labeled } from "../shared/parts";

/** One's own chats and those of each team, for a menu. */
export function SpaceItems({ onCreate }: { onCreate: () => void }) {
  const navigate = useNavigate();
  const here = me.space?.id ?? null;
  return (
    <>
      {[{ id: null, name: "Personal" }, ...me.spaces].map((place) => (
        <MenuItem key={place.id} onClick={() => place.id === here || enter(place.id)}>
          {place.id === null ? <UserIcon /> : <UsersIcon />}
          <span className="flex-1 truncate">{place.name}</span>
          {place.id === here ? <CheckIcon aria-label="You are here" /> : null}
        </MenuItem>
      ))}
      {me.space ? (
        <MenuItem onClick={() => void navigate({ to: "/team" })}>
          <SettingsIcon />
          Members and settings
        </MenuItem>
      ) : null}
      <MenuItem onClick={onCreate}>
        <PlusIcon />
        New team space
      </MenuItem>
    </>
  );
}

/** Goes from one's own chats to a team's and back, in T3 Code's own sidebar. */
export function SpaceMenu() {
  const [creating, setCreating] = useState(false);
  return (
    <SidebarMenuItem>
      <Menu>
        <MenuTrigger render={<SidebarMenuButton aria-label="Switch team space" />}>
          {me.space ? <UsersIcon /> : <UserIcon />}
          <span className="flex-1 truncate">{me.space?.name ?? "Personal"}</span>
          <ChevronsUpDownIcon className="opacity-60" />
        </MenuTrigger>
        <MenuPopup align="start" className="min-w-56">
          <SpaceItems onCreate={() => setCreating(true)} />
        </MenuPopup>
      </Menu>
      {creating ? <NewSpace onClose={() => setCreating(false)} /> : null}
    </SidebarMenuItem>
  );
}

export function NewSpace({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  return (
    <FormDialog
      title="New team space"
      about="One assistant for your team, with shared chats, files and automations."
      submit="Create"
      onSubmit={async () => {
        const { id } = await api<{ id: number }>("spaces", "POST", { name });
        try {
          enter(id, "/team");
        } catch (error) {
          failed(error);
        }
        // It is made, also if the page cannot move on: a second click would make a second one.
        await new Promise(() => {});
      }}
      onClose={onClose}
    >
      <Labeled label="Name">
        <Input
          autoFocus
          required
          maxLength={80}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </Labeled>
    </FormDialog>
  );
}
