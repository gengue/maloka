import { FileIcon } from "lucide-react";

import type { Attached, Content } from "../shared/api";
import { size } from "../shared/format";

/** What goes with a skill or a bot and is not a text. */
export const AttachedFiles = ({ attached }: { attached: Content["attached"] }) =>
  Object.entries(attached)
    .toSorted(([one], [other]) => one.localeCompare(other))
    .map(([name, file]) => (
      <div key={name} className="flex items-center gap-2 rounded-xl border px-4 py-2 text-sm">
        <FileIcon className="size-4 shrink-0 text-muted-foreground" />
        <AttachedLink name={name} file={file} />
      </div>
    ));

export const AttachedLink = ({ name, file }: { name: string; file: Attached }) => (
  <>
    <a
      className="min-w-0 flex-1 truncate py-1 hover:underline"
      href={`/company/attached/${file.hash}?name=${encodeURIComponent(name)}`}
      download
    >
      {name}
    </a>
    <span className="shrink-0 text-muted-foreground text-xs">{size(file.size)}</span>
  </>
);
