import { useNavigate } from "@tanstack/react-router";
import {
  DownloadIcon,
  EllipsisIcon,
  LinkIcon,
  MessageCircleIcon,
  Share2Icon,
  Trash2Icon,
  Undo2Icon,
  UsersIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { scopeThreadRef } from "@t3tools/client-runtime/environment";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../components/ui/menu";
import { cn } from "../../lib/utils";
import { useVisibleThreadShells } from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { useFace } from "../chat/chat-face";
import type { Maker, Shared, Shares, Team, WorkFile } from "../shared/api";
import { ASSISTANT, Avatar, Initial } from "../shared/avatar";
import { me } from "../shared/me";
import { Ago, copy, Hint, nameOf, Tile } from "../shared/parts";
import type { Entry, Of } from "./entries";
import { chatTitle, shareLink } from "./sharing";

/** What can be done with an entry and what is known around it, for its row and its card. */
export type Acts = {
  needs?: Shares["needs"] | undefined;
  teams?: Team[] | undefined;
  open: (entry: Of<"file" | "folder">) => void;
  read: (path: string) => Promise<Blob>;
  download: (path: string) => void;
  /** Not for what everyone in a team has already. */
  share?: (entry: Of<"file" | "published">) => void;
  /** Goes back to this version. */
  undo?: (version: number) => void;
  remove: (path: string) => void;
  /** What goes away in another place. */
  isKept?: (path: string) => boolean;
};
type Shown = { entry: Entry; acts: Acts };

export function EntryRow({ entry, acts }: Shown) {
  return (
    <li className="flex min-h-15 items-center gap-2 pr-2 text-sm">
      <Opens
        entry={entry}
        acts={acts}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-2xl py-2 pl-3 text-left"
      >
        <Look entry={entry} acts={acts} small />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{entry.title}</span>
          <Details entry={entry} />
        </span>
      </Opens>
      <Need need={entry.is === "published" ? acts.needs?.[entry.id] : undefined} />
      <Audience shared={entry.shared} teams={acts.teams} />
      <span className="w-14 shrink-0 text-right text-muted-foreground text-xs tabular-nums">
        {entry.at ? <Ago at={Date.parse(entry.at)} /> : null}
      </span>
      <More entry={entry} acts={acts} />
    </li>
  );
}

export function EntryCard({ entry, acts }: Shown) {
  return (
    <li className="flex flex-col overflow-hidden rounded-2xl border bg-card text-sm">
      <Opens entry={entry} acts={acts} className="block cursor-pointer">
        <Look entry={entry} acts={acts} />
        <span className="sr-only">{entry.title}</span>
      </Opens>
      <div className="flex items-center gap-1 py-2 pr-2 pl-4">
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-2">
            <span className="truncate font-medium">{entry.title}</span>
            <Audience shared={entry.shared} teams={acts.teams} short />
          </span>
          <Details entry={entry} dated />
        </span>
        <Need need={entry.is === "published" ? acts.needs?.[entry.id] : undefined} />
        <More entry={entry} acts={acts} />
      </div>
    </li>
  );
}

/** A page or app opens in its own tab, and the rest here. */
function Opens({
  entry,
  acts,
  className,
  children,
}: Shown & { className: string; children: ReactNode }) {
  return entry.is === "published" ? (
    <a className={className} href={shareLink(entry.shared.id)} target="_blank" rel="noreferrer">
      {children}
    </a>
  ) : (
    <button type="button" className={className} onClick={() => acts.open(entry)}>
      {children}
    </button>
  );
}

const SMALL_IMAGE = 1024 * 1024;

/** The picture of a page, an app or an image, or an icon in its place. */
function Look({ entry, acts, small = false }: Shown & { small?: boolean }) {
  const image =
    entry.is === "file" && entry.kind === "Image" && entry.file.size <= SMALL_IMAGE
      ? entry.file
      : undefined;
  const [place, local] = useImage(image, acts.read);
  const src =
    entry.is === "published" && entry.shared.pictured
      ? `/shared/${entry.id}/look?v=${entry.shared.version}`
      : local;
  const box = small ? "h-10 w-16 rounded-lg" : "aspect-8/5 w-full";
  return (
    <span ref={place} className="block shrink-0">
      {src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          className={cn(box, "shrink-0 object-cover object-top", small ? "border" : "border-b")}
        />
      ) : (
        <Tile
          icon={entry.icon}
          hue={entry.hue}
          className={cn(box, small ? "[&_svg]:size-5" : "rounded-none [&_svg]:size-10")}
        />
      )}
    </span>
  );
}

/** An image of the work folder, which has no address of its own. It is read once its place comes into view. */
function useImage(file: WorkFile | undefined, read: Acts["read"]) {
  const place = useRef<HTMLSpanElement>(null); // stays when the image takes the place of the icon
  const [src, setSrc] = useState<string>();
  const path = file?.path;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an image has to be read before it can be shown
  useEffect(() => {
    if (path === undefined || !place.current) return;
    let made: string | undefined;
    let over = false;
    const watch = new IntersectionObserver((seen) => {
      if (!seen.some((one) => one.isIntersecting)) return;
      watch.disconnect();
      // oxlint-disable-next-line react/exhaustive-effect-dependencies -- this function is new each time, and the image is read again only if it changed
      read(path).then(
        (blob) => {
          if (over) return;
          made = URL.createObjectURL(blob);
          setSrc(made);
        },
        () => undefined, // the icon stays
      );
    });
    watch.observe(place.current);
    return () => {
      over = true;
      watch.disconnect();
      if (made) URL.revokeObjectURL(made);
      setSrc(undefined);
    };
  }, [path, file?.modified]);
  return [place, path === undefined ? undefined : src] as const;
}

const Details = ({ entry, dated = false }: { entry: Entry; dated?: boolean }) => (
  <span className="flex h-5 min-w-0 items-center gap-1.5 text-muted-foreground text-xs">
    <span className="shrink-0">{entry.kind}</span>
    {entry.by ? (
      <>
        <span aria-hidden>·</span>
        {"chat" in entry.by ? <ByChat {...entry.by} /> : <ByPerson name={entry.by.person} />}
      </>
    ) : null}
    {dated ? (
      <span className="ml-auto shrink-0 tabular-nums">
        {entry.at ? <Ago at={Date.parse(entry.at)} /> : null}
      </span>
    ) : null}
  </span>
);

const useThread = (by: Maker | null | undefined) =>
  useVisibleThreadShells().find(({ id }) => by && "chat" in by && id === by.chat);

/** The bot that made it, or the chat if it was with no bot. */
function ByChat({ chat, bot }: Extract<Maker, { chat: string }>) {
  const thread = useThread({ chat });
  const face = useFace(chat, bot ? `$bot-${bot}` : (thread?.title ?? ""));
  return (
    <>
      <Avatar icon={face.title ? face.icon : ASSISTANT} name={face.name} className="size-4.5" />
      <span className="truncate">
        {face.title ?? (thread ? chatTitle(thread.title) : "Assistant")}
      </span>
    </>
  );
}

/** Who uploaded it. */
const ByPerson = ({ name }: { name: string }) => (
  <>
    <Initial name={name} className="size-4 text-3xs" />
    <span className="truncate">{name === (me.name || me.email) ? "You" : name}</span>
  </>
);

/** What an app waits for, if anything. */
export const Need = ({ need }: { need: Shares["needs"][string] | undefined }) => {
  switch (need) {
    case undefined:
      return null;
    case "off":
      return <Badge variant="secondary">Off</Badge>;
    case "allow":
      return <Badge variant="warning">Needs your OK</Badge>;
  }
};

/** Who else can open it. Nothing if it is only for whoever is looking. */
function Audience({
  shared,
  teams,
  short = false,
}: {
  shared: Shared | undefined;
  teams: Team[] | undefined;
  short?: boolean;
}) {
  if (!shared || shared.access === "private") return null;
  const who =
    shared.access === "people"
      ? shared.people.map((one) => nameOf(one, teams)).join(", ")
      : shared.access === "company"
        ? "Everyone"
        : "Anyone with the link";
  return (
    <Hint text={who}>
      <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground text-xs">
        <UsersIcon aria-label={`Shared: ${who}`} className="size-3.5" />
        {short ? null : <span className="max-w-32 truncate max-sm:hidden">{who}</span>}
      </span>
    </Hint>
  );
}

function More({ entry, acts }: Shown) {
  const navigate = useNavigate();
  const thread = useThread(entry.by);
  const mayChange = me.space?.role !== "viewer";
  const mayRemove = mayChange && entry.is !== "published" && !acts.isKept?.(entry.id);
  if (entry.is === "folder" && !thread && !mayRemove) return null;
  const { shared } = entry;
  const file = entry.is === "file" ? entry.file : undefined;
  const before = file?.before;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button size="icon-sm" variant="ghost" aria-label={`More: ${file?.path ?? entry.title}`}>
            <EllipsisIcon />
          </Button>
        }
      />
      <MenuPopup align="end">
        {thread ? (
          <MenuItem
            onClick={() =>
              void navigate({
                to: "/$environmentId/$threadId",
                params: buildThreadRouteParams(scopeThreadRef(thread.environmentId, thread.id)),
              })
            }
          >
            <MessageCircleIcon />
            Open chat
          </MenuItem>
        ) : null}
        {file ? (
          <MenuItem onClick={() => acts.download(file.path)}>
            <DownloadIcon />
            Download
          </MenuItem>
        ) : null}
        {shared ? (
          <MenuItem onClick={() => void copy(shareLink(shared.id))}>
            <LinkIcon />
            Copy link
          </MenuItem>
        ) : null}
        {mayChange && before ? (
          <MenuItem onClick={() => acts.undo?.(before)}>
            <Undo2Icon />
            Previous version
          </MenuItem>
        ) : null}
        {mayChange && entry.is !== "folder" && acts.share ? (
          <MenuItem onClick={() => acts.share?.(entry)}>
            <Share2Icon />
            {shared?.kind === "app" ? "Share and settings" : "Share"}
          </MenuItem>
        ) : null}
        {mayRemove ? (
          <>
            {file ? <MenuSeparator /> : null}
            <MenuItem variant="destructive" onClick={() => acts.remove(entry.id)}>
              <Trash2Icon />
              Delete
            </MenuItem>
          </>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}
