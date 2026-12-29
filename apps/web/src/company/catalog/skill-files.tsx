import { FileTextIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { failed, PickFiles } from "../shared/parts";

/** The files that go with the instructions: scripts, examples, reference texts. */
export function SkillFiles({
  files,
  onChange,
}: {
  files: Record<string, string>;
  onChange: (files: Record<string, string>) => void;
}) {
  const [open, setOpen] = useState<string>();
  const [naming, setNaming] = useState<string>();
  const add = async (picked: File[]) => {
    const texts: Record<string, string> = {};
    for (const file of picked) {
      try {
        // A folder keeps its inner paths, without its own name.
        const path = file.webkitRelativePath.split("/").slice(1).join("/") || file.name;
        const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
        texts[path] = text;
      } catch {
        failed(`${file.name} is not a text file.`);
      }
    }
    onChange({ ...files, ...texts });
  };
  const create = () => {
    const name = naming?.trim().replace(/^\/+/, "") ?? "";
    setNaming(undefined);
    if (name === "") return;
    if (!(name in files)) onChange({ ...files, [name]: "" });
    setOpen(name);
  };
  const remove = (name: string) => {
    const { [name]: _, ...rest } = files;
    onChange(rest);
  };
  return (
    <div className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium">Files</span>
      {Object.keys(files).length > 0 ? (
        <ul className="divide-y rounded-xl border">
          {Object.keys(files)
            .toSorted()
            .map((name) => (
              <li key={name} className="px-3 py-1.5">
                <div className="flex items-center gap-2">
                  <FileTextIcon className="size-4 shrink-0 text-muted-foreground" />
                  <button
                    type="button"
                    aria-expanded={open === name}
                    className="min-w-0 flex-1 cursor-pointer truncate py-1 text-left hover:underline"
                    onClick={() => setOpen(open === name ? undefined : name)}
                  >
                    {name}
                  </button>
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={`Remove: ${name}`}
                    onClick={() => remove(name)}
                  >
                    <XIcon />
                  </Button>
                </div>
                {open === name ? (
                  <Textarea
                    className="my-2 font-mono text-xs"
                    aria-label={name}
                    rows={10}
                    spellCheck={false}
                    value={files[name]}
                    onChange={(event) => onChange({ ...files, [name]: event.target.value })}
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
          <PickFiles label="Upload files" onPick={(picked) => void add(picked)} />
          <PickFiles label="Upload folder" folder onPick={(picked) => void add(picked)} />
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
