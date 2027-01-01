import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";

import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useProjects } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useAssistant } from "../shared/me";

/** Opens an empty chat, with some text already written and in a project if given. */
export function useNewChat(): (prompt?: string, project?: string) => Promise<void> {
  const projects = useProjects();
  const open = useNewThreadHandler();
  const navigate = useNavigate();
  const cloud = usePrimaryEnvironmentId();
  const assistant = useAssistant();
  return async (prompt, id = "work") => {
    const project = projects.find((one) => one.id === id && one.environmentId === cloud);
    if (!project || assistant !== "on") {
      if (prompt !== undefined) throw new Error("The assistant is still starting. Try again.");
      // The first page waits for it.
      return navigate({ to: "/" });
    }
    await open(
      scopeProjectRef(project.environmentId, project.id),
      prompt === undefined ? undefined : { prompt },
    );
  };
}
