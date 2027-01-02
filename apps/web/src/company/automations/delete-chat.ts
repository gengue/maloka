import type { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import * as Effect from "effect/Effect";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { readEnvironment } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import { threadEnvironment } from "../../state/threads";

/**
 * T3 Code deletes the automations that go on in a chat together with it. Here they stay, and their next run starts another.
 * Those of an archived chat are left to the server, which waits a little, so that it can be undone.
 */
export const deleteChat: typeof threadEnvironment.delete = {
  label: threadEnvironment.delete.label,
  run: (registry, target) =>
    freeAutomations(registry, target.environmentId, target.input.threadId).pipe(
      Effect.andThen(threadEnvironment.delete.run(registry, target)),
    ),
};

const freeAutomations = (
  registry: AtomRegistry.AtomRegistry,
  environmentId: EnvironmentId,
  threadId: ThreadId,
) =>
  // A computer with an older T3 Code may not have any.
  readEnvironment(environmentId)?.serverConfig?.environment.capabilities.scheduledTaskThreadModes
    ? AtomRegistry.getResult(
        registry,
        serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
      ).pipe(
        Effect.timeout("5 seconds"),
        Effect.flatMap(({ tasks }) =>
          Effect.forEach(
            tasks.filter((task) => task.threadId === threadId),
            (task) =>
              serverEnvironment.upsertScheduledTask.run(registry, {
                environmentId,
                input: { ...task, threadId: null, unbindThread: true, requireExisting: true },
              }),
          ),
        ),
        // Better to keep the chat than to lose them.
        Effect.orDie,
      )
    : Effect.void;
