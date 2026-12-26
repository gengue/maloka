import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import {
  EllipsisIcon,
  LaptopIcon,
  type LucideIcon,
  MessagesSquareIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
} from "lucide-react";
import { useMessages } from "gt-react";
import { type MouseEvent, type ReactNode, useState } from "react";

import { openCommandPalette } from "../../commandPaletteBus";
import { resolveThreadStatusPill } from "../../components/Sidebar.logic";
import { Input } from "../../components/ui/input";
import { Kbd } from "../../components/ui/kbd";
import {
  SidebarContent,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebarMobile,
} from "../../components/ui/sidebar";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { useThreadActionMenu } from "../../hooks/useThreadActionMenu";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { api } from "../shared/api";
import { myAdmin } from "../admin/admin";
import { ASSISTANT, Avatar } from "../shared/Avatar";
import { useFace } from "./ChatFace";
import { Logo } from "../shared/Logo";
import { atWork, useMyBots, WORKING } from "./MainChat";
import { me } from "../shared/me";
import { chatTitle } from "../files/sharing";
import { SpaceMenu } from "../account/SpaceMenu";
import { AccountMenu } from "../account/AccountMenu";
import { Waiting } from "../account/CompanyMenu";
import { myPages } from "../shared/pages";
import { failed, Tile } from "../shared/parts";

const DAY = 24 * 60 * 60 * 1000;
const MAC = /Mac|iPhone|iPad/.test(navigator.userAgent);

/** Takes the place of T3 Code's sidebar for people who do not program. */
export function SimpleSidebar() {
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const pathname = useLocation({ select: (location) => location.pathname });
  const newChat = useNewChat();
  const threads = useVisibleThreadShells()
    .filter(
      (thread) =>
        !ofMain(thread) && thread.archivedAt === null && thread.lineage.parentThreadId === null,
    )
    .toSorted((a, b) => lastUse(b) - lastUse(a));
  const today = new Date().setHours(0, 0, 0, 0);
  const groupOf = (thread: EnvironmentThreadShell) =>
    needsMe(thread)
      ? "Needs you"
      : WORKING.has(thread.latestRun?.status ?? "")
        ? "Working"
        : thread.pinnedAt !== null
          ? "Pinned"
          : later(thread)
            ? "Later"
            : lastUse(thread) >= today
              ? "Today"
              : lastUse(thread) >= today - 6 * DAY
                ? "Last 7 days"
                : "Older";
  const used = Math.max(0, ...me.limits.map((limit) => limit.used));
  const pages = myPages().filter(({ to }) => to !== "/you");
  const onPage =
    pages.some(({ to }) => pathname === to) || pathname === "/you" || pathname === "/team";

  return (
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- closes the drawer after any choice in it
    <div
      className="flex h-full min-h-0 flex-col"
      onClick={(event) => {
        if (isMobile && (event.target as HTMLElement).closest("[data-goes]")) setOpenMobile(false);
      }}
    >
      <SidebarHeader className="h-[var(--workspace-topbar-height)] shrink-0 flex-row items-center gap-2 px-4">
        <Link to="/" data-goes className="flex min-w-0 items-center gap-1.5 pl-8">
          <Logo className="size-6 dark:text-primary" />
          <span className="truncate font-semibold tracking-tight">{me.product}</span>
        </Link>
      </SidebarHeader>
      <div className="flex min-h-0 flex-1">
        <ul className="flex w-19 shrink-0 flex-col items-center gap-1 overflow-y-auto px-1.5 pt-1 pb-3">
          <SpaceMenu />
          <Place icon={MessagesSquareIcon} name="Chats" label="Chats" on={!onPage} to="/" />
          {pages.map(({ to, icon, name, short }) => (
            <Place key={to} icon={icon} name={short} label={name} on={pathname === to} to={to}>
              {to === "/admin" && me.waiting > 0 ? <Waiting /> : null}
            </Place>
          ))}
          <li className="flex-1" />
          <Place
            icon={SettingsIcon}
            name="Settings"
            label="Settings"
            on={false}
            to="/settings/appearance"
          />
          <AccountMenu />
        </ul>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex shrink-0 items-center gap-2 px-2 pt-1 pb-2">
            <button
              type="button"
              data-goes
              className="company-search flex h-9 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-full px-3 text-sidebar-muted-foreground text-sm focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => openCommandPalette()}
            >
              <SearchIcon className="size-4" />
              <span className="flex-1 text-left">Search</span>
              <Kbd className="pointer-coarse:hidden">{MAC ? "⌘K" : "Ctrl K"}</Kbd>
            </button>
            <button
              type="button"
              data-goes
              aria-label="New chat"
              title="New chat"
              className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2"
              onClick={() => void newChat()}
            >
              <PlusIcon className="size-4.5" />
            </button>
          </div>
          <SidebarContent>
            {pathname === "/admin" ? (
              <AdminParts />
            ) : (
              <>
                <SidebarGroup className="shrink-0">
                  <SidebarMenu>
                    <Main pathname={pathname} />
                  </SidebarMenu>
                </SidebarGroup>
                {pathname === "/skills" ? null : <Bots />}
                {["Needs you", "Working", "Pinned", "Today", "Last 7 days", "Older", "Later"].map(
                  (group) => {
                    const own = threads.filter((thread) => groupOf(thread) === group);
                    return own.length === 0 ? null : (
                      <SidebarGroup key={group}>
                        <Heading>{group}</Heading>
                        <SidebarMenu>
                          {own.map((thread) => (
                            <Chat key={thread.id} thread={thread} pathname={pathname} />
                          ))}
                        </SidebarMenu>
                      </SidebarGroup>
                    );
                  },
                )}
              </>
            )}
          </SidebarContent>
          {used >= 0.8 ? (
            <p className="px-4 py-3 text-sidebar-muted-foreground text-xs">
              Monthly limit used: {Math.round(used * 100)} %
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}

const Heading = ({ children }: { children: ReactNode }) => (
  <h2 className="px-2 pt-1 pb-1.5 font-semibold text-sidebar-muted-foreground text-xs">
    {children}
  </h2>
);

/** What can be set, in place of the chats. */
function AdminParts() {
  const on = useLocation({ select: (location) => location.hash });
  return myAdmin().map(({ name, parts }) => (
    <SidebarGroup key={name}>
      <Heading>{name}</Heading>
      <SidebarMenu>
        {parts.map(({ id, name: part, icon, hue }) => (
          <SidebarMenuItem key={id}>
            <SidebarMenuButton
              isActive={on === id}
              className="h-auto gap-3 rounded-xl py-1.5"
              render={<Link to="/admin" hash={id} data-goes />}
            >
              <Tile icon={icon} name={part} hue={hue} className="size-8" />
              <span className="flex-1 truncate font-medium text-sidebar-foreground">{part}</span>
              {id === "reviews" && me.waiting > 0 ? <Waiting /> : null}
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  ));
}

/** A part of the product, on the left edge. */
function Place({
  icon: Icon,
  name,
  label,
  on,
  to,
  children,
}: {
  icon: LucideIcon;
  name: string;
  label: string;
  on: boolean;
  to: string;
  children?: ReactNode;
}) {
  return (
    <li className="w-full">
      <Link
        to={to as "/"}
        data-goes
        aria-label={label}
        aria-current={on ? "page" : undefined}
        className="company-place group/place"
      >
        <span className="relative flex h-8 w-13 items-center justify-center rounded-full transition-colors">
          <Icon className="size-5" />
          {children ? <span className="absolute -top-1 right-0">{children}</span> : null}
        </span>
        {name}
      </Link>
    </li>
  );
}

/** One's bots by their faces. A click starts a chat with one. */
function Bots() {
  const chat = useNewChat();
  const bots = useMyBots();
  const threads = useVisibleThreadShells();
  const busy = new Set(threads.filter(atWork).map((thread) => thread.title));
  if (bots.length === 0) return null;
  return (
    <SidebarGroup>
      <Heading>Bots</Heading>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(3.5rem,1fr))] gap-0.5">
        {bots.slice(0, 8).map((bot) => (
          <li key={bot.id}>
            <button
              type="button"
              data-goes
              title={bot.description}
              className="flex w-full cursor-pointer flex-col items-center gap-1 rounded-xl px-0.5 py-1.5 hover:bg-sidebar-row-hover focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => void chat(`$bot-${bot.slug} `).catch(failed)}
            >
              <Avatar
                icon={bot.settings.icon}
                name={bot.slug}
                className="size-10 text-3xl"
                busy={busy.has(bot.title)}
              />
              <span className="line-clamp-2 w-full text-center text-sidebar-foreground/80 text-[0.6875rem] leading-tight">
                {bot.title || bot.slug}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </SidebarGroup>
  );
}

/** The chat that gives work to bots, and below it what each bot is doing. */
function Main({ pathname }: { pathname: string }) {
  const navigate = useNavigate();
  const environmentId = usePrimaryEnvironmentId();
  const threads = useVisibleThreadShells().filter((thread) => thread.archivedAt === null);
  const [busy, setBusy] = useState(false);
  const active = /\/(main|bot)-/.test(pathname);
  const main = threads.find((thread) => thread.id.startsWith("main-"));
  const open = async () => {
    if (environmentId === null) return;
    setBusy(true);
    try {
      const id = main?.id ?? (await api<{ id: string }>("main", "POST")).id;
      await navigate({ to: "/$environmentId/$threadId", params: { environmentId, threadId: id } });
    } catch (error) {
      failed(error);
    }
    setBusy(false);
  };
  if (!main && me.space?.role === "viewer") return null;
  const status = main ? resolveThreadStatusPill({ thread: main }) : null;
  return (
    <>
      <SidebarMenuItem>
        <SidebarMenuButton
          data-goes
          disabled={busy}
          isActive={pathname.includes("/main-")}
          className="h-auto gap-3 rounded-xl py-2"
          onClick={() => void open()}
        >
          <Avatar icon={ASSISTANT} name="" className="size-10" busy={status?.pulse ?? false} />
          <span className="min-w-0 flex-1 text-left">
            <span className="block truncate font-medium text-sidebar-foreground">Assistant</span>
            <span className="block truncate font-normal text-sidebar-muted-foreground text-xs">
              One chat for everything
            </span>
          </span>
          {status ? <span className={`size-1.5 rounded-full ${status.dotClass}`} /> : null}
        </SidebarMenuButton>
      </SidebarMenuItem>
      {active ? (
        <div className="ml-4 border-l pl-1">
          {threads
            .filter((thread) => thread.id.startsWith("bot-"))
            .toSorted((a, b) => lastUse(b) - lastUse(a))
            .slice(0, 6)
            .map((thread) => (
              <Chat key={thread.id} thread={thread} pathname={pathname} />
            ))}
        </div>
      ) : null}
    </>
  );
}

/** Made by the platform: the main chat and those of the bots it asks. */
const ofMain = (thread: EnvironmentThreadShell) => /^(main|bot)-/.test(thread.id);

function Chat({ thread, pathname }: { thread: EnvironmentThreadShell; pathname: string }) {
  const face = useFace(thread.id, thread.title);
  const cloud = usePrimaryEnvironmentId();
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const { openMenu } = useThreadActionMenu({
    threadRef: ref,
    projectCwd: null,
    canShareWithGuest: false,
    onStartRename: () => setRenaming(true),
  });
  const [renaming, setRenaming] = useState(false);
  const update = useAtomCommand(threadEnvironment.updateMetadata, { reportFailure: false });
  const rename = async (title: string) => {
    setRenaming(false);
    if (title === "" || title === thread.title) return;
    const input = { threadId: thread.id, title };
    const result = await update({ environmentId: thread.environmentId, input });
    if (result._tag === "Failure") failed(squashAtomCommandFailure(result));
  };
  const m = useMessages();
  const status = resolveThreadStatusPill({ thread });
  const open = (event: MouseEvent) => {
    event.preventDefault();
    openMenu({ x: event.clientX, y: event.clientY });
  };
  if (renaming) {
    return (
      <SidebarMenuItem>
        <Input
          autoFocus
          aria-label="Name"
          defaultValue={thread.title}
          maxLength={200}
          onFocus={(event) => event.target.select()}
          onBlur={(event) => void rename(event.target.value.trim())}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "Escape") setRenaming(false);
          }}
        />
      </SidebarMenuItem>
    );
  }
  return (
    <SidebarMenuItem className="group/chat relative">
      <SidebarMenuButton
        data-goes
        className="h-9 gap-2 rounded-lg"
        isActive={pathname.endsWith(`/${thread.id}`)}
        title={thread.title}
        onContextMenu={open}
        render={<Link to="/$environmentId/$threadId" params={buildThreadRouteParams(ref)} />}
      >
        {face.title ? (
          <Avatar
            icon={face.icon}
            name={face.name}
            className="size-6"
            busy={status?.pulse ?? false}
          />
        ) : null}
        <span
          className={`min-w-0 flex-1 truncate text-sidebar-foreground ${status ? "font-semibold" : "font-normal"}`}
          dir="auto"
        >
          {chatTitle(thread.title)}
        </span>
        {thread.environmentId === cloud ? null : (
          <LaptopIcon aria-label="On a computer" className="size-3.5" />
        )}
        <span className="flex min-w-6 shrink-0 items-center justify-end text-sidebar-muted-foreground text-xs tabular-nums group-focus-within/chat:opacity-0 group-hover/chat:opacity-0 pointer-coarse:mr-6">
          {status ? (
            <span
              role="img"
              aria-label={m(status.label)}
              title={m(status.label)}
              className={`size-2 rounded-full ${status.dotClass} ${status.pulse ? "motion-safe:animate-status-pulse" : ""}`}
            />
          ) : (
            ago(lastUse(thread))
          )}
        </span>
      </SidebarMenuButton>
      <button
        type="button"
        aria-label={`Menu: ${thread.title}`}
        aria-haspopup="menu"
        onClick={open}
        className="absolute top-1.5 right-1.5 flex size-6 cursor-pointer items-center justify-center rounded-md bg-sidebar opacity-0 hover:bg-accent focus-visible:opacity-100 group-hover/chat:opacity-100 pointer-coarse:opacity-100"
      >
        <EllipsisIcon className="size-4" />
      </button>
    </SidebarMenuItem>
  );
}

/** It asked something and waits for the answer. */
const needsMe = (thread: EnvironmentThreadShell) =>
  thread.hasPendingApprovals || thread.hasPendingUserInput;

/** Put aside until a time that has not come. */
const later = (thread: EnvironmentThreadShell) =>
  Boolean(thread.snoozedUntil) && Date.parse(String(thread.snoozedUntil)) > Date.now();

const lastUse = (thread: EnvironmentThreadShell) =>
  Date.parse(thread.latestUserMessageAt ?? thread.createdAt);

/** How long ago, in as little as possible: 5m, 3h, Mon, 2 Dec. */
function ago(at: number): string {
  const minutes = Math.floor((Date.now() - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`;
  const how: Intl.DateTimeFormatOptions =
    minutes < 6 * 24 * 60 ? { weekday: "short" } : { day: "numeric", month: "short" };
  return new Date(at).toLocaleDateString("en", how);
}

/** Opens an empty chat, with some text already written if given. */
export function useNewChat(): (prompt?: string) => Promise<void> {
  const projects = useProjects();
  const open = useNewThreadHandler();
  const navigate = useNavigate();
  const cloud = usePrimaryEnvironmentId();
  return async (prompt) => {
    const project = projects.find((one) => one.id === "work" && one.environmentId === cloud);
    if (!project) {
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
