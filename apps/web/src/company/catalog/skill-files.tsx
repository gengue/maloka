import { FileIcon, FileTextIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { api, type Attached, type Content, Refused } from "../shared/api";
import { failed, PickFiles } from "../shared/parts";
import { AttachedLink } from "./attached-files";

/** A longer text is kept as it is, without showing it here. */
const LONGEST = 256 * 1024;

type Files = Pick<Content, "files" | "attached">;

/** The files that go with the instructions: scripts, examples, templates, logos. */
export function SkillFiles({
  files,
  attached,
  busy,
  onBusy,
  onChange,
}: Files & {
  busy: boolean;
  /** While one is on its way, nothing should be saved. */
  onBusy: (busy: boolean) => void;
  onChange: (change: (now: Files) => Files) => void;
}) {
  const [open, setOpen] = useState<string>();
  const [naming, setNaming] = useState<string>();
  const names = [...Object.keys(files), ...Object.keys(attached)].toSorted();
  const add = async (picked: File[]) => {
    onBusy(true);
    for (const file of picked) {
      // A folder keeps its inner paths, without its own name.
      const path = file.webkitRelativePath.split("/").slice(1).join("/") || file.name;
      try {
        const text = await textOf(file);
        const kept = text === undefined ? await api<Attached>("attached", "POST", file) : undefined;
        onChange((now) => {
          const rest = without(now, path);
          return kept
            ? { ...rest, attached: { ...rest.attached, [path]: kept } }
            : { ...rest, files: { ...rest.files, [path]: text ?? "" } };
        });
      } catch (error) {
        failed(error);
        if (error instanceof Refused && error.status === 401) break;
      }
    }
    onBusy(false);
  };
  const create = () => {
    const name = naming?.trim().replace(/^\/+/, "") ?? "";
    setNaming(undefined);
    if (name === "") return;
    if (name in attached) return;
    if (!(name in files)) onChange((now) => ({ ...now, files: { ...now.files, [name]: "" } }));
    setOpen(name);
  };
  return (
    <div className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium">Files</span>
      {names.length > 0 ? (
        <ul className="divide-y rounded-xl border">
          {names.map((name) => (
            <li key={name} className="px-3 py-1.5">
              <div className="flex items-center gap-2">
                {attached[name] ? (
                  <>
                    <FileIcon className="size-4 shrink-0 text-muted-foreground" />
                    <AttachedLink name={name} file={attached[name]} />
                  </>
                ) : (
                  <>
                    <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
                    <button
                      type="button"
                      aria-expanded={open === name}
                      className="min-w-0 flex-1 cursor-pointer truncate py-1 text-left hover:underline"
                      onClick={() => setOpen(open === name ? undefined : name)}
                    >
                      {name}
                    </button>
                  </>
                )}
                <Button
                  size="icon-xs"
                  variant="ghost"
                  aria-label={`Remove: ${name}`}
                  onClick={() => onChange((now) => without(now, name))}
                >
                  <XIcon />
                </Button>
              </div>
              {open === name && name in files ? (
                <Textarea
                  className="my-2 font-mono text-xs"
                  aria-label={name}
                  rows={10}
                  spellCheck={false}
                  value={files[name]}
                  onChange={(event) =>
                    onChange((now) => ({
                      ...now,
                      files: { ...now.files, [name]: event.target.value },
                    }))
                  }
                />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {naming === undefined ? (
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => setNaming("")}>
            New file
          </Button>
          <PickFiles label="Upload files" disabled={busy} onPick={(picked) => void add(picked)} />
          <PickFiles
            label="Upload folder"
            folder
            disabled={busy}
            onPick={(picked) => void add(picked)}
          />
        </div>
      ) : (
        <Input
          autoFocus
          aria-label="File name"
          placeholder="scripts/report.py"
          value={naming}
          onChange={(event) => setNaming(event.target.value)}
          onBlur={create}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation(); // it would close the editor
              setNaming(undefined);
            }
            if (event.key !== "Enter") return;
            event.preventDefault(); // it would save the skill
            create();
          }}
        />
      )}
    </div>
  );
}

function without(now: Files, name: string): Files {
  const { [name]: _, ...files } = now.files;
  const { [name]: __, ...attached } = now.attached;
  return { files, attached };
}

/** Undefined if it is not a text, or too long to edit here. */
async function textOf(file: File): Promise<string | undefined> {
  if (file.size > LONGEST) return undefined;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
    return text.includes("\0") ? undefined : text;
  } catch {
    return undefined;
  }
}
