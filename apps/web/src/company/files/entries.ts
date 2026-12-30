import { AppWindowIcon, FolderIcon, type LucideIcon, PanelsTopLeftIcon } from "lucide-react";

import type { Library, Maker, Shared, Shares, WorkFile } from "../shared/api";
import { kindOf } from "./kinds";

/** Something in the library: a page, an app, a file or a folder. */
export type Entry = {
  id: string;
  title: string;
  icon: LucideIcon;
  hue: number;
  kind: string;
  /** Not there for the oldest, if there are thousands of files. */
  at?: string;
  by: Maker | null | undefined;
  /** What is behind a link: a page or app, or the copy of a file. */
  shared?: Shared | undefined;
  file?: WorkFile;
  folder?: string;
  /** The version before this one, of a team's file. */
  before?: number;
};

export const nameIn = (path: string) => path.split("/").at(-1) ?? path;

const time = ({ at }: Entry) => (at === undefined ? 0 : Date.parse(at));
const latest = (entries: Entry[]) => entries.toSorted((a, b) => time(b) - time(a));

export const publishedIn = (shares: Shares | undefined, library: Library | undefined): Entry[] =>
  latest(
    (shares?.mine ?? [])
      .filter(({ kind }) => kind === "page" || kind === "app")
      .map((shared) => ({
        id: shared.id,
        title: shared.title,
        icon: shared.kind === "app" ? AppWindowIcon : PanelsTopLeftIcon,
        hue: shared.kind === "app" ? 140 : 180,
        kind: shared.kind === "app" ? "App" : "Page",
        at: shared.updatedAt,
        by: library?.published[shared.id],
        shared,
      })),
  );

const asEntry = (file: WorkFile, shares: Shares | undefined): Entry => {
  const [icon, hue, kind] = kindOf(file.path);
  const shared = shares?.mine.find((one) => one.kind === "file" && one.source === file.path);
  return {
    id: file.path,
    title: nameIn(file.path),
    icon,
    hue,
    kind,
    at: file.modified,
    by: file.by,
    shared,
    file,
  };
};

const asFolder = (path: string): Entry => ({
  id: path,
  title: nameIn(path),
  icon: FolderIcon,
  hue: 232,
  kind: "Folder",
  by: null,
  folder: path,
});

/** What a folder has. A folder in it is as recent as the last file inside, and whose that one is. The files come newest first. */
export function inFolder(files: WorkFile[], folder: string, shares: Shares | undefined): Entry[] {
  const start = folder ? `${folder}/` : "";
  const found = new Map<string, Entry>();
  for (const file of files) {
    if (!file.path.startsWith(start)) continue;
    const [name = "", ...rest] = file.path.slice(start.length).split("/");
    const path = start + name;
    if (found.has(path)) continue;
    const entry = asEntry(file, shares);
    found.set(
      path,
      rest.length === 0 ? entry : { ...asFolder(path), at: file.modified, by: file.by },
    );
  }
  return [...found.values()];
}

/** What T3 Code sees in a folder and the server did not name: empty folders, and the oldest files when there are thousands. */
export function alsoThere(
  seen: readonly { path: string; kind: string }[],
  named: Entry[],
  shares: Shares | undefined,
): Entry[] {
  const known = new Set(named.map(({ id }) => id));
  return seen
    .filter(({ path }) => !known.has(path) && !/^(\..*|node_modules)$/.test(nameIn(path)))
    .map(({ path, kind }) => {
      if (kind === "directory") return asFolder(path);
      const { at: _, ...entry } = asEntry({ path, size: Infinity, modified: "", by: null }, shares);
      return entry;
    });
}

/** The page or app itself stands for the folder, or the single file, that it was made from. */
export const withoutSources = (entries: Entry[], published: Entry[]) => {
  const sources = new Set(published.map(({ shared }) => shared?.source));
  // As the server names what is published.
  const source = (name: string) =>
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
  const folders = new Set(
    entries.flatMap(({ folder }) => (folder === undefined ? [] : source(folder))),
  );
  return entries.filter(({ folder, title }) => {
    if (folder !== undefined) return !sources.has(source(title));
    if (kindOf(title)[2] !== "Web page") return true;
    const name = source(title.replace(/\.html?$/i, ""));
    return folders.has(name) || !sources.has(name);
  });
};

export const matching = (files: WorkFile[], asked: string, shares: Shares | undefined): Entry[] =>
  files
    .filter(({ path }) => path.toLowerCase().includes(asked))
    .map((file) => asEntry(file, shares));

export const everything = (published: Entry[], files: Entry[]) => latest([...published, ...files]);
