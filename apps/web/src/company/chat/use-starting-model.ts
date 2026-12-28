import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { useEffect } from "react";

import type { DraftId, DraftThreadState } from "../../composerDraftStore";
import { seedDraftModelSelection } from "../../lib/seedDraftModelSelection";

/**
 * A new chat keeps the model it opened with. That may be before it is known whether the person has an account in the
 * harness that the company chose, so this looks again once it is known. What the person chose themselves stays.
 */
export function useStartingModel(
  draftId: DraftId | null,
  draft: Pick<DraftThreadState, "environmentId" | "projectId"> | null,
  models: {
    /** What new chats start with, and what they do for who cannot use it. */
    chosen: ModelSelection | null;
    otherwise: ModelSelection | null;
    /** Which of the two it is now. */
    now: ModelSelection | null;
    kept: ModelSelection | null;
  },
) {
  const { environmentId, projectId } = draft ?? {};
  const { chosen, otherwise, now, kept } = models;
  const other =
    chosen !== null &&
    kept !== null &&
    now !== null &&
    kept.instanceId !== now.instanceId &&
    (kept.instanceId === chosen.instanceId || kept.instanceId === otherwise?.instanceId);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- seeds T3 Code's store of drafts once the person's accounts are known
  useEffect(() => {
    if (other && draftId && environmentId && projectId)
      seedDraftModelSelection(draftId, scopeProjectRef(environmentId, projectId));
  }, [draftId, environmentId, projectId, other]);
}
