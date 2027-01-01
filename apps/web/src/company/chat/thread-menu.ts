import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { editBot, improveBot, makeSkill } from "../catalog/make-skill";
import { isSimple, me } from "../shared/me";
import { botOf } from "./chat-face";
import { isMain, mayEdit } from "./main-chat";
import { ofCompany } from "./plain";
import { askProject, hasProjects, isProjectMain } from "./projects";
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
const IMPROVE = "company:improve";
const EDIT = "company:edit";
const PROJECT = "company:project";
/** The assistant's chat is always there, above the others. */
const NOT_OF_MAIN = ["pin", "settle", "snooze"];
/** Without it there is no project. Its name is that of the project. */
const NOT_OF_PROJECT = [...NOT_OF_MAIN, "rename", "archive", "delete"];

/** T3 Code's chat menu with ours in it, and without what only makes sense to someone who programs. */
export function forMode<T extends string>(
  items: readonly ContextMenuItem<T>[],
  thread: EnvironmentThreadShell,
): readonly ContextMenuItem<T>[] {
  const bot = botOf(thread);
  // They read the chat, which until now only their own provider may have seen.
  const how = used(thread).every(ofCompany) ? "" : " with company AI";
  const ours =
    me.space?.role === "viewer"
      ? []
      : [
          ...(hasProjects() && !isMain(thread.id) && !isProjectMain(thread)
            ? [{ id: PROJECT as T, label: "Move to a project", icon: "folder" as const }]
            : []),
          { id: SHARE as T, label: "Share a copy", icon: "user-plus" },
          ...(me.ai
            ? [{ id: SKILL as T, label: `Make a skill${how}`, icon: "sparkles" as const }]
            : []),
          ...(bot && mayEdit(bot)
            ? [
                { id: EDIT as T, label: "Edit bot", icon: "pencil" },
                ...(me.ai
                  ? [{ id: IMPROVE as T, label: `Improve this bot${how}`, icon: "sparkles" }]
                  : []),
              ]
            : []),
        ];
  if (!isSimple()) return [...ours, ...items];
  const known = items
    .flatMap((item) => (item.id in SIMPLE ? [item] : [item, ...(item.children ?? [])]))
    .filter((item) => item.id in SIMPLE && !item.disabled)
    .filter((item) => !isMain(thread.id) || !NOT_OF_MAIN.includes(item.id))
    .filter((item) => !isProjectMain(thread) || !NOT_OF_PROJECT.includes(item.id))
    .map(({ separatorBefore: _, ...item }) => ({ ...item, label: SIMPLE[item.id]! }));
  return [...known.slice(0, -2), ...ours, ...known.slice(-2)];
}

const used = ({ modelSelection, providerInstanceHistory }: EnvironmentThreadShell) => [
  modelSelection.instanceId,
  ...providerInstanceHistory,
];

/** Does what our items say. T3 Code does the rest. */
export function companyAction(action: string, thread: EnvironmentThreadShell): boolean {
  const bot = botOf(thread);
  if (action === SHARE) shareChat(thread, chatTitle(thread.title));
  else if (action === PROJECT) askProject({ kind: "move", chat: thread });
  else if (action === SKILL) void makeSkill(thread);
  else if (action === IMPROVE) void improveBot(thread, bot?.id);
  else if (action === EDIT && bot) void editBot(bot.id);
  else return false;
  return true;
}
