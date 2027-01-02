import { FileIcon, FolderIcon, GitBranchIcon, PlusIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { toastManager } from "../../components/ui/toast";
import { api, type Group, type Repo, type TeamFile } from "../shared/api";
import { address } from "../shared/format";
import { me } from "../shared/me";
import { done, failed, pickFiles, useAction, useApi, useEvery } from "../shared/parts";
import { Browser, Frame, type Tabs } from "./browser";
import { type Entry, filesIn, nameIn } from "./entries";
import type { Acts } from "./entry-parts";
import { contentOf } from "./files";
import { AddRepos, RepoRow } from "./team-repos";

/** What everyone in a team and their assistants have: files, and repositories if it works with any. */
export function TeamFiles({ team, tabs }: { team: Group; tabs: Tabs }) {
  const [files, reloadFiles] = useApi<TeamFile[]>(`teams/${team.id}/files`);
  const [repos, reloadRepos] = useApi<Repo[]>(`teams/${team.id}/repos`);
  const [folder, setFolder] = useState("");
  const [search, setSearch] = useState("");
  const [adding, setAdding] = useState(false);
  const [busy, run] = useAction();
  const reload = async () => void (await Promise.all([reloadFiles(), reloadRepos()]));
  useEvery(15, reload);

  const runs = team.editor || me.admin;
  const asked = search.trim().toLowerCase();
  const waiting = files === undefined || repos === undefined;
  const kept =
    waiting || folder ? [] : repos.filter(({ url }) => url.toLowerCase().includes(asked));

  const at = (path: string) => `teams/${team.id}/files/${address(path)}`;
  const restore = async (versions: number[]) => {
    await few(versions, (version) => api(`teams/${team.id}/restore?version=${version}`, "POST"));
  };
  const settle = (work: Promise<void>) => void work.catch(failed).then(reload);

  const upload = async (picked: File[]) => {
    const wanted = picked.map((file) => ({ file, path: pathOf(file, folder) }));
    const there = new Map((files ?? []).map((file) => [file.path, file.id]));
    const taken = wanted.filter(({ path }) => there.has(path));
    const [one, ...others] = taken.map(({ path }) => nameIn(path));
    if (one && !confirm(`Replace ${others.length === 0 ? one : `${taken.length} files`}?`)) return;
    await run(async () => {
      await few(wanted, async ({ file, path }) => {
        if (/(^|\/)\./.test(path)) return; // what a system hides in a folder
        const version = there.get(path);
        await api(`${at(path)}${version ? `?version=${version}` : ""}`, "PUT", new Blob([file]));
      });
      done(wanted.length === 1 ? "File added" : `${wanted.length} files added`);
    });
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
  const acts: Omit<Acts, "open"> = {
    read: (path) => contentOf(path, `/company/${at(path)}`),
    download: (path) => location.assign(`/company/${at(path)}`),
    undo: (version) => settle(restore([version])),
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
    <>
      <Frame tabs={tabs} actions={add} folder={folder} search={search} onSearch={setSearch}>
        <Browser
          folder={folder}
          onFolder={setFolder}
          search={search}
          listed={waiting ? [] : entriesOf(files, folder, asked)}
          first={kept.map((repo) => (
            <RepoRow key={repo.id} repo={repo} team={team.id} runs={runs} reload={reloadRepos} />
          ))}
          waiting={waiting}
          nothing={{
            icon: FolderIcon,
            title: "Nothing here yet",
            children: `Everyone in ${team.name} and their assistants can use what you add.`,
            actions: add,
          }}
          acts={acts}
        />
      </Frame>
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
    </>
  );
}

/** What a folder has, or what was asked for in all of them, newest first. */
const entriesOf = (files: TeamFile[], folder: string, asked: string): Entry[] =>
  filesIn(
    files
      .toSorted((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
      .map(({ path, size, createdAt, author, before }) => ({
        path,
        size,
        modified: createdAt,
        by: { person: author },
        before,
      })),
    folder,
    asked,
  );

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
