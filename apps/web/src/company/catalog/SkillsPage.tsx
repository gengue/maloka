import { BotIcon, CheckIcon, SparklesIcon, UsersIcon } from "lucide-react";
import { type CSSProperties, type FormEvent, useState } from "react";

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
import { api, type Catalog, type Content, type Found, type Item } from "../shared/api";
import { Avatar, colorOf, hueOf } from "../shared/Avatar";
import { BLANK, ItemEditor, slugOf } from "./ItemEditor";
import { ItemView } from "./ItemView";
import {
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
  Tile,
  useApi,
  useSome,
} from "../shared/parts";
import { Reviews } from "../admin/Reviews";
import { useNewChat } from "../chat/SimpleSidebar";

/** Everything the company shares, to add to one's own with a click. */
export function SkillsPage() {
  const [catalog, reload] = useApi<Catalog>("catalog");
  return catalog ? (
    <Marketplace catalog={catalog} reload={reload} />
  ) : (
    <Page title="Bots and skills" icon={BotIcon} wide>
      {null}
    </Page>
  );
}

function Marketplace({ catalog, reload }: { catalog: Catalog; reload: () => Promise<void> }) {
  const [tab, setTab] = useState<"Skills" | "Bots">("Bots");
  const [search, setSearch] = useState("");
  const [whose, setWhose] = useState<Whose>("All");
  const [draft, setDraft] = useState<Content & { id?: number }>();
  const [shown, setShown] = useState<number>();
  const [sharing, setSharing] = useState(false);
  const [importing, setImporting] = useState(false);
  const chat = useNewChat();

  const kind = tab === "Skills" ? "skill" : "bot";
  const proposals = catalog.proposals.filter((proposal) => proposal.kind === kind);
  const proposed = new Set(proposals.map((proposal) => proposal.itemId));
  const words = search.trim().toLowerCase();
  const found = catalog.items.filter(
    (item) =>
      (item.revision > 0 || (item.canPublish && !proposed.has(item.id))) &&
      WHOSE[whose](item) &&
      `${item.title} ${item.slug} ${item.description}`.toLowerCase().includes(words),
  );
  const items = found
    .filter((item) => item.kind === kind)
    .sort((a, b) => b.people - a.people || a.title.localeCompare(b.title));
  const [some, more] = useSome(items, `${kind} ${words} ${whose}`, 24);
  const has = (one: Item["kind"]) => found.filter((item) => item.kind === one).length;
  const act = (work: Promise<unknown>) => work.then(() => reload().then(() => true), failed);
  const choose = (item: Item) =>
    (item.mine || !item.private || item.role === "own" || confirm(TRUST)) &&
    act(api(`catalog/${item.id}/mine`, item.mine ? "DELETE" : "PUT"));
  const start = async (item: Item, text = "") => {
    if (!item.mine && !(await choose(item))) return;
    await chat(`$bot-${item.slug} ${text}`);
  };
  const open = catalog.items.find((item) => item.id === shown);

  return (
    <Page
      title="Bots and skills"
      icon={BotIcon}
      wide
      about={
        kind === "bot"
          ? "A bot is good at one thing. Pick one and ask it."
          : "Add a skill and your assistant uses it by itself, whenever a task calls for it."
      }
      actions={
        <>
          {tab === "Skills" ? (
            <Button size="sm" variant="outline" onClick={() => setImporting(true)}>
              Import
            </Button>
          ) : null}
          <Button size="sm" onClick={() => setDraft({ ...BLANK, kind })}>
            {kind === "bot" ? "New bot" : "New skill"}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-3">
          <Search label="Search" value={search} onChange={setSearch} />
          <Tabs
            value={tab}
            options={["Bots", "Skills"]}
            labels={
              words ? { Bots: `Bots (${has("bot")})`, Skills: `Skills (${has("skill")})` } : {}
            }
            onChange={setTab}
          />
        </div>
        <Tabs value={whose} options={Object.keys(WHOSE) as Whose[]} onChange={setWhose} />
      </div>
      {proposals.length > 0 ? (
        <Section title="In review">
          <Reviews proposals={proposals} onChanged={() => void reload()} onEdit={setDraft} />
        </Section>
      ) : null}
      {items.length > 0 ? null : words || whose !== "All" ? (
        <Note>
          {whose === "Mine" && !words ? "What you make or add appears here." : "Nothing found."}
        </Note>
      ) : (
        <Empty
          icon={kind === "bot" ? BotIcon : SparklesIcon}
          title={kind === "bot" ? "Assistants with one job" : "Teach the assistant a task"}
          actions={
            <Button size="sm" variant="outline" onClick={() => setDraft({ ...BLANK, kind })}>
              {kind === "bot" ? "Create a bot" : "Create a skill"}
            </Button>
          }
        >
          {kind === "bot"
            ? "For example, one that knows your holiday policy. Write what it should know, and share it with whom you want."
            : "For example, how your company writes an offer. Explain it once, and the assistant does it that way every time."}
        </Empty>
      )}
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {some.map((item) => {
          const group = catalog.groups.find((one) => one.id === item.groupId)?.name;
          const audience = item.everyone
            ? "Everyone has it"
            : group || item.teams.length > 0
              ? [group, ...item.teams].filter(Boolean).join(", ")
              : !item.private
                ? "For anyone"
                : item.role === "own"
                  ? "Yours"
                  : "Shared with you";
          return (
            <li
              key={item.id}
              className={`company-card company-lift relative flex flex-col overflow-hidden rounded-3xl border bg-card ${item.revision === 0 ? "opacity-60" : ""}`}
            >
              {item.kind === "bot" ? (
                <div
                  className="company-tint flex justify-center pt-6 pb-4"
                  style={{ "--tint": colorOf(item.settings.icon, item.slug) } as CSSProperties}
                >
                  <Avatar icon={item.settings.icon} name={item.slug} className="size-22 text-7xl" />
                </div>
              ) : (
                <Tile
                  icon={SparklesIcon}
                  name={item.slug}
                  hue={hueOf(item.slug)}
                  className="mt-5 ml-5 size-11"
                />
              )}
              <div className="flex-1 px-5 pt-3.5">
                <button
                  type="button"
                  className="block w-full cursor-pointer truncate text-left font-semibold after:absolute after:inset-0"
                  onClick={() => setShown(item.id)}
                >
                  {item.title || item.slug}
                </button>
                <p className="mt-0.5 line-clamp-2 min-h-10 text-muted-foreground text-sm">
                  {item.description}
                </p>
              </div>
              <div className="relative z-1 flex min-h-8 items-center justify-between gap-2 p-5 pt-3">
                {item.role === "own" && item.revision > 0 ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    className="-ml-2 min-w-0 font-normal text-muted-foreground"
                    aria-label={`Share: ${item.title}. ${audience}`}
                    onClick={() => {
                      setSharing(true);
                      setShown(item.id);
                    }}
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
                {item.revision === 0 ? null : item.kind === "bot" ? (
                  <Button
                    size="sm"
                    variant="outline"
                    className="rounded-full px-4"
                    onClick={() => void start(item).catch(failed)}
                  >
                    Chat
                  </Button>
                ) : item.everyone || item.given ? null : (
                  <Button
                    size="sm"
                    variant={item.mine ? "ghost" : "outline"}
                    aria-pressed={item.mine}
                    onClick={() => void choose(item)}
                  >
                    {item.mine ? <CheckIcon /> : null}
                    {item.mine ? "Added" : "Add"}
                  </Button>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {more}
      {open ? (
        <ItemView
          item={open}
          share={sharing}
          uses={open.needs.map(
            (slug) =>
              catalog.items.find((item) => item.kind === "skill" && item.slug === slug)?.title ||
              slug,
          )}
          {...(open.kind === "bot"
            ? { onAsk: (text: string) => void start(open, text).catch(failed) }
            : {})}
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
      {importing ? (
        <Import
          onClose={() => setImporting(false)}
          onPick={(found) => {
            setImporting(false);
            const slug = slugOf(found.slug);
            const old = catalog.items.find((item) => item.kind === "skill" && item.slug === slug);
            const { skipped, ...content } = found;
            if (skipped > 0) done(`${skipped} files were left out because they are not text.`);
            setDraft({ ...BLANK, ...old, ...content, slug, title: old?.title || found.title });
          }}
        />
      ) : null}
    </Page>
  );
}

type Whose = "All" | "For everyone" | "From my teams" | "Mine";
const WHOSE: Record<Whose, (item: Item) => boolean> = {
  All: () => true,
  "For everyone": (item) => item.everyone || (!item.private && item.groupId === null),
  "From my teams": (item) => item.groupId !== null || item.teams.length > 0,
  Mine: (item) => item.role === "own" || item.mine,
};

const TRUST =
  "A colleague made this. It works with your files and integrations, and they can change it later. Add it?";

/** Brings skills written elsewhere, from a public GitHub repository or a zip. */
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
              aria-label="GitHub address"
              placeholder="https://github.com/…"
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
                <Row key={`${skill.slug}${skill.description}`}>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{skill.title || skill.slug}</p>
                    <p className="line-clamp-2 text-muted-foreground text-xs">
                      {skill.description}
                    </p>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => onPick(skill)}>
                    Open
                  </Button>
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
