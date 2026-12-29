import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import { MonitorIcon } from "lucide-react";

import { me } from "../shared/me";
import { ScreenView } from "./screen-view";

/** Whether the assistant has a screen of its own that this person can watch. A team space has none. */
export const hasScreen = () => me.screen && !me.space;

/** The assistant's screen beside the chat. It exists only while its tab shows, because leaving it gives control back. */
export function ScreenTab({ chat }: { chat: ScopedThreadRef }) {
  const navigate = useNavigate();
  if (!hasScreen()) return null;
  return (
    <ScreenView
      chat={chat.threadId}
      onOpenChat={(threadId) =>
        void navigate({
          to: "/$environmentId/$threadId",
          params: { environmentId: chat.environmentId, threadId },
        })
      }
    />
  );
}

/** The screen among what can open beside a chat, if it can. */
export const screenAction = (open: (() => void) | undefined) =>
  open
    ? [
        {
          label: "Screen",
          icon: MonitorIcon,
          shortcut: "C",
          available: true,
          disabledReason: "",
          onClick: open,
        } as const,
      ]
    : [];
