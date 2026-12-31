import { ChevronDownIcon } from "lucide-react";
import { createContext, type ReactNode, use, useState } from "react";

import { Button } from "../../components/ui/button";
import { FOR_CODE } from "../chat/plain";
import { isSimple } from "../shared/me";

/** T3 Code's settings that few people need, by its page: the simple view shows them when asked. */
const RARE: Record<string, readonly string[]> = Object.fromEntries(
  Object.entries({
    "/settings/general":
      "confirmations unpin-confirmation archive-confirmation delete-confirmation terminal-close-confirmation display usage-limits-show-used time-format",
    "/settings/appearance":
      "setting-appearance-contrast setting-glass-opacity shared-panel-width effort-display math-rendering panel-animations code-font prompt-font terminal-font word-wrap separate-fonts font-smoothing",
    "/settings/chat":
      "composer-rich-text resize-image-attachments skills-in-slash-menu side-threads side-thread-open-target file-links file-link-open-target opening-threads open-threads-at-last-user-message activity tool-call-visibility screen-reader screen-reader-announcements screen-reader-window-title",
    "/settings/threads":
      "fallback-model snooze snooze-options usage-limits snooze-limited-threads auto-resume-limited-threads auto-settle auto-settle-inactive-threads days-before-auto-settle text-generation text-generation-model prompt-suggestions thread-title-instructions response-streaming",
    "/settings/voice":
      "voice-microphone dictation-shortcut-mode speech-translate-to-english speech-project-dictionary speech-post-processing-model speech-cleanup-instructions speech-correction-word speech-silence-filtering remove-filler-words speech-post-processing voice-raw-audio speech-models speech-hardware speech-streaming microphone-test transcription-test",
    "/settings/keybindings": "keybinding-conditions keybindings-issues",
  }).map(([page, ids]) => [page, ids.split(" ")]),
);

const Shown = createContext({ rare: [] as readonly string[], all: true, showAll: () => {} });

/** Around one of T3 Code's pages. */
export function RareSettings({
  page,
  target,
  children,
}: {
  page: string;
  /** The setting that the address names: it is not left out then. */
  target: string;
  children: ReactNode;
}) {
  const [asked, setAsked] = useState("");
  const rare = RARE[page] ?? [];
  if (asked !== page && rare.includes(target)) setAsked(page);
  return (
    <Shown
      value={{ rare, all: asked === page || rare.length === 0, showAll: () => setAsked(page) }}
    >
      {children}
    </Shown>
  );
}

/** Whether a setting, or a group of them, is not shown. */
export function useLeftOut(id: string | undefined): boolean {
  const { rare, all } = use(Shown);
  return isSimple() && ((id ?? "") in FOR_CODE || (!all && rare.includes(id ?? "")));
}

export const useAllSettings = () => use(Shown).all || !isSimple();

/** Only once the rest of a page is shown. */
export function Asked({ children }: { children: ReactNode }) {
  const { rare, all } = use(Shown);
  return all && rare.length > 0 ? children : null;
}

/** Shows the rest of the page. */
export function MoreSettings() {
  const { rare, all, showAll } = use(Shown);
  return all || rare.length === 0 ? null : (
    <Button size="sm" variant="ghost-muted" className="self-start" onClick={showAll}>
      More
      <ChevronDownIcon />
    </Button>
  );
}
