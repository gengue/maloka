import { FolderIcon, type LucideIcon } from "lucide-react";

import type { Library, Maker, Shared, Shares, WorkFile } from "../shared/api";
import { kindOf, SHARED } from "./kinds";

type Basics = {
  /** Of a file or a folder, its path. */
  id: string;
  title: string;
  icon: LucideIcon;
  hue: number;
  kind: string;
  /** Not there for the oldest, if there are thousands of files. */
  at?: string;
  by: Maker | null | undefined;
};
/** Something in the library. A file can have a copy behind a link, and a page or an app is always behind one. */
export type Entry = Basics &
  (
    | { is: "file"; file: WorkFile; shared: Shared | undefined }
    | { is: "folder"; shared?: undefined }
    | { is: "published"; shared: Shared }
  );
export type Of<Is extends Entry["is"]> = Extract<Entry, { is: Is }>;

export const nameIn = (path: string) => path.split("/").at(-1) ?? path;

const time = ({ at }: Entry) => (at === undefined ? 0 : Date.parse(at));
const latest = <T extends Entry>(entries: T[]) => entries.toSorted((a, b) => time(b) - time(a));

export const publishedIn = (
  shares: Shares | undefined,
  library: Library | undefined,
): Of<"published">[] =>
  latest(
    (shares?.mine ?? [])
      .filter(({ kind }) => kind === "page" || kind === "app")
      .map((shared) => {
        const [icon, hue, kind] = SHARED[shared.kind];
        return {
          is: "published",
          id: shared.id,
          title: shared.title,
          icon,
          hue,
          kind,
          at: shared.updatedAt,
          by: library?.published[shared.id],
          shared,
        };
      }),
  );

const asEntry = (file: WorkFile, shares: Shares | undefined): Of<"file"> => {
  const [icon, hue, kind] = kindOf(file.path);
  const shared = shares?.mine.find((one) => one.kind === "file" && one.source === file.path);
  return {
    is: "file",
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

const asFolder = (path: string): Of<"folder"> => ({
  is: "folder",
  id: path,
  title: nameIn(path),
  icon: FolderIcon,
  hue: 232,
  kind: "Folder",
  by: null,
});

/** What a folder has. A folder in it is as recent as the last file inside, and whose that one is. The files come newest first. */
function inFolder(files: WorkFile[], folder: string, shares: Shares | undefined): Entry[] {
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
export const withoutSources = (entries: Entry[], published: Of<"published">[]) => {
  const sources = new Set(published.map(({ shared }) => shared.source));
  // As the server names what is published.
  const source = (name: string) =>
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
  const folders = new Set(
    entries.flatMap(({ is, title }) => (is === "folder" ? source(title) : [])),
  );
  return entries.filter(({ is, title }) => {
    if (is === "folder") return !sources.has(source(title));
    if (kindOf(title)[2] !== "Web page") return true;
    const name = source(title.replace(/\.html?$/i, ""));
    return folders.has(name) || !sources.has(name);
  });
};

/** What was asked for in all folders, or what this one has. */
export const filesIn = (
  files: WorkFile[],
  folder: string,
  asked: string,
  shares?: Shares,
): Entry[] =>
  asked
    ? files
        .filter(({ path }) => path.toLowerCase().includes(asked))
        .map((file) => asEntry(file, shares))
    : inFolder(files, folder, shares);

export const everything = (published: Entry[], files: Entry[]) => latest([...published, ...files]);
