import type { CompanyFile } from "../shared/api";

export type Branch = {
  name: string;
  path: string;
  folders: Branch[];
  files: { name: string; path: string }[];
  /** How many files it has, also in the folders inside. */
  count: number;
};

/** The folders that the names of the files speak of, each in the order of the alphabet. */
export function treeOf(files: readonly CompanyFile[]): Branch {
  const root: Branch = { name: "", path: "", folders: [], files: [], count: 0 };
  const known = new Map([["", root]]);
  const folder = (path: string): Branch => {
    const there = known.get(path);
    if (there) return there;
    const cut = path.lastIndexOf("/");
    const made: Branch = { name: path.slice(cut + 1), path, folders: [], files: [], count: 0 };
    known.set(path, made);
    folder(path.slice(0, Math.max(cut, 0))).folders.push(made);
    return made;
  };
  for (const { path } of files) {
    const folders = path.split("/");
    const name = folders.pop() ?? "";
    folder(folders.join("/")).files.push({ name, path });
    for (let depth = 0; depth <= folders.length; depth++) {
      folder(folders.slice(0, depth).join("/")).count++;
    }
  }
  const byName = (a: { name: string }, b: { name: string }) =>
    a.name.localeCompare(b.name, undefined, { numeric: true });
  for (const one of known.values()) {
    one.folders.sort(byName);
    one.files.sort(byName);
  }
  return root;
}
