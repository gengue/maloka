import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { type EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ProjectIconOverride } from "@t3tools/contracts/project";
import { Link, useNavigate } from "@tanstack/react-router";
import {
  AlarmClockIcon,
  ArchiveIcon,
  CheckIcon,
  FolderIcon,
  FolderMinusIcon,
  GitBranchIcon,
  LaptopIcon,
  PauseIcon,
  PlusIcon,
  TriangleAlertIcon,
  UsersIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { create } from "zustand";

import { ProjectIconGlyph } from "../../components/ProjectFavicon";
import {
  initialProjectIconDraft,
  ProjectIconPicker,
  projectIconFromDraft,
} from "../../components/settings/ProjectIconPickerDialog";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { Spinner } from "../../components/ui/spinner";
import { Textarea } from "../../components/ui/textarea";
import { cn } from "../../lib/utils";
import { deriveProjectIdentity } from "../../projectIdentity";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { automationsOf } from "../automations/schedule";
import { FindRepos, type Found } from "../files/team-repos";
import { api, type ProjectMore, type Repo } from "../shared/api";
import { describe } from "../shared/format";
import { me } from "../shared/me";
import { differs, failed, FormDialog, Hint, Labeled, useApi } from "../shared/parts";
import { ChooseFolder } from "./choose-folder";
import {
  ChooseWhere,
  isTheirs,
  lastOf,
  leaveInBox,
  saveGoal,
  useArchiveThere,
  useClone,
  useMakeThere,
  workOf,
  type Where,
} from "./computer-projects";
import { useComputerOf, useMyProjects, useOpenProject, useProjectOf } from "./my-projects";
import { CONNECT_AI, useOwnModel } from "./own-model";

/** The icon that was chosen, or the first letters on a color. */
export const ProjectMark = ({
  project,
  className,
}: {
  project: Pick<EnvironmentProject, "title" | "projectIcon">;
  className?: string;
}) => {
  const { monogram: text, color } = deriveProjectIdentity(project.title);
  return (
    <span aria-hidden className={cn("flex size-6 shrink-0 items-center justify-center", className)}>
      <ProjectIconGlyph
        icon={project.projectIcon ?? { kind: "monogram", text, color }}
        className="size-full"
      />
    </span>
  );
};

type Asked =
  | { kind: "new"; chat?: EnvironmentThreadShell }
  | { kind: "move"; chat: EnvironmentThreadShell }
  | { kind: "about" | "archive"; project: EnvironmentProject };
const useAsked = create<{ asked: Asked | null }>(() => ({ asked: null }));
export const askProject = (asked: Asked | null) => useAsked.setState({ asked });
const isSame = (a: EnvironmentProject, b: EnvironmentProject) =>
  a.id === b.id && a.environmentId === b.environmentId;
const close = () => askProject(null);

/** What the sidebar, an open chat and the menu of a chat ask for. */
export function ProjectDialogs() {
  const asked = useAsked((state) => state.asked);
  const environmentId = usePrimaryEnvironmentId();
  const projects = useMyProjects();
  if (asked === null || environmentId === null) return null;
  if (asked.kind === "new") return <New chat={asked.chat} environmentId={environmentId} />;
  if (asked.kind === "move") return <Move chat={asked.chat} />;
  // As it is now. The same id can be on two computers.
  const project = projects.find((one) => isSame(one, asked.project));
  if (!project) return null;
  return asked.kind === "about" ? <About project={project} /> : <Archive project={project} />;
}

type Fields = {
  name: string;
  icon: ProjectIconOverride | null;
  goal: string;
  repos: (Pick<Repo, "url" | "name"> & { problem?: string })[];
};

function New({
  chat,
  environmentId,
}: {
  /** What goes into it. */
  chat: EnvironmentThreadShell | undefined;
  environmentId: EnvironmentId;
}) {
  const [first] = useState<Fields>({ name: "", icon: null, goal: "", repos: [] });
  const [value, setValue] = useState(first);
  const [where, setWhere] = useState<Where>({ environmentId, computer: null });
  const [isChoosing, setIsChoosing] = useState(false);
  const [newId] = useState(() => `project-${crypto.randomUUID()}`);
  const makeThere = useMakeThere(where.environmentId);
  const model = useOwnModel(where.environmentId);
  const navigate = useNavigate();
  const update = useAtomCommand(projectEnvironment.update, { reportFailure: false });
  const move = useMove();
  const make = async () => {
    const { name, icon, goal, repos } = value;
    const addresses = repos.map(({ url }) => url);
    if (where.computer !== null) {
      if (model === null) throw new Error("That computer has no AI yet.");
      await makeThere(newId, where, { name: name.trim(), goal, repos: addresses }, model);
      return finish(where.environmentId, newId, icon);
    }
    if (!me.ai && model === null) {
      close();
      return navigate(CONNECT_AI);
    }
    const { id } = await api<{ id: string }>("projects", "POST", {
      name,
      goal,
      repos: addresses,
      ...(where.folder && {
        folder: where.folder.path.slice(workOf(environmentId)!.length + 1),
        isNew: where.folder.isNew,
      }),
      ...(me.ai ? {} : { model }),
    });
    if (isTheirs(where) && goal.trim()) leaveInBox(environmentId, id, goal);
    await finish(environmentId, id, icon);
  };
  const finish = async (environmentId: EnvironmentId, id: string, icon: Fields["icon"]) => {
    close();
    if (icon) {
      const input = { projectId: ProjectId.make(id), projectIcon: icon };
      const changed = await update({ environmentId, input });
      if (changed._tag === "Failure") failed(squashAtomCommandFailure(changed));
    }
    const main = scopeThreadRef(environmentId, ThreadId.make(id));
    if (chat) await move(chat, id);
    else await navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(main) });
  };
  return (
    <FormDialog
      title="New project"
      submit="Create"
      working="Creating…"
      dirty={differs(value, first)}
      disabled={!value.name.trim()}
      onSubmit={make}
      onClose={close}
      onBack={() => setIsChoosing(false)}
      step={
        isChoosing ? (
          <ChooseFolder
            {...where}
            onBack={() => setIsChoosing(false)}
            onChoose={(folder) => {
              setWhere({ ...where, folder });
              if (!value.name.trim())
                setValue({ ...value, name: lastOf(folder.path).slice(0, 80) });
              setIsChoosing(false);
            }}
          />
        ) : null
      }
    >
      <ProjectFields value={value} onChange={setValue} />
      <div className="mt-4 flex flex-wrap items-center gap-1.5">
        {/* A chat stays where it works. */}
        {chat ? null : (
          <ChooseWhere where={where} onChange={setWhere} onFolder={() => setIsChoosing(true)} />
        )}
        <Repos repos={value.repos} onChange={(repos) => setValue({ ...value, repos })} />
      </div>
    </FormDialog>
  );
}

/** What a project is. Saved all at once. */
function About({ project }: { project: EnvironmentProject }) {
  const [projects] = useApi<ProjectMore[]>("projects");
  const more = projects?.find(({ id }) => id === project.id);
  return more ? <Edit project={project} more={more} /> : null;
}

function Edit({ project, more }: { project: EnvironmentProject; more: ProjectMore }) {
  const { environmentId } = project;
  const computer = useComputerOf(project);
  const [first] = useState<Fields>({
    name: project.title,
    icon: project.projectIcon?.kind ? (project.projectIcon as ProjectIconOverride) : null,
    goal: more.goal,
    repos: more.repos,
  });
  const [value, setValue] = useState(first);
  const isDirty = differs(value, first);
  const updateProject = useAtomCommand(projectEnvironment.update, { reportFailure: false });
  const updateChat = useAtomCommand(threadEnvironment.updateMetadata, { reportFailure: false });
  const save = async () => {
    const title = value.name.trim();
    // Only what changed: someone else in the team can have changed the rest meanwhile.
    const goal = value.goal === first.goal ? undefined : value.goal;
    const repos = differs(value.repos, first.repos) ? value.repos.map(({ url }) => url) : undefined;
    if (computer) {
      if (goal !== undefined)
        await saveGoal({ id: project.id, environmentId, folder: project.workspaceRoot }, goal);
    } else if (goal !== undefined || repos)
      await api(`projects/${project.id}`, "PATCH", { goal, repos });
    if (title !== first.name || differs({ icon: value.icon }, { icon: first.icon })) {
      const input = { projectId: project.id, title, projectIcon: value.icon };
      const changed = await updateProject({ environmentId, input });
      if (changed._tag === "Failure") throw squashAtomCommandFailure(changed);
    }
    // Its main chat is called like it where T3 Code lists chats.
    if (title !== first.name)
      await updateChat({ environmentId, input: { threadId: ThreadId.make(project.id), title } });
    close();
  };
  const readOnly = me.space?.role === "viewer" || Boolean(computer?.off);
  return (
    <FormDialog
      title="About this project"
      submit="Save"
      dirty={isDirty}
      disabled={!isDirty || !value.name.trim()}
      onSubmit={save}
      onClose={close}
    >
      <div className="flex flex-col gap-5">
        <fieldset disabled={readOnly} className="contents">
          <ProjectFields value={value} onChange={setValue} />
          {computer ? null : (
            <Part name="Repositories">
              <Repos repos={value.repos} onChange={(repos) => setValue({ ...value, repos })} />
            </Part>
          )}
        </fieldset>
        {computer ? (
          <>
            <Cloned project={project} readOnly={readOnly} />
            <Part name="Where">
              <span className="company-chip">
                <LaptopIcon className="size-3.5" />
                {computer.name}
                {computer.off ? <span className="text-warning">{computer.off}</span> : null}
              </span>
              <span className="company-chip max-w-full">
                <FolderIcon className="size-3.5 shrink-0" />
                <span className="truncate">{project.workspaceRoot}</span>
              </span>
            </Part>
          </>
        ) : (
          <Part name="Starts by itself">
            <Tasks project={project} readOnly={readOnly} />
          </Part>
        )}
        <Part name="People">
          {me.space ? (
            <Link to="/team" className="company-chip" onClick={close}>
              <UsersIcon className="size-3.5" />
              {me.space.name}
            </Link>
          ) : (
            <span className="text-muted-foreground text-sm">Only you</span>
          )}
        </Part>
        {readOnly ? null : (
          <Button
            type="button"
            variant="ghost"
            className="w-fit text-muted-foreground"
            onClick={() => askProject({ kind: "archive", project })}
          >
            <ArchiveIcon /> Archive project
          </Button>
        )}
      </div>
    </FormDialog>
  );
}

function ProjectFields({ value, onChange }: { value: Fields; onChange: (value: Fields) => void }) {
  const set = (part: Partial<Fields>) => onChange({ ...value, ...part });
  const { name, icon, goal } = value;
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end gap-2">
        <ChooseIcon name={name.trim()} icon={icon} onChange={(next) => set({ icon: next })} />
        <Labeled label="Name" className="flex-1">
          <Input
            autoFocus
            required
            maxLength={80}
            value={name}
            onChange={(event) => set({ name: event.target.value })}
          />
        </Labeled>
      </div>
      <Labeled label="Goal">
        <Textarea
          rows={3}
          maxLength={5000}
          placeholder="What should be true at the end?"
          value={goal}
          onChange={(event) => set({ goal: event.target.value })}
        />
      </Labeled>
    </div>
  );
}

/** The button shows at once what is chosen. */
function ChooseIcon({
  name,
  icon,
  onChange,
}: Pick<Fields, "name" | "icon"> & { onChange: (icon: ProjectIconOverride) => void }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => initialProjectIconDraft(icon, name || "Project"));
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setDraft(initialProjectIconDraft(icon, name || "Project"));
        setOpen(next);
      }}
    >
      <Hint text="Icon">
        <PopoverTrigger
          aria-label="Icon"
          className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-lg border bg-card hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring sm:size-8"
        >
          {name || icon ? (
            <ProjectMark project={{ title: name || "?", projectIcon: icon }} className="size-5" />
          ) : (
            <FolderIcon className="size-4 text-muted-foreground" />
          )}
        </PopoverTrigger>
      </Hint>
      <PopoverPopup align="start" width="lg" aria-label="Icon">
        <ProjectIconPicker
          draft={draft}
          savedIcon={icon?.kind === "lucide" ? icon.name : null}
          preview={null}
          onEnter={() => setOpen(false)}
          onDraftChange={(next) => {
            setDraft(next);
            const chosen = projectIconFromDraft(next);
            if (chosen) onChange(chosen);
          }}
        />
      </PopoverPopup>
    </Popover>
  );
}

/** The repositories of a project in the cloud, or of one that is not made yet. */
function Repos({
  repos,
  onChange,
}: {
  repos: Fields["repos"];
  onChange: (repos: Fields["repos"]) => void;
}) {
  return (
    <>
      {repos.map((repo) => (
        <span key={repo.url} className="company-chip max-w-full">
          {repo.problem ? (
            <Hint text={repo.problem}>
              <TriangleAlertIcon
                role="img"
                aria-label={`Not up to date: ${repo.problem}`}
                className="size-3.5 shrink-0 text-warning"
              />
            </Hint>
          ) : (
            <GitBranchIcon className="size-3.5 shrink-0" />
          )}
          <span className="truncate">{repo.name}</span>
          <button
            type="button"
            aria-label={`Remove: ${repo.name}`}
            onClick={() => onChange(repos.filter((one) => one !== repo))}
          >
            <XIcon className="size-3.5" />
          </button>
        </span>
      ))}
      <Popover>
        <AddRepo />
        <PopoverPopup align="start" width="md" aria-label="Repositories">
          <FindRepos from="projects/repos" chosen={repos} onChange={onChange} />
        </PopoverPopup>
      </Popover>
    </>
  );
}

/** The repositories in the folder of a project on a computer, as T3 Code finds them there. */
function Cloned({ project, readOnly }: { project: EnvironmentProject; readOnly: boolean }) {
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<Found[]>([]);
  const [busy, setBusy] = useState(false);
  const clone = useClone(project.environmentId);
  const repos = project.trackedFolders ?? [];
  if (readOnly && repos.length === 0) return null;
  const add = () => {
    setBusy(true);
    setOpen(false);
    const addresses = chosen.map(({ url }) => url);
    void clone(project.id, project.workspaceRoot, addresses).finally(() => {
      setChosen([]);
      setBusy(false);
    });
  };
  return (
    <Part name="Repositories">
      {repos.map(({ path, name }) => (
        <span key={path} className="company-chip max-w-full">
          <GitBranchIcon className="size-3.5 shrink-0" />
          <span className="truncate">{name}</span>
        </span>
      ))}
      {readOnly ? null : (
        <Popover open={open} onOpenChange={(next) => setOpen(next && !busy)}>
          <AddRepo busy={busy} />
          <PopoverPopup align="start" width="md" aria-label="Repositories">
            <div className="flex flex-col gap-3">
              <FindRepos from="projects/repos" chosen={chosen} onChange={setChosen} />
              <Button type="button" size="sm" disabled={chosen.length === 0} onClick={add}>
                Add
              </Button>
            </div>
          </PopoverPopup>
        </Popover>
      )}
    </Part>
  );
}

const AddRepo = ({ busy = false }: { busy?: boolean }) => (
  <Hint text="Add a repository">
    <PopoverTrigger aria-label="Add a repository" aria-busy={busy} className="company-chip px-2.5">
      {busy ? <Spinner className="size-3.5" /> : <PlusIcon className="size-3.5" />}
      <GitBranchIcon className="size-3.5" />
    </PopoverTrigger>
  </Hint>
);

const Part = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="flex flex-col gap-1.5">
    <span className="font-medium text-sm">{name}</span>
    <div className="flex flex-wrap items-center gap-1.5">{children}</div>
  </div>
);

const AddChip = ({ name, onClick }: { name: string; onClick: () => void }) => (
  <Hint text={name}>
    <button type="button" aria-label={name} className="company-chip px-2" onClick={onClick}>
      <PlusIcon className="size-3.5" />
    </button>
  </Hint>
);

/** The automations that work in this project. */
function Tasks({ project, readOnly }: { project: EnvironmentProject; readOnly: boolean }) {
  const navigate = useNavigate();
  const { data } = useEnvironmentQuery(
    serverEnvironment.scheduledTasksLive({ environmentId: project.environmentId, input: {} }),
  );
  const own = automationsOf(
    (data?.tasks ?? []).filter(({ projectId }) => projectId === project.id),
    data?.timeZone,
  );
  return (
    <>
      {own.map(({ id, tasks: [task], schedule }) => (
        <Link key={id} to="/automations" className="company-chip max-w-full" onClick={close}>
          <AlarmClockIcon className="size-3.5 shrink-0" />
          <span className="truncate">{task.title}</span>
          <span className="shrink-0 text-muted-foreground">{describe(schedule)}</span>
        </Link>
      ))}
      {readOnly ? null : (
        <AddChip
          name="Add an automation"
          onClick={() => {
            close();
            void navigate({ to: "/automations", hash: `in-${project.id}` });
          }}
        />
      )}
    </>
  );
}

function Archive({ project }: { project: EnvironmentProject }) {
  const navigate = useNavigate();
  const computer = useComputerOf(project);
  const setArchived = useSetArchived();
  const lines = [
    { icon: PauseIcon, text: computer ? "Its chats stop" : "What it does by itself stops" },
    {
      icon: FolderIcon,
      text: computer ? "Nothing in its folder changes" : "Its files stay, and you can restore it",
    },
  ];
  return (
    <FormDialog
      title={`Archive ${project.title}?`}
      submit="Archive"
      onSubmit={async () => {
        await setArchived(project, true);
        close();
        await navigate({ to: "/" });
      }}
      onClose={close}
    >
      <ul className="flex flex-col gap-3 text-sm">
        {lines.map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-center gap-3">
            <Icon className="size-4 text-muted-foreground" />
            {text}
          </li>
        ))}
      </ul>
    </FormDialog>
  );
}

function useSetArchived() {
  const cloud = usePrimaryEnvironmentId();
  const there = useArchiveThere();
  return async (project: EnvironmentProject, archived: boolean): Promise<void> => {
    if (project.environmentId !== cloud) return there(project, archived);
    await api(`projects/${project.id}/archived`, "PUT", { archived });
  };
}

/** In place of the box to write, in a chat of a project that was put away. */
export function PutAway({ project }: { project: EnvironmentProject }) {
  const [busy, setBusy] = useState(false);
  const computer = useComputerOf(project);
  const setArchived = useSetArchived();
  return (
    <div className="flex items-center justify-center gap-3 rounded-2xl border bg-card p-3 text-sm">
      <ArchiveIcon className="size-4 text-muted-foreground" />
      Archived
      {me.space?.role === "viewer" ? null : (
        <Button
          size="sm"
          variant="outline"
          disabled={busy || Boolean(computer?.off)}
          onClick={() => {
            setBusy(true);
            void setArchived(project, false)
              .catch(failed)
              .finally(() => setBusy(false));
          }}
        >
          Restore
        </Button>
      )}
    </div>
  );
}

const SAVING = /still saving/;

/** Takes a chat to a project, or out of it. T3 Code refuses it for a moment after an answer, while it saves. */
function useMove() {
  const move = useAtomCommand(projectEnvironment.moveThreadWorkspace, { reportFailure: false });
  return async ({ environmentId, id: threadId }: EnvironmentThreadShell, to: string) => {
    const target = { type: "project" as const, projectId: ProjectId.make(to) };
    for (let tries = 0; ; tries++) {
      const moved = await move({ environmentId, input: { threadId, target } });
      if (moved._tag === "Success") return;
      const error = squashAtomCommandFailure(moved);
      if (tries === 8 || !SAVING.test(String(error))) return failed(error);
      await new Promise((next) => setTimeout(next, 1000));
    }
  };
}

function Move({ chat }: { chat: EnvironmentThreadShell }) {
  const projects = useMyProjects().filter(
    ({ archivedAt, environmentId }) => !archivedAt && environmentId === chat.environmentId,
  );
  const isInCloud = chat.environmentId === usePrimaryEnvironmentId();
  const now = useProjectOf(chat);
  const move = useMove();
  const moveTo = (id: string) => {
    close();
    if (id !== chat.projectId) void move(chat, id);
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
                onClick={() => moveTo(project.id)}
              >
                <ProjectMark project={project} />
                <span className="min-w-0 flex-1 truncate">{project.title}</span>
                {project.id === now?.id ? <CheckIcon className="size-4" /> : null}
              </button>
            ))}
            {isInCloud ? (
              <button
                type="button"
                className="company-foot"
                onClick={() => askProject({ kind: "new", chat })}
              >
                <PlusIcon className="mx-1 size-4" /> New project
              </button>
            ) : projects.length === 0 ? (
              <p className="p-2 text-muted-foreground text-sm">No projects on this computer yet.</p>
            ) : null}
            {now ? (
              <button type="button" className="company-foot" onClick={() => moveTo("work")}>
                <FolderMinusIcon className="mx-1 size-4" /> Take out of {now.title}
              </button>
            ) : null}
          </div>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}

/** Before the title of a chat that is in a project: the way to its main chat. */
export function ProjectCrumb({ project }: { project: EnvironmentProject }) {
  const open = useOpenProject();
  return (
    <Hint text={project.title}>
      <button
        type="button"
        aria-label={project.title}
        className="mr-1.5 shrink-0 cursor-pointer rounded-md focus-visible:outline-2 focus-visible:outline-ring"
        onClick={() => open(project)}
      >
        <ProjectMark project={project} />
      </button>
    </Hint>
  );
}
