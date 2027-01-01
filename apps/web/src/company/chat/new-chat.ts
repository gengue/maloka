import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import { useNavigate } from "@tanstack/react-router";

import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useProjects } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useAssistant } from "../shared/me";
import { draftGroup } from "./projects";

/** Opens an empty chat, with some text already written if given. It is in the project of the new chat that is open, unless another is given. */
export function useNewChat(): (prompt?: string, group?: ThreadGroup | null) => Promise<void> {
  const projects = useProjects();
  const open = useNewThreadHandler();
  const navigate = useNavigate();
  const cloud = usePrimaryEnvironmentId();
  const assistant = useAssistant();
  return async (prompt, given) => {
    const group = given === undefined ? draftGroup(location.pathname) : given;
    const project = projects.find((one) => one.id === "work" && one.environmentId === cloud);
    if (!project || assistant !== "on") {
      if (prompt !== undefined) throw new Error("The assistant is still starting. Try again.");
      // The first page waits for it.
      return navigate({ to: "/" });
    }
    await open(scopeProjectRef(project.environmentId, project.id), {
      ...(prompt === undefined ? {} : { prompt }),
      ...(group ? { group } : {}),
    });
  };
}
