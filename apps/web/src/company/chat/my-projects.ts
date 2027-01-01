import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";

import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { buildThreadRouteParams } from "../../threadRoutes";
import { failed } from "../shared/parts";
import { useNewChat } from "./new-chat";

// A project is one of T3 Code's, in a folder of its own. Its goal, its repositories and that it was put away are in the
// server (projects.go). Its main chat, led by the assistant, has the same id.

export const isOurs = (project: { id: string; environmentId: string }, cloud: string | null) =>
  project.environmentId === cloud && project.id.startsWith("project-");

/** The newest first. They do not move when they are used, so that one finds them. */
export function useMyProjects(): EnvironmentProject[] {
  const cloud = usePrimaryEnvironmentId();
  return useProjects()
    .filter((project) => isOurs(project, cloud))
    .toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
}

/** The project that a chat, or what will be one, is in. */
export function useProjectOf(
  chat: { environmentId: EnvironmentId; projectId: string } | null | undefined,
): EnvironmentProject | undefined {
  const projects = useMyProjects();
  return projects.find(
    ({ id, environmentId }) => id === chat?.projectId && environmentId === chat.environmentId,
  );
}

/** Opens the main chat of a project. If someone deleted that one, the last it has, or a new one. */
export function useOpenProject() {
  const navigate = useNavigate();
  const chat = useNewChat();
  const chats = useVisibleThreadShells();
  return (project: EnvironmentProject) => {
    const own = chats.filter(
      (one) =>
        one.projectId === project.id &&
        one.archivedAt === null &&
        isListedThreadLineage(one.lineage),
    );
    const last = own.toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
    const open = own.find(isMainOf) ?? last;
    if (!open) return void chat(undefined, project.id).catch(failed);
    const params = buildThreadRouteParams(scopeThreadRef(open.environmentId, open.id));
    void navigate({ to: "/$environmentId/$threadId", params });
  };
}

/** Whether it is the main chat of a project. */
export const isMainOf = (thread: EnvironmentThreadShell) =>
  (thread.id as string) === (thread.projectId as string);
