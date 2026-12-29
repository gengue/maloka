import {
  ArrowLeftIcon,
  DownloadIcon,
  EllipsisIcon,
  FileArchiveIcon,
  FileIcon,
  FileSpreadsheetIcon,
  FileTextIcon,
  FilmIcon,
  FolderIcon,
  FolderOpenIcon,
  GlobeIcon,
  ImageIcon,
  type LucideIcon,
  MusicIcon,
  PresentationIcon,
  Share2Icon,
  Trash2Icon,
} from "lucide-react";
import { lazy, type ReactNode, Suspense, useState } from "react";

import { resolveAssetUrl } from "@t3tools/client-runtime/state/assets";

import { Button } from "../../components/ui/button";
import { Dialog, DialogPopup, DialogTitle } from "../../components/ui/dialog";
import { Menu, MenuItem, MenuPopup, MenuSeparator, MenuTrigger } from "../../components/ui/menu";
import { assetEnvironment } from "../../state/assets";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { projectEnvironment } from "../../state/projects";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { api } from "../shared/api";
import { projectFileResource, typed } from "./files";
import { address } from "../shared/format";
import { me, WORK_FOLDER } from "../shared/me";
import { done, Empty, failed, List, Page, PickFiles, Row, Tabs, Tile } from "../shared/parts";
import { SharedList } from "./shared-list";
import { share } from "./sharing";

const Preview = lazy(async () => {
  const { AttachmentFilePreview } = await import("../../components/files/AttachmentFilePreview");
  return { default: AttachmentFilePreview };
});

const SHARED = "Pages and apps";

/** The assistant's folder, and apart from it what is published behind a link. */
export function FilesPage() {
  const [tab, setTab] = useState<"My files" | typeof SHARED>(
    location.hash === "#shared" ? SHARED : "My files",
  );
  const tabs = (
    <Tabs
      value={tab}
      options={["My files", SHARED]}
      labels={me.space ? { "My files": "Team files" } : {}}
      onChange={setTab}
    />
  );
  return tab === SHARED ? (
    <Page
      title="Files"
      icon={FolderOpenIcon}
      hue={232}
      about="Pages and apps the assistant made, and what you shared."
    >
      {tabs}
      <SharedList />
    </Page>
  ) : (
    <WorkFolder tabs={tabs} />
  );
}

/** The work folder, without anything of git. */
function WorkFolder({ tabs }: { tabs: ReactNode }) {
  const environmentId = usePrimaryEnvironmentId();
  const [folder, setFolder] = useState("");
  const [shown, setShown] = useState<{ name: string; file: Blob }>();
  const [busy, setBusy] = useState(false);
  const mayChange = me.space?.role !== "viewer";
  const listing = useEnvironmentQuery(
    environmentId === null
      ? null
      : projectEnvironment.listEntries({
          environmentId,
          input: { cwd: WORK_FOLDER, directoryPath: folder },
        }),
  );
  const createUrl = useAtomQueryRunner(assetEnvironment.createUrl, {
    reportFailure: false,
    refresh: true,
  });
  const link = async (path: string) => {
    if (environmentId === null) throw new Error("This file no longer exists.");
    const result = await createUrl({
      environmentId,
      input: { resource: projectFileResource(path) },
    });
    if (result._tag === "Failure") throw new Error("This file no longer exists.");
    return resolveAssetUrl(location.origin, result.value.relativeUrl) ?? "";
  };
  const read = async (path: string) => {
    const answer = await fetch(await link(path));
    if (!answer.ok) throw new Error("This file no longer exists.");
    return answer.blob();
  };
  const download = async (path: string) => location.assign(await link(path));
  const name = (path: string) => path.split("/").at(-1) ?? path;
  const entries = (listing.data?.entries ?? [])
    .filter((entry) => !name(entry.path).startsWith("."))
    .toSorted(
      (a, b) =>
        Number(b.kind === "directory") - Number(a.kind === "directory") ||
        a.path.localeCompare(b.path),
    );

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
    listing.refresh();
  };
  const remove = async (path: string) => {
    if (!confirm(`Delete ${name(path)}? This cannot be undone.`)) return;
    try {
      await api(`work/${address(path)}`, "DELETE");
    } catch (error) {
      failed(error);
    }
    listing.refresh();
  };
  const shareFile = (path: string) =>
    share({
      kind: "file",
      source: path,
      title: name(path),
      content: () => read(path),
    });
  const add = (
    <PickFiles label={busy ? "Uploading…" : "Upload"} onPick={(files) => void upload(files)} />
  );

  return (
    <Page
      title={folder ? name(folder) : "Files"}
      icon={FolderOpenIcon}
      hue={232}
      about={
        me.space
          ? "The folder this team's assistant works in. It reads what you add and saves here what it makes."
          : "The folder your assistant works in. It reads what you add and saves here what it makes. Only you see it."
      }
      actions={
        <>
          {folder ? (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setFolder(folder.split("/").slice(0, -1).join("/"))}
            >
              <ArrowLeftIcon />
              Back
            </Button>
          ) : entries.length > 0 && mayChange ? (
            <Button
              size="sm"
              variant="ghost"
              className="max-sm:hidden"
              render={<a href={`/company/export${me.space ? `?space=${me.space.id}` : ""}`} />}
            >
              Download all
            </Button>
          ) : null}
          {mayChange && (folder || entries.length > 0) ? add : null}
        </>
      }
    >
      {folder ? null : tabs}
      {listing.error && !listing.data ? (
        <Empty
          icon={FolderOpenIcon}
          title="This folder could not be opened"
          actions={
            <Button size="sm" variant="outline" onClick={listing.refresh}>
              Try again
            </Button>
          }
        >
          {folder ? "It may have been renamed or deleted." : "Your assistant did not answer."}
        </Empty>
      ) : null}
      {listing.isSuccess && entries.length === 0 ? (
        <Empty
          icon={FolderOpenIcon}
          title={folder ? "This folder is empty" : "Your files live here"}
          actions={mayChange ? add : undefined}
        >
          The assistant can read what you add, and what it creates appears here.
        </Empty>
      ) : null}
      {entries.length > 0 ? (
        <List>
          {entries.map((entry) => (
            <Row key={entry.path}>
              <button
                type="button"
                className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-1 text-left"
                onClick={() =>
                  entry.kind === "directory"
                    ? setFolder(entry.path)
                    : void read(entry.path)
                        .then((file) =>
                          setShown({ name: name(entry.path), file: typed(entry.path, file) }),
                        )
                        .catch(failed)
                }
              >
                <FileTile path={entry.path} folder={entry.kind === "directory"} />
                <span className="min-w-0">
                  <span className="block truncate font-medium">{name(entry.path)}</span>
                  <span className="block text-muted-foreground text-xs">
                    {entry.kind === "directory" ? "Folder" : kindOf(entry.path)[2]}
                  </span>
                </span>
              </button>
              <Menu>
                <MenuTrigger
                  render={
                    <Button size="icon-sm" variant="ghost" aria-label={`More: ${entry.path}`}>
                      <EllipsisIcon />
                    </Button>
                  }
                />
                <MenuPopup align="end">
                  {entry.kind === "directory" ? null : (
                    <>
                      <MenuItem onClick={() => void download(entry.path).catch(failed)}>
                        <DownloadIcon />
                        Download
                      </MenuItem>
                      {mayChange ? (
                        <MenuItem onClick={() => shareFile(entry.path)}>
                          <Share2Icon />
                          Share
                        </MenuItem>
                      ) : null}
                      {mayChange ? <MenuSeparator /> : null}
                    </>
                  )}
                  {mayChange ? (
                    <MenuItem variant="destructive" onClick={() => void remove(entry.path)}>
                      <Trash2Icon />
                      Delete
                    </MenuItem>
                  ) : null}
                </MenuPopup>
              </Menu>
            </Row>
          ))}
        </List>
      ) : null}
      {shown ? (
        <Dialog open onOpenChange={(open) => (open ? undefined : setShown(undefined))}>
          <DialogPopup
            className="h-[min(85dvh,52rem)] max-w-4xl overflow-hidden"
            showCloseButton={false}
          >
            <DialogTitle className="sr-only">{shown.name}</DialogTitle>
            <Suspense>
              <Preview
                name={shown.name}
                mimeType={shown.file.type}
                sizeBytes={shown.file.size}
                file={shown.file}
                origin="File"
                onClose={() => setShown(undefined)}
              />
            </Suspense>
          </DialogPopup>
        </Dialog>
      ) : null}
    </Page>
  );
}

type Look = [icon: LucideIcon, hue: number, name: string];
const LOOKS: [RegExp, Look][] = [
  [/\.pdf$/i, [FileTextIcon, 25, "PDF"]],
  [/\.(docx?|odt|rtf|md|txt)$/i, [FileTextIcon, 255, "Document"]],
  [/\.(xlsx?|csv|tsv|ods)$/i, [FileSpreadsheetIcon, 150, "Table"]],
  [/\.(pptx?|odp|key)$/i, [PresentationIcon, 52, "Slides"]],
  [/\.(png|jpe?g|gif|webp|svg|avif|heic)$/i, [ImageIcon, 320, "Image"]],
  [/\.(mp4|mov|webm)$/i, [FilmIcon, 285, "Video"]],
  [/\.(mp3|wav|m4a|ogg)$/i, [MusicIcon, 200, "Audio"]],
  [/\.html?$/i, [GlobeIcon, 180, "Web page"]],
  [/\.(zip|tar|gz|7z)$/i, [FileArchiveIcon, 90, "Archive"]],
];
const kindOf = (path: string): Look =>
  LOOKS.find(([ending]) => ending.test(path))?.[1] ?? [FileIcon, 232, "File"];

function FileTile({ path, folder }: { path: string; folder: boolean }) {
  const [icon, hue] = folder ? ([FolderIcon, 232] as const) : kindOf(path);
  return <Tile icon={icon} hue={hue} />;
}
