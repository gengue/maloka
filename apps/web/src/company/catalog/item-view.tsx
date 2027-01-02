import { EllipsisIcon, HistoryIcon, Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";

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
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Spinner } from "../../components/ui/spinner";
import { Switch } from "../../components/ui/switch";
import { cn } from "../../lib/utils";
import { api, isWhole, type Item, type Revision, type Whole } from "../shared/api";
import { Avatar, faceOf } from "../shared/avatar";
import { Look, Verified } from "../shared/look";
import { me } from "../shared/me";
import { AttachedFiles } from "./attached-files";
import { BotConnections } from "./bot-connections";
import { ItemPeople, runs } from "./item-people";
import { failed, List, Row, Section, useApi } from "../shared/parts";
import { day, describe, when } from "../shared/format";

/** With its texts and files, which the list leaves out. */
function useWhole(item: Item, onChanged: () => void): Whole | undefined {
  const [came] = useApi<Whole>(
    isWhole(item) ? undefined : `catalog/${item.id}`,
    // Who has it changes without a new version.
    `${item.revision} ${item.everyone} ${item.private} ${item.canPublish}`,
  );
  // Both are of the same version, or the list is asked for again.
  const same = came?.revision === item.revision;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the list comes from the server too
  useEffect(() => {
    if (came && !same) onChanged();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- only when an answer comes, not when the list changes
  }, [came]);
  if (isWhole(item)) return item;
  return same ? came : undefined;
}

/** What a catalog item says, and its past versions for those who look after it. */
export function ItemView({
  item,
  onClose,
  onChanged,
  onEdit,
  onAsk,
  onChoose,
  open,
  uses,
}: {
  item: Item;
  onClose: () => void;
  onChanged: () => void;
  onEdit?: (whole: Whole) => void;
  /** Starts a chat with a bot. */
  onAsk?: (text: string) => void;
  /** Adds it to one's own, or takes it out. */
  onChoose?: () => void;
  /** People publish for everyone without a review. */
  open: boolean;
  /** The names of the skills it works with. */
  uses: string[];
}) {
  const whole = useWhole(item, onChanged);
  // An automation can be added more than once, and each copy is removed where it runs.
  const removes = item.mine && item.kind !== "routine";
  const [sharing, setSharing] = useState(false);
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
          <Heading item={item} />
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
          <BotConnections item={item} />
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
          <Section title="Instructions">
            {whole ? <Long text={whole.body} /> : <Spinner aria-label="Loading" />}
          </Section>
          {whole ? (
            <>
              {Object.entries(whole.files).map(([name, content]) => (
                <details key={name} className="rounded-xl border px-4 py-2 text-sm">
                  <summary className="cursor-pointer">{name}</summary>
                  <pre className="mt-2 overflow-auto whitespace-pre-wrap text-xs">{content}</pre>
                </details>
              ))}
              <AttachedFiles attached={whole.attached} />
            </>
          ) : null}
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
          {whole ? <Marks item={item} onChanged={onChanged} /> : null}
        </DialogPanel>
        <DialogFooter>
          {item.canPublish ? (
            <Menu>
              <MenuTrigger
                render={
                  <Button size="icon" variant="ghost" aria-label="More" className="sm:mr-auto" />
                }
              >
                <EllipsisIcon />
              </MenuTrigger>
              <MenuPopup align="start">
                <MenuItem
                  disabled={versions !== undefined}
                  onClick={() =>
                    void api<Revision[]>(`catalog/${item.id}/history`).then(setVersions, failed)
                  }
                >
                  <HistoryIcon /> Version history
                </MenuItem>
                {item.revision === 0 || (item.private && item.role !== "own") ? null : (
                  <MenuItem
                    variant="destructive"
                    onClick={() =>
                      confirm(`Remove ${item.title} for everyone who has it?`) &&
                      void act(api(`catalog/${item.id}`, "DELETE"))
                    }
                  >
                    <Trash2Icon /> {item.private ? "Delete" : "Remove for everyone"}
                  </MenuItem>
                )}
              </MenuPopup>
            </Menu>
          ) : null}
          {item.role === "own" && item.revision > 0 ? (
            <Button variant="outline" onClick={() => setSharing(true)}>
              Share
            </Button>
          ) : null}
          {!onEdit || (item.private && !item.canPublish) ? null : (
            <Button variant="outline" disabled={!whole} onClick={() => whole && onEdit(whole)}>
              Edit
            </Button>
          )}
          {onChoose ? (
            <Button variant={removes ? "ghost" : "default"} onClick={onChoose}>
              {removes ? "Remove" : "Add"}
            </Button>
          ) : null}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** What it is, and who wrote it. */
const Heading = ({ item }: { item: Item }) => (
  <div className="flex gap-4">
    {item.kind === "bot" ? (
      <Avatar icon={faceOf(item)} name={item.slug} className="size-14" />
    ) : (
      <Look icon={item.icon} name={item.slug} className="size-14" />
    )}
    <div className="flex min-w-0 flex-1 flex-col gap-1.5 pr-6">
      <DialogTitle>
        <span className="flex items-center gap-1.5">
          {item.title || item.slug}
          {item.verified ? <Verified className="size-5" /> : null}
        </span>
      </DialogTitle>
      <DialogDescription className="text-base text-foreground">
        {item.description}
      </DialogDescription>
      {item.author ? (
        <p className="text-muted-foreground text-xs">
          {item.author} · {day(item.changedAt)}
        </p>
      ) : null}
    </div>
  </div>
);

/** The beginning of a text, and the rest when asked. */
function Long({ text }: { text: string }) {
  const [all, setAll] = useState(false);
  const long = text.length > 500 || text.split("\n").length > 6;
  return (
    <div className="flex flex-col items-start gap-2 rounded-xl bg-muted px-4 py-3 text-sm">
      <p className={cn("whitespace-pre-wrap", long && !all && "line-clamp-6")}>{text}</p>
      {long ? (
        <button
          type="button"
          className="cursor-pointer font-medium text-muted-foreground hover:text-foreground"
          onClick={() => setAll(!all)}
        >
          {all ? "Show less" : "Show all"}
        </button>
      ) : null}
    </div>
  );
}

/** For whoever looks after what the company, or a team, shares. */
function Marks({ item, onChanged }: { item: Item; onChanged: () => void }) {
  const company = item.groupId === null;
  const looksAfter = item.groupId === null ? me.content : runs(item.groupId);
  if (!looksAfter || item.private || item.revision === 0) return null;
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
