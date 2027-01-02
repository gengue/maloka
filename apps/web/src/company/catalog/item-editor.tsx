import { type ReactNode, useState } from "react";
import { flushSync } from "react-dom";

import { Input } from "../../components/ui/input";
import { Switch } from "../../components/ui/switch";
import { Textarea } from "../../components/ui/textarea";
import {
  api,
  type Catalog,
  type Connector,
  type Content,
  type Kind,
  type Whole,
} from "../shared/api";
import { PickAvatar } from "../shared/avatar";
import { describe } from "../shared/format";
import { PickLook } from "../shared/look";
import { me } from "../shared/me";
import { differs, done, FormDialog, Labeled, Question, Tabs, useApi } from "../shared/parts";
import { Logo } from "./bot-connections";
import { Choices, Needs } from "./needs";
import { SkillFiles } from "./skill-files";

export const BLANK: Content = {
  groupId: null,
  kind: "skill",
  slug: "",
  title: "",
  description: "",
  body: "",
  files: {},
  attached: {},
  needs: [],
  schedule: null,
  settings: {},
};

export const slugOf = (name: string) =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 60)
    .replace(/^-|-$/g, "");

/** What changes in the instructions. Without an old text, it is added at the end. */
export type Edit = { old: string; new: string };

const PARTS = ["About", "Instructions", "Skills", "Connections"] as const;

/** What the editor says for each kind. */
const WORDS: Record<Kind, { title: string; body: string; example: string }> = {
  skill: {
    title: "New skill",
    body: "Instructions",
    example: "Checks an invoice for mistakes. Use it before one is paid.",
  },
  bot: {
    title: "New bot",
    body: "Instructions",
    example: "Answers questions about our products. Ask it before you write to support.",
  },
  routine: {
    title: "Share automation",
    body: "What should the assistant do?",
    example: "Sends you the open invoices every Monday.",
  },
  context: { title: "Company", body: "Instructions", example: "" },
};

/** Writes a new version of a catalog item. Who may not publish it proposes it. */
// oxlint-disable-next-line eslint/complexity -- each branch is a real difference between kinds or between who may use them, and parts would only move them
export function ItemEditor({
  draft,
  catalog,
  edits,
  onClose,
}: {
  /** One that is there already has an id. */
  draft: Content &
    Partial<Pick<Whole, "id" | "everyone" | "canPublish" | "private" | "icon" | "revision">> & {
      /** The automation of one's own that it is made from. */
      task?: string;
    };
  catalog: Catalog;
  /** What is already changed in the draft, to show it. */
  edits?: Edit[] | undefined;
  onClose: (saved: boolean) => void;
}) {
  const [first] = useState(draft);
  const [value, setValue] = useState(first);
  const isNew = draft.id === undefined;
  const { kind } = value;
  const isBot = kind === "bot";
  const wasEveryone = draft.everyone ?? false;
  const [everyone, setEveryone] = useState(wasEveryone);
  const [uploading, setUploading] = useState(false);
  // For a name with nothing to make an address of, as in Chinese.
  const [unnamed] = useState(() => `${draft.kind}-${Math.random().toString(36).slice(2, 10)}`);
  // What one shares from a team space with only some people would not be seen in it.
  const mayBePrivate = isNew && !(kind === "routine" && me.space !== null);
  const [mine, setMine] = useState(mayBePrivate);
  const set = (change: Partial<Content>) => setValue({ ...value, ...change });
  const [part, setPart] = useState<(typeof PARTS)[number]>(edits ? "Instructions" : "About");
  // A bot has much to fill in, so it is in parts. The rest is on one page.
  const shows = (one: typeof part) => !isBot || part === one;
  // The skills it can use: those of everyone and of its team.
  const offered = catalog.items.filter(
    (item) =>
      kind !== "skill" &&
      item.kind === "skill" &&
      item.revision > 0 &&
      (item.groupId === null || item.groupId === value.groupId),
  );
  const [connectors] = useApi<Connector[]>(isBot ? "connectors" : undefined, "", true);
  // One's own are only for a bot of one's own. Of a shared one, everyone who gets it has to have them.
  const usable = connectors?.filter(
    (one) =>
      mine ||
      draft.private ||
      (!one.mine && (one.groupId === null || one.groupId === value.groupId)),
  );
  const slug = value.slug || slugOf(value.title) || unnamed;
  const leads =
    me.content || catalog.groups.some((group) => group.id === value.groupId && group.editor);
  // Without reviews, something new for the whole company needs nobody's yes.
  const openly =
    catalog.open &&
    value.groupId === null &&
    !catalog.items.some((item) => item.kind === kind && item.slug === slug && item.revision > 0);
  const publish = mine || draft.canPublish || leads || openly;
  // With whom an automation is shared comes next, so that one is not told yet.
  const [submit, told] = mine
    ? kind === "routine"
      ? ["Choose people"]
      : ["Create", "Created"]
    : draft.private
      ? ["Save", "Saved"]
      : publish
        ? ["Publish", "Published"]
        : ["Submit for review", "Sent for review"];
  const save = async () => {
    const { groupId, title, description, body, files, attached, needs, schedule, settings } = value;
    await api("catalog", "POST", {
      groupId,
      kind,
      slug,
      title,
      description,
      body,
      files,
      attached,
      // What was chosen for another audience is no longer on the page.
      needs: isNew ? needs.filter((need) => offered.some((item) => item.slug === need)) : needs,
      schedule,
      settings, // the server leaves out the connections that not everyone who gets it has
      private: mine,
      // Someone else can have changed it meanwhile.
      everyone: isNew || everyone !== wasEveryone ? everyone : undefined,
      publish,
      base: draft.revision,
      task: draft.task,
    });
    if (told) done(told);
    onClose(true);
  };
  const name = (
    <Labeled label="Name" className="min-w-0 flex-1">
      <Input
        autoFocus={isNew}
        required
        maxLength={100}
        value={value.title}
        onChange={(event) => set({ title: event.target.value })}
      />
    </Labeled>
  );
  const audience = (
    <>
      {isNew && (mayBePrivate || catalog.groups.length > 0) ? (
        <Question
          label="Who can see it?"
          value={mine ? "me" : String(value.groupId ?? "")}
          options={[
            ...(mayBePrivate
              ? [["me", kind === "routine" ? "Specific people" : "Only me"] as const]
              : []),
            ["", "Everyone"],
            ...catalog.groups.map((group) => [String(group.id), group.name] as const),
          ]}
          onChange={(id) => {
            setMine(id === "me");
            set({ groupId: id === "" || id === "me" ? null : Number(id) });
          }}
        />
      ) : null}
      {leads && !mine && !draft.private && kind !== "routine" ? (
        <label className="flex items-center gap-3 text-sm">
          <Switch checked={everyone} onCheckedChange={setEveryone} />
          Add it for everyone automatically
        </label>
      ) : null}
    </>
  );
  return (
    <FormDialog
      className="max-w-2xl"
      title={isNew ? WORDS[kind].title : value.title || value.slug}
      submit={submit}
      disabled={uploading}
      dirty={differs(value, first) || mine !== mayBePrivate || everyone !== wasEveryone}
      onSubmit={save}
      onClose={() => onClose(false)}
    >
      <div
        className="space-y-4"
        // The browser cannot point to a field that is out of sight: its part opens first.
        onInvalidCapture={(event) => {
          const missing = event.currentTarget.querySelector("input:invalid, textarea:invalid");
          const holder = missing?.closest<HTMLElement>("[data-part][hidden]");
          const hidden = PARTS.find((one) => one === holder?.dataset.part);
          if (event.target === missing && hidden) flushSync(() => setPart(hidden));
        }}
      >
        {isBot ? (
          <Tabs
            value={part}
            options={PARTS.filter(
              (one) =>
                (one !== "Skills" || offered.length > 0) &&
                (one !== "Connections" || (usable ?? []).length > 0),
            )}
            onChange={setPart}
          />
        ) : null}
        <Part name="About" shown={shows("About")}>
          {isBot ? (
            <PickAvatar
              icon={value.settings.icon}
              slug={value.slug || value.title}
              name={value.title || value.slug}
              about={value.description}
              onChange={(icon) => set({ settings: { ...value.settings, icon } })}
            >
              {name}
            </PickAvatar>
          ) : (
            <PickLook
              icon={value.settings.icon}
              automatic={draft.settings.icon ? undefined : draft.icon}
              name={value.slug || value.title}
              onChange={(icon) => set({ settings: icon ? { icon } : {} })}
            >
              {name}
            </PickLook>
          )}
          <Labeled label="Description">
            <Textarea
              required
              rows={2}
              maxLength={1000}
              placeholder={WORDS[kind].example}
              value={value.description}
              // One line: that is how the assistant reads it.
              onChange={(event) =>
                set({ description: event.target.value.replace(/\s*\n\s*/g, " ") })
              }
            />
          </Labeled>
          {isBot ? (
            <>
              <Labeled label="Suggested questions, one per line">
                <Textarea
                  rows={3}
                  value={(value.settings.starters ?? []).join("\n")}
                  onChange={(event) =>
                    set({
                      settings: {
                        ...value.settings,
                        starters: event.target.value.split("\n").slice(0, 6),
                      },
                    })
                  }
                />
              </Labeled>
              {audience}
            </>
          ) : null}
        </Part>
        <Part name="Instructions" shown={shows("Instructions")}>
          {edits ? (
            <ul aria-label="Changes" className="flex flex-col gap-2 rounded-xl border p-4 text-sm">
              {edits.map((edit) => (
                <li key={edit.old + edit.new} className="whitespace-pre-wrap">
                  {edit.old ? <del className="block text-muted-foreground">{edit.old}</del> : null}
                  <ins className="block no-underline">{edit.new}</ins>
                </li>
              ))}
            </ul>
          ) : null}
          <Labeled label={WORDS[kind].body}>
            <Textarea
              required
              rows={10}
              value={value.body}
              onChange={(event) => set({ body: event.target.value })}
            />
          </Labeled>
          {kind === "routine" ? null : (
            <SkillFiles
              files={value.files}
              attached={value.attached}
              busy={uploading}
              onBusy={setUploading}
              onChange={(change) => setValue((now) => ({ ...now, ...change(now) }))}
            />
          )}
        </Part>
        <Part name="Skills" shown={offered.length > 0 && shows("Skills")}>
          <Needs items={offered} value={value.needs} onChange={(needs) => set({ needs })} />
        </Part>
        <Part name="Connections" shown={shows("Connections") && isBot}>
          <Choices
            label="Connections"
            all={(usable ?? []).map((one) => ({
              id: one.id,
              name: one.title,
              about: `${one.family} ${one.about}`,
              look: <Logo one={one} />,
            }))}
            value={value.settings.connections ?? []}
            onChange={(connections) => set({ settings: { ...value.settings, connections } })}
          />
        </Part>
        {value.schedule ? (
          <p className="text-muted-foreground text-sm">{describe(value.schedule)}</p>
        ) : null}
        {isBot ? null : audience}
      </div>
    </FormDialog>
  );
}

/** What is in another part stays in the form, only out of sight. */
const Part = ({ name, shown, children }: { name: string; shown: boolean; children: ReactNode }) => (
  <div hidden={!shown} data-part={name} className="flex flex-col gap-4 [&[hidden]]:hidden">
    {children}
  </div>
);
