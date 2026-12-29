import { useNavigate } from "@tanstack/react-router";
import { ArrowLeftRightIcon, Building2Icon } from "lucide-react";

import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../../components/ui/sidebar";
import { UpdateButton } from "../chat/update-button";
import { CompanyLogo } from "../shared/logo";
import { chooseMode, me } from "../shared/me";
import { myPages } from "../shared/pages";
import { failed, Hint } from "../shared/parts";
import { SpaceMenu } from "./space-menu";

/** What the company adds, for those who use T3 Code's own sidebar. */
export function CompanyMenu() {
  const navigate = useNavigate();
  return (
    <>
      <UpdateButton />
      <SidebarMenu>
        <SpaceMenu />
        <SidebarMenuItem>
          <Menu>
            <MenuTrigger render={<SidebarMenuButton />}>
              {me.company.logo ? <CompanyLogo className="h-4 max-w-16" /> : <Building2Icon />}
              <span className="flex-1 truncate">{me.company.name || "Company"}</span>
              {me.waiting > 0 ? <Waiting /> : null}
            </MenuTrigger>
            <MenuPopup side="top" align="start">
              {myPages().map(({ to, name }) => (
                <MenuItem key={to} onClick={() => void navigate({ to })}>
                  {name}
                </MenuItem>
              ))}
            </MenuPopup>
          </Menu>
        </SidebarMenuItem>
        <ViewSwitch />
      </SidebarMenu>
    </>
  );
}

/** Always in sight, so that nobody is stuck in the view they tried. */
function ViewSwitch() {
  return (
    <SidebarMenuItem>
      <SidebarMenuButton onClick={() => void chooseMode("simple").catch(failed)}>
        <ArrowLeftRightIcon />
        <span>Switch to simple view</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

/** How many proposals wait for this person. */
export const Waiting = () => (
  <Hint text="Waiting for your review">
    <span className="rounded-full bg-primary px-1.5 text-primary-foreground text-xs tabular-nums">
      {me.waiting}
    </span>
  </Hint>
);
