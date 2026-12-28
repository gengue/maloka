import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useEffect, useState } from "react";

import type { ComposerThreadDraftState } from "../../composerDraftStore";
import { environmentCatalog } from "../../connection/catalog";
import { useStableCallback } from "../../hooks/useStableCallback";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useAtomCommand } from "../../state/use-atom-command";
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
  send,
}: {
  environmentId: EnvironmentId;
  /** Whether a message would be taken now. */
  ready: boolean;
  chat: string;
  text: () => string;
  draft: () => ComposerThreadDraftState | null;
  mayWait: () => boolean;
  send: (...how: How) => void;
}): (...how: How) => boolean {
  type Held = { chat: string; message: string; since: number; how: How };
  const [held, setHeld] = useState<Held | null>(null);
  const reconnect = useAtomCommand(environmentCatalog.retryNow, { reportFailure: false });
  const message = () => JSON.stringify([text(), attached(draft())]);
  const look = useStableCallback((held: Held) => {
    if (held.chat !== chat || !mayWait() || held.message !== message()) return setHeld(null);
    if (Date.now() - held.since > PATIENCE) {
      setHeld(null);
      return failed("Not sent. Try again.");
    }
    if (ready) {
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
    const empty = text().trim() === "" && attached(draft()).length === 0;
    if (empty || !mayWait()) return false;
    setHeld({ chat, message: message(), since: Date.now(), how });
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
