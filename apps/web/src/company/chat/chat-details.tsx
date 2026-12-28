import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import {
  BotIcon,
  EllipsisIcon,
  FilesIcon,
  GlobeIcon,
  type LucideIcon,
  MessagesSquareIcon,
  MonitorIcon,
  WalletIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { ThreadDetailsControl } from "../../components/chat/ThreadDetailsControl";
import { THREAD_DETAILS_PANEL_ICON_CLASS } from "../../components/chat/threadDetailsPanelStyles";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { cn } from "../../lib/utils";
import { useThreadPreviewState } from "../../previewStateStore";
import { useQuietThreadShell } from "../../state/entities";
import { me } from "../shared/me";
import { PlaceHelp, usePlace } from "./place";

/** What opens beside the chat. Without a function, it cannot open now. */
export type OpenBeside = Record<
  "browser" | "screen" | "helpers" | "files" | "sideChat",
  (() => void) | undefined
>;

/** The first part of a chat's details: where it works, its files and what is open or at work. The rest is in a menu. */
export function ChatDetails({
  chat,
  open,
}: {
  chat: ScopedThreadRef;
  open: OpenBeside | undefined;
}) {
  const navigate = useNavigate();
  const spent = Math.max(0, ...me.limits.map((limit) => limit.used));
  const place = usePlace(chat.environmentId);
  const working = useQuietThreadShell(chat)?.runningSubagentCount ?? 0;
  const pages = Object.keys(useThreadPreviewState(chat).sessions).length;
  const parts: Part[] = [
    { icon: FilesIcon, name: "Files", onOpen: open?.files, shown: true },
    {
      icon: GlobeIcon,
      name: "Browser",
      onOpen: open?.browser,
      shown: pages > 0,
      on: pages > 1 ? `${pages} pages open` : "1 page open",
    },
    {
      icon: BotIcon,
      name: "Helpers",
      onOpen: open?.helpers,
      shown: working > 0,
      on: `${working} working`,
    },
    ...(open?.screen ? [{ icon: MonitorIcon, name: "Screen", onOpen: open.screen }] : []),
    { icon: MessagesSquareIcon, name: "Side chat", onOpen: open?.sideChat },
    ...(me.limits.length > 0
      ? [
          {
            icon: WalletIcon,
            name: "Spending limit",
            now: `${Math.round(spent * 100)}% used`,
            onOpen: () => void navigate({ to: "/you" }),
            shown: spent >= 0.8,
          },
        ]
      : []),
  ];
  return (
    <>
      <PlaceHelp environment={chat.environmentId} trigger={<ThreadDetailsControl />}>
        <place.icon className={THREAD_DETAILS_PANEL_ICON_CLASS} />
        Works in
        <Now>{place.name}</Now>
      </PlaceHelp>
      {parts
        .filter((part) => part.shown)
        .map((part) => (
          <ThreadDetailsControl key={part.name} disabled={!part.onOpen} onClick={part.onOpen}>
            <part.icon className={THREAD_DETAILS_PANEL_ICON_CLASS} />
            {part.name}
            <Now on={part.on !== undefined}>{part.on ?? part.now}</Now>
          </ThreadDetailsControl>
        ))}
      <Menu>
        <MenuTrigger render={<ThreadDetailsControl />}>
          <EllipsisIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          More
        </MenuTrigger>
        <MenuPopup align="start">
          {parts
            .filter((part) => !part.shown)
            .map((part) => (
              <MenuItem key={part.name} disabled={!part.onOpen} onClick={part.onOpen}>
                <part.icon />
                {part.name}
                {part.now ? <Now>{part.now}</Now> : null}
              </MenuItem>
            ))}
        </MenuPopup>
      </Menu>
    </>
  );
}

type Part = {
  icon: LucideIcon;
  name: string;
  onOpen: (() => void) | undefined;
  /** In sight, and not in the menu. */
  shown?: boolean;
  /** What it is doing, when it is in sight because of that. */
  on?: string;
  now?: string;
};

const Now = ({ on, children }: { on?: boolean; children: ReactNode }) => (
  <span
    className={cn(
      "ms-auto flex items-center gap-1.5 ps-3 font-normal text-xs",
      on ? "text-primary" : "text-muted-foreground",
    )}
  >
    {on ? <span className="size-1.5 rounded-full bg-primary motion-safe:animate-pulse" /> : null}
    {children}
  </span>
);
