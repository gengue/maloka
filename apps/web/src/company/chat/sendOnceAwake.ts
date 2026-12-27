import { type RefObject, useEffect, useRef } from "react";

import { useStableCallback } from "../../hooks/useStableCallback";
import { done } from "../shared/parts";

/** Later than this the person may no longer mean it, so the message stays in its field. */
const PATIENCE = 2 * 60_000;

/**
 * An assistant that nobody used is off, and takes seconds to be back. T3 Code refuses what is sent
 * meanwhile. Here it waits, and goes as soon as the assistant is there, if nobody changed it.
 */
export function useSendOnceAwake({
  asleep,
  chat,
  text,
  send,
}: {
  asleep: boolean;
  chat: string;
  text: RefObject<string>;
  send: () => unknown;
}): () => void {
  const waiting = useRef<{ chat: string; text: string; since: number }>(null);
  const sendNow = useStableCallback(send);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the connection is what it waits for
  useEffect(() => {
    const held = waiting.current;
    if (asleep || held === null) return;
    waiting.current = null;
    if (held.chat === chat && held.text === text.current && Date.now() - held.since < PATIENCE)
      sendNow();
  }, [asleep, chat, text, sendNow]);
  return () => {
    if (text.current.trim() === "") return;
    waiting.current = { chat, text: text.current, since: Date.now() };
    done("Getting ready. Your message goes in a moment.");
  };
}
