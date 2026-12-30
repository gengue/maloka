import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { resolveOlderSettledScopes } from "@t3tools/client-runtime/state/thread-list";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadRequest } from "@t3tools/client-runtime/state/thread-status";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import {
  CheckCheckIcon,
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  EllipsisIcon,
  PlusIcon,
  SearchIcon,
} from "lucide-react";
import { useMessages } from "gt-react";
import { type MouseEvent, useEffect, useRef, useState } from "react";

import { openCommandPalette } from "../../commandPaletteBus";
import { resolveThreadStatusPill } from "../../components/Sidebar.logic";
import { useThreadIntentPrefetch } from "../../components/sidebar/useThreadIntentPrefetch";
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
import { undoLatestThreadAction, useThreadUndoNotice } from "../../hooks/showThreadUndoNotice";
import { cn } from "../../lib/utils";
import { useThreadActionMenu } from "../../hooks/useThreadActionMenu";
import { useThreadActions } from "../../hooks/useThreadActions";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { registerSettleAndAdvance, settleAndAdvance } from "../../settleAndAdvance";
import { useOlderSettledShelf, useOlderSettledShelfGrowth } from "../../state/olderSettledShelf";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { api } from "../shared/api";
import { myAdmin } from "../admin/admin";
import { ASSISTANT, Avatar } from "../shared/avatar";
import { useBotOf, useFace } from "./chat-face";
import { BotCard, ChatCard, Hover } from "./hover-card";
import { DOCK } from "../shared/pages";
import {
  askedByMain,
  atWork,
  type BriefItem,
  isMain,
  useChats,
  useMyBots,
  WORKING,
} from "./main-chat";
import { usePlace } from "./place";
import { CONNECT_AI, useOwnModel } from "./own-model";
import { UpdateButton } from "./update-button";
import { me } from "../shared/me";
import { chatTitle } from "../files/sharing";
import { AccountMenu } from "../account/account-menu";
import { SettingsParts, useInSettings } from "../account/settings";
import { SpaceSwitcher } from "../account/space-menu";
import { Waiting } from "../account/company-menu";
import { Ago, failed, Heading, Hint, Tile, useNow } from "../shared/parts";

const MOST_BOTS = 8;
const SOME_DONE = 20;
/** The groups that can be cleared at once: the others hold what someone chose to keep in sight. */
const BY_DATE = ["Today", "Last 7 days", "Older"];
const DAY = 24 * 60 * 60 * 1000;
const MAC = /Mac|iPhone|iPad/.test(navigator.userAgent);

/** Takes the place of T3 Code's sidebar for people who do not program. */
export function SimpleSidebar() {
  const { isMobile, setOpenMobile } = useSidebarMobile();
  const pathname = useLocation({ select: (location) => location.pathname });
  const inSettings = useInSettings();
  const environmentId = usePrimaryEnvironmentId();
  const newChat = useNewChat();
  useSettling();
  const all = useChats().toSorted((a, b) => lastUse(b) - lastUse(a));
  const botOf = useBotOf();
  const mine = all.filter((thread) => !ofMain(thread) && isListedThreadLineage(thread.lineage));
  const [allBots, setAllBots] = useState(false);
  const everyBot = useMyBots()
    .map((bot) => ({ bot, thread: mine.find((thread) => botOf(thread) === bot.slug) }))
    .toSorted((a, b) => (b.thread ? lastUse(b.thread) : 0) - (a.thread ? lastUse(a.thread) : 0));
  const bots = allBots ? everyBot : everyBot.slice(0, MOST_BOTS);
  // Those of the bots that are not in sight stay in the list below, wherever "All bots" is.
  const threads = mine.filter(
    (thread) => !everyBot.slice(0, MOST_BOTS).some((one) => one.thread === thread),
  );
  const asked = all.filter(askedByMain).slice(0, 6);
  const now = useNow();
  const today = new Date(now).setHours(0, 0, 0, 0);
  const groupOf = (thread: EnvironmentThreadShell) =>
    effectiveSnoozed(thread, { now: new Date(now).toISOString() })
      ? "Later"
      : resolveThreadRequest(thread) !== null
        ? "Needs you"
        : WORKING.has(thread.latestRun?.status ?? "")
          ? "Working"
          : isDone(thread)
            ? "Done"
            : thread.pinnedAt !== null
              ? "Pinned"
              : lastUse(thread) >= today
                ? "Today"
                : lastUse(thread) >= today - 6 * DAY
                  ? "Last 7 days"
                  : "Older";
  const used = Math.max(0, ...me.limits.map((limit) => limit.used));

  return (
    // Closes the drawer after any choice in it.
    <div
      className="flex h-full min-h-0 flex-col"
      onClick={(event) => {
        if (isMobile && (event.target as HTMLElement).closest("[data-goes]")) setOpenMobile(false);
      }}
    >
      <SidebarHeader className="h-[var(--workspace-topbar-height)] shrink-0 flex-row items-center gap-2 px-3">
        <div className="flex min-w-0 flex-1 pl-8">
          <SpaceSwitcher />
        </div>
        <Hint text="New chat">
          <button
            type="button"
            data-goes
            aria-label="New chat"
            className="flex size-8 shrink-0 cursor-pointer items-center justify-center rounded-full bg-primary text-primary-foreground transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-primary-foreground focus-visible:-outline-offset-4"
            onClick={() => void newChat()}
          >
            <PlusIcon className="size-4.5" />
          </button>
        </Hint>
      </SidebarHeader>
      <button
        type="button"
        data-goes
        hidden={inSettings}
        className="company-search mx-2.5 mt-1 mb-2 flex h-9 shrink-0 cursor-pointer items-center gap-2 rounded-full px-3 text-sidebar-muted-foreground text-sm focus-visible:outline-2 focus-visible:outline-ring"
        onClick={() => openCommandPalette()}
      >
        <SearchIcon className="size-4" />
        <span className="flex-1 text-left">Search</span>
        <Kbd className="pointer-coarse:hidden">{MAC ? "⌘K" : "Ctrl K"}</Kbd>
      </button>
      <SidebarContent>
        {pathname === "/admin" ? (
          <AdminParts />
        ) : inSettings ? (
          <SettingsParts />
        ) : (
          <>
            <SidebarGroup className="shrink-0">
              <SidebarMenu>
                {environmentId === null ? null : (
                  <Main pathname={pathname} environmentId={environmentId} />
                )}
                {bots.map((one) => (
                  <Bot key={one.bot.id} {...one} pathname={pathname} />
                ))}
              </SidebarMenu>
              <div className="flex h-8 items-center gap-1 pr-1.5 pl-2">
                {everyBot.length > MOST_BOTS ? (
                  <button
                    type="button"
                    aria-expanded={allBots}
                    onClick={() => setAllBots(!allBots)}
                    className="company-quiet"
                  >
                    {allBots ? "Fewer bots" : "All bots"}
                  </button>
                ) : null}
                <Link to="/skills" hash="bots" data-goes className="company-quiet ml-auto">
                  <PlusIcon className="size-3.5" />
                  Add bot
                </Link>
              </div>
            </SidebarGroup>
            {["Needs you", "Working", "Pinned", ...BY_DATE, "Later"].map((group) => {
              const own = threads.filter((thread) => groupOf(thread) === group);
              return own.length === 0 ? null : (
                <SidebarGroup key={group}>
                  <div className="flex items-start justify-between">
                    <Heading>{group}</Heading>
                    {BY_DATE.includes(group) ? <AllDone group={group} threads={own} /> : null}
                  </div>
                  <SidebarMenu>
                    {own.map((thread) => (
                      <Chat key={thread.id} thread={thread} pathname={pathname} />
                    ))}
                  </SidebarMenu>
                </SidebarGroup>
              );
            })}
            {asked.length > 0 ? (
              <SidebarGroup>
                <Heading>Asked by Assistant</Heading>
                <SidebarMenu>
                  {asked.map((thread) => (
                    <Chat key={thread.id} thread={thread} pathname={pathname} />
                  ))}
                </SidebarMenu>
              </SidebarGroup>
            ) : null}
            <Done
              threads={threads.filter((thread) => groupOf(thread) === "Done")}
              all={all}
              pathname={pathname}
            />
          </>
        )}
      </SidebarContent>
      <Undo />
      {used >= 0.8 ? (
        <p className="px-4 py-3 text-sidebar-muted-foreground text-xs">
          Monthly limit used: {Math.round(used * 100)} %
        </p>
      ) : null}
      <UpdateButton />
      <div className="flex shrink-0 flex-col gap-0.5 border-(--company-line) border-t p-2">
        <nav className="grid grid-cols-3">
          {DOCK.map(({ to, name, icon: Icon }) => (
            <Link
              key={to}
              to={to}
              data-goes
              aria-current={pathname === to ? "page" : undefined}
              className="company-dock"
            >
              <Icon className="size-4.5" />
              {name}
            </Link>
          ))}
        </nav>
        <AccountMenu />
      </div>
    </div>
  );
}

/** Marks as done every chat of a group. They stay under Done, and Undo brings them back. */
function AllDone({ group, threads }: { group: string; threads: EnvironmentThreadShell[] }) {
  if (me.space?.role === "viewer") return null;
  return (
    <Hint text="Mark all as done">
      <button
        type="button"
        aria-label={`Mark all as done: ${group}`}
        onClick={() => threads.forEach(settle)}
        className="mr-1.5 flex size-6 cursor-pointer items-center justify-center rounded-md text-sidebar-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <CheckCheckIcon className="size-4" />
      </button>
    </Hint>
  );
}

const STILL_WORKING = "This chat is still working. Try again when it finishes.";

/** Lets anything mark a chat as done. It is here and not in the chat's row, which leaves the list before T3 Code has answered. */
function useSettling() {
  const { settleThread } = useThreadActions();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers with T3 Code who settles a chat
  useEffect(
    () =>
      registerSettleAndAdvance((thread) => {
        void settleThread(thread).then((result) => {
          if (result._tag !== "Failure") return;
          const error = squashAtomCommandFailure(result);
          failed(/ is still /.test(String(error)) ? STILL_WORKING : error);
        });
      }),
    [settleThread],
  );
}

const settle = (thread: EnvironmentThreadShell) =>
  settleAndAdvance(scopeThreadRef(thread.environmentId, thread.id));

/** Chats that are finished with, closed until asked for. T3 Code sends the older ones in pages. */
function Done({
  threads,
  all,
  pathname,
}: {
  threads: EnvironmentThreadShell[];
  all: EnvironmentThreadShell[];
  pathname: string;
}) {
  const [open, setOpen] = useState(false);
  const [most, setMost] = useState(SOME_DONE);
  const environmentIds = [...new Set(useProjects().map((project) => project.environmentId))];
  const shelf = useOlderSettledShelf({
    scopes: resolveOlderSettledScopes({ environmentIds }),
    expanded: open,
    visibleCount: most,
  });
  const listed = threads.filter(shelf.isListed).toSorted((a, b) => doneAt(b) - doneAt(a));
  useOlderSettledShelfGrowth(shelf, listed);
  const older = shelf.unloadedCount(all);
  if (threads.length + older === 0) return null;
  return (
    <SidebarGroup>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex cursor-pointer items-center gap-1 px-2 pt-1 pb-1.5 font-semibold text-sidebar-muted-foreground text-xs hover:text-foreground"
      >
        Done
        <ChevronRightIcon className={`size-3.5 transition-transform ${open ? "rotate-90" : ""}`} />
      </button>
      {open ? (
        <SidebarMenu>
          {listed.slice(0, most).map((thread) => (
            <Chat key={thread.id} thread={thread} pathname={pathname} />
          ))}
          {listed.length > most || older > 0 ? (
            <SidebarMenuItem>
              <SidebarMenuButton
                className="text-sidebar-muted-foreground"
                onClick={() => setMost(most + SOME_DONE)}
              >
                Show more
              </SidebarMenuButton>
            </SidebarMenuItem>
          ) : null}
        </SidebarMenu>
      ) : null}
    </SidebarGroup>
  );
}

const UNDO = {
  Settled: "Done",
  Snoozed: "Put aside",
  Unpinned: "Unpinned",
  Archived: "Archived",
  Discarded: "Discarded",
};

/** The way back from what was just done to a chat. */
function Undo() {
  const notice = useThreadUndoNotice((state) => state.notice);
  if (!notice) return null;
  return (
    <p className="flex shrink-0 items-center justify-between px-4 py-2 text-sidebar-muted-foreground text-xs">
      {UNDO[notice.action]}
      {notice.count > 1 ? `: ${notice.count}` : null}
      <button
        type="button"
        onClick={() => undoLatestThreadAction()}
        className="ml-auto cursor-pointer font-medium text-foreground hover:underline"
      >
        Undo
      </button>
    </p>
  );
}

/** What can be set, in place of the chats. */
function AdminParts() {
  const on = useLocation({ select: (location) => location.hash });
  return (
    <>
      <SidebarGroup className="shrink-0">
        <Link to="/" data-goes className="company-foot">
          <ChevronLeftIcon className="size-4 text-sidebar-muted-foreground" />
          Chats
        </Link>
      </SidebarGroup>
      {myAdmin().map(({ name, parts }) => (
        <SidebarGroup key={name}>
          <Heading>{name}</Heading>
          <SidebarMenu>
            {parts.map(({ id, name: part, icon, hue }) => (
              <SidebarMenuItem key={id}>
                <SidebarMenuButton
                  isActive={on === id}
                  className="h-auto gap-3 py-1.5"
                  render={<Link to="/admin" hash={id} data-goes />}
                >
                  <Tile icon={icon} hue={hue} className="size-8" />
                  <span className="flex-1 truncate font-medium text-sidebar-foreground">
                    {part}
                  </span>
                  {id === "reviews" && me.waiting > 0 ? <Waiting /> : null}
                </SidebarMenuButton>
              </SidebarMenuItem>
            ))}
          </SidebarMenu>
        </SidebarGroup>
      ))}
    </>
  );
}

/** A bot and the last chat one had with it. A click goes on with that chat, or starts the first. */
function Bot({
  bot,
  thread,
  pathname,
}: {
  bot: BriefItem;
  thread: EnvironmentThreadShell | undefined;
  pathname: string;
}) {
  const chat = useNewChat();
  const navigate = useNavigate();
  const m = useMessages();
  const busy = useVisibleThreadShells().some((one) => atWork(one) && one.title === bot.title);
  const status = thread ? resolveThreadStatusPill({ thread }) : null;
  const name = bot.title || bot.slug;
  const [renaming, setRenaming] = useState(false);
  const start = () => void chat(`$bot-${bot.slug} `).catch(failed);
  const open = () => {
    if (!thread) return start();
    const params = buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id));
    void navigate({ to: "/$environmentId/$threadId", params });
  };
  if (renaming && thread) return <Rename thread={thread} onEnd={() => setRenaming(false)} />;
  return (
    <SidebarMenuItem className="group/bot relative">
      <Hover
        card={
          thread ? (
            <ChatCard thread={thread} at={lastUse(thread)} bot={bot} />
          ) : (
            <BotCard bot={bot} />
          )
        }
      >
        <SidebarMenuButton
          data-goes
          isActive={thread !== undefined && pathname.endsWith(`/${thread.id}`)}
          className="h-auto gap-3 py-1.5"
          onClick={open}
        >
          <Avatar
            icon={bot.settings.icon}
            name={bot.slug}
            className="size-9"
            busy={busy || (status?.pulse ?? false)}
          />
          <span className="min-w-0 flex-1 text-left">
            <span className="flex items-baseline gap-2">
              <span
                className={`min-w-0 flex-1 truncate text-sidebar-foreground ${status ? "font-semibold" : "font-medium"}`}
              >
                {name}
              </span>
              {thread && !status ? (
                <span className="shrink-0 font-normal text-sidebar-muted-foreground text-xs tabular-nums group-focus-within/bot:opacity-0 group-hover/bot:opacity-0 pointer-coarse:mr-13">
                  <Ago at={lastUse(thread)} />
                </span>
              ) : null}
            </span>
            <span className="block truncate font-normal text-sidebar-muted-foreground text-xs">
              {thread ? chatTitle(thread.title) : bot.description}
            </span>
          </span>
          {status ? (
            <span
              role="img"
              aria-label={m(status.label)}
              className={`size-2 shrink-0 rounded-full ${status.dotClass}`}
            />
          ) : null}
        </SidebarMenuButton>
      </Hover>
      {thread ? (
        <>
          <Hint text={`New chat with ${name}`}>
            <button
              type="button"
              data-goes
              aria-label={`New chat with ${name}`}
              onClick={start}
              className={cn(ROW_BUTTON, "right-8 group-hover/bot:opacity-100")}
            >
              <PlusIcon className="size-4" />
            </button>
          </Hint>
          <BotMenu thread={thread} onStartRename={() => setRenaming(true)} />
        </>
      ) : null}
    </SidebarMenuItem>
  );
}

/** The menu of the last chat with a bot, which is not in the list below. */
function BotMenu(props: { thread: EnvironmentThreadShell; onStartRename: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Menu: ${props.thread.title}`}
      aria-haspopup="menu"
      onClick={useChatMenu(props.thread, props.onStartRename)}
      className={cn(ROW_BUTTON, "right-1.5 group-hover/bot:opacity-100")}
    >
      <EllipsisIcon className="size-4" />
    </button>
  );
}

const ROW_BUTTON =
  "absolute top-1.5 flex size-6 cursor-pointer items-center justify-center rounded-md bg-sidebar opacity-0 hover:bg-accent focus-visible:opacity-100 pointer-coarse:opacity-100";

function useChatMenu(thread: EnvironmentThreadShell, onStartRename: () => void) {
  const { openMenu } = useThreadActionMenu({
    threadRef: scopeThreadRef(thread.environmentId, thread.id),
    projectCwd: null,
    canShareWithGuest: false,
    onStartRename,
  });
  return (event: MouseEvent) => {
    event.preventDefault();
    openMenu({ x: event.clientX, y: event.clientY });
  };
}

function Rename({ thread, onEnd }: { thread: EnvironmentThreadShell; onEnd: () => void }) {
  const update = useAtomCommand(threadEnvironment.updateMetadata, { reportFailure: false });
  const rename = async (title: string) => {
    onEnd();
    if (title === "" || title === thread.title) return;
    const input = { threadId: thread.id, title };
    const result = await update({ environmentId: thread.environmentId, input });
    if (result._tag === "Failure") failed(squashAtomCommandFailure(result));
  };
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
          if (event.key === "Escape") onEnd();
        }}
      />
    </SidebarMenuItem>
  );
}

/** The chat that gives work to bots. */
function Main({ pathname, environmentId }: { pathname: string; environmentId: EnvironmentId }) {
  const navigate = useNavigate();
  const own = useOwnModel(environmentId);
  const threads = useVisibleThreadShells().filter((thread) => thread.archivedAt === null);
  const opening = useRef(false);
  const main = threads.find((thread) => isMain(thread.id));
  const open = async () => {
    if (opening.current) return;
    if (!main && !me.ai && own === null) return void navigate(CONNECT_AI);
    opening.current = true;
    try {
      const id =
        main?.id ??
        (await api<{ id: string }>("main", "POST", me.ai ? undefined : { model: own })).id;
      await navigate({ to: "/$environmentId/$threadId", params: { environmentId, threadId: id } });
    } catch (error) {
      failed(error);
    }
    opening.current = false;
  };
  if (!main && me.space?.role === "viewer") return null;
  const status = main ? resolveThreadStatusPill({ thread: main }) : null;
  const row = (
    <SidebarMenuButton
      data-goes
      isActive={pathname.includes("/main-")}
      className="h-auto gap-3 py-1.5"
      onClick={() => void open()}
    >
      <Avatar icon={ASSISTANT} name="" className="size-9" busy={status?.pulse ?? false} />
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate font-medium text-sidebar-foreground">Assistant</span>
      </span>
      {status ? <span className={`size-1.5 rounded-full ${status.dotClass}`} /> : null}
    </SidebarMenuButton>
  );
  return (
    <SidebarMenuItem>
      {main ? (
        <Hover card={<ChatCard thread={main} title="Assistant" at={lastUse(main)} />}>{row}</Hover>
      ) : (
        row
      )}
    </SidebarMenuItem>
  );
}

/** Made by the platform: the main chat and those of the bots it asks. */
const ofMain = (thread: EnvironmentThreadShell) => isMain(thread.id) || askedByMain(thread);

function Chat({ thread, pathname }: { thread: EnvironmentThreadShell; pathname: string }) {
  const face = useFace(thread.id, thread.title);
  const { name: place, icon: Place, cloud } = usePlace(thread.environmentId);
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const early = useThreadIntentPrefetch(ref);
  const [renaming, setRenaming] = useState(false);
  const open = useChatMenu(thread, () => {
    early.onPointerLeave();
    setRenaming(true);
  });
  const m = useMessages();
  const status = resolveThreadStatusPill({ thread });
  if (renaming) return <Rename thread={thread} onEnd={() => setRenaming(false)} />;
  return (
    <SidebarMenuItem className="group/chat relative">
      <Hover card={<ChatCard thread={thread} at={lastUse(thread)} />}>
        <SidebarMenuButton
          data-goes
          className="h-9 gap-2"
          isActive={pathname.endsWith(`/${thread.id}`)}
          {...early}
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
          {cloud ? null : <Place aria-label={`Works in: ${place}`} className="size-3.5" />}
          <span className="flex min-w-6 shrink-0 items-center justify-end text-sidebar-muted-foreground text-xs tabular-nums group-focus-within/chat:opacity-0 group-hover/chat:opacity-0 pointer-coarse:mr-6">
            {status ? (
              <span
                role="img"
                aria-label={m(status.label)}
                className={`size-2 rounded-full ${status.dotClass} ${status.pulse ? "motion-safe:animate-status-pulse" : ""}`}
              />
            ) : (
              <Ago at={lastUse(thread)} />
            )}
          </span>
        </SidebarMenuButton>
      </Hover>
      {isDone(thread) || status?.pulse || me.space?.role === "viewer" ? null : (
        <Hint text="Done">
          <button
            type="button"
            aria-label={`Done: ${thread.title}`}
            onClick={() => settle(thread)}
            className="absolute top-1.5 right-8 flex size-6 cursor-pointer items-center justify-center rounded-md bg-sidebar opacity-0 hover:bg-accent focus-visible:opacity-100 group-hover/chat:opacity-100 pointer-coarse:hidden"
          >
            <CheckIcon className="size-4" />
          </button>
        </Hint>
      )}
      <button
        type="button"
        aria-label={`Menu: ${thread.title}`}
        aria-haspopup="menu"
        onClick={open}
        className={cn(ROW_BUTTON, "right-1.5 group-hover/chat:opacity-100")}
      >
        <EllipsisIcon className="size-4" />
      </button>
    </SidebarMenuItem>
  );
}

/** T3 Code calls it settled: by hand, or by itself after a week without use. A new message brings it back. */
const isDone = (thread: EnvironmentThreadShell) => thread.settledOverride === "settled";

const doneAt = (thread: EnvironmentThreadShell) => Date.parse(thread.settledAt ?? thread.createdAt);

const lastUse = (thread: EnvironmentThreadShell) =>
  Date.parse(thread.latestUserMessageAt ?? thread.createdAt);

/** How long ago, in as little as possible: 5m, 3h, Mon, 2 Dec. */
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
