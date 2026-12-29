import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useEffect, useState } from "react";

import type { ComposerThreadDraftState } from "../../composerDraftStore";
import { environmentCatalog } from "../../connection/catalog";
import { useStableCallback } from "../../hooks/useStableCallback";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useAtomCommand } from "../../state/use-atom-command";
import { useChoosing } from "./choosing";
import { done, failed } from "../shared/parts";

/** Later than this the person may no longer mean it, so the message stays in its field. */
const PATIENCE = 2 * 60_000;

/**
 * An assistant that nobody used is off, and takes seconds to be back. T3 Code refuses what is sent
 * meanwhile, or says nothing if it does not know yet what the assistant can do. Here the message
 * waits, and goes as soon as it can, if nobody changed it. The function given back says whether it
 * waits.
 */
export function useSendOnceAwake<How extends readonly unknown[]>({
  environmentId,
  ready,
  chat,
  text,
  draft,
  mayWait,
  preparing,
  send,
}: {
  environmentId: EnvironmentId;
  /** Whether a message would be taken now. */
  ready: boolean;
  chat: string;
  text: () => string;
  draft: () => ComposerThreadDraftState | null;
  mayWait: () => boolean;
  /** Whether an image is still on its way in. */
  preparing: () => boolean;
  send: (...how: How) => void;
}): (...how: How) => boolean {
  /** `files` is null until those on their way are in. */
  type Held = {
    chat: string;
    text: string;
    files: string | null;
    since: number;
    choice: number;
    how: How;
  };
  const [held, setHeld] = useState<Held | null>(null);
  const reconnect = useAtomCommand(environmentCatalog.retryNow, { reportFailure: false });
  const files = () => (preparing() ? null : JSON.stringify(attached(draft())));
  const look = useStableCallback((held: Held) => {
    if (held.chat !== chat || !mayWait() || held.text !== text()) return setHeld(null);
    // It was for a place that did not come to be, and not for the one where the chat is.
    if (held.choice !== useChoosing.getState().turn) return setHeld(null);
    const now = files();
    if (held.files === null && now !== null) return setHeld({ ...held, files: now });
    if (held.files !== now) return setHeld(null);
    if (Date.now() - held.since > PATIENCE) {
      setHeld(null);
      return failed("Not sent. Try again.");
    }
    if (ready && now !== null) {
      setHeld(null);
      return send(...held.how);
    }
    // T3 Code waits longer after each try, also when the assistant is back since.
    if (isBetweenTries(environmentId)) void reconnect(environmentId);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- looks at the connection for as long as a message waits
  useEffect(() => {
    if (held === null) return;
    const timer = setInterval(() => look(held), 500);
    return () => clearInterval(timer);
  }, [held, look]);
  return (...how) => {
    const empty = text().trim() === "" && files() === "[]";
    if (empty || !mayWait()) return false;
    const { turn: choice } = useChoosing.getState();
    setHeld({ chat, text: text(), files: files(), since: Date.now(), choice, how });
    done("Getting ready. Your message goes in a moment.");
    return true;
  };
}

const isBetweenTries = (environmentId: EnvironmentId) =>
  Option.exists(
    AsyncResult.value(appAtomRegistry.get(environmentCatalog.stateAtom(environmentId))),
    (connection) => connection.phase === "backoff",
  );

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
