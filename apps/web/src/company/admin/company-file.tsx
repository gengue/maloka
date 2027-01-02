import { ArrowLeftIcon, DownloadIcon, EllipsisIcon, PencilIcon, Trash2Icon } from "lucide-react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Spinner } from "../../components/ui/spinner";
import { Textarea } from "../../components/ui/textarea";
import { typed } from "../files/files";
import { api, Refused } from "../shared/api";
import { address } from "../shared/format";
import { discards, failed, useAction, useUnsaved } from "../shared/parts";

const Preview = lazy(async () => {
  const { AttachmentFilePreview } = await import("../../components/files/AttachmentFilePreview");
  return { default: AttachmentFilePreview };
});

/** Larger ones are only shown. */
const MAX_TEXT = 2 ** 20;

/** The text is null if it cannot be edited as such. */
type Content = { file: Blob; version: string; text: string | null };
type Editing = {
  at: "editing";
  content: Content;
  /** What the text box had at first, and what it has now. */
  first: string;
  text: string;
  /** What a colleague saved meanwhile, or null if they removed it. */
  theirs?: Content | null;
};
type View = { at: "reading"; content: Content } | Editing;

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
  const [view, setView] = useState<View>();
  const [busy, run] = useAction();
  const [actions, setActions] = useState<HTMLElement | null>(null);

  const editing = view?.at === "editing";
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the file from the server, again when somebody replaced it, and forgets the answer after leaving
  useEffect(() => {
    if (editing || (view && view.content.version === latest)) return;
    let left = false;
    read(path)
      .then((found) => {
        if (left) return;
        if (found) setView({ at: "reading", content: found });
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
  useUnsaved(() => dirty);

  const show = (next: Content) => {
    setView({ at: "reading", content: next });
    onDirty(false);
  };
  /** Only if that is still the version that is there. */
  const save = (from: Editing, version: string) =>
    void run(async () => {
      const returns = from.content.text?.includes("\r\n");
      const text = returns ? from.text.replaceAll("\n", "\r\n") : from.text;
      const query = `?version=${encodeURIComponent(version)}`;
      try {
        await api(`files/${address(path)}${query}`, "PUT", new Blob([text]));
      } catch (error) {
        if (!(error instanceof Refused && error.status === 409)) throw error;
        setView({ ...from, theirs: await read(path) });
        return;
      }
      const saved = await read(path);
      onChange();
      if (!here.current) return;
      if (saved) show(saved);
      else onGone();
    });
  const edit = (content: Content) => {
    // A text box only has the one kind of line end.
    const text = (content.text ?? "").replaceAll("\r\n", "\n");
    setView({ at: "editing", content, first: text, text });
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
        {view?.at === "editing" ? (
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => discards(dirty) && show(view.content)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={busy || !dirty || view.theirs !== undefined}
              onClick={() => save(view, view.content.version)}
            >
              {busy ? "Saving…" : "Save"}
            </Button>
          </>
        ) : (
          <>
            <div ref={setActions} className="flex items-center" />
            {view && view.content.text !== null ? (
              <Button size="sm" variant="outline" onClick={() => edit(view.content)}>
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
      {view?.at === "editing" && view.theirs !== undefined ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 border-b bg-warning/8 px-4 py-2 text-sm"
        >
          <span className="min-w-0 flex-1">
            Someone {view.theirs ? "changed" : "removed"} this file while you were editing.
          </span>
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => (view.theirs ? show(view.theirs) : onGone())}
          >
            {view.theirs ? "Use theirs" : "Leave it"}
          </Button>
          <Button
            size="sm"
            disabled={busy}
            onClick={() => save(view, view.theirs?.version ?? "none")}
          >
            Keep mine
          </Button>
        </div>
      ) : null}
      {view?.at === "editing" ? (
        <Textarea
          unstyled
          autoFocus
          aria-label={`Text of ${name}`}
          spellCheck={false}
          className="flex min-h-0 flex-1 *:h-full *:max-h-none *:min-h-0 *:resize-none *:px-6 *:py-4 *:font-mono *:text-sm"
          value={view.text}
          readOnly={busy}
          onChange={(event) => {
            setView({ ...view, text: event.target.value });
            onDirty(event.target.value !== view.first);
          }}
        />
      ) : view ? (
        <div className="flex min-h-0 flex-1 flex-col">
          <Suspense>
            <Preview
              key={view.content.version}
              name={name}
              mimeType={view.content.file.type}
              sizeBytes={view.content.file.size}
              file={view.content.file}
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
