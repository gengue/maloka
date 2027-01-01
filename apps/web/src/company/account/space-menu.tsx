import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { useNavigate } from "@tanstack/react-router";
import {
  CheckIcon,
  ChevronsUpDownIcon,
  PlusIcon,
  SettingsIcon,
  UserIcon,
  UsersIcon,
} from "lucide-react";
import { type CSSProperties, type ReactNode, useState } from "react";

import { Input } from "../../components/ui/input";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSearchInput,
  MenuSeparator,
  MenuTrigger,
} from "../../components/ui/menu";
import { SidebarMenuButton, SidebarMenuItem } from "../../components/ui/sidebar";
import { cn } from "../../lib/utils";
import { api, enter } from "../shared/api";
import { CompanyLogo, Logo } from "../shared/logo";
import { me } from "../shared/me";
import { failed, FormDialog, Labeled } from "../shared/parts";

const RECENT = "company:recent-spaces";
/** From here on the list needs a search and the last ones on top. */
const MANY = 8;

const recent = (): number[] => JSON.parse(localStorage.getItem(RECENT) ?? "[]") as number[];

function go(id: number | null) {
  if (id === (me.space?.id ?? null)) return;
  if (id !== null)
    localStorage.setItem(
      RECENT,
      JSON.stringify([id, ...recent().filter((one) => one !== id)].slice(0, 3)),
    );
  enter(id);
}

type Place = { id: number | null; name: string };

/** The company, one's own chats and those of each team, for a menu. */
function SpaceItems({ onCreate }: { onCreate: () => void }) {
  const navigate = useNavigate();
  const [text, setText] = useState("");
  const words = text.trim().toLowerCase();
  const many = me.spaces.length >= MANY;
  const last = recent().flatMap((id) => me.spaces.find((one) => one.id === id) ?? []);
  const found = me.spaces.filter((one) => one.name.toLowerCase().includes(words));
  const line = (place: Place) => (
    <MenuItem
      key={place.id}
      className="min-h-9 hover:bg-accent sm:min-h-9"
      onClick={() => go(place.id)}
    >
      <PlaceMark place={place} />
      <span className="flex-1 truncate">{place.name}</span>
      {place.id === (me.space?.id ?? null) ? <CheckIcon aria-label="You are here" /> : null}
    </MenuItem>
  );
  const places = (
    <>
      {words ? null : line(PERSONAL)}
      {many && !words && last.length > 0 ? (
        <>
          <Label>Recent</Label>
          {last.map(line)}
          <Label>All teams</Label>
        </>
      ) : null}
      <div className="max-h-80 overflow-y-auto">{found.map(line)}</div>
      {words && found.length === 0 ? (
        <p className="px-2 py-1.5 text-muted-foreground text-sm">Nothing found.</p>
      ) : null}
      <MenuSeparator />
      {me.space ? (
        <MenuItem onClick={() => void navigate({ to: "/team" })}>
          <SettingsIcon />
          Team settings
        </MenuItem>
      ) : null}
      <MenuItem onClick={onCreate}>
        <PlusIcon />
        New team
      </MenuItem>
    </>
  );
  return (
    <>
      {many ? (
        <MenuSearchInput
          autoFocus
          render={<MenuPrimitive.Input />}
          aria-label="Find a team"
          placeholder="Find a team"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      ) : null}
      {many ? <MenuPrimitive.List>{places}</MenuPrimitive.List> : places}
    </>
  );
}

export const PERSONAL: Place = { id: null, name: "Personal" };

const Label = ({ children }: { children: string }) => (
  <p className="px-2 pt-2 pb-1 font-medium text-muted-foreground text-xs">{children}</p>
);

/** The first letters of a team on a color of its own. For one's own chats, the company. */
export function PlaceMark({ place, className }: { place: Place; className?: string }) {
  if (place.id === null)
    return me.company.logo ? (
      <CompanyLogo className={cn("h-6 max-w-16", className)} />
    ) : (
      <Logo className={cn("size-6 p-0.5 text-foreground dark:text-primary", className)} />
    );
  const [first = "", second] = place.name.split(/\s+/);
  return (
    <span
      aria-hidden
      className={cn(
        "company-team flex size-6 shrink-0 items-center justify-center rounded-lg font-bold text-2xs tracking-tight",
        className,
      )}
      // The golden angle: teams made one after the other never look alike.
      style={{ "--hue": (place.id * 137.5) % 360 } as CSSProperties}
    >
      {second ? first.slice(0, 1) + second.slice(0, 1).toUpperCase() : first.slice(0, 2)}
    </span>
  );
}

/** Where one is, at the top of the simple sidebar. A click goes to a team's chats and back. */
export function SpaceSwitcher() {
  const [creating, setCreating] = useState(false);
  const place = me.space ?? PERSONAL;
  const company = me.company.name || me.product;
  // Many logos are the name already.
  const name = me.spaces.length > 0 ? place.name : me.company.logo ? me.company.name : company;
  return (
    <>
      <Spaces>
        <MenuTrigger
          render={
            <button type="button" className="company-place" aria-label={`Team: ${place.name}`} />
          }
        >
          <PlaceMark place={place} />
          {name ? <span className="truncate font-semibold tracking-tight">{name}</span> : null}
          <ChevronsUpDownIcon className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
        </MenuTrigger>
        <MenuPopup align="start" className="w-64">
          <p className="truncate px-2 pt-1.5 pb-1 font-medium text-muted-foreground text-xs">
            {company}
          </p>
          <SpaceItems onCreate={() => setCreating(true)} />
        </MenuPopup>
      </Spaces>
      {creating ? <NewSpace onClose={() => setCreating(false)} /> : null}
    </>
  );
}

/** The teams, where the menu is about something else first. */
export const TeamItems = () =>
  me.spaces.map((space) => (
    <MenuItem
      key={space.id}
      className="min-h-9 hover:bg-accent sm:min-h-9"
      onClick={() => go(space.id)}
    >
      <PlaceMark place={space} />
      <span className="flex-1 truncate">{space.name}</span>
    </MenuItem>
  ));

/** With many, one can write to find one, and the arrows still go through them. */
const Spaces = ({ children }: { children: ReactNode }) =>
  me.spaces.length < MANY ? (
    <Menu>{children}</Menu>
  ) : (
    <MenuPrimitive.FilterProvider filter={null}>
      <Menu>{children}</Menu>
    </MenuPrimitive.FilterProvider>
  );

/** The same in T3 Code's own sidebar. */
export function SpaceMenu() {
  const [creating, setCreating] = useState(false);
  return (
    <SidebarMenuItem>
      <Spaces>
        <MenuTrigger render={<SidebarMenuButton aria-label="Switch team" />}>
          {me.space ? <UsersIcon /> : <UserIcon />}
          <span className="flex-1 truncate">{me.space?.name ?? "Personal"}</span>
          <ChevronsUpDownIcon className="opacity-60" />
        </MenuTrigger>
        <MenuPopup align="start" className="w-64">
          <SpaceItems onCreate={() => setCreating(true)} />
        </MenuPopup>
      </Spaces>
      {creating ? <NewSpace onClose={() => setCreating(false)} /> : null}
    </SidebarMenuItem>
  );
}

export function NewSpace({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState("");
  return (
    <FormDialog
      title="New team"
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
