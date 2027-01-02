import type { ContextMenuItem } from "@t3tools/contracts/ipc";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";

import { readPrimaryEnvironmentId } from "../../state/environments";
import { editBot, improveBot, makeSkill } from "../catalog/make-skill";
import { isSimple, me } from "../shared/me";
import { botOf } from "./chat-face";
import { isThisComputer } from "./computer";
import { isComputer, useComputers } from "./computers";
import { isLead, isMain, mayEdit } from "./main-chat";
import { isMainOf } from "./my-projects";
import { ofCompany } from "./plain";
import { askProject } from "./projects";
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
type Ours = `company:${"share" | "skill" | "improve" | "edit" | "move"}`;
/** The assistant's chat is always there, above the others. */
const NOT_OF_MAIN = ["pin", "settle", "snooze"];
/** What a project is called, and its end, are about the whole project. */
const NOT_OF_PROJECT = [...NOT_OF_MAIN, "rename", "archive", "delete"];

/** T3 Code's chat menu with ours in it, and without what only makes sense to someone who programs. */
export function forMode<T extends string>(
  items: readonly ContextMenuItem<T>[],
  thread: EnvironmentThreadShell,
): readonly ContextMenuItem<T>[];
// T3 Code's type does not know the names of ours. companyAction takes those before T3 Code looks at them.
export function forMode(
  items: readonly ContextMenuItem[],
  thread: EnvironmentThreadShell,
): readonly ContextMenuItem[] {
  const bot = botOf(thread);
  const edits = bot !== undefined && mayEdit(bot);
  // They read the chat, which until now only their own provider may have seen.
  const how = used(thread).every(ofCompany) ? "" : " with company AI";
  const all: [may: boolean, item: ContextMenuItem<Ours>][] = [
    [true, { id: "company:share", label: "Share a copy", icon: "user-plus" }],
    [me.ai, { id: "company:skill", label: `Make a skill${how}`, icon: "sparkles" }],
    [edits, { id: "company:edit", label: "Edit bot", icon: "pencil" }],
    [edits && me.ai, { id: "company:improve", label: `Improve this bot${how}`, icon: "sparkles" }],
  ];
  const ours = all.flatMap(([may, item]) => (may && me.space?.role !== "viewer" ? [item] : []));
  if (!isSimple()) return [...ours, ...items];
  const without = isMain(thread.id) ? NOT_OF_MAIN : isMainOf(thread) ? NOT_OF_PROJECT : [];
  const known = items
    .flatMap((item) => (item.id in SIMPLE ? [item] : [item, ...(item.children ?? [])]))
    .flatMap(({ separatorBefore: _, ...item }) => {
      const label = SIMPLE[item.id];
      return label && !item.disabled && !without.includes(item.id) ? [{ ...item, label }] : [];
    });
  // Ours go before those that take the chat away.
  const end = known.findIndex(({ id }) => id === "archive" || id === "delete");
  const at = end < 0 ? known.length : end;
  const move: ContextMenuItem<Ours>[] = mayMove(thread)
    ? [{ id: "company:move", label: "Move to a project", icon: "folder" }]
    : [];
  return [...known.slice(0, at), ...move, ...ours, ...known.slice(at)];
}

const mayMove = (thread: EnvironmentThreadShell) =>
  me.space?.role !== "viewer" &&
  // On a server that the person added there are none.
  (thread.environmentId === readPrimaryEnvironmentId() ||
    isThisComputer(thread.environmentId) ||
    isComputer(useComputers.getState(), thread.environmentId)) &&
  isListedThreadLineage(thread.lineage) &&
  !isLead(thread.id);

const used = ({ modelSelection, providerInstanceHistory }: EnvironmentThreadShell) => [
  modelSelection.instanceId,
  ...providerInstanceHistory,
];

/** Does what our items say. T3 Code does the rest. */
export function companyAction(action: string, thread: EnvironmentThreadShell): boolean {
  const bot = botOf(thread);
  switch (action) {
    case "company:share":
      shareChat(thread, chatTitle(thread.title));
      return true;
    case "company:skill":
      void makeSkill(thread);
      return true;
    case "company:improve":
      void improveBot(thread, bot?.id);
      return true;
    case "company:move":
      askProject({ kind: "move", chat: thread });
      return true;
    case "company:edit":
      if (bot) void editBot(bot.id);
      return true;
    default:
      return false;
  }
}
