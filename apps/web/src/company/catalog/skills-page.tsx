import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  AlarmClockIcon,
  BadgeCheckIcon,
  BotIcon,
  CheckIcon,
  LockIcon,
  PlusIcon,
  SparklesIcon,
  StoreIcon,
  UsersIcon,
} from "lucide-react";
import { type CSSProperties, type FormEvent, type ReactNode, useState } from "react";

import { Badge } from "../../components/ui/badge";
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
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { Toggle } from "../../components/ui/toggle";
import { Connections } from "../account/connections";
import {
  api,
  isUnverified,
  type Catalog,
  type Content,
  type Found,
  type Item,
} from "../shared/api";
import { Avatar, colorOf } from "../shared/avatar";
import { describe } from "../shared/format";
import { Look, Verified } from "../shared/look";
import { DescribeBot } from "./describe-bot";
import { BLANK, ItemEditor, slugOf } from "./item-editor";
import { ItemView } from "./item-view";
import { needsOf, trusted } from "./needs";
import {
  Choice,
  done,
  Empty,
  failed,
  List,
  Note,
  Page,
  PickFiles,
  Row,
  Search,
  Section,
  Tabs,
  useApi,
  useSome,
} from "../shared/parts";
import { Reviews } from "../admin/reviews";
import { useNewChat } from "../chat/simple-sidebar";

const PARTS = ["All", "Bots", "Skills", "Automations", "Connections", "Added"] as const;
type Part = (typeof PARTS)[number];

const KINDS = [
  { kind: "bot", part: "Bots", about: "Each one knows one job." },
  {
    kind: "skill",
    part: "Skills",
    about: "What your assistant can learn to do.",
  },
  { kind: "routine", part: "Automations", about: "Tasks your assistant does on its own." },
] as const;

/** Everything the company shares, to add to one's own with a click. */
export function SkillsPage() {
  const [catalog, reload] = useApi<Catalog>("catalog");
  return catalog ? (
    <Marketplace catalog={catalog} reload={reload} />
  ) : (
    <Page title="Marketplace" icon={StoreIcon} />
  );
}

/** Whether it works for this person already. */
const has = (item: Item) => item.mine || item.everyone || item.given;

function Marketplace({ catalog, reload }: { catalog: Catalog; reload: () => Promise<void> }) {
  const part = useLocation({
    select: ({ hash }) => PARTS.find((one) => one.toLowerCase() === hash) ?? "All",
  });
  const navigate = useNavigate();
  const go = (next: Part) =>
    void navigate({ to: "/skills", hash: next === "All" ? "" : next.toLowerCase() });
  const [search, setSearch] = useState("");
  const [whose, setWhose] = useState("");
  const [checked, setChecked] = useState(false);
  const [draft, setDraft] = useState<Content & { id?: number }>();
  const [shown, setShown] = useState<number>();
  const [sharing, setSharing] = useState(false);
  const [describing, setDescribing] = useState(false);
  const [importing, setImporting] = useState(false);
  const chat = useNewChat();

  const kinds = KINDS.filter((one) => part === "All" || part === "Added" || part === one.part);
  const proposals = catalog.proposals.filter((one) => kinds.some(({ kind }) => kind === one.kind));
  const proposed = new Set(catalog.proposals.map((proposal) => proposal.itemId));
  const words = search.trim().toLowerCase();
  // While everything for the whole company is verified, saying so says nothing.
  const mixed = catalog.items.some(isUnverified);
  const only = mixed && checked;
  const found = catalog.items
    .filter(
      (item) =>
        (item.revision > 0 || (item.canPublish && !proposed.has(item.id))) &&
        (part !== "Added" || has(item)) &&
        WHOSE[whose]!(item) &&
        (!only || item.verified) &&
        `${item.title} ${item.slug} ${item.description}`.toLowerCase().includes(words),
    )
    .sort(
      (a, b) =>
        (mixed ? Number(b.verified) - Number(a.verified) : 0) ||
        b.people - a.people ||
        a.title.localeCompare(b.title),
    );
  const act = (work: Promise<unknown>) => work.then(() => reload().then(() => true), failed);
  const choose = (item: Item) =>
    trusted(item) && act(api(`catalog/${item.id}/mine`, item.mine ? "DELETE" : "PUT"));
  const start = async (item: Item, text = "") => {
    if (!has(item) && !(await choose(item))) return;
    await chat(`$bot-${item.slug} ${text}`);
  };
  const open = catalog.items.find((item) => item.id === shown);
  const make = (kind: (typeof KINDS)[number]["kind"]) =>
    kind === "bot"
      ? setDescribing(true)
      : kind === "skill"
        ? setDraft({ ...BLANK, kind })
        : void navigate({ to: "/automations" });
  // One of one's own is made there, where one also says when it runs.
  const copy = (item: Item) => void navigate({ to: "/automations", hash: `add-${item.id}` });

  return (
    <Page
      title="Marketplace"
      icon={StoreIcon}
      actions={
        <Menu>
          <MenuTrigger render={<Button size="sm" />}>
            <PlusIcon />
            Create
          </MenuTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={() => make("bot")}>New bot</MenuItem>
            <MenuItem onClick={() => make("skill")}>New skill</MenuItem>
            <MenuItem onClick={() => setImporting(true)}>Import a skill</MenuItem>
          </MenuPopup>
        </Menu>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex gap-3">
          <Search label="Search the marketplace" value={search} onChange={setSearch} />
          {part === "Connections" ? null : (
            <div className="w-36 shrink-0 sm:w-44">
              <Choice label="Shared with" value={whose} options={FROM} onChange={setWhose} />
            </div>
          )}
          {mixed && part !== "Connections" ? (
            <Toggle
              variant="outline"
              aria-label="Only verified"
              pressed={checked}
              onPressedChange={setChecked}
            >
              <BadgeCheckIcon className="text-info" />
              <span className="max-sm:hidden">Verified</span>
            </Toggle>
          ) : null}
        </div>
        <div className="overflow-x-auto">
          <Tabs value={part} options={PARTS} onChange={go} />
        </div>
      </div>
      {proposals.length > 0 ? (
        <Section title="In review">
          <Reviews proposals={proposals} onChanged={() => void reload()} onEdit={setDraft} />
        </Section>
      ) : null}
      {kinds.map(({ kind, part: name, about }) => (
        <Shelf
          key={kind}
          title={name}
          about={about}
          items={found.filter((item) => item.kind === kind)}
          of={`${part} ${words} ${whose} ${only}`}
          searching={words !== "" || whose !== "" || only}
          onAll={part === "All" ? () => go(name) : undefined}
          onMake={() => make(kind)}
          mine={part === "Added"}
        >
          {(item) => (
            <Card
              key={item.id}
              item={item}
              verified={mixed && item.verified}
              group={catalog.groups.find((one) => one.id === item.groupId)?.name}
              onOpen={() => setShown(item.id)}
              onShare={() => {
                setSharing(true);
                setShown(item.id);
              }}
              onUse={() =>
                kind === "routine"
                  ? copy(item)
                  : void (kind === "bot" ? start(item).catch(failed) : choose(item))
              }
            />
          )}
        </Shelf>
      ))}
      {part === "Connections" || ((part === "All" || part === "Added") && whose === "" && !only) ? (
        <Connections
          words={words}
          only={part === "Added" ? "ready" : "all"}
          adds={part === "Connections"}
        />
      ) : null}
      {open ? (
        <ItemView
          item={open}
          open={catalog.open}
          share={sharing}
          uses={needsOf(open, catalog)}
          {...(open.kind === "bot"
            ? { onAsk: (text: string) => void start(open, text).catch(failed) }
            : {})}
          {...(open.revision === 0 || open.everyone || open.given
            ? {}
            : { onChoose: () => (open.kind === "routine" ? copy(open) : void choose(open)) })}
          onClose={() => {
            setShown(undefined);
            setSharing(false);
          }}
          onChanged={() => void reload()}
          onEdit={() => {
            setShown(undefined);
            setDraft(open);
          }}
        />
      ) : null}
      {draft ? (
        <ItemEditor
          draft={draft}
          catalog={catalog}
          onClose={(saved) => {
            setDraft(undefined);
            if (saved) void reload();
          }}
        />
      ) : null}
      {describing ? (
        <DescribeBot
          onClose={() => setDescribing(false)}
          onDraft={(written) => {
            setDescribing(false);
            const { starters = [], ...content } = written ?? {};
            setDraft({ ...BLANK, kind: "bot", ...content, settings: { starters } });
          }}
        />
      ) : null}
      {importing ? (
        <Import
          onClose={() => setImporting(false)}
          onPick={(found) => {
            setImporting(false);
            const slug = slugOf(found.slug);
            const old = catalog.items.find((item) => item.kind === "skill" && item.slug === slug);
            const { skipped, ...content } = found;
            if (skipped > 0)
              done(`${skipped} files were left out because they are not text or are too large.`);
            setDraft({ ...BLANK, ...old, ...content, slug, title: old?.title || found.title });
          }}
        />
      ) : null}
    </Page>
  );
}

/** One kind of thing. Next to others, only the most used of it. */
function Shelf({
  title,
  about,
  items,
  of,
  searching,
  mine,
  onAll,
  onMake,
  children,
}: {
  title: (typeof KINDS)[number]["part"];
  about: string;
  items: Item[];
  /** What is shown, to start from the top when it changes. */
  of: string;
  searching: boolean;
  mine: boolean;
  onAll: (() => void) | undefined;
  onMake: () => void;
  children: (item: Item) => ReactNode;
}) {
  const [some, more] = useSome(items, of, onAll ? 6 : 24);
  const empty = EMPTY[title];
  // Next to the others, only what there is.
  if (title === "Automations" && onAll && items.length === 0) return null;
  return (
    <Section title={title} about={about}>
      {items.length > 0 ? (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{some.map(children)}</ul>
      ) : searching || mine ? (
        <Note>{searching ? "Nothing found." : "Nothing added yet."}</Note>
      ) : (
        <Empty
          icon={empty.icon}
          title={empty.title}
          actions={
            <Button size="sm" variant="outline" onClick={onMake}>
              {empty.action}
            </Button>
          }
        >
          {empty.about}
        </Empty>
      )}
      {!onAll ? (
        more
      ) : items.length > 6 ? (
        <Button className="self-start" size="sm" variant="outline" onClick={onAll}>
          See all {items.length} {title.toLowerCase()}
        </Button>
      ) : null}
    </Section>
  );
}

const EMPTY = {
  Bots: {
    icon: BotIcon,
    title: "Assistants with one job",
    about:
      "For example, one that knows your holiday policy. Write what it should know, and share it with whom you want.",
    action: "Create a bot",
  },
  Skills: {
    icon: SparklesIcon,
    title: "Teach the assistant a task",
    about:
      "For example, how your company writes an offer. Explain it once, and the assistant does it that way every time.",
    action: "Create a skill",
  },
  Automations: {
    icon: AlarmClockIcon,
    title: "Tasks that run on their own",
    about: "Share one of yours, and colleagues can run it too.",
    action: "Your automations",
  },
};

function Card({
  item,
  verified,
  group,
  onOpen,
  onShare,
  onUse,
}: {
  item: Item;
  /** Whether to say so. */
  verified: boolean;
  group: string | undefined;
  onOpen: () => void;
  onShare: () => void;
  /** Starts a chat with a bot, or adds the rest. */
  onUse: () => void;
}) {
  const company = item.groupId === null;
  const audience =
    company && item.everyone
      ? "Everyone"
      : group || item.teams.length > 0
        ? [group, ...item.teams].filter(Boolean).join(", ")
        : !item.private
          ? "Everyone"
          : item.role === "own"
            ? "Yours"
            : "Shared with you";
  return (
    <li
      className={`company-lift relative flex flex-col overflow-hidden rounded-3xl border bg-card ${item.revision === 0 ? "opacity-60" : ""}`}
    >
      {item.revision > 0 && has(item) ? (
        <Badge variant="secondary" className="absolute top-3 right-3">
          {item.everyone ? <LockIcon /> : <CheckIcon />}
          {!item.everyone ? "Added" : company ? "For everyone" : "For the team"}
        </Badge>
      ) : null}
      {item.kind === "bot" ? (
        <div
          className="company-tint flex justify-center pt-6 pb-4"
          style={{ "--tint": colorOf(item.settings.icon, item.slug) } as CSSProperties}
        >
          <Avatar icon={item.settings.icon} name={item.slug} className="size-22" />
        </div>
      ) : (
        <Look
          icon={item.icon}
          name={item.slug}
          {...(item.kind === "routine" ? { fallback: AlarmClockIcon } : {})}
          className="mt-5 ml-5 size-11"
        />
      )}
      <div className="flex-1 px-5 pt-3.5">
        <div className="flex items-center gap-1">
          <button
            type="button"
            className="min-w-0 cursor-pointer truncate text-left font-semibold after:absolute after:inset-0"
            onClick={onOpen}
          >
            {item.title || item.slug}
          </button>
          {verified ? <Verified className="relative z-1" /> : null}
        </div>
        <p className="mt-0.5 line-clamp-2 min-h-10 text-muted-foreground text-sm">
          {item.description}
        </p>
        {item.schedule ? (
          <p className="mt-2 truncate text-muted-foreground text-xs">{describe(item.schedule)}</p>
        ) : null}
      </div>
      <div className="relative z-1 flex min-h-8 items-center justify-between gap-2 p-5 pt-3">
        {item.role === "own" && item.revision > 0 ? (
          <Button
            size="xs"
            variant="ghost"
            className="-ml-2 min-w-0 font-normal text-muted-foreground"
            aria-label={`Share: ${item.title}. ${audience}`}
            onClick={onShare}
          >
            <UsersIcon />
            <span className="truncate">{audience}</span>
          </Button>
        ) : (
          <span className="min-w-0 truncate text-muted-foreground text-xs">{audience}</span>
        )}
        {!item.everyone && item.people > 1 ? (
          <span className="ml-auto whitespace-nowrap text-muted-foreground text-xs">
            {item.people} use it
          </span>
        ) : null}
        {item.revision === 0 || (item.kind === "skill" && has(item)) ? null : (
          <Button size="sm" variant="outline" className="rounded-full px-4" onClick={onUse}>
            {item.kind === "bot" ? "Chat" : "Add"}
          </Button>
        )}
      </div>
    </li>
  );
}

const FROM = [
  ["", "All"],
  ["company", "Everyone"],
  ["teams", "My teams"],
  ["own", "Specific people"],
] as const;
const WHOSE: Record<string, (item: Item) => boolean> = {
  "": () => true,
  company: (item) => item.groupId === null && (item.everyone || !item.private),
  teams: (item) => item.groupId !== null || item.teams.length > 0,
  own: (item) => item.private && item.teams.length === 0,
};

/** Brings skills written elsewhere, from a repository or a zip. */
function Import({ onClose, onPick }: { onClose: () => void; onPick: (found: Found) => void }) {
  const [address, setAddress] = useState("");
  const [found, setFound] = useState<Found[]>();
  const [busy, setBusy] = useState(false);
  const look = (from: string, body?: Blob) => {
    setBusy(true);
    api<Found[]>(`catalog/found${from}`, "POST", body)
      .then(setFound, failed)
      .finally(() => setBusy(false));
  };
  return (
    <Dialog open onOpenChange={(next) => next || onClose()}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Import</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <form
            className="flex gap-2"
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              look(`?from=${encodeURIComponent(address)}`);
            }}
          >
            <Input
              autoFocus
              required
              type="url"
              className="flex-1"
              aria-label="GitHub or GitLab address"
              placeholder="GitHub or GitLab address"
              value={address}
              onChange={(event) => setAddress(event.target.value)}
            />
            <Button type="submit" disabled={busy}>
              Find
            </Button>
          </form>
          <PickFiles
            label="or a zip file"
            accept=".zip,.skill"
            onPick={([file]) => file && look("", file)}
          />
          {found?.length === 0 ? <Note>No skills found there.</Note> : null}
          {found && found.length > 0 ? (
            <List>
              {found.map((skill) => (
                <Row key={`${skill.slug}${skill.title}${skill.description}`}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{skill.title || skill.slug}</p>
                    <p className="line-clamp-2 text-muted-foreground text-xs">
                      {skill.description}
                    </p>
                  </div>
                  {skill.unreadable ? null : (
                    <Button size="sm" variant="outline" onClick={() => onPick(skill)}>
                      Open
                    </Button>
                  )}
                </Row>
              ))}
            </List>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
