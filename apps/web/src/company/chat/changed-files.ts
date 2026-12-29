import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";

type FileChange = Extract<OrchestrationV2TurnItem, { type: "file_change" }>;
type Row = { type: string; status?: string } & Partial<
  Pick<FileChange, "fileName" | "operation" | "changes">
>;

/**
 * The files that were written and are still there, from the folder of the chat, the last one first.
 * Leaves out what is outside of that folder, hidden or in one of the repositories.
 */
export function changedFiles(
  items: readonly Row[],
  folder: string,
  repositories: readonly string[],
): string[] {
  const root = `${slashes(folder).replace(/\/+$/, "")}/`;
  const last = new Set<string>();
  const write = (path: string) => {
    last.delete(path); // so that it goes to the end
    last.add(path);
  };
  for (const item of items) {
    if (item.type !== "file_change" || !item.fileName || item.status !== "completed") continue;
    const changes = item.changes ?? [{ operation: item.operation ?? "edit", path: item.fileName }];
    for (const { operation, path, oldPath } of changes as NonNullable<FileChange["changes"]>) {
      if (oldPath) last.delete(from(oldPath, root));
      if (operation === "delete") last.delete(from(path, root));
      else write(from(path, root));
    }
  }
  const windows = /^[a-z]:/i.test(root);
  const same = (path: string) => (windows ? path.toLowerCase() : path);
  // The folder itself can be a repository: then nothing is before its files.
  const inside = repositories.map((one) =>
    same(from(`${slashes(one).replace(/\/+$/, "")}/`, root)),
  );
  return [...last]
    .filter(
      (path) =>
        !/^(\/|[a-z]:)/i.test(path) &&
        !path.startsWith("../") &&
        !path.split("/").some((part) => part.startsWith(".")) &&
        !inside.some((one) => same(path).startsWith(one)),
    )
    .toReversed();
}

/** Windows writes paths the other way, and does not always tell capitals apart. */
const slashes = (path: string) =>
  /^([a-z]:|\\\\)/i.test(path) || !path.includes("/") ? path.replaceAll("\\", "/") : path;

function from(path: string, root: string): string {
  const same = slashes(path);
  const windows = /^[a-z]:/i.test(root);
  const inside = windows
    ? same.toLowerCase().startsWith(root.toLowerCase())
    : same.startsWith(root);
  return inside ? same.slice(root.length) : same.replace(/^\.\//, "");
}
