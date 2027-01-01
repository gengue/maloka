import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { type EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ThreadGroup } from "@t3tools/contracts/orchestrationV2";
import type * as Atom from "effect/reactivity/Atom";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { CheckIcon, FolderMinusIcon, PlusIcon } from "lucide-react";
import { useState } from "react";
import { create } from "zustand";

import { useSetThreadGroups } from "../../components/ThreadGroupDialog";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useThreadActions } from "../../hooks/useThreadActions";
import { cn, newMessageId } from "../../lib/utils";
import { environmentServerConfigsAtom } from "../../state/server";
import { readPrimaryEnvironmentId, usePrimaryEnvironmentId } from "../../state/environments";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { hueOf } from "../shared/avatar";
import { me } from "../shared/me";
import { failed, FormDialog, Labeled } from "../shared/parts";
import { useChats } from "./main-chat";
import { CONNECT_AI, useOwnModel } from "./own-model";

// A trial: three ways to have chats in the sidebar, to choose one. What loses goes away, and with it `trySidebars` in the
// server, the choice in the settings, and what other files take from here and from try-sidebars.tsx.

export const LOOKS = { now: "Current", list: "Projects", rooms: "Rooms" };
export type Look = keyof typeof LOOKS;
const KEPT = "company:sidebar";

const useKept = create<{ look: Look }>(() => {
  const kept = localStorage.getItem(KEPT);
  return { look: kept === "list" || kept === "rooms" ? kept : "now" };
});

type Configs = Atom.Type<typeof environmentServerConfigsAtom>;
/** Where there are no projects: in a team's space, as the others there would not see them, and with T3 Code's groups off. */
const mayTry = (configs: Configs, environmentId: EnvironmentId | null) =>
  me.trySidebars &&
  !me.space &&
  me.mode !== "advanced" &&
  environmentId !== null &&
  configs.get(environmentId)?.settings.threadGroupsEnabled !== false;

export const useMayTry = () =>
  mayTry(useAtomValue(environmentServerConfigsAtom), usePrimaryEnvironmentId());
export function useLook(): Look {
  const look = useKept((state) => state.look);
  return useMayTry() ? look : "now";
}
export const hasProjects = () =>
  useKept.getState().look !== "now" &&
  mayTry(appAtomRegistry.get(environmentServerConfigsAtom), readPrimaryEnvironmentId());
export function chooseLook(look: Look) {
  localStorage.setItem(KEPT, look);
  useKept.setState({ look });
}

const PREFIX = "project-";

/** A project is one of T3 Code's groups of chats. Its main chat has the same name as the group, and it lasts as long as that chat. */
export type Project = { id: string; name: string; main: EnvironmentThreadShell };

export const isProjectMain = (thread: EnvironmentThreadShell) =>
  thread.id.startsWith(PREFIX) && thread.group?.id === thread.id;

/** The newest first. They do not move when they are used, so that one finds them. */
export const projectsIn = (chats: readonly EnvironmentThreadShell[]): Project[] =>
  chats
    .filter(isProjectMain)
    .toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map((main) => ({ id: main.id, name: main.group!.name, main }));

export const projectOf = (thread: EnvironmentThreadShell, projects: readonly Project[]) =>
  projects.find(({ id }) => id === thread.group?.id);

export const groupOf = ({ id, name }: Project): ThreadGroup => ({ id, name });

const draftIn = (pathname: string) => /^\/draft\/([^/]+)/.exec(pathname)?.[1];

/** The project of a new chat that is open and not sent yet. */
export function draftGroup(pathname: string): ThreadGroup | undefined {
  const draft = draftIn(pathname);
  if (!draft || !hasProjects()) return undefined;
  return useComposerDraftStore.getState().getDraftSession(DraftId.make(draft))?.group;
}

/** The project one is in: that of the open chat. On other pages, still the last one. */
export function useHere(projects: readonly Project[]): Project | undefined {
  const pathname = useLocation({ select: (location) => location.pathname });
  const chats = useChats();
  const draft = draftIn(pathname);
  const ofDraft = useComposerDraftStore((state) =>
    draft ? state.getDraftSession(DraftId.make(draft))?.group?.id : undefined,
  );
  const open = chats.find(({ id }) => pathname.endsWith(`/${id}`));
  // "" is none, and undefined a page that is of no chat.
  let now: string | undefined;
  if (open) now = projectOf(open, projects)?.id ?? "";
  else if (draft || pathname === "/") now = ofDraft ?? "";
  const [last, setLast] = useState("");
  if (now !== undefined && now !== last) setLast(now);
  return projects.find(({ id }) => id === (now ?? last));
}

/** A color and the first letters, like a team has. */
export const ProjectMark = ({ project, className }: { project: Project; className?: string }) => {
  const [first = "", second] = project.name.split(/\s+/);
  return (
    <span
      aria-hidden
      className={cn(
        "company-team flex size-6 shrink-0 items-center justify-center rounded-lg font-bold text-2xs tracking-tight",
        className,
      )}
      style={{ "--hue": hueOf(project.id) } as React.CSSProperties}
    >
      {second ? first.slice(0, 1) + second.slice(0, 1).toUpperCase() : first.slice(0, 2)}
    </span>
  );
};

type Asked =
  | { kind: "new"; chat?: EnvironmentThreadShell }
  | { kind: "move"; chat: EnvironmentThreadShell }
  | { kind: "rename"; project: Project };
const useAsked = create<{ asked: Asked | null }>(() => ({ asked: null }));
export const askProject = (asked: Asked | null) => useAsked.setState({ asked });

/** What the sidebar and the menu of a chat open. */
export function ProjectDialogs() {
  const asked = useAsked((state) => state.asked);
  const environmentId = usePrimaryEnvironmentId();
  if (asked === null || environmentId === null) return null;
  if (asked.kind === "new") return <New chat={asked.chat} environmentId={environmentId} />;
  if (asked.kind === "move") return <Move chat={asked.chat} />;
  return <Rename project={asked.project} />;
}

const close = () => askProject(null);

/** The goal is the first message of the project's main chat. */
function New({
  chat,
  environmentId,
}: {
  chat: EnvironmentThreadShell | undefined;
  environmentId: EnvironmentId;
}) {
  const [name, setName] = useState("");
  const [goal, setGoal] = useState("");
  const model = useOwnModel(environmentId);
  const { defaultRuntimeMode: runtimeMode } = useEnvironmentSettings(environmentId);
  const start = useOrchestrationCommand(threadEnvironment.startTurn, { reportFailure: false });
  const { setThreadAutoSettle } = useThreadActions();
  const setGroups = useSetThreadGroups();
  const navigate = useNavigate();
  const make = async () => {
    if (model === null) {
      close();
      return navigate(CONNECT_AI);
    }
    const id = `${PREFIX}${crypto.randomUUID()}`;
    const title = name.trim();
    const group = { id, name: title };
    const ref = scopeThreadRef(environmentId, ThreadId.make(id));
    const createdAt = new Date().toISOString();
    const how = { modelSelection: model, runtimeMode, interactionMode: "default" as const };
    const made = await start({
      environmentId,
      input: {
        threadId: ref.threadId,
        message: { messageId: newMessageId(), role: "user", text: goal.trim(), attachments: [] },
        ...how,
        bootstrap: {
          createThread: {
            ...how,
            projectId: ProjectId.make("work"),
            title,
            group,
            branch: null,
            worktreePath: null,
            createdAt,
          },
        },
        createdAt,
      },
    });
    if (made._tag === "Failure") throw squashAtomCommandFailure(made);
    close();
    // Or it would be done after a week without use, and the project gone from the list.
    void setThreadAutoSettle(ref, false);
    if (chat) return void setGroups([{ thread: chat, group }]);
    await navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
  };
  return (
    <FormDialog
      title="New project"
      submit="Create"
      dirty={name !== "" || goal !== ""}
      disabled={!name.trim() || !goal.trim()}
      onSubmit={make}
      onClose={close}
    >
      <div className="flex flex-col gap-4">
        <Labeled label="Name">
          <Input
            autoFocus
            required
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </Labeled>
        <Labeled label="Goal">
          <Textarea
            required
            rows={3}
            maxLength={5000}
            value={goal}
            onChange={(event) => setGoal(event.target.value)}
          />
        </Labeled>
      </div>
    </FormDialog>
  );
}

function Move({ chat }: { chat: EnvironmentThreadShell }) {
  const projects = projectsIn(useChats());
  const setGroups = useSetThreadGroups();
  const now = projectOf(chat, projects);
  const move = (project: Project | null) => {
    close();
    void setGroups([{ thread: chat, group: project && groupOf(project) }]);
  };
  return (
    <Dialog open onOpenChange={(open) => open || close()}>
      <DialogPopup className="max-w-sm">
        <DialogHeader>
          <DialogTitle>Move to a project</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="-mx-2 flex max-h-80 flex-col overflow-y-auto">
            {projects.map((project) => (
              <button
                key={project.id}
                type="button"
                aria-pressed={project.id === now?.id}
                className="company-foot"
                onClick={() => move(project)}
              >
                <ProjectMark project={project} />
                <span className="min-w-0 flex-1 truncate">{project.name}</span>
                {project.id === now?.id ? <CheckIcon className="size-4" /> : null}
              </button>
            ))}
            <button
              type="button"
              className="company-foot"
              onClick={() => askProject({ kind: "new", chat })}
            >
              <PlusIcon className="mx-1 size-4" /> New project
            </button>
            {now ? (
              <button type="button" className="company-foot" onClick={() => move(null)}>
                <FolderMinusIcon className="mx-1 size-4" /> Take out of {now.name}
              </button>
            ) : null}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

function Rename({ project }: { project: Project }) {
  const [name, setName] = useState(project.name);
  const chats = useChats().filter(({ group }) => group?.id === project.id);
  const setGroups = useSetThreadGroups();
  const update = useAtomCommand(threadEnvironment.updateMetadata, { reportFailure: false });
  return (
    <FormDialog
      title="Rename project"
      submit="Save"
      disabled={!name.trim()}
      onSubmit={async () => {
        const group = { id: project.id, name: name.trim() };
        const { environmentId, id: threadId } = project.main;
        const named = await update({ environmentId, input: { threadId, title: group.name } });
        if (named._tag === "Failure") throw squashAtomCommandFailure(named);
        await setGroups(chats.map((thread) => ({ thread, group })));
        close();
      }}
      onClose={close}
    >
      <Labeled label="Name">
        <Input
          autoFocus
          required
          maxLength={80}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      </Labeled>
    </FormDialog>
  );
}

/** Takes the project away and leaves its chats, also the main one, among one's own. */
export function useUngroup() {
  const chats = useChats();
  const setGroups = useSetThreadGroups();
  return (project: Project) => {
    if (!confirm(`Remove the project “${project.name}”? Its chats stay.`)) return;
    const own = chats.filter(({ group }) => group?.id === project.id);
    void setGroups(own.map((thread) => ({ thread, group: null }))).catch(failed);
  };
}
