import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import {
  BotIcon,
  FilesIcon,
  GlobeIcon,
  type LucideIcon,
  MessagesSquareIcon,
  MonitorIcon,
  WalletIcon,
} from "lucide-react";

import { ThreadDetailsControl } from "../../components/chat/ThreadDetailsControl";
import { THREAD_DETAILS_PANEL_ICON_CLASS } from "../../components/chat/threadDetailsPanelStyles";
import { cn } from "../../lib/utils";
import { useThreadPreviewState } from "../../previewStateStore";
import { useQuietThreadShell } from "../../state/entities";
import { me } from "../shared/me";
import { PlaceHelp, usePlace } from "./Place";

/** What opens beside the chat. Without a function, it cannot open now. */
export type OpenBeside = Record<
  "browser" | "screen" | "helpers" | "files" | "sideChat",
  (() => void) | undefined
>;

/** The first part of a chat's details: where it works, and what the assistant has open or at work. */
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
  return (
    <>
      <PlaceHelp environment={chat.environmentId} trigger={<ThreadDetailsControl />}>
        <place.icon className={THREAD_DETAILS_PANEL_ICON_CLASS} />
        Works in
        <Now>{place.name}</Now>
      </PlaceHelp>
      <Beside icon={GlobeIcon} name="Browser" on={pages > 0} onOpen={open?.browser}>
        {pages > 1 ? `${pages} pages open` : pages > 0 ? "1 page open" : "Open"}
      </Beside>
      {open?.screen ? (
        <Beside icon={MonitorIcon} name="Screen" onOpen={open.screen}>
          Open
        </Beside>
      ) : null}
      <Beside icon={BotIcon} name="Helpers" on={working > 0} onOpen={open?.helpers}>
        {working > 0 ? `${working} working` : open?.helpers ? "Finished" : "None yet"}
      </Beside>
      <Beside icon={FilesIcon} name="Files" onOpen={open?.files}>
        Open
      </Beside>
      <Beside icon={MessagesSquareIcon} name="Side chat" onOpen={open?.sideChat}>
        Open
      </Beside>
      {me.limits.length > 0 ? (
        <Beside
          icon={WalletIcon}
          name="Spending limit"
          onOpen={() => void navigate({ to: "/you" })}
        >
          {`${Math.round(spent * 100)}% used`}
        </Beside>
      ) : null}
    </>
  );
}

function Beside(props: {
  icon: LucideIcon;
  name: string;
  on?: boolean;
  onOpen: (() => void) | undefined;
  children: string;
}) {
  return (
    <ThreadDetailsControl disabled={!props.onOpen} onClick={props.onOpen}>
      <props.icon className={THREAD_DETAILS_PANEL_ICON_CLASS} />
      {props.name}
      <Now on={props.on}>{props.children}</Now>
    </ThreadDetailsControl>
  );
}

const Now = ({ on, children }: { on?: boolean | undefined; children: string }) => (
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
