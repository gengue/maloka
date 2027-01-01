import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  effectiveSnoozed,
  hasUnseenRunFailure,
} from "@t3tools/client-runtime/state/thread-settled";
import {
  hasUnseenCompletion,
  resolveThreadRequest,
} from "@t3tools/client-runtime/state/thread-status";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import { backgroundWorkHoldsCompletion } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import { Link } from "@tanstack/react-router";
import { ChevronRightIcon } from "lucide-react";

import { buildThreadRouteParams } from "../../threadRoutes";
import { chatTitle } from "../files/sharing";
import { ASSISTANT, Avatar } from "../shared/avatar";
import { useNow } from "../shared/parts";
import { useFace } from "./chat-face";
import { isMain, useChats } from "./main-chat";
import { isMainOf, useProjectOf } from "./my-projects";
import { ProjectMark } from "./projects";

const RECENT = 2 * 24 * 60 * 60 * 1000;

export const ASKS = {
  approval: "Needs your OK",
  input: "Question",
  action: "Waiting for you",
  request: "New message",
};

/** Under the box of a new chat: the chats that wait for an answer, and those that ended without being read. */
export function Inbox() {
  const now = useNow();
  const threads = useChats().filter(
    (thread) =>
      thread.settledOverride !== "settled" &&
      isListedThreadLineage(thread.lineage) && // what a helper asks shows on the chat it helps
      !effectiveSnoozed(thread, { now: new Date(now).toISOString() }),
  );
  const news = [
    ...threads.flatMap((thread) => {
      const text = asksFor(thread);
      return text ? [{ thread, text, dot: "bg-warning" }] : [];
    }),
    ...threads
      .filter((thread) => !asksFor(thread) && isNew(thread, now))
      .toSorted((a, b) => endedAt(b) - endedAt(a))
      .map((thread) =>
        thread.latestRun?.status === "failed"
          ? { thread, text: "Failed", dot: "bg-destructive" }
          : { thread, text: "Finished", dot: "bg-success" },
      ),
  ].slice(0, 3);
  if (news.length === 0) return null;
  return (
    <ul aria-label="For you" className="flex flex-col gap-1.5 px-1 pt-5">
      {news.map((one) => (
        <News key={one.thread.id} {...one} />
      ))}
    </ul>
  );
}

function News({
  thread,
  text,
  dot,
}: {
  thread: EnvironmentThreadShell;
  text: string;
  dot: string;
}) {
  const face = useFace(thread.id, thread.title);
  const project = useProjectOf(thread);
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  return (
    <li>
      <Link
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams(ref)}
        className="flex items-center gap-3 rounded-2xl border bg-card px-3 py-2 text-sm hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
      >
        <Avatar icon={face.title ? face.icon : ASSISTANT} name={face.name} />
        <span className="min-w-0 flex-1 truncate font-medium" dir="auto">
          {titleOf(thread, project?.title)}
        </span>
        {project ? <ProjectMark project={project} className="size-4" /> : null}
        <span className="flex shrink-0 items-center gap-2 text-muted-foreground text-xs">
          <span className={`size-2 rounded-full ${dot}`} />
          {text}
        </span>
        <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
      </Link>
    </li>
  );
}

/** What the chats that the assistant leads are called. */
function titleOf(thread: EnvironmentThreadShell, project: string | undefined): string {
  if (isMain(thread.id)) return "Assistant";
  return (isMainOf(thread) && project) || chatTitle(thread.title);
}

/** What a chat waits for, if it waits for the person. */
export function asksFor(thread: EnvironmentThreadShell): string | undefined {
  const asks = resolveThreadRequest(thread);
  if (asks) return ASKS[asks];
  const planned =
    thread.interactionMode === "plan" &&
    thread.hasActionableProposedPlan &&
    thread.latestRun?.status === "completed";
  return planned ? "Plan ready" : undefined;
}

const endedAt = (thread: EnvironmentThreadShell) =>
  Date.parse(thread.latestRun?.completedAt ?? "") || 0;

/** It ended and nobody has looked. */
function isNew(thread: EnvironmentThreadShell, now: number): boolean {
  if (backgroundWorkHoldsCompletion(thread.pendingBackgroundTasks ?? [])) return false;
  if (thread.lastVisitedAt) return hasUnseenCompletion(thread) || hasUnseenRunFailure(thread);
  // What an automation started was never opened. Only the recent of those is news.
  return (
    thread.source.latestRunQuiet !== true &&
    ["completed", "failed"].includes(thread.latestRun?.status ?? "") &&
    now - endedAt(thread) < RECENT
  );
}
