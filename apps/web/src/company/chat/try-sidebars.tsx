import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import {
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  ChevronsUpDownIcon,
  EllipsisIcon,
  PencilIcon,
  PlusIcon,
  UngroupIcon,
} from "lucide-react";
import { useMessages } from "gt-react";
import { type ReactNode, useEffect, useState } from "react";

import { resolveThreadStatusPill } from "../../components/Sidebar.logic";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../components/ui/menu";
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "../../components/ui/sidebar";
import { cn } from "../../lib/utils";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { buildThreadRouteParams } from "../../threadRoutes";
import { PERSONAL, PlaceMark, TeamItems } from "../account/space-menu";
import { chatTitle } from "../files/sharing";
import { ASSISTANT, Avatar } from "../shared/avatar";
import { me } from "../shared/me";
import { Heading, Hint, useNow } from "../shared/parts";
import { useFace } from "./chat-face";
import { asksFor } from "./inbox";
import { askedByMain, isMain, useChats } from "./main-chat";
import {
  askProject,
  groupOf,
  type Project,
  ProjectMark,
  projectOf,
  projectsIn,
  useHere,
  useUngroup,
} from "./projects";
import { useNewChat } from "./new-chat";
import { Chat, Done, isDone, lastUse, Main } from "./simple-sidebar";

/** One's chats by project, and those that wait for an answer. */
function useSorted() {
  const now = new Date(useNow()).toISOString();
  const all = useChats().toSorted((a, b) => lastUse(b) - lastUse(a));
  const projects = projectsIn(all);
  const own = all.filter(
    (thread) =>
      !isMain(thread.id) &&
      !askedByMain(thread) &&
      projects.every(({ id }) => id !== thread.id) &&
      isListedThreadLineage(thread.lineage),
  );
  const asks = all.filter(
    (thread) =>
      (isListedThreadLineage(thread.lineage) || askedByMain(thread)) &&
      !isDone(thread) &&
      !effectiveSnoozed(thread, { now }) &&
      asksFor(thread) !== undefined,
  );
  const of = (project: Project | undefined) =>
    own.filter((thread) => projectOf(thread, projects)?.id === project?.id);
  return { all, own, projects, asks, of };
}

/** One project at a time. */
export function Rooms() {
  const pathname = useLocation({ select: (location) => location.pathname });
  const environmentId = usePrimaryEnvironmentId();
  const { all, projects, asks, of } = useSorted();
  const here = useHere(projects);
  const [open, setOpen] = useState(false);
  const chats = of(here);
  return (
    <>
      {asks.length > 0 ? (
        <SidebarGroup className="shrink-0">
          <button
            type="button"
            aria-expanded={open}
            className="company-foot font-semibold"
            onClick={() => setOpen(!open)}
          >
            <span className="flex-1">Needs you</span>
            <Count value={asks.length} />
            <ChevronRightIcon
              className={`size-4 text-sidebar-muted-foreground transition-transform ${open ? "rotate-90" : ""}`}
            />
          </button>
          {open ? <Asks chats={asks} projects={projects} /> : null}
        </SidebarGroup>
      ) : null}
      <SidebarGroup className="shrink-0">
        <SidebarMenu>
          {here ? (
            <MainOf project={here} pathname={pathname} />
          ) : environmentId === null ? null : (
            <Main
              main={all.find(({ id }) => isMain(id))}
              pathname={pathname}
              environmentId={environmentId}
            />
          )}
        </SidebarMenu>
      </SidebarGroup>
      <Chats
        key={here?.id ?? ""}
        title="Chats"
        chats={chats.filter((chat) => !isDone(chat))}
        most={12}
        pathname={pathname}
      />
      <Done
        threads={chats.filter(isDone)}
        all={all}
        pathname={pathname}
        only={here !== undefined}
      />
    </>
  );
}

/** Every project in sight. That of the open chat shows its chats. */
export function OpenProjects() {
  const pathname = useLocation({ select: (location) => location.pathname });
  const environmentId = usePrimaryEnvironmentId();
  const { all, own, projects, asks, of } = useSorted();
  const here = useHere(projects);
  const waits = new Set(asks);
  const quiet = (chat: EnvironmentThreadShell) => !isDone(chat) && !waits.has(chat);
  return (
    <>
      {asks.length > 0 ? (
        <SidebarGroup className="shrink-0">
          <Heading>Needs you</Heading>
          <Asks chats={asks} projects={projects} />
        </SidebarGroup>
      ) : null}
      {environmentId === null ? null : (
        <SidebarGroup className="shrink-0">
          <SidebarMenu>
            <Main
              main={all.find(({ id }) => isMain(id))}
              pathname={pathname}
              environmentId={environmentId}
            />
          </SidebarMenu>
        </SidebarGroup>
      )}
      <SidebarGroup className="shrink-0">
        <div className="flex items-center justify-between">
          <Heading>Projects</Heading>
          <Hint text="New project">
            <button
              type="button"
              aria-label="New project"
              className="mr-1.5 mb-1 flex size-6 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground hover:bg-accent hover:text-foreground"
              onClick={() => askProject({ kind: "new" })}
            >
              <PlusIcon className="size-4" />
            </button>
          </Hint>
        </div>
        <SidebarMenu>
          {projects.map((project) => (
            <Folder
              key={project.id}
              project={project}
              chats={of(project).filter(quiet)}
              here={project.id === here?.id}
              pathname={pathname}
            />
          ))}
        </SidebarMenu>
      </SidebarGroup>
      <Chats title="Chats" chats={of(undefined).filter(quiet)} most={8} pathname={pathname} />
      <Done threads={own.filter(isDone)} all={all} pathname={pathname} />
    </>
  );
}

/** A project in the list. A click opens its main chat, and the arrow only shows what is in it. */
function Folder({
  project,
  chats,
  here,
  pathname,
}: {
  project: Project;
  chats: EnvironmentThreadShell[];
  here: boolean;
  pathname: string;
}) {
  const [chosen, setChosen] = useState<boolean>();
  const open = chosen ?? here;
  const inside = open ? [project.main] : [project.main, ...chats];
  return (
    <SidebarMenuItem className="group/project relative">
      <SidebarMenuButton
        data-goes
        className="h-9 gap-2 pr-15"
        isActive={pathname.endsWith(`/${project.id}`)}
        render={<Link to="/$environmentId/$threadId" params={routeOf(project.main)} />}
      >
        <ProjectMark project={project} />
        <span className="min-w-0 flex-1 truncate font-medium text-sidebar-foreground">
          {project.name}
        </span>
        <Status chats={inside} />
      </SidebarMenuButton>
      <ProjectMenu project={project} inList />
      {chats.length > 0 ? (
        <button
          type="button"
          aria-label={`${open ? "Close" : "Open"}: ${project.name}`}
          aria-expanded={open}
          onClick={() => setChosen(!open)}
          className="absolute top-1.5 right-1.5 flex size-6 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground hover:bg-accent"
        >
          <ChevronRightIcon
            className={`size-3.5 transition-transform ${open ? "rotate-90" : ""}`}
          />
        </button>
      ) : null}
      {open && chats.length > 0 ? (
        <div className="ml-5 border-(--company-line) border-l pl-1.5">
          <Few chats={chats} most={5} pathname={pathname} />
        </div>
      ) : null}
    </SidebarMenuItem>
  );
}

/** The project one is in, and the way to the others. Takes the place of the team at the top. */
export function RoomSwitcher() {
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { all, projects, asks, of } = useSorted();
  const here = useHere(projects);
  const last = useLast(here?.id ?? "", pathname);
  // Where one was in it, or else its main chat.
  const go = (project: Project | undefined) => {
    const was = last(project?.id ?? "");
    const chat = was
      ? [...of(project), ...(project ? [project.main] : all)].find(({ id }) => id === was)
      : project?.main;
    void (chat
      ? navigate({ to: "/$environmentId/$threadId", params: routeOf(chat) })
      : navigate({ to: "/" }));
  };
  const waits = (project: Project | undefined) =>
    asks.filter((chat) => projectOf(chat, projects)?.id === project?.id).length;
  const line = (project: Project | undefined, name: string, mark: ReactNode) => (
    <MenuItem
      key={project?.id ?? ""}
      data-goes
      className="min-h-9 hover:bg-accent sm:min-h-9"
      onClick={() => go(project)}
    >
      {mark}
      <span className="min-w-0 flex-1 truncate">{name}</span>
      {waits(project) > 0 ? (
        <Count value={waits(project)} />
      ) : (
        <Status chats={project ? [project.main, ...of(project)] : of(undefined)} />
      )}
      {project?.id === here?.id ? <CheckIcon aria-label="You are here" /> : null}
    </MenuItem>
  );
  return (
    <Menu>
      <MenuTrigger
        render={
          <button
            type="button"
            className="company-place"
            aria-label={`Project: ${here?.name ?? PERSONAL.name}`}
          />
        }
      >
        {here ? <ProjectMark project={here} /> : <PlaceMark place={PERSONAL} />}
        <span className="truncate font-semibold tracking-tight">{here?.name ?? PERSONAL.name}</span>
        <ChevronsUpDownIcon className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
      </MenuTrigger>
      <MenuPopup align="start" className="w-68">
        <div className="max-h-96 overflow-y-auto">
          {line(undefined, PERSONAL.name, <PlaceMark place={PERSONAL} />)}
          {projects.map((project) =>
            line(project, project.name, <ProjectMark project={project} />),
          )}
        </div>
        <MenuItem onClick={() => askProject({ kind: "new" })}>
          <PlusIcon className="mx-0.5" /> New project
        </MenuItem>
        {me.spaces.length > 0 ? <MenuSeparator /> : null}
        <TeamItems />
      </MenuPopup>
    </Menu>
  );
}

const ROW_BUTTON =
  "absolute top-1.5 flex size-6 cursor-pointer items-center justify-center rounded-md bg-sidebar opacity-0 hover:bg-accent focus-visible:opacity-100 pointer-coarse:opacity-100 data-popup-open:opacity-100";

const visited = new Map<string, string>();

/** The last chat that was open in each project, until the page is loaded again. */
function useLast(room: string, pathname: string) {
  const [, chat] = /^\/(?!draft\/)[^/]+\/([^/]+)$/.exec(pathname) ?? [];
  const isHere = useChats().some(
    ({ id, group }) => id === chat && (room === "" || group?.id === room),
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- remembers where one was, which nothing shows until one comes back
  useEffect(() => {
    if (chat && isHere) visited.set(room, chat);
  }, [room, chat, isHere]);
  return (id: string) => visited.get(id);
}

/** The chat that runs a project. */
function MainOf({ project, pathname }: { project: Project; pathname: string }) {
  return (
    <SidebarMenuItem className="group/project relative">
      <SidebarMenuButton
        data-goes
        isActive={pathname.endsWith(`/${project.id}`)}
        className="h-auto gap-3 py-1.5 pr-9"
        render={<Link to="/$environmentId/$threadId" params={routeOf(project.main)} />}
      >
        <Avatar icon={ASSISTANT} name="" className="size-9" />
        <span className="min-w-0 flex-1 truncate font-medium text-sidebar-foreground">
          Main chat
        </span>
        <Status chats={[project.main]} />
      </SidebarMenuButton>
      <ProjectMenu project={project} />
    </SidebarMenuItem>
  );
}

function ProjectMenu({ project, inList = false }: { project: Project; inList?: boolean }) {
  const chat = useNewChat();
  const ungroup = useUngroup();
  return (
    <Menu>
      <MenuTrigger
        aria-label={`Menu: ${project.name}`}
        className={cn(
          ROW_BUTTON,
          inList ? "right-8 group-hover/project:opacity-100" : "top-3 right-1.5 opacity-100",
        )}
      >
        <EllipsisIcon className="size-4" />
      </MenuTrigger>
      <MenuPopup align="start">
        <MenuItem data-goes onClick={() => void chat(undefined, groupOf(project))}>
          <PlusIcon /> New chat
        </MenuItem>
        <MenuItem onClick={() => askProject({ kind: "rename", project })}>
          <PencilIcon /> Rename
        </MenuItem>
        <MenuItem onClick={() => ungroup(project)}>
          <UngroupIcon /> Remove
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function Chats({
  title,
  chats,
  most,
  pathname,
}: {
  title: string;
  chats: EnvironmentThreadShell[];
  most: number;
  pathname: string;
}) {
  if (chats.length === 0) return null;
  return (
    <SidebarGroup className="shrink-0">
      <Heading>{title}</Heading>
      <Few chats={chats} most={most} pathname={pathname} />
    </SidebarGroup>
  );
}

/** The last ones, and the rest when asked for. */
function Few({
  chats,
  most,
  pathname,
}: {
  chats: EnvironmentThreadShell[];
  most: number;
  pathname: string;
}) {
  const [all, setAll] = useState(false);
  // One more line for one more chat would save nothing.
  const some = all || chats.length <= most + 1 ? chats : chats.slice(0, most);
  return (
    <SidebarMenu>
      {some.map((chat) => (
        <Chat key={chat.id} thread={chat} pathname={pathname} />
      ))}
      {some.length < chats.length ? (
        <SidebarMenuItem>
          <SidebarMenuButton className="text-sidebar-muted-foreground" onClick={() => setAll(true)}>
            <ChevronDownIcon /> {chats.length - some.length} more
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : null}
    </SidebarMenu>
  );
}

function Asks({ chats, projects }: { chats: EnvironmentThreadShell[]; projects: Project[] }) {
  return (
    <SidebarMenu>
      {chats.map((chat) => (
        <Ask key={chat.id} chat={chat} project={projectOf(chat, projects)} />
      ))}
    </SidebarMenu>
  );
}

function Ask({ chat, project }: { chat: EnvironmentThreadShell; project: Project | undefined }) {
  const face = useFace(chat.id, chat.title);
  const open = useLocation({ select: (location) => location.pathname.endsWith(`/${chat.id}`) });
  const main = isMain(chat.id) ? "Assistant" : chatTitle(chat.title);
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        data-goes
        isActive={open}
        className="h-auto gap-3 py-1.5"
        render={<Link to="/$environmentId/$threadId" params={routeOf(chat)} />}
      >
        <Avatar icon={face.title ? face.icon : ASSISTANT} name={face.name} className="size-7" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-sidebar-foreground" dir="auto">
            {main}
          </span>
          <span className="block truncate font-normal text-sidebar-muted-foreground text-xs">
            {[asksFor(chat), project?.main.id === chat.id ? undefined : project?.name]
              .filter(Boolean)
              .join(" · ")}
          </span>
        </span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
}

const Count = ({ value }: { value: number }) => (
  <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 font-semibold text-primary-foreground text-xs tabular-nums">
    {value}
  </span>
);

/** The first of them that has something to tell. */
function Status({ chats }: { chats: EnvironmentThreadShell[] }) {
  const m = useMessages();
  const status = chats.map((thread) => resolveThreadStatusPill({ thread })).find(Boolean);
  if (!status) return null;
  return (
    <span
      role="img"
      aria-label={m(status.label)}
      className={`size-2 shrink-0 rounded-full ${status.dotClass} ${status.pulse ? "motion-safe:animate-status-pulse" : ""}`}
    />
  );
}

const routeOf = (chat: EnvironmentThreadShell) =>
  buildThreadRouteParams(scopeThreadRef(chat.environmentId, chat.id));
