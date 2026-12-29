import { Link, useLocation } from "@tanstack/react-router";
import { ArrowLeftIcon, ShieldIcon } from "lucide-react";
import { type ComponentType, lazy, Suspense } from "react";

import { Button } from "../../components/ui/button";
import { money } from "../shared/format";
import { me } from "../shared/me";
import { Page, Section, Tile } from "../shared/parts";
import { myAdmin } from "./admin";
import { usePeople } from "./people";

/** Each comes from the server the first time that somebody opens it. */
const SHOW: Record<string, ComponentType> = {
  people: lazy(async () => ({ default: (await import("./people-tab")).PeopleTab })),
  teams: lazy(async () => ({ default: (await import("./teams-tab")).TeamsTab })),
  reviews: lazy(async () => ({ default: (await import("./reviews-tab")).ReviewsTab })),
  instructions: lazy(async () => ({ default: (await import("./context-tab")).InstructionsTab })),
  memory: lazy(async () => ({ default: (await import("./memory-tab")).MemoryTab })),
  marketplace: lazy(async () => ({ default: (await import("./marketplace-tab")).MarketplaceTab })),
  files: lazy(async () => ({ default: (await import("./files-tab")).FilesTab })),
  welcome: lazy(async () => ({ default: (await import("./company-messages")).CompanyMessages })),
  integrations: lazy(async () => ({ default: (await import("./connectors-tab")).ConnectorsTab })),
  programs: lazy(async () => ({ default: (await import("./programs-tab")).ProgramsTab })),
  "chat-apps": lazy(async () => ({ default: (await import("./chat-apps-tab")).ChatAppsTab })),
  models: lazy(async () => ({ default: (await import("./models-tab")).ModelsTab })),
  apps: lazy(async () => ({ default: (await import("./apps-tab")).AppsTab })),
  usage: lazy(async () => ({ default: (await import("./spending-tab")).SpendingTab })),
  server: lazy(async () => ({ default: (await import("./server-tab")).ServerTab })),
  activity: lazy(async () => ({ default: (await import("./activity-tab")).ActivityTab })),
};

export function AdminPage() {
  const id = useLocation({ select: (location) => location.hash });
  const part = myAdmin()
    .flatMap(({ parts }) => parts)
    .find((one) => one.id === id);
  const Show = SHOW[id];
  if (!part || !Show) {
    return (
      <Page
        title="Admin"
        icon={ShieldIcon}
        hue={165}
        about={`How ${me.product} works for your company.`}
      >
        <Overview />
      </Page>
    );
  }
  return (
    <Page
      key={id}
      title={part.name}
      icon={part.icon}
      hue={part.hue}
      about={part.about}
      actions={
        <Button
          size="sm"
          variant="ghost"
          className="md:hidden"
          render={<Link to="/admin" hash="" />}
        >
          <ArrowLeftIcon />
          All of Admin
        </Button>
      }
    >
      <Suspense>
        <Show />
      </Suspense>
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
