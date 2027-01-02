import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  AlarmClockIcon,
  BotIcon,
  CheckIcon,
  InboxIcon,
  LockIcon,
  type LucideIcon,
  MessageCircleIcon,
  PinIcon,
  PlusIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
  UserIcon,
  UsersIcon,
} from "lucide-react";
import { type ComponentProps, type CSSProperties, type ReactNode, useState } from "react";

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
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../../components/ui/menu";
import { cn } from "../../lib/utils";
import { Connections } from "../account/connections";
import {
  api,
  isUnverified,
  type Catalog,
  type Connector,
  type Found,
  type Item,
  type Whole,
} from "../shared/api";
import { me } from "../shared/me";
import { Avatar, colorOf, faceOf, unusedFace } from "../shared/avatar";
import { describe } from "../shared/format";
import { Look } from "../shared/look";
import { connectionsOf, Logos } from "./bot-connections";
import { DescribeBot } from "./describe-bot";
import { BLANK, ItemEditor, slugOf } from "./item-editor";
import { ItemView } from "./item-view";
import { add, needsOf } from "./needs";
import {
  done,
  Empty,
  failed,
  Hint,
  List,
  Note,
  Page,
  PickFiles,
  Row,
  Search,
  Section,
  Tabs,
  useAction,
  useKept,
  useSome,
} from "../shared/parts";
import { Reviews } from "../admin/reviews";
import { pinBot, useMyBots } from "../chat/main-chat";
import { useNewChat } from "../chat/new-chat";

const PARTS = ["All", "Bots", "Skills", "Automations", "Connections", "Added"] as const;
type Part = (typeof PARTS)[number] | typeof REVIEW;
/** Has its own button, only while something waits. */
const REVIEW = "Review" as const;

/** With how many of each are shown next to the others. */
const KINDS = [
  { kind: "bot", part: "Bots", some: 6 },
  { kind: "skill", part: "Skills", some: 15 },
  { kind: "routine", part: "Automations", some: 6 },
] as const;

/** Up to so many skills, one finds them without topics. */
const FEW = 24;
const OTHER = "Other";
const topicOf = (item: Item) => item.topic || OTHER;
/** One alone divides nothing. */
const topicsOf = (items: Item[]) => {
  const all = [...new Set(items.map(topicOf))].toSorted(
    (a, b) => Number(a === OTHER) - Number(b === OTHER) || a.localeCompare(b),
  );
  return all.length > 1 ? all : [];
};

/** What is open over the page, without an address of its own. */
type Opened =
  | { kind: "edit"; draft: ComponentProps<typeof ItemEditor>["draft"] }
  | { kind: "describe" }
  | { kind: "import" };

/** Everything the company shares, to add to one's own with a click. */
export function SkillsPage() {
  const [catalog, reload] = useKept<Catalog>("catalog");
  return catalog ? <Marketplace catalog={catalog} reload={reload} /> : <Page title="Marketplace" />;
}

/** Whether it works for this person already. */
const has = (item: Item) => item.mine || item.everyone || item.given;

function Marketplace({ catalog, reload }: { catalog: Catalog; reload: () => Promise<void> }) {
  const [connectors] = useKept<Connector[]>("connectors");
  const hash = useLocation({ select: (location) => location.hash });
  // One of the things here has an address of its own. A chat links to what it used.
  const open = catalog.items.find(({ id }) => hash === `item-${id}`);
  /** The part it was opened from. */
  const [behind, setBehind] = useState<string>();
  const at = hash.startsWith("item-") ? behind : hash;
  const part: Part = [...PARTS, REVIEW].find((one) => one.toLowerCase() === at) ?? "All";
  const navigate = useNavigate();
  const go = (next: Part) =>
    void navigate({ to: "/skills", hash: next === "All" ? "" : next.toLowerCase() });
  const [search, setSearch] = useState("");
  const [whose, setWhose] = useState<Whose>("");
  const [checked, setChecked] = useState(false);
  const [picked, setPicked] = useState("");
  const [opened, setOpened] = useState<Opened>();
  const edit = (draft: Extract<Opened, { kind: "edit" }>["draft"]) =>
    setOpened({ kind: "edit", draft });
  const chat = useNewChat();

  const kinds = KINDS.filter((one) => part === "All" || part === "Added" || part === one.part);
  const proposals = catalog.proposals.filter((one) => KINDS.some(({ kind }) => kind === one.kind));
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
        WHOSE[whose](item) &&
        (!only || item.verified) &&
        `${item.title} ${item.slug} ${item.description}`.toLowerCase().includes(words),
    )
    .sort(
      (a, b) =>
        (mixed ? Number(b.verified) - Number(a.verified) : 0) ||
        b.people - a.people ||
        a.title.localeCompare(b.title),
    );
  const skills = found.filter((item) => item.kind === "skill");
  const hasTopics =
    part === "Skills" && catalog.items.filter((item) => item.kind === "skill").length > FEW;
  const topics = hasTopics ? topicsOf(skills) : [];
  const topic = topics.includes(picked) ? picked : "";
  const choose = async (item: Item) => {
    const work = item.mine
      ? api(`catalog/${item.id}/mine`, "DELETE").then(() => true)
      : add(item.id);
    if (await work.catch(failed)) return reload().then(() => true);
  };
  const start = async (item: Item, text = "") => {
    if (!has(item) && !(await choose(item))) return;
    await chat(`$bot-${item.slug} ${text}`);
  };
  const look = (item: Item) => {
    setBehind(hash);
    void navigate({ to: "/skills", hash: `item-${item.id}` });
  };
  const close = () => {
    if (location.hash !== `#${hash}`) return; // closed already, while something was saved
    if (behind === undefined) void navigate({ to: "/skills", hash: "", replace: true });
    else history.back();
  };
  const newBot = (content: Partial<Whole>, settings: Whole["settings"] = {}) => {
    const icon = unusedFace(catalog.items.filter((item) => item.kind === "bot"));
    edit({ ...BLANK, ...content, kind: "bot", settings: { ...settings, icon } });
  };
  const make = (kind: (typeof KINDS)[number]["kind"]) =>
    kind === "bot" && me.ai
      ? setOpened({ kind: "describe" })
      : kind !== "routine"
        ? kind === "bot"
          ? newBot({})
          : edit({ ...BLANK, kind })
        : void navigate({ to: "/automations" });
  // One of one's own is made there, where one also says when it runs.
  const copy = (item: Item) => void navigate({ to: "/automations", hash: `add-${item.id}` });

  const show = (opened: Opened) => {
    switch (opened.kind) {
      case "edit":
        return (
          <ItemEditor
            draft={opened.draft}
            catalog={catalog}
            onClose={(saved) => {
              setOpened(undefined);
              if (saved) void reload();
            }}
          />
        );
      case "describe":
        return (
          <DescribeBot
            onClose={() => setOpened(undefined)}
            onDraft={({ starters, connections = [], ...content }) =>
              newBot(content, { starters, connections })
            }
          />
        );
      case "import":
        return (
          <Import
            onClose={() => setOpened(undefined)}
            onPick={({ skipped, ...content }) => {
              const slug = slugOf(content.slug);
              const old = catalog.items.find((item) => item.kind === "skill" && item.slug === slug);
              if (skipped > 0) done(`${skipped} files were left out because they are too large.`);
              edit({ ...BLANK, ...old, ...content, slug, title: old?.title || content.title });
            }}
          />
        );
    }
  };

  return (
    <Page
      title="Marketplace"
      actions={
        <>
          {proposals.length > 0 ? (
            <Button
              size="sm"
              variant="outline"
              aria-pressed={part === REVIEW}
              onClick={() => go(part === REVIEW ? "All" : REVIEW)}
            >
              <InboxIcon />
              <span className="max-sm:sr-only">Review</span>
              <Badge size="sm">{proposals.length}</Badge>
            </Button>
          ) : null}
          <Menu>
            <MenuTrigger render={<Button size="sm" />}>
              <PlusIcon />
              Create
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuItem onClick={() => make("bot")}>New bot</MenuItem>
              <MenuItem onClick={() => make("skill")}>New skill</MenuItem>
              <MenuItem onClick={() => setOpened({ kind: "import" })}>Import a skill</MenuItem>
            </MenuPopup>
          </Menu>
        </>
      }
    >
      <div className="flex flex-wrap items-center gap-3">
        <Tabs value={part} options={PARTS} onChange={go} />
        <div className="flex min-w-60 flex-1 gap-2">
          <Search label="Search" value={search} onChange={setSearch} />
          {part === "Connections" || part === REVIEW ? null : (
            <Filter
              whose={whose}
              onWhose={setWhose}
              verified={mixed ? { on: checked, onChange: setChecked } : undefined}
            />
          )}
        </div>
      </div>
      {part === REVIEW ? (
        proposals.length > 0 ? (
          <Reviews proposals={proposals} onChanged={() => void reload()} onEdit={edit} />
        ) : (
          <Note>Nothing to review.</Note>
        )
      ) : null}
      {topics.length > 0 ? (
        <div role="group" aria-label="Topics" className="flex flex-wrap gap-1.5">
          {topics.map((one) => (
            <Button
              key={one}
              size="xs"
              variant={one === topic ? "default" : "outline"}
              className="rounded-full"
              aria-pressed={one === topic}
              onClick={() => setPicked(one === topic ? "" : one)}
            >
              {one}
            </Button>
          ))}
        </div>
      ) : null}
      {kinds.map(({ kind, part: name, some }) => (
        <Shelf
          key={kind}
          title={name}
          some={some}
          items={found.filter(
            (item) => item.kind === kind && (topic === "" || topicOf(item) === topic),
          )}
          of={`${part} ${words} ${whose} ${only} ${topic}`}
          searching={words !== "" || whose !== "" || only}
          onAll={part === "All" ? () => go(name) : undefined}
          onMake={() => make(kind)}
          mine={part === "Added"}
        >
          {(item) => (
            <Card
              key={item.id}
              item={item}
              works={connectionsOf(item, connectors)}
              group={catalog.groups.find((one) => one.id === item.groupId)?.name}
              onOpen={() => look(item)}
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
          key={open?.id} // one can be connected in there
          words={words}
          only={part === "Added" ? "ready" : "all"}
          adds={part === "Connections"}
        />
      ) : null}
      {open ? (
        <ItemView
          key={open.id}
          item={open}
          open={catalog.open}
          uses={needsOf(open, catalog)}
          onAsk={(text) => void start(open, text).catch(failed)}
          {...(open.revision === 0 || open.everyone || open.given
            ? {}
            : { onChoose: () => (open.kind === "routine" ? copy(open) : void choose(open)) })}
          onClose={close}
          onChanged={() => void reload()}
          onEdit={(whole) => {
            close();
            edit(whole);
          }}
        />
      ) : null}
      {opened ? show(opened) : null}
    </Page>
  );
}

/** One kind of thing. Next to others, only the most used of it. */
function Shelf({
  title,
  some: few,
  items,
  of,
  searching,
  mine,
  onAll,
  onMake,
  children,
}: {
  title: (typeof KINDS)[number]["part"];
  some: number;
  items: Item[];
  /** What is shown, to start from the top when it changes. */
  of: string;
  searching: boolean;
  mine: boolean;
  onAll: (() => void) | undefined;
  onMake: () => void;
  children: (item: Item) => ReactNode;
}) {
  const [some, more] = useSome(items, of, onAll ? few : 48);
  const empty = EMPTY[title];
  // Next to the others, only what there is.
  if (title === "Automations" && onAll && items.length === 0) return null;
  return (
    <Section
      title={title}
      count={items.length}
      actions={
        onAll && items.length > few ? (
          <Button size="xs" variant="ghost" aria-label={`See all: ${title}`} onClick={onAll}>
            See all
          </Button>
        ) : null
      }
    >
      {items.length > 0 ? (
        <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{some.map(children)}</ul>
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
      {onAll ? null : more}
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
  works,
  group,
  onOpen,
  onUse,
}: {
  item: Item;
  /** The connections of a bot. */
  works: Connector[];
  group: string | undefined;
  onOpen: () => void;
  /** Starts a chat with a bot, or adds the rest. */
  onUse: () => void;
}) {
  const bot = item.kind === "bot";
  const bots = useMyBots();
  const own = bot ? bots.find(({ id }) => id === item.id) : undefined;
  const title = item.title || item.slug;
  const face = bot ? faceOf(item) : "";
  const tint: CSSProperties & { "--tint": string } = {
    "--tint": bot ? colorOf(face) : "",
  };
  return (
    <li
      className={cn(
        "company-lift relative flex items-center overflow-hidden rounded-2xl border bg-card",
        bot ? "h-28" : "h-23 pl-4",
        item.revision === 0 && "opacity-60",
      )}
    >
      {bot ? (
        <div
          className="company-tint flex h-full w-26 shrink-0 items-center justify-center"
          style={tint}
        >
          <Avatar icon={face} name={item.slug} className="size-18" />
        </div>
      ) : (
        <Look
          icon={item.icon}
          name={item.slug}
          {...(item.kind === "routine" ? { fallback: AlarmClockIcon } : {})}
          className="size-11"
        />
      )}
      <div className="min-w-0 flex-1 px-3.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="min-w-0 cursor-pointer truncate text-left font-semibold text-sm after:absolute after:inset-0"
            onClick={onOpen}
          >
            {title}
          </button>
          <Audience item={item} group={group} />
          {item.kind === "routine" && has(item) ? (
            <Mark
              text="Added"
              icon={CheckIcon}
              className="relative z-1 size-3.5 text-muted-foreground"
            />
          ) : null}
          {isUnverified(item) ? (
            <Badge size="sm" variant="warning" className="shrink-0">
              Not verified
            </Badge>
          ) : null}
        </div>
        <p
          className={cn(
            "text-muted-foreground text-sm leading-snug",
            item.schedule ? "truncate" : "line-clamp-2",
          )}
        >
          {item.description}
        </p>
        <Logos of={works} />
        {item.schedule ? (
          <p className="truncate text-muted-foreground text-xs">{describe(item.schedule)}</p>
        ) : null}
      </div>
      <div className="relative z-1 mr-3.5 flex w-8 shrink-0 flex-col items-center gap-2">
        {own ? (
          <Round
            text={own.pinned ? "Unpin" : "Pin"}
            name={title}
            icon={PinIcon}
            on={own.pinned}
            onClick={() => pinBot(own)}
          />
        ) : null}
        {item.revision === 0 ? null : bot ? (
          <Round text="Chat" name={title} icon={MessageCircleIcon} onClick={onUse} />
        ) : !has(item) || item.kind === "routine" ? (
          <Round text="Add" name={title} icon={PlusIcon} onClick={onUse} />
        ) : item.everyone ? (
          <Mark text={item.groupId === null ? "For everyone" : "For the team"} icon={LockIcon} />
        ) : (
          <Mark text="Added" icon={CheckIcon} />
        )}
      </div>
    </li>
  );
}

/** Said only of what is not for the whole company. */
function Audience({ item, group }: { item: Item; group: string | undefined }) {
  const teams = [group, ...item.teams].filter(Boolean).join(", ");
  if (!teams && !item.private) return null;
  return (
    <Mark
      text={teams || (item.role === "own" ? "Yours" : "Shared with you")}
      icon={teams || item.role !== "own" ? UsersIcon : UserIcon}
      className="relative z-1 size-3.5 text-muted-foreground"
    />
  );
}

const Mark = ({
  text,
  icon: Icon,
  className = "size-4.5 text-primary",
}: {
  text: string;
  icon: LucideIcon;
  className?: string;
}) => (
  <Hint text={text}>
    <Icon role="img" aria-label={text} className={cn("shrink-0", className)} />
  </Hint>
);

const Round = ({
  text,
  name,
  icon: Icon,
  on = false,
  onClick,
}: {
  text: string;
  /** Of what it is done to. */
  name: string;
  icon: LucideIcon;
  on?: boolean;
  onClick: () => void;
}) => (
  <Hint text={text}>
    <Button
      size="icon-sm"
      variant="outline"
      className="rounded-full"
      aria-label={`${text}: ${name}`}
      onClick={onClick}
    >
      <Icon className={on ? "fill-current" : ""} />
    </Button>
  </Hint>
);

/** Whose, and whether someone has looked at it. */
function Filter({
  whose,
  onWhose,
  verified,
}: {
  whose: Whose;
  onWhose: (whose: Whose) => void;
  /** Whether only those. Asked only while some are not. */
  verified: { on: boolean; onChange: (on: boolean) => void } | undefined;
}) {
  const on = whose !== "" || verified?.on === true;
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="icon"
            variant={on ? "secondary" : "outline"}
            aria-label={on ? "Filter (on)" : "Filter"}
          />
        }
      >
        <SlidersHorizontalIcon />
      </MenuTrigger>
      <MenuPopup align="end" className="w-52">
        <MenuRadioGroup value={whose} onValueChange={onWhose}>
          {FROM.map(([value, label]) => (
            <MenuRadioItem key={value} value={value}>
              {label}
            </MenuRadioItem>
          ))}
        </MenuRadioGroup>
        {verified ? (
          <>
            <MenuSeparator />
            <MenuCheckboxItem
              variant="switch"
              checked={verified.on}
              onCheckedChange={verified.onChange}
            >
              Only verified
            </MenuCheckboxItem>
          </>
        ) : null}
      </MenuPopup>
    </Menu>
  );
}

const FROM = [
  ["", "All"],
  ["company", "For everyone"],
  ["teams", "For my teams"],
  ["own", "For specific people"],
] as const;
type Whose = (typeof FROM)[number][0];
const WHOSE: Record<Whose, (item: Item) => boolean> = {
  "": () => true,
  company: (item) => item.groupId === null && (item.everyone || !item.private),
  teams: (item) => item.groupId !== null || item.teams.length > 0,
  own: (item) => item.private && item.teams.length === 0,
};

/** Brings skills written elsewhere, from a repository or a zip. */
function Import({ onClose, onPick }: { onClose: () => void; onPick: (found: Found) => void }) {
  const [address, setAddress] = useState("");
  const [found, setFound] = useState<Found[]>();
  const [busy, run] = useAction();
  const look = (from: string, body?: Blob) =>
    void run(async () => setFound(await api(`catalog/found${from}`, "POST", body)));
  return (
    <Dialog open onOpenChange={(next) => next || onClose()}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Import</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <form
            className="flex gap-2"
            onSubmit={(event) => {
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
