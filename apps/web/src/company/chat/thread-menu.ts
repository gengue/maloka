import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { makeSkill } from "../catalog/make-skill";
import { isSimple, me } from "../shared/me";
import { ofCompany } from "./plain";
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
const SKILL = "company:skill";

/** T3 Code's chat menu with ours in it, and without what only makes sense to someone who programs. */
export function forMode<T extends string>(
  items: readonly ContextMenuItem<T>[],
  thread: EnvironmentThreadShell,
): readonly ContextMenuItem<T>[] {
  const ours =
    me.space?.role === "viewer"
      ? []
      : [
          { id: SHARE as T, label: "Share a copy", icon: "user-plus" },
          {
            id: SKILL as T,
            // It reads the chat, which until now only their own provider may have seen.
            label: used(thread).every(ofCompany) ? "Make a skill" : "Make a skill with company AI",
            icon: "sparkles",
          },
        ];
  if (!isSimple()) return [...ours, ...items];
  const known = items
    .flatMap((item) => (item.id in SIMPLE ? [item] : [item, ...(item.children ?? [])]))
    .filter((item) => item.id in SIMPLE && !item.disabled)
    .map(({ separatorBefore: _, ...item }) => ({ ...item, label: SIMPLE[item.id]! }));
  return [...known.slice(0, -2), ...ours, ...known.slice(-2)];
}

const used = ({ modelSelection, providerInstanceHistory }: EnvironmentThreadShell) => [
  modelSelection.instanceId,
  ...(providerInstanceHistory ?? []),
];

/** Does what our items say. T3 Code does the rest. */
export function companyAction(action: string, thread: EnvironmentThreadShell): boolean {
  if (action === SHARE) shareChat(thread, chatTitle(thread.title));
  else if (action === SKILL) void makeSkill(thread);
  else return false;
  return true;
}
