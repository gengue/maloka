import { useState } from "react";

import { Badge } from "../../components/ui/badge";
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
import { Switch } from "../../components/ui/switch";
import { api, type Item, type Revision } from "../shared/api";
import { Avatar } from "../shared/avatar";
import { Look, Verified } from "../shared/look";
import { me } from "../shared/me";
import { ItemPeople } from "./item-people";
import { failed, List, Row, Section } from "../shared/parts";
import { describe, when } from "../shared/format";

/** What a catalog item says, and its past versions for those who look after it. */
export function ItemView({
  item,
  onClose,
  onChanged,
  onEdit,
  onAsk,
  onChoose,
  share = false,
  open = false,
  uses = [],
}: {
  item: Item;
  onClose: () => void;
  onChanged: () => void;
  onEdit?: () => void;
  /** Starts a chat with a bot. */
  onAsk?: (text: string) => void;
  /** Adds it to one's own, or takes it out. */
  onChoose?: () => void;
  /** Opens on who has it. */
  share?: boolean;
  /** People publish for everyone without a review. */
  open?: boolean;
  /** The names of the skills it works with. */
  uses?: string[];
}) {
  const [sharing, setSharing] = useState(share);
  const [versions, setVersions] = useState<Revision[]>();
  const act = (work: Promise<unknown>) =>
    work.then(() => {
      onChanged();
      onClose();
    }, failed);
  if (sharing) {
    return (
      <ItemPeople
        item={item}
        open={open}
        onClose={(saved) => {
          setSharing(false);
          if (saved) onChanged();
        }}
      />
    );
  }
  return (
    <Dialog open onOpenChange={(open) => open || onClose()}>
      <DialogPopup className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            <span className="flex items-center gap-3">
              {item.kind === "bot" ? (
                <Avatar icon={item.settings.icon} name={item.slug} className="size-16 text-5xl" />
              ) : item.kind === "context" ? null : (
                <Look icon={item.icon} name={item.slug} className="size-11" />
              )}
              {item.title || item.slug}
              {item.verified ? <Verified className="-ml-1.5 size-5" /> : null}
            </span>
          </DialogTitle>
          <DialogDescription>{item.description}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {item.schedule ? <p className="text-sm">{describe(item.schedule)}</p> : null}
          {item.settings.starters?.some(Boolean) ? (
            <Section title="Try asking">
              <div className="flex flex-wrap gap-2">
                {item.settings.starters.filter(Boolean).map((text) => (
                  <Button
                    key={text}
                    size="sm"
                    variant="outline"
                    className="rounded-full font-normal"
                    disabled={!onAsk}
                    onClick={() => onAsk?.(text)}
                  >
                    {text}
                  </Button>
                ))}
              </div>
            </Section>
          ) : null}
          {uses.length > 0 ? (
            <Section title="Skills it uses">
              <div className="flex flex-wrap gap-1.5">
                {uses.map((name) => (
                  <Badge key={name} variant="secondary">
                    {name}
                  </Badge>
                ))}
              </div>
            </Section>
          ) : null}
          <details className="rounded-xl border px-4 py-2 text-sm">
            <summary className="cursor-pointer">Instructions</summary>
            <p className="mt-2 whitespace-pre-wrap">{item.body}</p>
          </details>
          {Object.entries(item.files).map(([name, content]) => (
            <details key={name} className="rounded-xl border px-4 py-2 text-sm">
              <summary className="cursor-pointer">{name}</summary>
              <pre className="mt-2 overflow-auto whitespace-pre-wrap text-xs">{content}</pre>
            </details>
          ))}
          {versions?.map((version) => (
            <details key={version.id} className="rounded-xl border px-4 py-2 text-sm">
              <summary className="cursor-pointer">
                {when(version.createdAt)} · {version.author}
                {version.id === item.revision ? " · Current" : ""}
              </summary>
              <pre className="my-2 whitespace-pre-wrap text-xs">{version.body}</pre>
              {version.id === item.revision ? null : (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void act(api(`revisions/${version.id}/publish`, "POST"))}
                >
                  Restore this version
                </Button>
              )}
            </details>
          ))}
          <Marks item={item} onChanged={onChanged} />
        </DialogPanel>
        <DialogFooter>
          {onChoose ? (
            <Button variant={item.mine ? "ghost" : "default"} onClick={onChoose}>
              {item.mine ? "Remove" : "Add"}
            </Button>
          ) : null}
          {item.canPublish ? (
            <>
              {versions ? null : (
                <Button
                  variant="ghost"
                  onClick={() =>
                    void api<Revision[]>(`catalog/${item.id}/history`).then(setVersions, failed)
                  }
                >
                  Version history
                </Button>
              )}
              {item.revision === 0 || (item.private && item.role !== "own") ? null : (
                <Button
                  variant="ghost-destructive"
                  onClick={() =>
                    confirm(`Remove ${item.title} for everyone who has it?`) &&
                    void act(api(`catalog/${item.id}`, "DELETE"))
                  }
                >
                  {item.private ? "Delete" : "Remove for everyone"}
                </Button>
              )}
            </>
          ) : null}
          {item.role === "own" &&
          item.revision > 0 &&
          (item.kind === "bot" || item.kind === "skill") ? (
            <Button variant="outline" onClick={() => setSharing(true)}>
              Share
            </Button>
          ) : null}
          {!onEdit || (item.private && !item.canPublish) ? null : (
            <Button variant="outline" onClick={onEdit}>
              Edit
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** For whoever looks after what the company, or a team, shares. */
function Marks({ item, onChanged }: { item: Item; onChanged: () => void }) {
  const company = item.groupId === null;
  const looksAfter = company
    ? me.content
    : me.groups.some((group) => group.id === item.groupId && group.editor);
  if (!looksAfter || item.private || item.revision === 0 || item.kind === "context") return null;
  const mark = (change: { verified?: boolean; everyone?: boolean }) =>
    void api(`catalog/${item.id}`, "PATCH", { ...change, revision: item.revision }).then(
      onChanged,
      failed,
    );
  const option = (label: string, on: boolean, change: (on: boolean) => void) => (
    <Row>
      <label className="flex flex-1 cursor-pointer items-center justify-between gap-3">
        {label}
        <Switch checked={on} onCheckedChange={change} />
      </label>
    </Row>
  );
  return (
    <List>
      {company ? option("Verified", item.verified, (verified) => mark({ verified })) : null}
      {item.kind === "routine"
        ? null
        : option(company ? "Everyone has it" : "The whole team has it", item.everyone, (everyone) =>
            mark({ everyone }),
          )}
    </List>
  );
}
