import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { isSimple, me } from "../shared/me";
import { chatTitle, shareChat } from "../files/sharing";

const SIMPLE: Record<string, string> = {
  find: "Find in chat",
  settle: "Done",
  unsettle: "Bring back",
  pin: "Pin",
  unpin: "Unpin",
  snooze: "Remind me later",
  unsnooze: "Bring back now",
  "mark-unread": "Mark as unread",
  rename: "Rename",
  "copy-thread": "Copy link",
  archive: "Archive",
  delete: "Delete",
};
const SHARE = "company:share";

/** T3 Code's chat menu with ours in it, and without what only makes sense to someone who programs. */
export function forMode<T extends string>(
  items: readonly ContextMenuItem<T>[],
): readonly ContextMenuItem<T>[] {
  const share =
    me.space?.role === "viewer"
      ? []
      : [{ id: SHARE as T, label: "Share a copy", icon: "user-plus" }];
  if (!isSimple()) return [...share, ...items];
  const known = items
    .flatMap((item) => (item.id in SIMPLE ? [item] : [item, ...(item.children ?? [])]))
    .filter((item) => item.id in SIMPLE && !item.disabled)
    .map(({ separatorBefore: _, ...item }) => ({ ...item, label: SIMPLE[item.id]! }));
  return [...known.slice(0, -2), ...share, ...known.slice(-2)];
}

/** Does what our items say. T3 Code does the rest. */
export function companyAction(action: string, thread: EnvironmentThreadShell): boolean {
  if (action !== SHARE) return false;
  shareChat(thread.id, chatTitle(thread.title));
  return true;
}
