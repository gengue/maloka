import { useState } from "react";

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
import { PickAvatar } from "../shared/Avatar";
import { me } from "../shared/me";
import { Choice, done, failed, Labeled } from "../shared/parts";
import { Needs } from "./Needs";
import { SkillFiles } from "./SkillFiles";

export const BLANK: Content = {
  groupId: null,
  kind: "skill",
  slug: "",
  title: "",
  description: "",
  body: "",
  files: {},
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
    .replace(/^-|-$/g, "")
    .slice(0, 60);

/** Writes a new version of a catalog item. Who may not publish it proposes it. */
export function ItemEditor({
  draft,
  catalog,
  onClose,
}: {
  draft: Content & { id?: number; everyone?: boolean; canPublish?: boolean; private?: boolean };
  catalog: Catalog;
  onClose: (saved: boolean) => void;
}) {
  const [value, setValue] = useState(draft);
  const [everyone, setEveryone] = useState(draft.everyone ?? false);
  const [busy, setBusy] = useState(false);
  const mayBePrivate = draft.id === undefined && (value.kind === "skill" || value.kind === "bot");
  const [mine, setMine] = useState(mayBePrivate);
  const set = (part: Partial<Content>) => setValue({ ...value, ...part });
  const isNew = draft.id === undefined;
  const publish =
    mine ||
    draft.canPublish ||
    me.content ||
    catalog.groups.some((group) => group.id === value.groupId && group.editor);
  const save = () => {
    setBusy(true);
    api("catalog", "POST", {
      groupId: value.groupId,
      kind: value.kind,
      slug: value.slug || slugOf(value.title),
      title: value.title,
      description: value.description,
      body: value.body,
      files: value.files,
      needs: value.needs,
      schedule: value.schedule,
      settings: value.settings,
      private: mine,
      everyone,
      publish,
    }).then(
      () => {
        done(mine ? "Created" : publish ? "Published" : "Sent for review");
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
    routine: "New automation",
    context: "Company",
  };
  return (
    <Dialog open onOpenChange={(open) => open || onClose(false)}>
      <DialogPopup className="max-w-2xl">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <DialogHeader>
            <DialogTitle>{isNew ? heading[value.kind] : value.title || value.slug}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            {value.kind === "bot" ? (
              <PickAvatar
                icon={value.settings.icon}
                name={value.slug || value.title}
                onChange={(icon) => set({ settings: { ...value.settings, icon } })}
              />
            ) : null}
            <Labeled label="Name">
              <Input
                autoFocus={isNew}
                required
                maxLength={100}
                value={value.title}
                onChange={(event) => set({ title: event.target.value })}
              />
            </Labeled>
            <Labeled
              label={
                value.kind === "skill" ? "When should the assistant use it?" : "What does it do?"
              }
            >
              <Input
                required
                maxLength={1000}
                value={value.description}
                onChange={(event) => set({ description: event.target.value })}
              />
            </Labeled>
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
            {value.kind === "skill" || value.kind === "bot" ? (
              <SkillFiles files={value.files} onChange={(files) => set({ files })} />
            ) : null}
            {value.kind === "skill" ? null : (
              <Needs
                items={catalog.items.filter(
                  (item) =>
                    item.revision > 0 && (item.groupId === null || item.groupId === value.groupId),
                )}
                value={value.needs}
                onChange={(needs) => set({ needs })}
              />
            )}
            {isNew && (mayBePrivate || catalog.groups.length > 0) ? (
              <div className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium">Who can see it?</span>
                <Choice
                  label="Who can see it?"
                  value={mine ? "me" : String(value.groupId ?? "")}
                  options={[
                    ...(mayBePrivate ? [["me", "Only me, until I share it"] as const] : []),
                    ["", "Company"],
                    ...catalog.groups.map((group) => [String(group.id), group.name] as const),
                  ]}
                  onChange={(id) => {
                    setMine(id === "me");
                    set({ groupId: id === "" || id === "me" ? null : Number(id) });
                  }}
                />
              </div>
            ) : null}
            {publish && !mine && !draft.private && value.kind !== "routine" ? (
              // oxlint-disable-next-line jsx-a11y/label-has-associated-control -- the switch is a child
              <label className="flex items-center gap-3 text-sm">
                <Switch checked={everyone} onCheckedChange={setEveryone} />
                Give it to everyone, without them adding it
              </label>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onClose(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {mine ? "Create" : draft.private ? "Save" : publish ? "Publish" : "Submit for review"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
