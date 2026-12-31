import { ChevronRightIcon, FileIcon, FileTextIcon, FolderIcon, PlusIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { api, type CompanyFile } from "../shared/api";
import { address } from "../shared/format";
import { Empty, failed, Note, pickFiles, Search, useApi } from "../shared/parts";
import { CompanyFileView } from "./company-file";
import { type Branch, treeOf } from "./file-tree";

export function FilesTab() {
  const [files, reloadFiles] = useApi<CompanyFile[]>("files");
  const [text, setText] = useState("");
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const [shown, setShown] = useState<string>();
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!files) return null;

  const words = text.trim().toLowerCase();
  const tree = treeOf(files.filter(({ path }) => path.toLowerCase().includes(words)));

  const show = (path: string | undefined) => {
    if (path === shown || (dirty && !confirm("Discard your changes?"))) return;
    setDirty(false);
    setShown(path);
  };
  const fold = (path: string) => {
    const next = new Set(unfolded);
    if (!next.delete(path)) next.add(path);
    setUnfolded(next);
  };
  const upload = async (picked: File[]) => {
    const wanted = picked
      .map((file) => ({
        file,
        path: file.webkitRelativePath.split("/").slice(1).join("/") || file.name,
      }))
      .filter(({ path }) => !path.split("/").some((part) => part.startsWith(".")));
    const there = new Set(files.map(({ path }) => path));
    const taken = wanted.filter(({ path }) => there.has(path));
    const which = taken.length === 1 ? taken[0]!.path : `${taken.length} files`;
    if (taken.length > 0 && !confirm(`Replace ${which}?`)) return;
    setBusy(true);
    try {
      for (const [index, { file, path }] of wanted.entries()) {
        // The assistants get them with the last one.
        const more = index < wanted.length - 1 ? "?more" : "";
        await api(`files/${address(path)}${more}`, "PUT", new Blob([file]));
      }
    } catch (error) {
      failed(error);
    }
    setBusy(false);
    await reloadFiles();
  };

  const add = (
    <Menu>
      <MenuTrigger
        render={
          <Button size="sm" variant="outline" disabled={busy}>
            <PlusIcon />
            {busy ? "Uploading…" : "Add"}
          </Button>
        }
      />
      <MenuPopup align="end">
        <MenuItem onClick={() => pickFiles((picked) => void upload(picked))}>
          <FileIcon />
          Files
        </MenuItem>
        <MenuItem onClick={() => pickFiles((picked) => void upload(picked), { folder: true })}>
          <FolderIcon />
          Folder
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
  if (files.length === 0) {
    return (
      <Empty icon={FolderIcon} title="Nothing here yet" actions={add}>
        Add what people keep asking for, such as a price list or the holiday policy.
      </Empty>
    );
  }

  const rows = (branch: Branch, depth: number): ReactNode => (
    <ul>
      {branch.folders.map((folder) => {
        const open = words !== "" || unfolded.has(folder.path);
        return (
          <li key={folder.path}>
            <TreeRow depth={depth} expanded={open} onClick={() => fold(folder.path)}>
              <ChevronRightIcon className={open ? "rotate-90" : ""} />
              <FolderIcon />
              <span className="min-w-0 flex-1 truncate">{folder.name}</span>
              <span className="text-muted-foreground text-xs tabular-nums">{folder.count}</span>
            </TreeRow>
            {open ? rows(folder, depth + 1) : null}
          </li>
        );
      })}
      {branch.files.map(({ name, path }) => (
        <li key={path}>
          <TreeRow depth={depth} current={path === shown} onClick={() => show(path)}>
            <span className="size-4 shrink-0" />
            <FileTextIcon />
            <span className="min-w-0 flex-1 truncate">{name}</span>
          </TreeRow>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="grid h-[max(24rem,calc(100dvh-14rem))] grid-cols-[minmax(0,1fr)] overflow-hidden rounded-2xl border bg-card md:grid-cols-[17rem_minmax(0,1fr)]">
      <div
        className={`${shown ? "hidden md:flex" : "flex"} min-h-0 flex-col gap-2 p-3 md:border-r`}
      >
        <div className="flex items-center gap-2">
          <Search label="Search files" value={text} onChange={setText} />
          {add}
        </div>
        <nav aria-label="Company files" className="min-h-0 flex-1 overflow-y-auto">
          {tree.count > 0 ? rows(tree, 0) : <Note>Nothing found.</Note>}
        </nav>
      </div>
      {shown ? (
        <CompanyFileView
          key={shown}
          path={shown}
          latest={files.find(({ path }) => path === shown)?.updatedAt}
          dirty={dirty}
          onDirty={setDirty}
          onChange={() => void reloadFiles()}
          onClose={() => show(undefined)}
          onGone={() => {
            setDirty(false);
            setShown(undefined);
            void reloadFiles();
          }}
        />
      ) : (
        <div className="hidden place-items-center text-muted-foreground md:grid">
          <FileTextIcon className="size-8 opacity-40" />
        </div>
      )}
    </div>
  );
}

const TreeRow = ({
  depth,
  expanded,
  current,
  onClick,
  children,
}: {
  depth: number;
  expanded?: boolean;
  current?: boolean;
  onClick: () => void;
  children: ReactNode;
}) => (
  <button
    type="button"
    aria-expanded={expanded}
    aria-current={current ? "true" : undefined}
    className="flex h-8 w-full items-center gap-2 rounded-lg pr-2 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset aria-[current=true]:bg-accent aria-[current=true]:font-medium max-md:h-11 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground"
    style={{ paddingLeft: `${0.25 + depth}rem` }}
    onClick={onClick}
  >
    {children}
  </button>
);
