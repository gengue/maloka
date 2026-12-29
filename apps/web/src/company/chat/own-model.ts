import { useAtomValue } from "@effect/atom-react";
import { scheduledTaskDefaultModel } from "@t3tools/client-runtime/scheduled-task-model";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useProjects } from "../../state/entities";
import { useManagedPolicy } from "../../state/managedPolicy";
import { providersIgnoringCheckedAtAtom } from "../../state/server";

/** What new chats start with. Null: neither the company nor the person has an account for it. */
export function useOwnModel(environmentId: EnvironmentId) {
  const settings = useEnvironmentSettings(environmentId);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const managedPolicy = useManagedPolicy(environmentId);
  const project = useProjects().find(
    (one) => one.id === "work" && one.environmentId === environmentId,
  );
  return scheduledTaskDefaultModel({ settings, providers, managedPolicy }, project ?? null);
}

/** Where one connects a subscription. */
export const CONNECT_AI = { to: "/you", hash: "ai-accounts" } as const;
