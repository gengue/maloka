import { ArrowLeftIcon, FileIcon, FolderIcon, GitBranchIcon, PlusIcon } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Spinner } from "../../components/ui/spinner";
import { toastManager } from "../../components/ui/toast";
import { api, type Group, type TeamFile, type Repo, type WorkFile } from "../shared/api";
import { address } from "../shared/format";
import { me } from "../shared/me";
import {
  done,
  Empty,
  failed,
  Page,
  pickFiles,
  Search,
  useApi,
  useEvery,
  useSome,
} from "../shared/parts";
import { type Entry, inFolder, matching, nameIn } from "./entries";
import { type Acts, EntryRow } from "./entry-parts";
import { FilePreview } from "./file-preview";
import { typed } from "./files";
import { AddRepos, RepoRow } from "./team-repos";

/** What everyone in a team and their assistants have: files, and repositories if it works with any. */
export function TeamFiles({
  team,
  parts,
  whose,
}: {
  team: Group;
  parts: ReactNode;
  whose: ReactNode;
}) {
  const [files, reloadFiles] = useApi<TeamFile[]>(`teams/${team.id}/files`);
  const [repos, reloadRepos] = useApi<Repo[]>(`teams/${team.id}/repos`);
  const [folder, setFolder] = useState("");
  const [search, setSearch] = useState("");
  const [shown, setShown] = useState<{ name: string; file: Blob }>();
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const reload = async () => void (await Promise.all([reloadFiles(), reloadRepos()]));
  useEvery(15, reload);

  const runs = team.editor || me.admin;
  const asked = search.trim().toLowerCase();
  const listed = entriesOf(files ?? [], folder, asked);
  const [some, more] = useSome(listed, `${folder} ${asked}`);
  const kept = folder ? [] : (repos ?? []).filter(({ url }) => url.toLowerCase().includes(asked));

  const at = (path: string) => `teams/${team.id}/files/${address(path)}`;
  const read = async (path: string) => {
    const answer = await fetch(`/company/${at(path)}`);
    if (!answer.ok) throw new Error("This file no longer exists.");
    return typed(path, await answer.blob());
  };
  const restore = async (versions: number[]) => {
    await few(versions, (version) => api(`teams/${team.id}/restore?version=${version}`, "POST"));
  };
  const settle = (work: Promise<void>) => void work.catch(failed).then(reload);

  const upload = async (picked: File[]) => {
    const wanted = picked.map((file) => ({ file, path: pathOf(file, folder) }));
    const there = new Map((files ?? []).map((file) => [file.path, file.id]));
    const taken = wanted.filter(({ path }) => there.has(path));
    const which = taken.length === 1 ? nameIn(taken[0]!.path) : `${taken.length} files`;
    if (taken.length > 0 && !confirm(`Replace ${which}?`)) return;
    setBusy(true);
    try {
      await few(wanted, async ({ file, path }) => {
        if (/(^|\/)\./.test(path)) return; // what a system hides in a folder
        const version = there.get(path);
        await api(`${at(path)}${version ? `?version=${version}` : ""}`, "PUT", new Blob([file]));
      });
      done(wanted.length === 1 ? "File added" : `${wanted.length} files added`);
    } catch (error) {
      failed(error);
    }
    setBusy(false);
    await reload();
  };
  const remove = async (path: string) => {
    const gone: number[] = [];
    try {
      await few(files ?? [], async (one) => {
        if (one.path !== path && !one.path.startsWith(`${path}/`)) return;
        await api(`${at(one.path)}?version=${one.id}`, "DELETE");
        gone.push(one.id);
      });
    } catch (error) {
      failed(error);
    }
    if (gone.length === 0) return;
    const toast = toastManager.add({
      type: "success",
      title: "Deleted for the team",
      actionProps: {
        children: "Undo",
        onClick: () => {
          toastManager.close(toast);
          settle(restore(gone));
        },
      },
    });
  };
  const acts: Acts = {
    read,
    open: ({ folder: next, file }) => {
      if (next !== undefined) setFolder(next);
      else if (file) {
        void read(file.path)
          .then((content) => setShown({ name: nameIn(file.path), file: content }))
          .catch(failed);
      }
    },
    change: () => undefined,
    download: (path) => location.assign(`/company/${at(path)}`),
    undo: ({ before }) => before && settle(restore([before])),
    remove: (path) => settle(remove(path)),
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
        {runs ? (
          <MenuItem onClick={() => setAdding(true)}>
            <GitBranchIcon />
            Repository
          </MenuItem>
        ) : null}
      </MenuPopup>
    </Menu>
  );

  return (
    <Page title={folder && !asked ? nameIn(folder) : "Library"} actions={add}>
      <div className="flex flex-wrap items-center gap-3">
        {parts}
        <div className="flex min-w-48 flex-1">
          <Search label="Search" value={search} onChange={setSearch} />
        </div>
      </div>
      {whose}
      {folder && !asked ? (
        <Button
          size="sm"
          variant="ghost"
          className="self-start"
          onClick={() => setFolder(folder.split("/").slice(0, -1).join("/"))}
        >
          <ArrowLeftIcon />
          Back
        </Button>
      ) : null}
      {files === undefined || repos === undefined ? (
        <Spinner className="mx-auto my-4 size-5" />
      ) : kept.length + listed.length > 0 ? (
        <ul className="divide-y rounded-2xl border bg-card">
          {kept.map((repo) => (
            <RepoRow key={repo.id} repo={repo} team={team.id} runs={runs} reload={reloadRepos} />
          ))}
          {some.map((entry) => (
            <EntryRow key={entry.id} entry={entry} acts={acts} needs={{}} teams={[]} />
          ))}
        </ul>
      ) : asked ? (
        <Empty icon={FolderIcon} title="Nothing found">
          Try another word.
        </Empty>
      ) : (
        <Empty icon={FolderIcon} title="Nothing here yet" actions={add}>
          Everyone in {team.name} and their assistants can use what you add.
        </Empty>
      )}
      {more}
      {adding ? (
        <AddRepos
          from="repos"
          onAdd={(chosen) =>
            api(`teams/${team.id}/repos`, "POST", { urls: chosen.map(({ url }) => url) })
          }
          there={(repos ?? []).map(({ url }) => url)}
          onClose={() => {
            setAdding(false);
            void reloadRepos();
          }}
        />
      ) : null}
      {shown ? <FilePreview {...shown} onClose={() => setShown(undefined)} /> : null}
    </Page>
  );
}

/** What a folder has, or what was asked for in all of them, newest first. */
function entriesOf(files: TeamFile[], folder: string, asked: string): Entry[] {
  const before = new Map(files.map((file) => [file.path, file.before]));
  const latest = files
    .toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .map(({ path, size, createdAt, author }): WorkFile => ({
      path,
      size,
      modified: createdAt,
      by: { person: author },
    }));
  return (asked ? matching(latest, asked, undefined) : inFolder(latest, folder, undefined)).map(
    (entry) => ({ ...entry, before: (entry.file && before.get(entry.file.path)) ?? 0 }),
  );
}

const pathOf = (file: File, folder: string) =>
  `${folder && `${folder}/`}${file.webkitRelativePath || file.name.replace(/^\.+/, "") || "file"}`;

/** Does this for each, at most four at once. After one fails no more begin, and it fails when those in progress ended. */
async function few<T>(all: T[], act: (one: T) => Promise<void>): Promise<void> {
  const wrong: unknown[] = [];
  const left = all.values();
  const work = async () => {
    for (const one of left) {
      await act(one).catch((error) => wrong.push(error));
      if (wrong.length > 0) return;
    }
  };
  await Promise.all(Array.from({ length: 4 }, work));
  if (wrong.length > 0) throw wrong[0];
}
