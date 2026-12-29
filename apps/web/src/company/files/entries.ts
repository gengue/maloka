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
  at: string;
  by: Maker | null | undefined;
  /** What is behind a link: a page or app, or the copy of a file. */
  shared?: Shared | undefined;
  file?: WorkFile;
  folder?: string;
};

export const nameIn = (path: string) => path.split("/").at(-1) ?? path;

const latest = (entries: Entry[]) =>
  entries.toSorted((a, b) => Date.parse(b.at) - Date.parse(a.at));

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
      rest.length === 0
        ? entry
        : {
            id: path,
            title: name,
            icon: FolderIcon,
            hue: 232,
            kind: "Folder",
            at: file.modified,
            by: file.by,
            folder: path,
          },
    );
  }
  return [...found.values()];
}

/** The page or app itself stands for the folder it was made from. */
export const withoutSources = (entries: Entry[], published: Entry[]) => {
  const made = new Set(published.map(({ shared }) => shared?.source));
  return entries.filter(({ folder, title }) => {
    // As the server names what is published from a folder.
    const slug = title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "");
    return (
      !(folder !== undefined && made.has(slug)) &&
      !(kindOf(title)[2] === "Web page" && made.has(slug.replace(/-html?$/, "")))
    );
  });
};

export const matching = (files: WorkFile[], asked: string, shares: Shares | undefined): Entry[] =>
  files
    .filter(({ path }) => path.toLowerCase().includes(asked))
    .slice(0, 200)
    .map((file) => asEntry(file, shares));

export const everything = (published: Entry[], files: Entry[]) => latest([...published, ...files]);
