import { useLocation, useNavigate } from "@tanstack/react-router";
import { ShapesIcon } from "lucide-react";
import { useState } from "react";

import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";

import { Button } from "../../components/ui/button";
import { assetEnvironment } from "../../state/assets";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { useMyProjects } from "../chat/my-projects";
import { api, type Library, type Shared, type Shares, type Team } from "../shared/api";
import { address } from "../shared/format";
import { me, WORK_FOLDER } from "../shared/me";
import { done, failed, PickFiles, Tabs, useAction, useApi, useEvery } from "../shared/parts";
import { Browser, Frame } from "./browser";
import {
  alsoThere,
  type Entry,
  everything,
  filesIn,
  nameIn,
  publishedIn,
  withoutSources,
} from "./entries";
import type { Acts } from "./entry-parts";
import { contentOf, projectFileResource } from "./files";
import { ChangeShare, SharedList } from "./shared-list";
import { share } from "./sharing";
import { TeamFiles } from "./team-files";

const PARTS = ["All", "Apps", "Pages", "Files", "Shared"] as const;
type Part = (typeof PARTS)[number];

/** Everything an account has made or added: apps, pages, files, and what others shared with it. */
export function LibraryPage() {
  const navigate = useNavigate();
  const hash = useLocation({ select: (here) => here.hash });
  // The files of a team are at #files/<number>.
  const [name, number] = hash.split("/");
  const part: Part = PARTS.find((one) => one.toLowerCase() === name) ?? "All";
  const [opened, setOpened] = useState("");
  const folder = part === "Files" ? opened : "";
  const go = (next: string, inside = "") => {
    setOpened(inside);
    void navigate({ to: "/library", hash: next });
  };
  const [search, setSearch] = useState("");
  const [shares, reloadShares] = useApi<Shares>("shares");
  const [teams] = useApi<Team[]>("teams");
  const [library, reloadLibrary] = useApi<Library>("library");
  const inside = useFolder(part === "Files" ? folder : undefined);
  const reload = async () => {
    await Promise.all([reloadShares(), reloadLibrary()]);
    inside.refresh();
  };
  useEvery(30, reload);
  const [changing, setChanging] = useState<Shared>();
  const { read, download } = useWorkFiles();
  const [busy, upload] = useUpload(folder, reload);
  const folders = new Set(useMyProjects().map(({ workspaceRoot }) => workspaceRoot));
  const mayChange = me.space?.role !== "viewer";

  const parts = (
    <Tabs
      value={part}
      options={PARTS}
      onChange={(next) => go(next === "All" ? "" : next.toLowerCase())}
    />
  );
  const add = mayChange ? (
    <PickFiles label={busy ? "Uploading…" : "Upload"} onPick={(picked) => void upload(picked)} />
  ) : null;
  const groups = part === "Files" ? me.groups : [];
  const team = groups.find(({ id }) => String(id) === number);
  const whose =
    groups.length > 0 ? (
      <Tabs
        value={String(team?.id ?? "me")}
        options={["me", ...groups.map(({ id }) => String(id))]}
        labels={{ me: "Me", ...Object.fromEntries(groups.map((one) => [one.id, one.name])) }}
        onChange={(next) => go(next === "me" ? "files" : `files/${next}`)}
      />
    ) : null;
  const tabs = { parts, whose };
  if (team) return <TeamFiles key={team.id} team={team} tabs={tabs} />;

  const acts: Omit<Acts, "open"> = {
    needs: shares?.needs,
    teams,
    read,
    download: (path) => void download(path).catch(failed),
    share: (entry) =>
      entry.is === "published"
        ? setChanging(entry.shared)
        : share({
            kind: "file",
            source: entry.id,
            title: entry.title,
            content: () => read(entry.id),
          }),
    isKept: (path) => folders.has(`${WORK_FOLDER}/${path}`), // a project is archived instead
    remove: (path) => {
      if (!confirm(`Delete ${nameIn(path)}? This cannot be undone.`)) return;
      void api(`work/${address(path)}`, "DELETE")
        .catch(failed)
        .then(reload);
    },
  };
  const cards = part === "Apps" || part === "Pages";
  return (
    <>
      <Frame
        tabs={tabs}
        actions={
          <>
            {part === "Files" && library?.files.length && !folder && mayChange ? (
              <Button
                size="sm"
                variant="ghost"
                className="max-sm:hidden"
                render={<a href={`/company/export${me.space ? `?space=${me.space.id}` : ""}`} />}
              >
                Download all
              </Button>
            ) : null}
            {add}
          </>
        }
        folder={folder}
        search={search}
        onSearch={part === "Shared" ? undefined : setSearch}
      >
        {part === "Shared" ? (
          <SharedList />
        ) : (
          <Browser
            folder={folder}
            onFolder={(next) => go("files", next)}
            search={search}
            listed={listedIn(
              part,
              folder,
              search.trim().toLowerCase(),
              shares,
              library,
              inside.seen,
            )}
            cards={cards}
            waiting={shares === undefined || (!cards && library === undefined)}
            nothing={{ icon: ShapesIcon, ...NOTHING[part], actions: cards ? null : add }}
            acts={acts}
          />
        )}
      </Frame>
      {changing ? (
        <ChangeShare
          shared={changing}
          onClose={() => {
            setChanging(undefined);
            void reload();
          }}
        />
      ) : null}
    </>
  );
}

type Listed = Exclude<Part, "Shared">;

const NOTHING: Record<Listed, { title: string; children: string }> = {
  All: {
    title: "Nothing here yet",
    children: "What you add and what the assistant makes appears here.",
  },
  Apps: {
    title: "No apps yet",
    children: "Ask for one when people have to enter or change something.",
  },
  Pages: { title: "No pages yet", children: "Ask for a report or a dashboard as a page." },
  Files: { title: "No files yet", children: "The assistant can read what you add." },
};

/** What a part shows, or what was asked for in it. */
function listedIn(
  part: Listed,
  folder: string,
  asked: string,
  shares: Shares | undefined,
  library: Library | undefined,
  seen: Parameters<typeof alsoThere>[0],
): Entry[] {
  const published = publishedIn(shares, library);
  const kept = published.filter(({ title }) => title.toLowerCase().includes(asked));
  const files = filesIn(library?.files ?? [], folder, asked, shares);
  switch (part) {
    case "Apps":
    case "Pages":
      return kept.filter(({ kind }) => `${kind}s` === part);
    case "All":
      return asked ? [...kept, ...files] : everything(kept, withoutSources(files, published));
    case "Files":
      return asked || !library ? files : [...files, ...alsoThere(seen, files, shares)];
  }
}

/** What T3 Code sees in a folder of the work folder. */
function useFolder(folder: string | undefined) {
  const environmentId = usePrimaryEnvironmentId();
  const listing = useEnvironmentQuery(
    environmentId === null || folder === undefined
      ? null
      : projectEnvironment.listEntries({
          environmentId,
          input: { cwd: WORK_FOLDER, directoryPath: folder },
        }),
  );
  return { seen: listing.data?.entries ?? [], refresh: listing.refresh };
}

/** The files of the work folder come through the environment, with an address that is good for a while. */
function useWorkFiles() {
  const environmentId = usePrimaryEnvironmentId();
  const createUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const link = async (path: string) => {
    if (environmentId === null) throw new Error("This file no longer exists.");
    const input = { resource: projectFileResource(path) };
    const result = await createUrl({ environmentId, input });
    if (result._tag === "Failure") throw new Error("This file no longer exists.");
    return resolveAssetUrl(location.origin, result.value.relativeUrl) ?? "";
  };
  return {
    read: async (path: string) => contentOf(path, await link(path)),
    download: async (path: string) => location.assign(await link(path)),
  };
}

function useUpload(folder: string, reload: () => Promise<void>) {
  const [busy, run] = useAction();
  const upload = async (files: File[]) => {
    await run(async () => {
      for (const file of files) {
        // If the name is taken, the server gives it a number.
        const plain = file.name.replace(/^\.+/, "") || "file";
        const path = folder ? `${folder}/${plain}` : plain;
        await api(`work/${address(path)}`, "PUT", new Blob([file]));
      }
      done(files.length === 1 ? "File added" : `${files.length} files added`);
    });
    await reload();
  };
  return [busy, upload] as const;
}
