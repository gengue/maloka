import { PencilIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { toastManager } from "../../components/ui/toast";
import { api, type SharedNote, type TeamRepo } from "../shared/api";
import { day } from "../shared/format";
import { failed, List, Note, Row, Search, useApi, useSome, useUnsaved } from "../shared/parts";

const LONGEST = 600;

/** What a team, or the whole company, remembers. Assistants write it; people can correct it. */
export function Notes({ groupId, state }: { groupId: number | null; state?: string }) {
  const [all, reload] = useApi<SharedNote[]>("notes", state);
  const [asked, setAsked] = useState("");
  const [adding, setAdding] = useState("");
  const [busy, setBusy] = useState(false);
  useUnsaved(() => adding !== "");
  const [repos] = useApi<TeamRepo[]>(groupId === null ? undefined : `teams/${groupId}/repos`);
  // Then there are no new ones: assistants write in that repository instead.
  const kept = repos?.find(({ decisions }) => decisions);
  const here = (all ?? []).filter((note) => note.groupId === groupId);
  const words = asked.toLowerCase().split(/\s+/).filter(Boolean);
  const found = here.filter((note) => {
    const text = `${note.text} ${note.author}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
  // Those that contradict each other come first, side by side.
  const pair = (note: SharedNote) => (note.against ? Math.max(note.id, note.against) : 0);
  found.sort((a, b) => pair(b) - pair(a));
  const [shown, more] = useSome(found, asked);
  if (!all) return null;
  const change = async (path: string, method: string, body?: object) => {
    await api(path, method, body);
    await reload();
    // What a new note puts out of date goes a few seconds later.
    if (body) setTimeout(() => void reload(), 6000);
  };
  const undo = (id: number) => change(`notes/${id}/undo`, "POST").catch(failed);
  const remove = (id: number) =>
    change(`notes/${id}`, "DELETE").then(() => {
      const toast = toastManager.add({
        type: "success",
        title: "Deleted",
        actionProps: {
          children: "Undo",
          onClick: () => {
            toastManager.close(toast);
            void change(`notes/${id}/restore`, "POST").catch(failed);
          },
        },
      });
    }, failed);
  return (
    <section className="flex flex-col gap-3">
      <p className="text-muted-foreground text-sm">
        {groupId === null
          ? "Every assistant knows this."
          : "Every assistant in the team knows this."}
        {kept ? (
          <>
            {" New notes go to "}
            <a className="underline" href={kept.url} target="_blank" rel="noreferrer">
              {kept.name}
            </a>
            .
          </>
        ) : null}
      </p>
      {here.length > 5 || asked !== "" ? (
        <Search label="Search" value={asked} onChange={setAsked} />
      ) : null}
      {found.length > 0 ? (
        <List>
          {shown.map((note) => (
            <Line
              key={note.id}
              note={note}
              other={here.find((one) => one.id === note.against)}
              onSave={(text) => change(`notes/${note.id}`, "PUT", { text })}
              onDelete={() => void remove(note.id)}
              onUndo={() => void undo(note.id)}
              onKeep={(other) => void remove(other)}
            />
          ))}
        </List>
      ) : (
        <Note>{here.length > 0 ? "Nothing found." : "Nothing yet."}</Note>
      )}
      {more}
      <form
        hidden={kept !== undefined || (groupId !== null && !repos)}
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          void change("notes", "POST", { groupId, text: adding })
            .then(() => setAdding((now) => (now === adding ? "" : now)), failed)
            .finally(() => setBusy(false));
        }}
      >
        <Input
          required
          maxLength={LONGEST}
          aria-label="New note"
          placeholder="Add a note"
          value={adding}
          onChange={(event) => setAdding(event.target.value)}
        />
        <Button type="submit" variant="outline" disabled={busy}>
          Add
        </Button>
      </form>
    </section>
  );
}

function Line({
  note,
  other,
  onSave,
  onDelete,
  onUndo,
  onKeep,
}: {
  note: SharedNote;
  other: SharedNote | undefined;
  onSave: (text: string) => Promise<void>;
  onDelete: () => void;
  onUndo: () => void;
  onKeep: (other: number) => void;
}) {
  const [text, setText] = useState<string>();
  const [busy, setBusy] = useState(false);
  useUnsaved(() => text !== undefined && text !== note.text);
  if (text !== undefined) {
    return (
      <Row>
        <Textarea
          aria-label="Note"
          rows={2}
          maxLength={LONGEST}
          value={text}
          readOnly={busy}
          onChange={(event) => setText(event.target.value)}
        />
        <div className="flex w-full justify-end gap-2">
          <Button size="sm" variant="ghost" onClick={() => setText(undefined)}>
            Cancel
          </Button>
          <Button
            size="sm"
            disabled={busy || text.trim() === "" || text === note.text}
            onClick={() => {
              setBusy(true);
              void onSave(text)
                .catch(failed)
                .finally(() => setBusy(false));
            }}
          >
            Save
          </Button>
        </div>
      </Row>
    );
  }
  return (
    <Row>
      <div className="min-w-0 flex-1">
        {other ? <p className="text-warning-foreground text-xs">Contradicts another note</p> : null}
        <p className="wrap-break-word">{note.text}</p>
        <p className="wrap-break-word text-muted-foreground text-xs">
          {note.source === "" ? (
            note.author
          ) : (
            <a className="underline" href={note.source} target="_blank" rel="noreferrer">
              {note.author}
            </a>
          )}{" "}
          · {day(note.at)}
          {note.before === "" ? null : ` · Before: ${note.before}`}
        </p>
      </div>
      {other?.canChange ? (
        <Button size="sm" variant="outline" onClick={() => onKeep(other.id)}>
          Keep this
        </Button>
      ) : null}
      {note.canChange ? (
        <div className="flex items-center">
          {note.before === "" ? null : (
            <Button size="sm" variant="ghost" onClick={onUndo}>
              Undo
            </Button>
          )}
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Edit: ${note.text}`}
            onClick={() => setText(note.text)}
          >
            <PencilIcon />
          </Button>
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Delete: ${note.text}`}
            onClick={onDelete}
          >
            <Trash2Icon />
          </Button>
        </div>
      ) : null}
    </Row>
  );
}
