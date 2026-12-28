import { type RefObject, useEffect, useRef } from "react";

import type { ComposerThreadDraftState } from "../../composerDraftStore";
import { useStableCallback } from "../../hooks/useStableCallback";
import { done } from "../shared/parts";

/** Later than this the person may no longer mean it, so the message stays in its field. */
const PATIENCE = 2 * 60_000;

/**
 * An assistant that nobody used is off, and takes seconds to be back. T3 Code refuses what is sent
 * meanwhile. Here the message waits, and goes as soon as the assistant is there, if nobody changed
 * it. The function given back says whether it waits.
 */
export function useSendOnceAwake<How extends readonly unknown[]>({
  asleep,
  chat,
  text,
  draft,
  mayWait,
  send,
}: {
  asleep: boolean;
  chat: string;
  text: RefObject<string>;
  draft: () => ComposerThreadDraftState | null;
  mayWait: () => boolean;
  send: (...how: How) => void;
}): (...how: How) => boolean {
  type Held = { chat: string; message: string; since: number; how: How };
  const waiting = useRef<Held>(null);
  const message = () => JSON.stringify([text.current, attached(draft())]);
  const sendNow = useStableCallback((held: Held) => {
    const same = held.chat === chat && mayWait() && held.message === message();
    if (same && Date.now() - held.since < PATIENCE) send(...held.how);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the connection is what it waits for
  useEffect(() => {
    const held = waiting.current;
    if (asleep || held === null) return;
    waiting.current = null;
    // Right after this the chat may still change to a model that the person has an account for (useStartingModel).
    setTimeout(sendNow, 0, held);
  }, [asleep, sendNow]);
  return (...how) => {
    const empty = text.current.trim() === "" && attached(draft()).length === 0;
    if (empty || !mayWait()) return false;
    waiting.current = { chat, message: message(), since: Date.now(), how };
    done("Getting ready. Your message goes in a moment.");
    return true;
  };
}

/** What goes with the text, by name and size: enough to see that it is still the same. */
const attached = (draft: ComposerThreadDraftState | null) =>
  draft === null
    ? []
    : [
        ...draft.images,
        ...draft.files,
        ...draft.terminalContexts,
        ...draft.previewAnnotations,
        ...draft.reviewComments,
        ...draft.threadContexts,
        ...draft.environmentContexts,
        ...(draft.replyTo === null ? [] : [draft.replyTo]),
      ].map((one) => ("id" in one ? [one.id, "sizeBytes" in one && one.sizeBytes] : one));
