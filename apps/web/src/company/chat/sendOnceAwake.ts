import { type RefObject, useEffect, useRef } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { done } from "../shared/parts";

/** Later than this the person may no longer mean it, so the message stays in its field. */
const PATIENCE = 2 * 60_000;

/**
 * An assistant that nobody used is off, and takes seconds to be back. T3 Code refuses what is sent
 * meanwhile. Here a message of only text waits, and goes as soon as the assistant is there, if
 * nobody changed it. The function given back says whether it waits.
 */
export function useSendOnceAwake<How extends readonly unknown[]>({
  asleep,
  chat,
  text,
  onlyText,
  send,
}: {
  asleep: boolean;
  chat: string;
  text: RefObject<string>;
  onlyText: () => boolean;
  send: (...how: How) => void;
}): (...how: How) => boolean {
  type Held = { chat: string; text: string; since: number; how: How };
  const waiting = useRef<Held>(null);
  const sendNow = useStableCallback((held: Held) => {
    const same = held.chat === chat && held.text === text.current && onlyText();
    if (same && Date.now() - held.since < PATIENCE) send(...held.how);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the connection is what it waits for
  useEffect(() => {
    const held = waiting.current;
    if (asleep || held === null) return;
    waiting.current = null;
    sendNow(held);
  }, [asleep, sendNow]);
  return (...how) => {
    if (text.current.trim() === "" || !onlyText()) return false;
    waiting.current = { chat, text: text.current, since: Date.now(), how };
    done("Getting ready. Your message goes in a moment.");
    return true;
  };
}
