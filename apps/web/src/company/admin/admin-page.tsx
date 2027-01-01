import { Link, useLocation } from "@tanstack/react-router";
import { ArrowLeftIcon, ShieldIcon } from "lucide-react";
import { type ComponentType, useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import { money } from "../shared/format";
import { isSimple, me } from "../shared/me";
import { Empty, Page, Section, Tile } from "../shared/parts";
import { myAdmin } from "./admin";
import { usePeople } from "./people";

/** Each in a file of its own, so that only administrators load them. */
const PARTS: Record<string, () => Promise<ComponentType>> = {
  people: async () => (await import("./people-tab")).PeopleTab,
  teams: async () => (await import("./teams-tab")).TeamsTab,
  reviews: async () => (await import("./reviews-tab")).ReviewsTab,
  instructions: async () => (await import("./context-tab")).InstructionsTab,
  memory: async () => (await import("./memory-tab")).MemoryTab,
  marketplace: async () => (await import("./marketplace-tab")).MarketplaceTab,
  files: async () => (await import("./files-tab")).FilesTab,
  welcome: async () => (await import("./company-messages")).CompanyMessages,
  integrations: async () => (await import("./connectors-tab")).ConnectorsTab,
  programs: async () => (await import("./programs-tab")).ProgramsTab,
  "chat-apps": async () => (await import("./chat-apps-tab")).ChatAppsTab,
  models: async () => (await import("./models-tab")).ModelsTab,
  chats: async () => (await import("./chats-tab")).ChatsTab,
  apps: async () => (await import("./apps-tab")).AppsTab,
  usage: async () => (await import("./spending-tab")).SpendingTab,
  server: async () => (await import("./server-tab")).ServerTab,
  activity: async () => (await import("./activity-tab")).ActivityTab,
};

const loaded: Record<string, ComponentType> = {};

/**
 * One part, and then the others, so that they open at once. Not React's `lazy`: with it, a part
 * that was not there yet starts a third of a second late.
 */
function usePart(id: string) {
  const [, setCame] = useState("");
  const [error, setError] = useState<unknown>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- brings code from the server
  useEffect(() => {
    let left = false;
    const load = async (one: string) => (loaded[one] ??= await PARTS[one]!());
    void (async () => {
      try {
        if (PARTS[id]) await load(id);
        if (left) return;
        setCame(id);
      } catch (error) {
        if (!left) setError(error);
        return;
      }
      // If one of these fails, it is asked for again when it is opened.
      await Promise.allSettled(allowed().map(load));
    })();
    return () => {
      left = true;
    };
  }, [id]);
  if (error !== undefined) throw error;
}

const allowed = () => myAdmin().flatMap(({ parts }) => parts.map((one) => one.id));

export function AdminPage() {
  const id = useLocation({ select: (location) => location.hash });
  const part = myAdmin()
    .flatMap(({ parts }) => parts)
    .find((one) => one.id === id);
  usePart(part ? id : "");
  const Show = loaded[id];
  if (allowed().length === 0) {
    return (
      <Page title="Admin">
        <Empty icon={ShieldIcon} title="Only for administrators">
          Ask one of them for what you need.
        </Empty>
      </Page>
    );
  }
  if (!part) {
    return (
      <Page title="Admin" about={`How ${me.product} works for your company.`}>
        <Overview />
      </Page>
    );
  }
  return (
    <Page
      key={id}
      title={part.name}
      about={part.about}
      actions={
        <Button
          size="sm"
          variant="ghost"
          // The sidebar of the simple view has the other parts.
          className={isSimple() ? "md:hidden" : ""}
          render={<Link to="/admin" hash="" />}
        >
          <ArrowLeftIcon />
          All of Admin
        </Button>
      }
    >
      {Show ? <Show /> : null}
    </Page>
  );
}

function Numbers() {
  const [data] = usePeople();
  const persons = data?.people.filter((one) => !one.space && !one.disabled) ?? [];
  const numbers: [string, string, string][] = [
    [String(persons.length), persons.length === 1 ? "person" : "people", "people"],
    [
      String(data?.running.length ?? 0),
      data?.running.length === 1 ? "assistant running" : "assistants running",
      "people",
    ],
    [
      money((data?.people ?? []).reduce((sum, one) => sum + one.monthUsd, 0)),
      "spent this month",
      "usage",
    ],
    [String(me.waiting), "to review", "reviews"],
  ];
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {numbers.map(([number, name, to]) => (
        <li key={name}>
          <Link
            to="/admin"
            hash={to}
            className="company-lift flex flex-col rounded-2xl border bg-card px-4 py-3.5 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <span className="font-semibold text-2xl tabular-nums tracking-tight">
              {data ? number : "…"}
            </span>
            <span className="text-muted-foreground text-sm">{name}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function Overview() {
  return (
    <>
      {me.admin ? <Numbers /> : null}
      {myAdmin().map(({ name, parts }) => (
        <Section key={name} title={name}>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {parts.map((part) => (
              <li key={part.id}>
                <Link
                  to="/admin"
                  hash={part.id}
                  aria-label={part.name}
                  className="company-lift flex h-full items-start gap-3.5 rounded-2xl border bg-card p-4 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <Tile icon={part.icon} hue={part.hue} className="size-10" />
                  <span className="min-w-0">
                    <span className="block font-semibold text-sm">{part.name}</span>
                    <span className="block text-muted-foreground text-sm">{part.about}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Section>
      ))}
    </>
  );
}
