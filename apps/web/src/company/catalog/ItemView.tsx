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
import { api, type Item, type Revision } from "../shared/api";
import { Avatar } from "../shared/Avatar";
import { ItemPeople } from "./ItemPeople";
import { failed, Section } from "../shared/parts";
import { when } from "../shared/format";

/** What a catalog item says, and its past versions for those who look after it. */
export function ItemView({
  item,
  onClose,
  onChanged,
  onEdit,
  onAsk,
  onChoose,
  share = false,
  uses = [],
}: {
  item: Item;
  onClose: () => void;
  onChanged: () => void;
  onEdit: () => void;
  /** Starts a chat with a bot. */
  onAsk?: (text: string) => void;
  /** Adds it to one's own, or takes it out. */
  onChoose?: () => void;
  /** Opens on who has it. */
  share?: boolean;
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
              ) : null}
              {item.title || item.slug}
            </span>
          </DialogTitle>
          <DialogDescription>{item.description}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {onAsk && item.settings.starters?.some(Boolean) ? (
            <Section title="Try asking">
              <div className="flex flex-wrap gap-2">
                {item.settings.starters.filter(Boolean).map((text) => (
                  <Button
                    key={text}
                    size="sm"
                    variant="outline"
                    className="rounded-full font-normal"
                    onClick={() => onAsk(text)}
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
            <summary className="cursor-pointer">Instructions it follows</summary>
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
        </DialogPanel>
        <DialogFooter>
          {onChoose ? (
            <Button variant={item.mine ? "ghost" : "default"} onClick={onChoose}>
              {item.mine ? "Take out of mine" : "Add"}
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
                  Past versions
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
          {item.private && !item.canPublish ? null : (
            <Button variant="outline" onClick={onEdit}>
              Edit
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
