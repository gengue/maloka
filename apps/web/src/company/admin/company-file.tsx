import { useBlocker } from "@tanstack/react-router";
import { ArrowLeftIcon, DownloadIcon, EllipsisIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Spinner } from "../../components/ui/spinner";
import { Textarea } from "../../components/ui/textarea";
import { typed } from "../files/files";
import { api, Refused } from "../shared/api";
import { address } from "../shared/format";
import { failed } from "../shared/parts";

const Preview = lazy(async () => {
  const { AttachmentFilePreview } = await import("../../components/files/AttachmentFilePreview");
  return { default: AttachmentFilePreview };
});

/** Larger ones are only shown. */
const MAX_TEXT = 2 ** 20;

/** The text is null if it cannot be edited as such. */
type Content = { file: Blob; version: string; text: string | null };

/** A file as people read it, and its text to change it. */
export function CompanyFileView({
  path,
  latest,
  dirty,
  onDirty,
  onChange,
  onClose,
  onGone,
}: {
  path: string;
  /** The version that the list knows. */
  latest: string | undefined;
  dirty: boolean;
  onDirty: (dirty: boolean) => void;
  onChange: () => void;
  onClose: () => void;
  /** It is no longer there. */
  onGone: () => void;
}) {
  const [content, setContent] = useState<Content>();
  const [draft, setDraft] = useState<string>();
  /** What a colleague saved while this person was editing, or null if they removed it. */
  const [theirs, setTheirs] = useState<Content | null>();
  const [busy, setBusy] = useState(false);
  const [actions, setActions] = useState<HTMLElement | null>(null);

  const editing = draft !== undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the file from the server, again when somebody replaced it, and forgets the answer after leaving
  useEffect(() => {
    if (editing || (content && content.version === latest)) return;
    let left = false;
    read(path)
      .then((found) => {
        if (left) return;
        if (found) setContent(found);
        else {
          failed("This file no longer exists.");
          onGone();
        }
      })
      .catch((error) => left || failed(error));
    return () => {
      left = true;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- when somebody replaced the file, but not under who is editing it
  }, [path, latest, editing]);
  /** What was under way when the person left this file says nothing about the one they are in now. */
  const here = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- knows whether this view is still on the page when the server answers
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  useBlocker({
    shouldBlockFn: () => dirty && !confirm("Discard your changes?"),
    enableBeforeUnload: () => dirty,
  });

  const show = (next: Content) => {
    setContent(next);
    setDraft(undefined);
    setTheirs(undefined);
    onDirty(false);
  };
  /** Only if that is still the version that is there. */
  const save = async (version: string) => {
    if (draft === undefined || !content) return;
    // A text box only has the one kind of line end.
    const text = content.text?.includes("\r\n") ? draft.replaceAll("\n", "\r\n") : draft;
    const query = `?version=${encodeURIComponent(version)}`;
    setBusy(true);
    try {
      await api(`files/${address(path)}${query}`, "PUT", new Blob([text]));
      const saved = await read(path);
      onChange();
      if (!here.current) return;
      if (saved) show(saved);
      else onGone();
    } catch (error) {
      if (error instanceof Refused && error.status === 409) {
        await read(path).then(setTheirs, failed);
      } else failed(error);
    }
    setBusy(false);
  };
  const remove = () => {
    if (!confirm(`Remove ${path} for everyone?`)) return;
    void api(`files/${address(path)}`, "DELETE").then(
      () => (here.current ? onGone() : onChange()),
      failed,
    );
  };

  const cut = path.lastIndexOf("/") + 1;
  const name = path.slice(cut);
  return (
    <section aria-label={path} className="flex min-h-0 min-w-0 flex-col">
      <header className="flex min-h-13 items-center gap-1 border-b px-3">
        <Button
          size="icon-sm"
          variant="ghost"
          className="md:hidden"
          aria-label="Back"
          onClick={onClose}
        >
          <ArrowLeftIcon />
        </Button>
        <h2 className="min-w-0 flex-1 truncate px-1 text-sm">
          <span className="text-muted-foreground max-md:hidden">
            {path.slice(0, cut).replaceAll("/", " / ")}
          </span>
          <span className="font-medium">{name}</span>
        </h2>
        {editing ? (
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                if (content && (!dirty || confirm("Discard your changes?"))) show(content);
              }}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={busy || !dirty || theirs !== undefined}
              onClick={() => void save(content!.version)}
            >
              {busy ? "Saving…" : "Save"}
            </Button>
          </>
        ) : (
          <>
            <div ref={setActions} className="flex items-center" />
            {content && content.text !== null ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDraft(content.text!.replaceAll("\r\n", "\n"))}
              >
                <PencilIcon />
                Edit
              </Button>
            ) : null}
            <Menu>
              <MenuTrigger
                render={
                  <Button size="icon-sm" variant="ghost" aria-label={`More: ${name}`}>
                    <EllipsisIcon />
                  </Button>
                }
              />
              <MenuPopup align="end">
                <MenuItem onClick={() => location.assign(`/company/files/${address(path)}`)}>
                  <DownloadIcon />
                  Download
                </MenuItem>
                <MenuItem variant="destructive" onClick={remove}>
                  <Trash2Icon />
                  Remove
                </MenuItem>
              </MenuPopup>
            </Menu>
          </>
        )}
      </header>
      {theirs !== undefined ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 border-b bg-warning/8 px-4 py-2 text-sm"
        >
          <span className="min-w-0 flex-1">
            Someone {theirs ? "changed" : "removed"} this file while you were editing.
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => (theirs ? show(theirs) : onGone())}
          >
            {theirs ? "Use theirs" : "Leave it"}
          </Button>
          <Button size="sm" disabled={busy} onClick={() => void save(theirs?.version ?? "none")}>
            Keep mine
          </Button>
        </div>
      ) : null}
      {editing ? (
        <Textarea
          unstyled
          autoFocus
          aria-label={`Text of ${name}`}
          spellCheck={false}
          className="flex min-h-0 flex-1 *:h-full *:max-h-none *:min-h-0 *:resize-none *:px-6 *:py-4 *:font-mono *:text-sm"
          value={draft}
          readOnly={busy}
          onChange={(event) => {
            setDraft(event.target.value);
            onDirty(event.target.value !== content?.text?.replaceAll("\r\n", "\n"));
          }}
        />
      ) : content ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense>
            <Preview
              key={content.version}
              name={name}
              mimeType={content.file.type}
              sizeBytes={content.file.size}
              file={content.file}
              origin="File"
              actionsTarget={actions}
              hideSave
            />
          </Suspense>
        </div>
      ) : (
        <Spinner className="m-auto size-5" />
      )}
    </section>
  );
}

/** Null if there is no such file. */
async function read(path: string): Promise<Content | null> {
  const answer = await fetch(`/company/files/${address(path)}`, { cache: "no-store" });
  if (answer.status === 404) return null;
  if (!answer.ok) throw new Error("The file could not be opened.");
  const file = typed(path, await answer.blob());
  return {
    file,
    version: answer.headers.get("x-version") ?? "",
    text: file.size > MAX_TEXT ? null : asText(await file.arrayBuffer()),
  };
}

/** Null if these are not the bytes of a text. */
function asText(bytes: ArrayBuffer): string | null {
  try {
    const text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
    return text.includes("\0") ? null : text;
  } catch {
    return null;
  }
}
