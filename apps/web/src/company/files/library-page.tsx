import { useLocation, useNavigate } from "@tanstack/react-router";
import { ArrowLeftIcon, ShapesIcon } from "lucide-react";
import { useState } from "react";

import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";

import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { assetEnvironment } from "../../state/assets";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { useMyProjects } from "../chat/my-projects";
import { api, type Library, type Shares, type Team } from "../shared/api";
import { address } from "../shared/format";
import { me, WORK_FOLDER } from "../shared/me";
import {
  done,
  Empty,
  failed,
  Page,
  PickFiles,
  Search,
  Tabs,
  useApi,
  useEvery,
  useSome,
} from "../shared/parts";
import {
  alsoThere,
  type Entry,
  everything,
  inFolder,
  matching,
  nameIn,
  publishedIn,
  withoutSources,
} from "./entries";
import { type Acts, EntryCard, EntryRow } from "./entry-parts";
import { FilePreview } from "./file-preview";
import { projectFileResource, typed } from "./files";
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
  const team = part === "Files" ? me.groups.find(({ id }) => String(id) === number) : undefined;
  const go = (next: Part) =>
    void navigate({ to: "/library", hash: next === "All" ? "" : next.toLowerCase() });
  const [folder, setFolder] = useState("");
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
  const [changing, setChanging] = useState<Entry["shared"]>();
  const [shown, setShown] = useState<{ name: string; file: Blob }>();
  const { read, download } = useWorkFiles();
  const { busy, upload } = useUpload(part === "Files" ? folder : "", reload);
  const folders = new Set(useMyProjects().map(({ workspaceRoot }) => workspaceRoot));
  const mayChange = me.space?.role !== "viewer";

  const files = library?.files ?? [];
  const asked = search.trim().toLowerCase();
  const published = publishedIn(shares, library);
  const kept = published.filter(
    ({ title, kind }) =>
      title.toLowerCase().includes(asked) && (part === "All" || `${kind}s` === part),
  );
  const named =
    part === "Apps" || part === "Pages"
      ? kept
      : asked
        ? [...(part === "All" ? kept : []), ...matching(files, asked, shares)]
        : part === "All"
          ? everything(kept, withoutSources(inFolder(files, "", shares), published))
          : inFolder(files, folder, shares);
  const listed =
    part === "Files" && !asked && library
      ? [...named, ...alsoThere(inside.seen, named, shares)]
      : named;
  const [some, more] = useSome(listed, `${part} ${folder} ${asked}`);

  const acts: Acts = {
    read,
    open: ({ folder: next, file }) => {
      if (next !== undefined) {
        setFolder(next);
        go("Files");
      } else if (file) {
        void read(file.path)
          .then((content) => setShown({ name: nameIn(file.path), file: content }))
          .catch(failed);
      }
    },
    change: ({ shared }) => setChanging(shared),
    download: (path) => void download(path).catch(failed),
    share: (path) =>
      share({ kind: "file", source: path, title: nameIn(path), content: () => read(path) }),
    isKept: (path) => folders.has(`${WORK_FOLDER}/${path}`), // a project is archived instead
    remove: (path) => {
      if (!confirm(`Delete ${nameIn(path)}? This cannot be undone.`)) return;
      void api(`work/${address(path)}`, "DELETE")
        .catch(failed)
        .then(reload);
    },
  };
  const props = { acts, needs: shares?.needs ?? {}, teams: teams ?? [] };
  const add = (
    <PickFiles label={busy ? "Uploading…" : "Upload"} onPick={(picked) => void upload(picked)} />
  );
  const waiting =
    shares === undefined || (library === undefined && part !== "Apps" && part !== "Pages");

  const parts = (
    <Tabs
      value={part}
      options={PARTS}
      onChange={(next) => {
        setFolder("");
        go(next);
      }}
    />
  );
  const whose =
    part === "Files" && me.groups.length > 0 ? (
      <Tabs
        value={String(team?.id ?? "me")}
        options={["me", ...me.groups.map(({ id }) => String(id))]}
        labels={{ me: "Me", ...Object.fromEntries(me.groups.map((one) => [one.id, one.name])) }}
        onChange={(next) => {
          setFolder("");
          void navigate({ to: "/library", hash: next === "me" ? "files" : `files/${next}` });
        }}
      />
    ) : null;
  if (team) return <TeamFiles key={team.id} team={team} parts={parts} whose={whose} />;

  return (
    <Page
      title={part === "Files" && folder && !asked ? nameIn(folder) : "Library"}
      actions={
        <>
          {part === "Files" && files.length > 0 && !folder && mayChange ? (
            <Button
              size="sm"
              variant="ghost"
              className="max-sm:hidden"
              render={<a href={`/company/export${me.space ? `?space=${me.space.id}` : ""}`} />}
            >
              Download all
            </Button>
          ) : null}
          {mayChange ? add : null}
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-3">
        {parts}
        {part === "Shared" ? null : (
          <div className="flex min-w-48 flex-1">
            <Search label="Search" value={search} onChange={setSearch} />
          </div>
        )}
      </div>
      {whose}
      {part === "Files" && folder && !asked ? (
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
      {part === "Shared" ? (
        <SharedList />
      ) : listed.length > 0 ? (
        part === "Apps" || part === "Pages" ? (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {some.map((entry) => (
              <EntryCard key={entry.id} entry={entry} {...props} />
            ))}
          </ul>
        ) : (
          <ul className="divide-y rounded-2xl border bg-card">
            {some.map((entry) => (
              <EntryRow key={entry.id} entry={entry} {...props} />
            ))}
          </ul>
        )
      ) : waiting ? null : asked ? (
        <Empty icon={ShapesIcon} title="Nothing found">
          Try another word.
        </Empty>
      ) : (
        <Empty
          icon={ShapesIcon}
          title={NOTHING[part][0]}
          actions={mayChange && (part === "All" || part === "Files") ? add : undefined}
        >
          {NOTHING[part][1]}
        </Empty>
      )}
      {part === "Shared" ? null : more}
      {waiting && part !== "Shared" ? <Spinner className="mx-auto my-4 size-5" /> : null}
      {changing ? (
        <ChangeShare
          shared={changing}
          onClose={() => {
            setChanging(undefined);
            void reload();
          }}
        />
      ) : null}
      {shown ? <FilePreview {...shown} onClose={() => setShown(undefined)} /> : null}
    </Page>
  );
}

const NOTHING: Record<Part, [string, string]> = {
  All: ["Nothing here yet", "What you add and what the assistant makes appears here."],
  Apps: ["No apps yet", "Ask for one when people have to enter or change something."],
  Pages: ["No pages yet", "Ask for a report or a dashboard as a page."],
  Files: ["No files yet", "The assistant can read what you add."],
  Shared: ["", ""],
};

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
    read: async (path: string) => {
      const answer = await fetch(await link(path));
      if (!answer.ok) throw new Error("This file no longer exists.");
      return typed(path, await answer.blob());
    },
    download: async (path: string) => location.assign(await link(path)),
  };
}

function useUpload(folder: string, reload: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const upload = async (files: File[]) => {
    setBusy(true);
    try {
      for (const file of files) {
        // If the name is taken, the server gives it a number.
        const plain = file.name.replace(/^\.+/, "") || "file";
        const path = folder ? `${folder}/${plain}` : plain;
        await api(`work/${address(path)}`, "PUT", new Blob([file]));
      }
      done(files.length === 1 ? "File added" : `${files.length} files added`);
    } catch (error) {
      failed(error);
    }
    setBusy(false);
    await reload();
  };
  return { busy, upload };
}
