import type { ThreadStructure } from "@t3tools/client-runtime/state/models";
import { threadChangedRepositories } from "@t3tools/client-runtime/state/thread-repositories";
import type { ScopedThreadRef } from "@t3tools/contracts/environment";
import { useNavigate } from "@tanstack/react-router";
import {
  AppWindowIcon,
  BrainIcon,
  ChevronRightIcon,
  FilesIcon,
  GlobeIcon,
  type LucideIcon,
  MonitorIcon,
  PanelsTopLeftIcon,
  PlugIcon,
  SparklesIcon,
  WalletIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { PierreEntryIcon } from "../../components/chat/PierreEntryIcon";
import { ThreadDetailsControl } from "../../components/chat/ThreadDetailsControl";
import { THREAD_DETAILS_PANEL_ICON_CLASS } from "../../components/chat/threadDetailsPanelStyles";
import { useTheme } from "../../hooks/useTheme";
import { cn } from "../../lib/utils";
import { useThreadPreviewState } from "../../previewStateStore";
import { useRightPanelStore } from "../../rightPanelStore";
import {
  useQuietThreadProjection,
  useQuietThreadVisibleTurnItems,
  useQuietThreadVisibleTurnItemsValue,
  useThreadStructureValue,
} from "../../state/entities";
import { shareLink } from "../files/sharing";
import type { Connector, Shares } from "../shared/api";
import { Look } from "../shared/look";
import { me, useLimits } from "../shared/me";
import { Hint, useApi } from "../shared/parts";
import { changedFiles } from "./changed-files";
import { useNamed } from "./main-chat";
import { PlaceHelp, usePlace } from "./place";
import { sameName, type Used, usedIn } from "./used";

/** What opens beside the chat. Without a function, it cannot open now. */
export type OpenBeside = Record<"browser" | "screen" | "files", (() => void) | undefined>;

const FILES = 5;

/** The first part of a chat's details: the files it made and what is open. T3 Code's own parts follow. */
export function ChatDetails({
  chat,
  folder,
  open,
}: {
  chat: ScopedThreadRef;
  /** Where the chat works. */
  folder: string | null;
  open: OpenBeside | undefined;
}) {
  const navigate = useNavigate();
  const place = usePlace(chat.environmentId);
  const spent = Math.max(0, ...useLimits().map((limit) => limit.used));
  const pages = Object.keys(useThreadPreviewState(chat).sessions).length;
  const files = useChangedFiles(chat, folder);
  const used = useQuietThreadVisibleTurnItemsValue(chat, usedIn);
  const published = usePublished(chat, used.published);
  return (
    <>
      {files.length + published.length > 0 ? <Title>Made here</Title> : null}
      {published.map(({ id, kind, title }) => (
        <ThreadDetailsControl
          key={id}
          render={<a href={shareLink(id)} target="_blank" rel="noreferrer" />}
        >
          {kind === "app" ? (
            <AppWindowIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          ) : (
            <PanelsTopLeftIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          )}
          <span className="min-w-0 truncate" dir="auto">
            {title}
          </span>
        </ThreadDetailsControl>
      ))}
      {files.slice(0, FILES).map((path) => (
        <FileRow
          key={path}
          path={path}
          onOpen={() => useRightPanelStore.getState().openFile(chat, path)}
        />
      ))}
      <Line icon={FilesIcon} name={files.length > 0 ? "All files" : "Files"} onOpen={open?.files}>
        <ChevronRightIcon className="size-3.5" />
      </Line>
      {pages > 0 ? (
        <Line icon={GlobeIcon} name="Browser" onOpen={open?.browser} on>
          {pages > 1 ? `${pages} pages open` : "1 page open"}
        </Line>
      ) : null}
      {open?.screen ? <Line icon={MonitorIcon} name="Screen" onOpen={open.screen} /> : null}
      {place.kind === "cloud" ? null : (
        <PlaceHelp environment={chat.environmentId} trigger={<ThreadDetailsControl />}>
          <place.icon className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          Works in
          <Now>{place.name}</Now>
        </PlaceHelp>
      )}
      {spent >= 0.8 ? (
        <Line
          icon={WalletIcon}
          name="Spending limit"
          onOpen={() => void navigate(me.space ? { to: "/team" } : { to: "/you", hash: "usage" })}
        >
          {`${Math.round(spent * 100)}% used`}
        </Line>
      ) : null}
      <WorkedWith used={used} />
    </>
  );
}

/** What of the company the chat used, and what it saved for later. */
function WorkedWith({ used }: { used: Used }) {
  const navigate = useNavigate();
  const named = useNamed();
  const [all] = useApi<Connector[]>(
    used.services.length + used.commands.length > 0 ? "connectors" : undefined,
  );
  const connections = (all ?? []).filter(
    ({ slug, command }) =>
      used.services.some((one) => sameName(one, slug)) || used.commands.includes(command || "-"),
  );
  const skills = used.skills.flatMap((name) => named.get(name) ?? []);
  return (
    <>
      {connections.length + skills.length + used.files.length > 0 ? <Title>Used</Title> : null}
      {connections.map(({ id, title, icon }) => (
        <ThreadDetailsControl
          key={id}
          onClick={() => void navigate({ to: "/skills", hash: "connections" })}
        >
          <Look icon={icon} name={title} fallback={PlugIcon} className="size-5 rounded-md" />
          <span className="min-w-0 truncate">{title}</span>
        </ThreadDetailsControl>
      ))}
      {skills.map(({ id, title, slug }) => (
        <Line
          key={id}
          icon={SparklesIcon}
          name={title || slug}
          onOpen={() => void navigate({ to: "/skills", hash: `item-${id}` })}
        />
      ))}
      {used.files.map((path) => (
        <FileRow key={path} path={path} />
      ))}
      {used.saved.length > 0 ? <Title>Remembered</Title> : null}
      {used.saved.map((text) => (
        <ThreadDetailsControl key={text} multiline render={<p />} className="cursor-default">
          <BrainIcon className={THREAD_DETAILS_PANEL_ICON_CLASS} />
          <span className="line-clamp-2 whitespace-normal font-normal" dir="auto">
            {text}
          </span>
        </ThreadDetailsControl>
      ))}
    </>
  );
}

/** A file by its name, and where it is when pointed at. */
function FileRow({ path, onOpen }: { path: string; onOpen?: () => void }) {
  const theme = useTheme().resolvedTheme;
  return (
    <Hint text={path}>
      <ThreadDetailsControl
        {...(onOpen ? { onClick: onOpen } : { render: <p />, className: "cursor-default" })}
      >
        <PierreEntryIcon pathValue={path} kind="file" theme={theme} className="size-4 shrink-0" />
        <span className="min-w-0 truncate" dir="auto">
          {path.slice(path.lastIndexOf("/") + 1)}
        </span>
      </ThreadDetailsControl>
    </Hint>
  );
}

const Title = ({ children }: { children: string }) => (
  <h4 className="px-2.5 pt-3 pb-1.5 font-medium text-2xs text-muted-foreground first:pt-1.5">
    {children}
  </h4>
);

/** The pages and apps that the assistant gave a link to, in a chat that made some. */
function usePublished(chat: ScopedThreadRef, some: boolean) {
  const linked = useThreadStructureValue(chat, linkedIn);
  const [shares] = useApi<Shares>(some && linked.length > 0 ? "shares" : undefined, linked.join());
  // Those of the chat before can still be here.
  return (some ? (shares?.mine ?? []) : []).filter(
    ({ id, kind }) => (kind === "page" || kind === "app") && linked.includes(id),
  );
}

function linkedIn(thread: ThreadStructure | null): string[] {
  const said = (thread?.messages ?? []).filter(({ role }) => role === "assistant");
  const links = said.flatMap(({ text }) => [...text.matchAll(/\/shared\/([a-z0-9]{8,})/g)]);
  return [...new Set(links.map(([, id = ""]) => id))];
}

/** The files the chat wrote, the last one first. Those of a repository are among its changes. */
function useChangedFiles(chat: ScopedThreadRef, folder: string | null): string[] {
  const rows = useQuietThreadVisibleTurnItems(chat);
  const thread = useQuietThreadProjection(chat);
  if (folder === null) return [];
  const repositories = thread ? threadChangedRepositories(thread.projection) : [];
  return changedFiles(
    rows.map((row) => row.item),
    folder,
    repositories.map((one) => one.cwd),
  );
}

const Line = ({
  icon: Icon,
  name,
  onOpen,
  on = false,
  children,
}: {
  icon: LucideIcon;
  name: string;
  onOpen: (() => void) | undefined;
  /** At work, or open. */
  on?: boolean;
  children?: ReactNode;
}) => (
  <ThreadDetailsControl disabled={!onOpen} onClick={onOpen}>
    <Icon className={THREAD_DETAILS_PANEL_ICON_CLASS} />
    {name}
    {children ? <Now on={on}>{children}</Now> : null}
  </ThreadDetailsControl>
);

const Now = ({ on = false, children }: { on?: boolean; children: ReactNode }) => (
  <span
    className={cn(
      "ms-auto flex items-center gap-1.5 ps-3 font-normal text-xs",
      on ? "text-primary" : "text-muted-foreground",
    )}
  >
    {on ? <span className="size-1.5 rounded-full bg-primary motion-safe:animate-pulse" /> : null}
    {children}
  </span>
);
