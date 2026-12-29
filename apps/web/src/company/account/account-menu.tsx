import { useNavigate } from "@tanstack/react-router";
import {
  ArrowLeftRightIcon,
  ChevronsUpDownIcon,
  LogOutIcon,
  MessageCircleHeartIcon,
} from "lucide-react";
import { useState } from "react";

import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../components/ui/menu";
import { api } from "../shared/api";
import { Initial } from "../shared/avatar";
import { Waiting } from "./company-menu";
import { SendFeedback } from "./feedback";
import { chooseMode, me } from "../shared/me";
import { DOCK, myPages } from "../shared/pages";
import { failed } from "../shared/parts";
import { NewSpace, SpaceItems } from "./space-menu";

export const signOut = () =>
  void api("logout", "POST").then(() => location.assign("/login"), failed);

/** The person at the foot of the sidebar. Behind the name: the spaces, the pages used less, and what is about them. */
export function AccountMenu() {
  const navigate = useNavigate();
  const [open, setOpen] = useState<"feedback" | "space" | null>(null);
  const close = () => setOpen(null);
  const name = me.name || me.email;
  const less = [
    { name: "Send feedback", icon: MessageCircleHeartIcon, go: () => setOpen("feedback") },
    {
      name: "Switch to advanced view",
      icon: ArrowLeftRightIcon,
      go: () => void chooseMode("advanced").catch(failed),
    },
    { name: "Sign out", icon: LogOutIcon, go: signOut },
  ];
  return (
    <>
      <Menu>
        <MenuTrigger
          render={<button type="button" className="company-foot" aria-label={`Account: ${name}`} />}
        >
          <Initial name={name} className="size-8 text-sm" />
          <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
          {me.content && me.waiting > 0 ? <Waiting /> : null}
          <span className="max-w-24 truncate text-sidebar-muted-foreground text-xs">
            {me.space?.name ?? "Personal"}
          </span>
          <ChevronsUpDownIcon className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
        </MenuTrigger>
        <MenuPopup side="top" align="start" className="w-(--anchor-width) min-w-60">
          <SpaceItems onCreate={() => setOpen("space")} />
          <MenuSeparator />
          {myPages()
            .filter((page) => !DOCK.includes(page))
            .map(({ to, name: page, icon: Icon }) => (
              <MenuItem key={to} data-goes onClick={() => void navigate({ to })}>
                <Icon />
                <span className="flex-1">{page}</span>
                {to === "/admin" && me.waiting > 0 ? <Waiting /> : null}
              </MenuItem>
            ))}
          <MenuSeparator />
          <div className="flex">
            {less.map(({ name: what, icon: Icon, go }) => (
              <MenuItem
                key={what}
                aria-label={what}
                label={what}
                title={what}
                className="flex-1 justify-center"
                onClick={go}
              >
                <Icon />
              </MenuItem>
            ))}
          </div>
        </MenuPopup>
      </Menu>
      {open === "feedback" ? <SendFeedback onClose={close} /> : null}
      {open === "space" ? <NewSpace onClose={close} /> : null}
    </>
  );
}
