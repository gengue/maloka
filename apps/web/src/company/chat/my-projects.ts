import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";

import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { buildThreadRouteParams } from "../../threadRoutes";
import { offlineSince } from "../shared/format";
import { me } from "../shared/me";
import { failed } from "../shared/parts";
import { named, useComputers } from "./computers";
import { useNewChat } from "./new-chat";
import { usePlace } from "./place";

// A project is one of T3 Code's: in the company's cloud, where its folder, goal and repositories are the server's work
// (projects.go), or in a folder of one of the person's computers (computer-projects.tsx). Its main chat, led by the
// assistant, has the same id.

const PREFIX = "project-";

/** Whether it is one of those in the cloud. */
export const isOurs = (project: { id: string; environmentId: string }, cloud: string | null) =>
  project.environmentId === cloud && project.id.startsWith(PREFIX);

/** The newest first. They do not move when they are used, so that one finds them. */
export function useMyProjects(): EnvironmentProject[] {
  const cloud = usePrimaryEnvironmentId();
  // A team has only those in the cloud.
  return useProjects()
    .filter((project) => (me.space ? isOurs(project, cloud) : project.id.startsWith(PREFIX)))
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

/** The computer that a project is on, and since when that one is off. Null for those in the cloud. */
export function useComputerOf({
  environmentId,
}: EnvironmentProject): { name: string; off: string | null } | null {
  const cloud = usePrimaryEnvironmentId();
  const { name } = usePlace(environmentId);
  const phase = useEnvironments().environments.find((one) => one.environmentId === environmentId)
    ?.connection.phase;
  const other = useComputers(({ list }) => named(list, environmentId));
  if (environmentId === cloud) return null;
  const isOff = phase !== "connected" && other !== undefined && !other.this && !other.online;
  return { name, off: isOff ? offlineSince(other.usedAt) : null };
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
        one.environmentId === project.environmentId &&
        one.archivedAt === null &&
        isListedThreadLineage(one.lineage),
    );
    const last = own.toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
    const open = own.find(isMainOf) ?? last;
    if (!open) return void chat(undefined, project).catch(failed);
    const params = buildThreadRouteParams(scopeThreadRef(open.environmentId, open.id));
    void navigate({ to: "/$environmentId/$threadId", params });
  };
}

/** Whether it is the main chat of a project. */
export const isMainOf = (thread: EnvironmentThreadShell) =>
  (thread.id as string) === (thread.projectId as string);
