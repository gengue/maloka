import { useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import { Textarea } from "../../components/ui/textarea";
import { api, type Catalog, isWhole, Refused, type Revision, type Whole } from "../shared/api";
import { when } from "../shared/format";
import { done, failed, FormDialog, List, Section, useApi, useUnsaved } from "../shared/parts";
import { Reviews } from "./reviews";

// What a good one says, for whoever does not know where to start.
const TOPICS = ["What we do", "How we write", "Words we use", "Rules", "Who to ask"];
/** Longer than this, it is better as a file that is only read when needed. */
const ENOUGH = 600;

const wordsIn = (text: string) => text.split(/\s+/).filter(Boolean).length;
export const textFor = (catalog: Catalog, groupId: number | null) =>
  catalog.items.filter(isWhole).find((item) => item.kind === "context" && item.groupId === groupId);

export function InstructionsTab() {
  const [catalog, reload] = useApi<Catalog>("catalog");
  if (!catalog) return null;
  const ours = textFor(catalog, null);
  return (
    <>
      <Section title="For everyone">
        <ContextEditor groupId={null} item={ours} reload={reload} />
      </Section>
      {catalog.groups.length > 0 ? (
        <Section
          title="For one team"
          about="Added to the company's, only for the people in that team."
        >
          <List>
            {catalog.groups.map((group) => {
              const item = textFor(catalog, group.id);
              return (
                <li key={group.id} className="px-4 text-sm">
                  <details>
                    <summary className="flex min-h-13 cursor-pointer items-center gap-3">
                      <span className="flex-1 font-medium">{group.name}</span>
                      <span className="text-muted-foreground text-xs">
                        {item?.body ? `${wordsIn(item.body)} words` : "Nothing yet"}
                      </span>
                    </summary>
                    <div className="pb-4">
                      <ContextEditor groupId={group.id} item={item} reload={reload} />
                    </div>
                  </details>
                </li>
              );
            })}
          </List>
        </Section>
      ) : null}
    </>
  );
}

export function ContextEditor({
  groupId,
  item,
  reload,
}: {
  groupId: number | null;
  item: Whole | undefined;
  reload: () => Promise<void>;
}) {
  const body = item?.body ?? "";
  const revision = item?.revision ?? 0;
  /** What was typed, and the version it changes. */
  const [draft, setDraft] = useState<{ text: string; base: number }>();
  const [versions, setVersions] = useState<Revision[]>();
  const [busy, setBusy] = useState(false);
  const text = draft?.text ?? body;
  const dirty = text.trim() !== body.trim();
  /** Someone else saved another one meanwhile. */
  const passed = dirty && draft !== undefined && draft.base !== revision;
  useUnsaved(() => dirty);
  const setText = (next: string) =>
    setDraft(
      next === body ? undefined : { text: next, base: dirty && draft ? draft.base : revision },
    );
  const save = async (base: number) => {
    setBusy(true);
    try {
      await api("catalog", "POST", { groupId, kind: "context", body: text, publish: true, base });
      done("Saved. New chats start with it.");
      await reload();
      setDraft(undefined);
      setVersions(undefined);
    } catch (error) {
      if (!(error instanceof Refused && error.status === 409)) failed(error);
      else await reload(); // which shows that it was changed
    }
    setBusy(false);
  };
  return (
    <div className="flex flex-col gap-2">
      <Words rows={groupId === null ? 14 : 6} value={text} readOnly={busy} onChange={setText} />
      {passed ? (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          <span className="min-w-0 flex-1">Someone changed this while you were editing.</span>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => setDraft(undefined)}>
            Use theirs
          </Button>
          <Button size="sm" disabled={busy} onClick={() => void save(revision)}>
            Keep mine
          </Button>
        </div>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        {item && item.revision > 0 && !versions ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              void api<Revision[]>(`catalog/${item.id}/history`).then(setVersions, failed)
            }
          >
            Version history
          </Button>
        ) : null}
        {!dirty || passed ? null : (
          <Button size="sm" disabled={busy} onClick={() => void save(draft?.base ?? revision)}>
            Save
          </Button>
        )}
      </div>
      {versions?.map((version) => (
        <details key={version.id} className="rounded-xl border px-4 py-2 text-sm">
          <summary className="cursor-pointer">
            {when(version.createdAt)} · {version.author}
            {version.id === item?.revision ? " · Current" : ""}
          </summary>
          <pre className="my-2 whitespace-pre-wrap text-xs">{version.body}</pre>
          {version.id === item?.revision ? null : (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setText(version.body)}
            >
              Use this text
            </Button>
          )}
        </details>
      ))}
    </div>
  );
}

/** The text, with topics to start from and how much it is. */
function Words({
  rows,
  value,
  readOnly,
  onChange,
}: {
  rows: number;
  value: string;
  readOnly: boolean;
  onChange: (text: string) => void;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const missing = TOPICS.filter((topic) => !value.includes(`## ${topic}`));
  const many = wordsIn(value);
  return (
    <>
      {missing.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5">
          {missing.map((topic) => (
            <Button
              key={topic}
              type="button"
              size="xs"
              variant="outline"
              className="rounded-full font-normal"
              disabled={readOnly}
              onClick={() => {
                onChange(`${value.trimEnd()}${value.trim() ? "\n\n" : ""}## ${topic}\n`);
                box.current?.focus();
              }}
            >
              + {topic}
            </Button>
          ))}
        </div>
      ) : null}
      <Textarea
        ref={box}
        aria-label="Instructions"
        rows={rows}
        value={value}
        readOnly={readOnly}
        placeholder="Start with a topic above, or just write."
        onChange={(event) => onChange(event.target.value)}
      />
      <p className="text-muted-foreground text-xs">
        {many > ENOUGH
          ? `${many} words. It is read before every chat, so shorter is better. Put the long parts in Company files.`
          : `${many} of about ${ENOUGH} words.`}
      </p>
    </>
  );
}

/** What the company tells everyone's assistant, for the people who work with it. */
export function CompanyWords() {
  const [catalog, reload] = useApi<Catalog>("catalog");
  const [changing, setChanging] = useState<{
    groupId: number | null;
    body: string;
    base: number;
  }>();
  if (!catalog) return null;
  const texts = [
    { groupId: null as number | null, name: "For everyone" },
    ...catalog.groups.map((group) => ({ groupId: group.id as number | null, name: group.name })),
  ]
    .map((one) => ({
      ...one,
      body: textFor(catalog, one.groupId)?.body ?? "",
      base: textFor(catalog, one.groupId)?.revision ?? 0,
    }))
    .filter((one) => one.body !== "");
  const mine = catalog.proposals.filter((one) => one.kind === "context" && !one.canPublish);
  if (texts.length === 0 && mine.length === 0) return null;
  return (
    <Section
      title="What your company tells the assistant"
      about="Something wrong or missing? Suggest a change."
    >
      <List>
        {texts.map((one) => (
          <li key={one.groupId ?? 0} className="px-4 text-sm">
            <details>
              <summary className="flex min-h-13 cursor-pointer items-center font-medium">
                {one.name}
              </summary>
              <p className="whitespace-pre-wrap pb-3">{one.body}</p>
              <Button
                className="mb-4"
                size="sm"
                variant="outline"
                onClick={() =>
                  setChanging({ groupId: one.groupId, body: one.body, base: one.base })
                }
              >
                Suggest a change
              </Button>
            </details>
          </li>
        ))}
      </List>
      {mine.length > 0 ? (
        <Reviews
          proposals={mine}
          onChanged={() => void reload()}
          onEdit={({ groupId, body, base }) => setChanging({ groupId, body, base })}
        />
      ) : null}
      {changing ? (
        <Suggest
          {...changing}
          onClose={(sent) => {
            setChanging(undefined);
            if (sent) void reload();
          }}
        />
      ) : null}
    </Section>
  );
}

function Suggest({
  groupId,
  body,
  base,
  onClose,
}: {
  groupId: number | null;
  body: string;
  /** The version it was written from. */
  base: number;
  onClose: (sent: boolean) => void;
}) {
  const [text, setText] = useState(body);
  return (
    <FormDialog
      className="max-w-2xl"
      title="Suggest a change"
      about="Change the text. It is reviewed before anyone else gets it."
      submit="Send"
      disabled={text.trim() === body.trim()}
      dirty={text !== body}
      onSubmit={() =>
        api("catalog", "POST", { groupId, kind: "context", body: text, base, publish: false }).then(
          () => {
            done("Sent for review");
            onClose(true);
          },
        )
      }
      onClose={() => onClose(false)}
    >
      <Textarea
        aria-label="Instructions"
        rows={14}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
    </FormDialog>
  );
}
