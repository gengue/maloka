import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { resolveOlderSettledScopes } from "@t3tools/client-runtime/state/thread-list";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import { Link } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { ChevronDownIcon, ListIcon, PlusIcon, SettingsIcon } from "lucide-react";
import { useState } from "react";
import { create } from "zustand";

import { resolveThreadStatusPill } from "../../components/Sidebar.logic";
import { Button } from "../../components/ui/button";
import { useThreadShell } from "../../state/entities";
import {
  readUnloadedThreadCount,
  useOlderSettledShelf,
  useOlderSettledShelfGrowth,
} from "../../state/olderSettledShelf";
import { buildThreadRouteParams } from "../../threadRoutes";
import { chatTitle } from "../files/sharing";
import { ASSISTANT, Avatar } from "../shared/avatar";
import { me } from "../shared/me";
import { Ago, failed, Hint } from "../shared/parts";
import { useBotOf, useFace } from "./chat-face";
import { asksFor } from "./inbox";
import { askedByLead, atWork, isDone, isMain, useChats } from "./main-chat";
import { isMainOf, useMyProjects, useProjectOf } from "./my-projects";
import { useNewChat } from "./new-chat";
import { askProject, ProjectMark } from "./projects";

/** Which list is open: that of a project, of the assistant or of a bot. */
const useShown = create<{ of: string | null }>(() => ({ of: null }));

const lastUse = (chat: EnvironmentThreadShell) =>
  Date.parse(chat.latestUserMessageAt ?? chat.createdAt);

/** Those that wait for the person go first, then those at work. */
const rank = (chat: EnvironmentThreadShell) => {
  if (asksFor(chat)) return 2;
  return atWork(chat) ? 1 : 0;
};

/** The chats that go with the open one: all of its project, what the assistant gave to bots, or all with the same bot. */
function useJobs(chat: ScopedThreadRef | null) {
  const thread = useThreadShell(chat);
  const project = useProjectOf(thread);
  const chats = useChats(project?.id);
  const botOf = useBotOf();
  if (thread === null) return { of: "", project, jobs: [] };
  const bot = botOf(thread);
  let of = "";
  let isJob = (_: EnvironmentThreadShell) => false;
  if (project) {
    of = project.id;
    isJob = (one) =>
      one.projectId === project.id &&
      one.environmentId === project.environmentId &&
      !isMainOf(one) &&
      (isListedThreadLineage(one.lineage) || askedByLead(one));
  } else if (isMain(thread.id)) {
    of = thread.id;
    isJob = (one) => one.lineage.parentThreadId === thread.id;
  } else if (bot) {
    of = bot;
    isJob = (one) => botOf(one) === bot;
  }
  const jobs = chats.filter(isJob).toSorted((a, b) => rank(b) - rank(a) || lastUse(b) - lastUse(a));
  return { of, project, jobs };
}

/** At the top of an open chat: how many chats go with it, and what its project is. */
export function JobsButtons({ chat }: { chat: ScopedThreadRef }) {
  const { of, project, jobs } = useJobs(chat);
  const isOpen = useShown((state) => state.of === of);
  const isAlone = jobs.length === 0 || (jobs.length === 1 && jobs[0]!.id === chat.threadId);
  const count = jobs.length + (project ? readUnloadedThreadCount([project], jobs) : 0);
  return (
    <span className="flex shrink-0 items-center">
      {isAlone && !project ? null : (
        <Hint text="Chats">
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Chats: ${count}`}
            aria-expanded={isOpen}
            className="tabular-nums aria-expanded:bg-accent"
            onClick={() => useShown.setState({ of: isOpen ? null : of })}
          >
            <ListIcon />
            {count || null}
          </Button>
        </Hint>
      )}
      {project ? (
        <Hint text="About this project">
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="About this project"
            onClick={() => askProject({ kind: "about", project })}
          >
            <SettingsIcon />
          </Button>
        </Hint>
      ) : null}
    </span>
  );
}

/** Over the box to write: all of them when asked for. In a project's main chat, always those at work or waiting for the person. */
export function Jobs({ chat }: { chat: ScopedThreadRef | null }) {
  const { of, project, jobs } = useJobs(chat);
  const isOpen = useShown((state) => state.of === of && of !== "");
  const start = useNewChat();
  const isProjectMain = project !== undefined && String(chat?.threadId) === project.id;
  const isLive = (job: EnvironmentThreadShell) =>
    isProjectMain && isListedThreadLineage(job.lineage) && rank(job) > 0;
  const shown = isOpen ? jobs : jobs.filter(isLive);
  if (shown.length === 0 && !(isOpen && project)) return null;
  return (
    <ul
      aria-label="Chats"
      className="mb-2 max-h-60 overflow-y-auto rounded-2xl border bg-card p-1 shadow-sm"
    >
      {shown.map((job) => (
        <Job key={job.id} job={job} isHere={job.id === chat?.threadId} inBot={!project} />
      ))}
      {isOpen && project ? <Older project={project} chats={jobs} /> : null}
      {isOpen && project && !project.archivedAt && me.space?.role !== "viewer" ? (
        <li>
          <button
            type="button"
            className="company-foot"
            onClick={() => void start(undefined, project).catch(failed)}
          >
            <PlusIcon className="mx-1 size-4" /> New chat
          </button>
        </li>
      ) : null}
    </ul>
  );
}

const SOME = 20;

/** T3 Code sends the last chats, and the older ones that are done in pages when asked. */
function Older({
  project: { environmentId, id },
  chats,
}: {
  project: EnvironmentProject;
  chats: EnvironmentThreadShell[];
}) {
  const [most, setMost] = useState(0);
  const projectRefs = [{ environmentId, projectId: id }];
  const shelf = useOlderSettledShelf({
    scopes: resolveOlderSettledScopes({ environmentIds: [environmentId], projectRefs }),
    expanded: most > 0,
    visibleCount: most,
  });
  const done = chats.filter(isDone);
  useOlderSettledShelfGrowth(shelf, done);
  const older = shelf.unloadedCount(chats);
  if (older === 0) return null;
  return (
    <li>
      <button
        type="button"
        className="company-foot text-muted-foreground"
        onClick={() => setMost(done.length + SOME)}
      >
        <ChevronDownIcon className="mx-1 size-4" /> {older} more
      </button>
    </li>
  );
}

function Job({
  job,
  isHere,
  inBot,
}: {
  job: EnvironmentThreadShell;
  isHere: boolean;
  /** Its chats can be in different projects. */
  inBot: boolean;
}) {
  const m = useMessages();
  const face = useFace(job.id, job.title);
  const project = useMyProjects().find(({ id }) => id === job.projectId);
  const pill = resolveThreadStatusPill({ thread: job });
  const said = asksFor(job) ?? (pill ? m(pill.label) : undefined);
  const ref = scopeThreadRef(job.environmentId, job.id);
  return (
    <li>
      <Link
        to="/$environmentId/$threadId"
        params={buildThreadRouteParams(ref)}
        aria-current={isHere ? "page" : undefined}
        className="company-foot"
      >
        <Avatar
          icon={face.title ? face.icon : ASSISTANT}
          name={face.name}
          className="size-6"
          busy={pill?.pulse ?? false}
        />
        <span className="min-w-0 flex-1 truncate" dir="auto">
          {chatTitle(job.title)}
        </span>
        {inBot && project ? <ProjectMark project={project} className="size-4" /> : null}
        <span className="flex shrink-0 items-center gap-2 text-muted-foreground text-xs">
          {said ? (
            <>
              <span className={`size-2 rounded-full ${pill?.dotClass ?? "bg-warning"}`} />
              {said}
            </>
          ) : (
            <Ago at={lastUse(job)} />
          )}
        </span>
      </Link>
    </li>
  );
}
