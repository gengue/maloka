import { isSimple } from "../shared/me";

/** What of T3 Code's side panel serves someone who does not program, by T3 Code's name for it. */
const PANEL: Record<string, [name: string, what: string]> = {
  Browser: ["Browser", "Watch the assistant browse, or take over."],
  Screen: ["Screen", "Watch the assistant use programs, or take over."],
  Subagents: ["Helpers", "Subagents working on parts of this."],
  Files: ["Files", "Everything in the assistant's folder."],
  "Side chat": ["Side chat", "Ask something else without interrupting."],
};

const NO_HELPERS = { disabledReason: "None at work in this chat yet." };

export function panelFor<T extends { label: string }>(actions: readonly T[]): T[] {
  if (!isSimple()) return [...actions];
  return actions
    .filter((action) => action.label in PANEL)
    .map((action) => {
      const [label, what] = PANEL[action.label]!;
      return { ...action, label, what, ...(label === "Helpers" ? NO_HELPERS : {}) };
    });
}

/** The parts of a chat's details that are not about code. */
const DETAILS = ["environment", "automations", "sideChats", "tasks", "usage", "context"];

export const detailsFor = <T extends Record<string, boolean>>(visible: T): T =>
  isSimple()
    ? (Object.fromEntries(Object.keys(visible).map((id) => [id, DETAILS.includes(id)])) as T)
    : visible;

/** T3 Code's commands that mean something without knowing about code. */
const COMMANDS = ["action:new-thread", "action:change-appearance", "find-current-thread"];

export const commandsFor = <T extends { value: string }>(items: T[]): T[] =>
  isSimple()
    ? items.filter((item) => COMMANDS.includes(item.value) || item.value.startsWith("company:"))
    : items;

/** How much the assistant may do by itself, in words anyone knows. */
export const PERMISSIONS = {
  "approval-required": ["Ask every time", "Asks before it runs commands or changes files."],
  "auto-accept-edits": [
    "Ask before actions",
    "Edits files by itself. Asks before it runs commands.",
  ],
  auto: ["Ask when unsure", "Does routine work by itself. Asks about the rest."],
  "full-access": ["Acts on its own", "Works without stopping to ask you."],
} as const;

/** T3 Code's settings that are about code, projects or its own service: the simple view leaves them out. */
export const FOR_CODE: Record<string, true> = Object.fromEntries(
  [
    // General
    "language project-grouping project-order navigation-entries host-request-notifications",
    "terminal-close-confirmation quit-confirmation telemetry privacy usage-limits-show-used working-shelf sidebar",
    // Appearance
    "environment-identification terminal-font word-wrap thread-details-items sidebar-row-layout",
    "composer-context html-preview-width shared-panel-width",
    // Chat
    "file-link-open-target file-links side-thread-open-target side-threads skills-in-slash-menu",
  ]
    .flatMap((ids) => ids.split(" "))
    .map((id) => [id, true]),
);
