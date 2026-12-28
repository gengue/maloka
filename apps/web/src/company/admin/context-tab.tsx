import { useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Textarea } from "../../components/ui/textarea";
import { api, type Catalog, type Item, type Revision } from "../shared/api";
import { when } from "../shared/format";
import { done, failed, List, Section, useApi } from "../shared/parts";
import { Reviews } from "./reviews";

// What a good one says, for whoever does not know where to start.
const TOPICS = ["What we do", "How we write", "Words we use", "Rules", "Who to ask"];
/** Longer than this, it is better as a file that is only read when needed. */
const ENOUGH = 600;

const wordsIn = (text: string) => text.split(/\s+/).filter(Boolean).length;
export const textFor = (catalog: Catalog, groupId: number | null) =>
  catalog.items.find((item) => item.kind === "context" && item.groupId === groupId);

export function InstructionsTab() {
  const [catalog, reload] = useApi<Catalog>("catalog");
  if (!catalog) return null;
  const saved = () => void reload();
  const ours = textFor(catalog, null);
  return (
    <>
      <Section title="For everyone">
        <ContextEditor key={ours?.revision ?? 0} groupId={null} item={ours} onSaved={saved} />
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
                      <ContextEditor
                        key={item?.revision ?? 0}
                        groupId={group.id}
                        item={item}
                        onSaved={saved}
                      />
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
  onSaved,
}: {
  groupId: number | null;
  item: Item | undefined;
  onSaved: () => void;
}) {
  const body = item?.body ?? "";
  const [text, setText] = useState(body);
  const [versions, setVersions] = useState<Revision[]>();
  const save = () =>
    api("catalog", "POST", { groupId, kind: "context", body: text, publish: true }).then(() => {
      done("Saved. New chats start with it.");
      onSaved();
    }, failed);
  return (
    <div className="flex flex-col gap-2">
      <Words
        label="Instructions"
        rows={groupId === null ? 14 : 6}
        value={text}
        onChange={setText}
      />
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
        {text.trim() === body.trim() ? null : (
          <Button size="sm" onClick={() => void save()}>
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
            <Button size="sm" variant="outline" onClick={() => setText(version.body)}>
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
  label,
  rows,
  value,
  onChange,
}: {
  label: string;
  rows: number;
  value: string;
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
        aria-label={label}
        rows={rows}
        value={value}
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
  const [changing, setChanging] = useState<{ groupId: number | null; body: string }>();
  if (!catalog) return null;
  const texts = [
    { groupId: null as number | null, name: "For everyone" },
    ...catalog.groups.map((group) => ({ groupId: group.id as number | null, name: group.name })),
  ]
    .map((one) => ({ ...one, body: textFor(catalog, one.groupId)?.body ?? "" }))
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
                onClick={() => setChanging({ groupId: one.groupId, body: one.body })}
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
          onEdit={({ groupId, body }) => setChanging({ groupId, body })}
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
  onClose,
}: {
  groupId: number | null;
  body: string;
  onClose: (sent: boolean) => void;
}) {
  const [text, setText] = useState(body);
  return (
    <Dialog open onOpenChange={(open) => open || onClose(false)}>
      <DialogPopup className="max-w-2xl">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            api("catalog", "POST", { groupId, kind: "context", body: text, publish: false }).then(
              () => {
                done("Sent for review");
                onClose(true);
              },
              failed,
            );
          }}
        >
          <DialogHeader>
            <DialogTitle>Suggest a change</DialogTitle>
            <DialogDescription>
              Change the text. It is reviewed before anyone else gets it.
            </DialogDescription>
          </DialogHeader>
          <DialogPanel>
            <Textarea
              aria-label="Instructions"
              rows={14}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onClose(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={text.trim() === body.trim()}>
              Send
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
