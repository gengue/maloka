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

export const signOut = () =>
  void api("logout", "POST").then(() => location.assign("/login"), failed);

/** The person at the foot of the sidebar. Behind the name, what is about them. */
export function AccountMenu() {
  const navigate = useNavigate();
  const [telling, setTelling] = useState(false);
  const name = me.name || me.email;
  const less = [
    { name: "Send feedback", icon: MessageCircleHeartIcon, go: () => setTelling(true) },
    {
      name: "Advanced view",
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
          <ChevronsUpDownIcon className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
        </MenuTrigger>
        <MenuPopup side="top" align="start" className="w-(--anchor-width) min-w-60">
          {myPages()
            .filter((page) => !DOCK.includes(page))
            .toReversed()
            .map(({ to, name: page, icon: Icon }) => (
              <MenuItem key={to} data-goes onClick={() => void navigate({ to })}>
                <Icon />
                <span className="flex-1">{page}</span>
                {to === "/admin" && me.waiting > 0 ? <Waiting /> : null}
              </MenuItem>
            ))}
          <MenuSeparator />
          {less.map(({ name: what, icon: Icon, go }) => (
            <MenuItem key={what} onClick={go}>
              <Icon />
              {what}
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu>
      {telling ? <SendFeedback onClose={() => setTelling(false)} /> : null}
    </>
  );
}
