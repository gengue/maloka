import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { useEffect, useRef } from "react";

import type { DraftId, DraftThreadState } from "../../composerDraftStore";
import { seedDraftModelSelection } from "../../lib/seedDraftModelSelection";

/**
 * A new chat keeps the model it opened with. That may be before it is known whether the person has an account in the
 * harness that the company chose, so this looks again once it is known. What the person chose themselves stays.
 */
export function useStartingModel(
  draftId: DraftId | null,
  draft: Pick<DraftThreadState, "environmentId" | "projectId"> | null,
  chosen: ModelSelection | null,
  kept: ModelSelection | null,
  signedOut: boolean,
) {
  const before = useRef(signedOut);
  const { environmentId, projectId } = draft ?? {};
  const wrong = signedOut && chosen !== null && kept?.instanceId === chosen.instanceId;
  useEffect(() => {
    const back = before.current && !signedOut;
    before.current = signedOut;
    if (draftId && environmentId && projectId && (wrong || back))
      seedDraftModelSelection(draftId, scopeProjectRef(environmentId, projectId));
  }, [draftId, environmentId, projectId, wrong, signedOut]);
}
