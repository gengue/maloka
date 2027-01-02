import { isSimple } from "../shared/me";

/** What of T3 Code's side panel is offered in the simple view, by T3 Code's name for it, and its name there. */
const PANEL: Record<string, string> = {
  Browser: "Browser",
  Screen: "Screen",
  Files: "Files",
  Terminal: "Terminal",
  Subagents: "Helpers",
  "Side chat": "Side chat",
  Diff: "Changes",
  "Pull request": "Pull request",
};

/** Only when the chat has some. */
const OF_CODE = ["Diff", "Pull request"];

const NO_HELPERS = { disabledReason: "None at work in this chat yet." };

export function panelFor<T extends { label: string; available: boolean }>(
  actions: readonly T[],
): T[] {
  if (!isSimple()) return [...actions];
  return actions.flatMap((action) => {
    const label = PANEL[action.label];
    if (!label || (!action.available && OF_CODE.includes(action.label))) return [];
    return [{ ...action, label, ...(label === "Helpers" && NO_HELPERS) }];
  });
}

/** The parts of a chat's details. Those about code only show in a chat that has some. */
const DETAILS = [
  "environment",
  "branch",
  "changes",
  "repositories",
  "servers",
  "automations",
  "lineage",
  "sideChats",
  "tasks",
  "usage",
  "context",
];

export const detailsFor = <T extends Record<string, boolean>>(visible: T): T =>
  isSimple()
    ? {
        ...visible,
        ...Object.fromEntries(Object.keys(visible).map((id) => [id, DETAILS.includes(id)])),
      }
    : visible;

/** T3 Code's commands that mean something without knowing about code. */
const COMMANDS = [
  "action:new-thread",
  "action:change-appearance",
  "action:change-theme",
  "find-current-thread",
];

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
    "quit-confirmation telemetry privacy working-shelf sidebar boring-sidebar boring-sidebar-multiline",
    // Appearance
    "environment-identification thread-details-items sidebar-row-layout composer-context html-preview-width",
    // New chats
    "new-projects new-threads add-project-starts-in ghq-clone-layout auto-settle-merged-threads keep-threads-with-pull-requests",
    // Ours says it in other words
    "default-permissions",
    // Browser
    "browser-profiles browser-default-profile browser-default-viewport browser-default-zoom browser-default-appearance browser-link-target browser-auto-show-floating-preview browser-recordings browser-recording-frame-rate browser-recording-key-presses browser-recording-mouse-presses",
  ]
    .flatMap((ids) => ids.split(" "))
    .map((id) => [id, true]),
);

const WORDS: [RegExp, string][] = [
  [/ ?Projects can override (it|them|this)\./g, ""],
  [/\bthread/g, "chat"],
  [/\bThread/g, "Chat"],
  [/\bagent/g, "assistant"],
  [/\bAgent/g, "Assistant"],
];

/** What T3 Code's settings say, in words that the simple view uses elsewhere. */
export function inPlain<T>(text: T): T;
export function inPlain(text: unknown) {
  return isSimple() && typeof text === "string"
    ? WORDS.reduce((said, [word, plain]) => said.replace(word, plain), text)
    : text;
}

/** The assistants that only need a sign-in, or that T3 Code installs by itself. */
export const READY_ASSISTANTS = ["claudeAgent", "codex", "cursor", "antigravity", "opencode"];

/** The assistant the company pays for: its settings are locked, so there is nothing to change. */
export const ofCompany = (instanceId: string) => instanceId === "opencode";

/** Whether a chat has a model that the company paid for and does not any more. It goes on with the first one of now. */
export const noLongerPaid = (
  instanceId: string,
  model: string | null | undefined,
  models: readonly { slug: string }[],
) =>
  ofCompany(instanceId) &&
  models.length > 0 &&
  /^(openrouter|company)\//.test(model ?? "") &&
  !models.some(({ slug }) => slug === model);
