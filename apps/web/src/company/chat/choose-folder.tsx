import { useAtomValue } from "@effect/atom-react";
import {
  filterFilesystemBrowseEntries,
  getFilesystemBrowsePath,
  getFilesystemBrowseTabCompletion,
} from "@t3tools/client-runtime/state/filesystem";
import { findProjectByPath, isFilesystemBrowseQuery } from "@t3tools/client-runtime/state/projects";
import {
  ArrowLeftIcon,
  ChevronRightIcon,
  FolderIcon,
  FolderPlusIcon,
  SearchIcon,
} from "lucide-react";
import { Fragment, type KeyboardEvent, useState } from "react";

import { getEnvironmentBrowsePlatform } from "../../components/CommandPalette.logic";
import { Button } from "../../components/ui/button";
import { DialogFooter, DialogHeader, DialogPanel, DialogTitle } from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../components/ui/input-group";
import { Spinner } from "../../components/ui/spinner";
import { cn } from "../../lib/utils";
import { readProjects, useProjects } from "../../state/entities";
import { filesystemEnvironment } from "../../state/filesystem";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import {
  type Folder,
  folderName,
  inside,
  isSame,
  lastOf,
  type Where,
  workOf,
} from "./computer-projects";

/**
 * The step of New project where its folder is chosen: one that is there already, which T3 Code lists, or the name of a new one,
 * which is made with the project. One field finds a folder by its name and takes a path, as T3 Code's own does. Opening a folder
 * chooses nothing: only the button does.
 */
export function ChooseFolder({
  environmentId,
  computer,
  folder,
  onChoose,
  onBack,
}: Where & { onChoose: (folder: Folder) => void; onBack: () => void }) {
  // In the cloud, only the work folder is the person's.
  const work = workOf(environmentId);
  const top = computer === null ? work : undefined;
  const home = top ?? (work && parentOf(work));
  const [at, setAt] = useState(() => withEnd(startIn({ environmentId, computer, folder }, work)));
  const [text, setText] = useState("");
  const [marked, setMarked] = useState<number>();
  const [name, setName] = useState<string>();

  const os = useAtomValue(serverEnvironment.configValueAtom(environmentId))?.environment.platform
    .os;
  const platform = getEnvironmentBrowsePlatform(os);
  const written = asPath(text, platform);
  const typed = getFilesystemBrowsePath(written, platform);
  const isRelative = /^\.{1,2}[\\/]/.test(written);
  const listed = typed.isBrowsing ? `${isRelative ? at : ""}${typed.directoryPath}` : at;
  const wanted = typed.isBrowsing ? typed.filterQuery : text.trim();
  const { data, error, isPending } = useEnvironmentQuery(
    filesystemEnvironment.browse({ environmentId, input: { partialPath: listed } }),
  );
  const path = data?.parentPath ?? listed.replace(/^~(?=[\\/])/, home ?? "~");
  // The server takes no hidden ones either.
  const isOutside =
    top !== undefined && (!isIn(path, top) || /[\\/]\./.test(path.slice(top.length)));
  const { visibleEntries: folders, exactEntry } = filterFilesystemBrowseEntries(
    isOutside || !data
      ? []
      : data.entries.filter((one) => top === undefined || !one.name.startsWith(".")),
    wanted,
  );
  const isTop = (one: string) => top !== undefined && withEnd(one) === withEnd(top);
  const mark = marked ?? (wanted ? 0 : undefined);

  // What Enter opens and the button takes, which says its name. Without one, the button takes the open folder.
  const next = (marked === undefined && exactEntry) || folders[mark ?? -1];
  const isNew = name !== undefined;
  const chosen = !data || isOutside ? undefined : (next?.fullPath ?? (wanted ? undefined : path));
  const isThere = isNew && data?.entries.some((one) => isSame(one.name, folderName(name)));
  const inUse = findProjectByPath(
    useProjects().filter((one) => one.environmentId === environmentId),
    chosen ?? "",
  );
  const target = isNew
    ? name.trim() && folderName(name)
    : chosen && !isTop(chosen) && lastOf(chosen);
  const problem = error
    ? "There is no folder here."
    : isOutside
      ? "Only your files can be chosen."
      : isThere
        ? "There is a folder with this name."
        : isNew || !inUse || isTop(inUse.workspaceRoot)
          ? undefined
          : inUse.id === "work"
            ? "Chats without a project work here. Choose another."
            : `${inUse.title} is in this folder${inUse.archivedAt ? ", archived" : ""}.`;

  const write = (next: string) => {
    setText(next);
    setMarked(undefined);
  };
  const into = (next: string) => {
    setAt(withEnd(next));
    write("");
    setName(undefined);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    const took = () => event.preventDefault();
    const last = folders.length - 1;
    if (event.key === "ArrowDown" && last >= 0) {
      took();
      setMarked(mark === undefined || mark >= last ? 0 : mark + 1);
    } else if (event.key === "ArrowUp" && last >= 0) {
      took();
      setMarked(mark ? mark - 1 : last);
    } else if (event.key === "Enter") {
      // Without a folder to open, it is the button's.
      if (next || wanted) took();
      if (next) into(next.fullPath);
      else if (text && !wanted && data && !isOutside) {
        took();
        into(path);
      }
    } else if (event.key === "Tab" && !event.shiftKey && wanted) {
      const pick = marked === undefined ? undefined : folders[marked];
      const found = pick
        ? { name: pick.name, isComplete: true }
        : getFilesystemBrowseTabCompletion(folders, wanted);
      if (!found) return;
      took();
      const whole = found.isComplete && folders.find((one) => one.name === found.name);
      if (whole) into(whole.fullPath);
      else write(`${typed.isBrowsing ? text.slice(0, -wanted.length) : ""}${found.name}`);
    } else if (event.key === "Backspace" && !text && !isTop(path)) {
      took();
      into(parentOf(path));
    } else if (event.key === "Escape" && text) {
      event.stopPropagation(); // the next one goes back
      write("");
    }
  };

  return (
    <form
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (isNew) onChoose({ path: inside(path, folderName(name)), isNew });
        else if (chosen) onChoose({ path: chosen, isNew });
      }}
    >
      <DialogHeader>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            className="-ms-2"
            aria-label="Back"
            onClick={onBack}
          >
            <ArrowLeftIcon />
          </Button>
          <DialogTitle>{computer === null ? "Folder" : `Folder on ${computer}`}</DialogTitle>
        </div>
      </DialogHeader>
      <DialogPanel scrollFade={false}>
        <div className="flex flex-col gap-2">
          <InputGroup>
            <InputGroupAddon>
              <SearchIcon className="size-4" />
            </InputGroupAddon>
            <InputGroupInput
              // On a phone the keyboard would cover the list.
              autoFocus={matchMedia("(pointer: fine)").matches}
              role="combobox"
              aria-expanded
              aria-controls="folders"
              aria-activedescendant={folders[mark ?? -1] ? `folder-${mark}` : undefined}
              aria-label="Find a folder"
              placeholder="Find, or paste a path"
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              value={text}
              onChange={(event) => write(event.target.value)}
              onKeyDown={onKeyDown}
            />
          </InputGroup>
          <nav
            aria-label="Open folder"
            className="flex min-h-6 flex-wrap items-center gap-0.5 text-muted-foreground text-sm"
          >
            {(isOutside ? [] : stepsTo(path, top, home)).map((step, n, all) => (
              <Fragment key={step.path}>
                {n ? <ChevronRightIcon className="size-3.5 shrink-0" /> : null}
                <button
                  type="button"
                  className={cn(
                    "max-w-48 cursor-pointer truncate rounded px-1 hover:bg-accent",
                    n === all.length - 1 && "text-foreground",
                  )}
                  aria-current={n === all.length - 1 || undefined}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => into(step.path)}
                >
                  {step.name}
                </button>
              </Fragment>
            ))}
            {isPending ? <Spinner className="ms-1 size-3.5" /> : null}
          </nav>
          {isNew ? (
            <Input
              autoFocus
              maxLength={60}
              placeholder="Name of the new folder"
              aria-label="Name of the new folder"
              value={name}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
                event.stopPropagation();
                setName(undefined);
              }}
            />
          ) : null}
          <div
            id="folders"
            role="listbox"
            aria-label="Folders"
            className="-mx-2 h-[min(18rem,40dvh)] overflow-y-auto"
          >
            {folders.map((one, n) => (
              <div
                key={one.fullPath}
                id={`folder-${n}`}
                ref={n === mark ? (row) => row?.scrollIntoView({ block: "nearest" }) : undefined}
                role="option"
                tabIndex={-1}
                aria-selected={n === mark}
                className={cn("company-foot cursor-pointer", n === mark && "bg-accent")}
                // The keyboard stays in the field.
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => into(one.fullPath)}
              >
                <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate">{one.name}</span>
                <ChevronRightIcon className="size-4 shrink-0 text-muted-foreground" />
              </div>
            ))}
            {data && wanted && !isOutside && folders.length === 0 ? (
              <p className="px-2 py-1.5 text-muted-foreground text-sm">Nothing found</p>
            ) : null}
          </div>
          <p role="status" className="min-h-5 text-muted-foreground text-sm">
            {problem}
          </p>
        </div>
      </DialogPanel>
      <DialogFooter>
        <Button
          type="button"
          variant="ghost"
          aria-pressed={isNew}
          disabled={!data || isOutside}
          onClick={() => setName(isNew ? undefined : folders.length || !wanted ? "" : wanted)}
        >
          <FolderPlusIcon /> New folder
        </Button>
        <Button
          type="submit"
          className="min-w-0 max-w-full"
          disabled={
            !data ||
            isOutside ||
            (isNew ? !name.trim() || isThere : !chosen || isTop(chosen) || !!inUse)
          }
        >
          <span className="truncate">{target ? `Use “${target}”` : "Use folder"}</span>
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Where looking begins: at the one chosen before, next to the last project there, or at home. */
function startIn({ environmentId, computer, folder }: Where, work: string | undefined) {
  if (folder) return folder.isNew ? parentOf(folder.path) : folder.path;
  if (computer === null) return work ?? "~";
  const last = readProjects()
    .filter(
      (one) =>
        one.environmentId === environmentId &&
        one.id !== "work" &&
        parentOf(one.workspaceRoot) !== withEnd(work ?? ""),
    )
    .toSorted((one, other) => other.createdAt.localeCompare(one.createdAt))[0];
  return last ? parentOf(last.workspaceRoot) : "~";
}

/** What was written as T3 Code knows a path: also "..", "one/two" from the open folder, and a share of Windows without its end. */
function asPath(text: string, platform: string) {
  if (/^(?:~|\.\.)$/.test(text)) return `${text}/`;
  if (/^\\\\[^\\]+\\[^\\]+$/.test(text)) return `${text}\\`;
  return text.includes("/") && !isFilesystemBrowseQuery(text, platform) ? `./${text}` : text;
}

const separator = (path: string) => (path.includes("\\") ? "\\" : "/");
const withEnd = (path: string) => `${path.replace(/[\\/]+$/, "")}${separator(path)}`;

/** With its separator at the end, as the root of a disk has it. The root is its own. */
const parentOf = (path: string) => {
  const root = rootOf(path);
  const rest = path.slice(root.length).replace(/[\\/]+$/, "");
  return root + rest.slice(0, Math.max(rest.lastIndexOf("/"), rest.lastIndexOf("\\")) + 1);
};

const rootOf = (path: string) =>
  /^(?:[a-z]:[\\/]|\\\\[^\\]+\\[^\\]+\\?|\/|~[\\/]?)/i.exec(path)?.[0] ?? "";

const isIn = (path: string, folder: string) => withEnd(path).startsWith(withEnd(folder));

/** Each folder on the way to this one, from the person's files or from the root of the disk. */
function stepsTo(path: string, top: string | undefined, home: string | undefined) {
  const isHome = home !== undefined && isIn(path, home);
  const root = isHome ? withEnd(home) : rootOf(path);
  const names = path.slice(root.length).split(/[\\/]/).filter(Boolean);
  return [
    { name: top ? "Files" : isHome ? "Home" : root, path: root },
    ...names.map((name, n) => ({
      name,
      path: withEnd(root) + names.slice(0, n + 1).join(separator(root)),
    })),
  ];
}
