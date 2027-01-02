import { ArrowLeftIcon } from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";

import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { Empty, failed, Page, Search, useSome } from "../shared/parts";
import { type Entry, nameIn } from "./entries";
import { type Acts, EntryCard, EntryRow } from "./entry-parts";
import { FilePreview } from "./file-preview";

/** The choices at the top: which part, and below it whose files. */
export type Tabs = { parts: ReactNode; whose: ReactNode };

/** The page around what a library has. The tabs stay the same ones from part to part, or the keyboard would lose its place. */
export const Frame = ({
  tabs,
  actions,
  folder,
  search,
  onSearch,
  children,
}: {
  tabs: Tabs;
  actions: ReactNode;
  /** The one that is open. Empty: none. */
  folder: string;
  search: string;
  /** Without it, there is nothing to search. */
  onSearch?: ((search: string) => void) | undefined;
  children: ReactNode;
}) => (
  <Page title={folder && !search.trim() ? nameIn(folder) : "Library"} actions={actions}>
    <div className="flex flex-wrap items-center gap-3">
      {tabs.parts}
      {onSearch ? (
        <div className="flex min-w-48 flex-1">
          <Search label="Search" value={search} onChange={onSearch} />
        </div>
      ) : null}
    </div>
    {tabs.whose}
    {children}
  </Page>
);

/** What a library has: of one's own account or of a team. */
export function Browser({
  folder,
  onFolder,
  search,
  listed,
  first = [],
  cards = false,
  waiting,
  nothing,
  acts,
}: {
  folder: string;
  onFolder: (folder: string) => void;
  search: string;
  listed: Entry[];
  /** Rows above them. */
  first?: ReactNode[];
  cards?: boolean;
  /** There may be more than what is listed. */
  waiting: boolean;
  /** What it says while there is nothing. */
  nothing: ComponentProps<typeof Empty>;
  acts: Omit<Acts, "open">;
}) {
  const [shown, setShown] = useState<{ name: string; file: Blob }>();
  const asked = search.trim() !== "";
  // What it says while empty is another in each part.
  const [some, more] = useSome(listed, `${nothing.title} ${folder} ${search.trim().toLowerCase()}`);
  const open: Acts["open"] = ({ is, id, title }) => {
    if (is === "folder") onFolder(id);
    else void acts.read(id).then((file) => setShown({ name: title, file }), failed);
  };
  const One = cards ? EntryCard : EntryRow;
  return (
    <>
      {folder && !asked ? (
        <Button
          size="sm"
          variant="ghost"
          className="self-start"
          onClick={() => onFolder(folder.split("/").slice(0, -1).join("/"))}
        >
          <ArrowLeftIcon />
          Back
        </Button>
      ) : null}
      {first.length + some.length > 0 ? (
        <ul
          className={
            cards
              ? "grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
              : "divide-y rounded-2xl border bg-card"
          }
        >
          {first}
          {some.map((entry) => (
            <One key={entry.id} entry={entry} acts={{ ...acts, open }} />
          ))}
        </ul>
      ) : waiting ? null : asked ? (
        <Empty icon={nothing.icon} title="Nothing found">
          Try another word.
        </Empty>
      ) : (
        <Empty {...nothing} />
      )}
      {more}
      {waiting ? <Spinner className="mx-auto my-4 size-5" /> : null}
      {shown ? <FilePreview {...shown} onClose={() => setShown(undefined)} /> : null}
    </>
  );
}
