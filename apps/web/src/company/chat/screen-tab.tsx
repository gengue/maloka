import type { ScopedThreadRef } from "@t3tools/contracts/environment";

import { me } from "../shared/me";
import { ScreenView } from "./screen-view";

/** Whether the assistant has a screen of its own that this person can watch. A team space has none. */
export const hasScreen = () => me.screen && !me.space;

/** The assistant's screen beside the chat. It exists only while its tab shows, because leaving it gives control back. */
export function ScreenTab({
  chat,
  onOpenChat,
}: {
  chat: ScopedThreadRef;
  onOpenChat: (chat: string) => void;
}) {
  return <ScreenView chat={chat.threadId} onOpenChat={onOpenChat} />;
}
