import { PlugIcon } from "lucide-react";

import { cn } from "../../lib/utils";
import { Connect, signInAt, useComingBack } from "../account/connect";
import type { Connector, Content } from "../shared/api";
import { Look } from "../shared/look";
import { me } from "../shared/me";
import { families, List, NotConnected, Row, Section, useKept } from "../shared/parts";

/** What a bot says it works with. Nobody hears of those they do not have. */
export const connectionsOf = (
  { kind, settings }: Pick<Content, "kind" | "settings">,
  all: Connector[] = [],
) => (kind === "bot" ? all.filter((one) => settings.connections?.includes(one.id)) : []);

const names = (all: Connector[]) => all.map((one) => one.title).join(", ");

/** So many logos fit on a card. */
const SOME = 4;

export const Logo = ({ one, className }: { one: Connector; className?: string }) => (
  <Look
    icon={one.logo}
    name={one.title}
    fallback={PlugIcon}
    className={cn("size-5 rounded-md", className)}
  />
);

/** Two tools of one service can have the same. */
const distinct = (all: Connector[]) =>
  all.filter((one, at) => !one.logo || all.findIndex((other) => other.logo === one.logo) === at);

export function Logos({ of: all }: { of: Connector[] }) {
  const logos = distinct(all);
  if (logos.length === 0) return null;
  return (
    <span
      role="img"
      aria-label={`Works with ${names(all)}`}
      className="mt-1.5 flex items-center gap-1"
    >
      {logos.slice(0, SOME).map((one) => (
        <Logo key={one.id} one={one} />
      ))}
      {logos.length > SOME ? (
        <span className="text-muted-foreground text-xs">+{logos.length - SOME}</span>
      ) : null}
    </span>
  );
}

/** The same with their names, and a way to connect those that do not work yet. */
export function BotConnections({
  item,
}: {
  item: Pick<Content, "kind" | "settings"> & { id: number };
}) {
  const [all, reload] = useKept<Connector[]>("connectors");
  // Two can have the same name without sharing a sign-in.
  const used = connectionsOf(item, all).map((one) => ({
    ...one,
    family: one.family && !one.mine ? `${one.family} ${one.access}` : String(one.id),
  }));
  const missing = used.filter((one) => !one.ready);
  useComingBack(missing.length > 0, reload);
  if (used.length === 0) return null;
  return (
    <Section title="Connections">
      <NotConnected />
      <List>
        {/* One sign-in is enough for those that share it. */}
        {[missing, used.filter((one) => one.ready)].flatMap(families).map(([, parts]) => (
          <Row key={parts[0].id}>
            <span className="flex gap-1">
              {distinct(parts)
                .slice(0, SOME)
                .map((one) => (
                  <Logo key={one.id} one={one} className="size-8 rounded-xl" />
                ))}
            </span>
            <span className="min-w-0 flex-1 font-medium">{names(parts)}</span>
            {parts[0].ready ? null : <Missing one={parts[0]} item={item.id} onConnected={reload} />}
          </Row>
        ))}
      </List>
    </Section>
  );
}

function Missing({
  one,
  item,
  onConnected,
}: {
  one: Connector;
  item: number;
  onConnected: () => unknown;
}) {
  // One sign-in for everyone is an administrator's to give, and not in a team space.
  const shared = one.access === "shared";
  if (shared && !me.admin)
    return (
      <span className="text-muted-foreground text-xs">Ask an administrator to connect it</span>
    );
  const back = { item: String(item) };
  return (
    <Connect
      one={one}
      signIn={
        shared
          ? `/company/connectors/${one.id}/sign-in?${new URLSearchParams(back)}`
          : signInAt(one.id, back)
      }
      {...(shared ? { label: "Connect for everyone" } : {})}
      onConnected={onConnected}
    />
  );
}
