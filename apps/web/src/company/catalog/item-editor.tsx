import { type ReactNode, useState } from "react";
import { flushSync } from "react-dom";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Switch } from "../../components/ui/switch";
import { Textarea } from "../../components/ui/textarea";
import { api, type Catalog, type Content } from "../shared/api";
import { PickAvatar } from "../shared/avatar";
import { describe } from "../shared/format";
import { PickLook } from "../shared/look";
import { me } from "../shared/me";
import { differs, done, failed, Labeled, Question, Tabs, useLeave } from "../shared/parts";
import { Needs } from "./needs";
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

const PARTS = ["About", "Instructions", "Skills"] as const;

/** Writes a new version of a catalog item. Who may not publish it proposes it. */
export function ItemEditor({
  draft,
  catalog,
  edits,
  onClose,
}: {
  draft: Content & {
    id?: number;
    everyone?: boolean;
    canPublish?: boolean;
    private?: boolean;
    icon?: string;
    revision?: number;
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
  const [everyone, setEveryone] = useState(draft.everyone ?? false);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  // For a name with nothing to make an address of, as in Chinese.
  const [unnamed] = useState(() => `${draft.kind}-${Math.random().toString(36).slice(2, 10)}`);
  // What one shares from a team space with only some people would not be seen in it.
  const mayBePrivate =
    draft.id === undefined &&
    value.kind !== "context" &&
    !(value.kind === "routine" && me.space !== null);
  const [mine, setMine] = useState(mayBePrivate);
  const set = (change: Partial<Content>) => setValue({ ...value, ...change });
  const [part, setPart] = useState<(typeof PARTS)[number]>(edits ? "Instructions" : "About");
  // A bot has much to fill in, so it is in parts. The rest is on one page.
  const shows = (one: typeof part) => (value.kind === "bot" ? part === one : true);
  // The skills it can use: those of everyone and of its team.
  const offered = catalog.items.filter(
    (item) =>
      value.kind !== "skill" &&
      item.kind === "skill" &&
      item.revision > 0 &&
      (item.groupId === null || item.groupId === value.groupId),
  );
  const isNew = draft.id === undefined;
  const slug = value.slug || slugOf(value.title) || unnamed;
  const leads =
    me.content || catalog.groups.some((group) => group.id === value.groupId && group.editor);
  // Without reviews, something new for the whole company needs nobody's yes.
  const openly =
    catalog.open &&
    value.groupId === null &&
    !catalog.items.some(
      (item) => item.kind === value.kind && item.slug === slug && item.revision > 0,
    );
  const publish = mine || draft.canPublish || leads || openly;
  const leave = useLeave(
    differs(value, first) || mine !== mayBePrivate || everyone !== (first.everyone ?? false),
    busy,
  );
  const close = () => leave(() => onClose(false));
  const save = () => {
    setBusy(true);
    api("catalog", "POST", {
      groupId: value.groupId,
      kind: value.kind,
      slug,
      title: value.title,
      description: value.description,
      body: value.body,
      files: value.files,
      attached: value.attached,
      // What was chosen for another audience is no longer on the page.
      needs: isNew
        ? value.needs.filter((need) => offered.some((item) => item.slug === need))
        : value.needs,
      schedule: value.schedule,
      settings: value.settings,
      private: mine,
      // Someone else can have changed it meanwhile.
      ...(isNew || everyone !== (draft.everyone ?? false) ? { everyone } : {}),
      publish,
      ...(draft.revision !== undefined ? { base: draft.revision } : {}),
      ...(draft.task === undefined ? {} : { task: draft.task }),
    }).then(
      () => {
        // With whom comes next.
        if (!(mine && value.kind === "routine"))
          done(
            mine ? "Created" : draft.private ? "Saved" : publish ? "Published" : "Sent for review",
          );
        onClose(true);
      },
      (error) => {
        setBusy(false);
        failed(error);
      },
    );
  };
  const heading = {
    skill: "New skill",
    bot: "New bot",
    routine: "Share automation",
    context: "Company",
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
              ? [["me", value.kind === "routine" ? "Specific people" : "Only me"] as const]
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
      {leads && !mine && !draft.private && value.kind !== "routine" ? (
        <label className="flex items-center gap-3 text-sm">
          <Switch checked={everyone} onCheckedChange={setEveryone} />
          Add it for everyone automatically
        </label>
      ) : null}
    </>
  );
  return (
    <Dialog open onOpenChange={(open) => open || close()}>
      <DialogPopup className="max-w-2xl">
        <form
          className="contents"
          // The browser cannot point to a field that is out of sight: its part opens first.
          onInvalidCapture={(event) => {
            const missing = event.currentTarget.querySelector("input:invalid, textarea:invalid");
            const holder = missing?.closest<HTMLElement>("[data-part]");
            if (event.target === missing && holder?.hidden)
              flushSync(() => setPart(holder.dataset.part as typeof part));
          }}
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <DialogHeader>
            <DialogTitle>{isNew ? heading[value.kind] : value.title || value.slug}</DialogTitle>
          </DialogHeader>
          <DialogPanel inert={busy}>
            {value.kind === "bot" ? (
              <Tabs
                value={part}
                options={PARTS.filter((one) => one !== "Skills" || offered.length > 0)}
                onChange={setPart}
              />
            ) : null}
            <Part name="About" shown={shows("About")}>
              {value.kind === "bot" ? (
                <PickAvatar
                  icon={value.settings.icon}
                  name={value.slug || value.title}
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
                  placeholder={
                    value.kind === "bot"
                      ? "Answers questions about our products. Ask it before you write to support."
                      : value.kind === "skill"
                        ? "Checks an invoice for mistakes. Use it before one is paid."
                        : "Sends you the open invoices every Monday."
                  }
                  value={value.description}
                  // One line: that is how the assistant reads it.
                  onChange={(event) =>
                    set({ description: event.target.value.replace(/\s*\n\s*/g, " ") })
                  }
                />
              </Labeled>
              {value.kind === "bot" ? (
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
              ) : null}
              {value.kind === "bot" ? audience : null}
            </Part>
            <Part name="Instructions" shown={shows("Instructions")}>
              {edits ? (
                <ul
                  aria-label="Changes"
                  className="flex flex-col gap-2 rounded-xl border p-4 text-sm"
                >
                  {edits.map((edit) => (
                    <li key={edit.old + edit.new} className="whitespace-pre-wrap">
                      {edit.old ? (
                        <del className="block text-muted-foreground">{edit.old}</del>
                      ) : null}
                      <ins className="block no-underline">{edit.new}</ins>
                    </li>
                  ))}
                </ul>
              ) : null}
              <Labeled
                label={value.kind === "routine" ? "What should the assistant do?" : "Instructions"}
              >
                <Textarea
                  required
                  rows={10}
                  value={value.body}
                  onChange={(event) => set({ body: event.target.value })}
                />
              </Labeled>
              {value.kind === "skill" || value.kind === "bot" ? (
                <SkillFiles
                  files={value.files}
                  attached={value.attached}
                  busy={uploading}
                  onBusy={setUploading}
                  onChange={(change) => setValue((now) => ({ ...now, ...change(now) }))}
                />
              ) : null}
            </Part>
            <Part name="Skills" shown={offered.length > 0 && shows("Skills")}>
              <Needs items={offered} value={value.needs} onChange={(needs) => set({ needs })} />
            </Part>
            {value.schedule ? (
              <p className="text-muted-foreground text-sm">{describe(value.schedule)}</p>
            ) : null}
            {value.kind === "bot" ? null : audience}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy || uploading}>
              {mine
                ? value.kind === "routine"
                  ? "Choose people"
                  : "Create"
                : draft.private
                  ? "Save"
                  : publish
                    ? "Publish"
                    : "Submit for review"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/** What is in another part stays in the form, only out of sight. */
const Part = ({ name, shown, children }: { name: string; shown: boolean; children: ReactNode }) => (
  <div hidden={!shown} data-part={name} className="flex flex-col gap-4 [&[hidden]]:hidden">
    {children}
  </div>
);
