import { useNavigate } from "@tanstack/react-router";
import {
  ArrowLeftRightIcon,
  CircleUserIcon,
  LogOutIcon,
  MessageCircleHeartIcon,
} from "lucide-react";
import { useState } from "react";

import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../components/ui/menu";
import { api } from "../shared/api";
import { Initial } from "../shared/Avatar";
import { SendFeedback } from "./Feedback";
import { chooseMode, me } from "../shared/me";
import { failed } from "../shared/parts";

export const signOut = () =>
  void api("logout", "POST").then(() => location.assign("/login"), failed);

/** The person's name at the foot of the sidebar, and what is about them. */
export function AccountMenu() {
  const navigate = useNavigate();
  const [writing, setWriting] = useState(false);
  const name = me.name || me.email;
  return (
    <li className="w-full">
      <Menu>
        <MenuTrigger
          render={
            <button type="button" className="company-place" aria-label={`Account: ${name}`} />
          }
        >
          <Initial name={name} className="size-9 text-sm" />
        </MenuTrigger>
        <MenuPopup side="top" align="start" className="min-w-60">
          <div className="px-2 py-1.5 text-sm">
            <p className="truncate font-medium">{name}</p>
            <p className="truncate text-muted-foreground text-xs">{me.email}</p>
          </div>
          <MenuSeparator />
          <MenuItem data-goes onClick={() => void navigate({ to: "/you" })}>
            <CircleUserIcon />
            My account
          </MenuItem>
          <MenuItem onClick={() => setWriting(true)}>
            <MessageCircleHeartIcon />
            Send feedback
          </MenuItem>
          <MenuItem onClick={() => void chooseMode("advanced").catch(failed)}>
            <ArrowLeftRightIcon />
            Switch to advanced view
          </MenuItem>
          <MenuSeparator />
          <MenuItem onClick={signOut}>
            <LogOutIcon />
            Sign out
          </MenuItem>
        </MenuPopup>
      </Menu>
      {writing ? <SendFeedback onClose={() => setWriting(false)} /> : null}
    </li>
  );
}
