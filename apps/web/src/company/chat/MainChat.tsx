import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";

import { useEffect } from "react";

import { Button } from "../../components/ui/button";
import { Avatar } from "../shared/Avatar";
import { type Catalog, CHANGED, type Item } from "../shared/api";
import { useApi } from "../shared/parts";

const named = new Map<string, string>();

/** What people call a bot or a skill that a message starts with. */
export const nameFor = (skill: string) => named.get(skill);

export const isMain = (thread: string) => thread.startsWith("main-");

/** By the box of the main chat, while it is empty: what one could ask the bots. T3 Code shows in the chat which are working. */
export function MainChat({ empty, write }: { empty: boolean; write: (text: string) => void }) {
  return empty ? <Ideas write={write} /> : null;
}

function Ideas({ write }: { write: (text: string) => void }) {
  const ideas = useMyBots()
    .flatMap(({ slug, settings }) =>
      (settings.starters ?? [])
        .filter(Boolean)
        .slice(0, 2)
        .map((text) => ({ slug, icon: settings.icon, text })),
    )
    .slice(0, 6);
  return (
    <div className="flex flex-wrap justify-center gap-2 pt-4">
      {ideas.map(({ slug, icon, text }) => (
        <Button
          key={text}
          size="sm"
          variant="outline"
          className="company-lift h-auto rounded-full py-1.5 pr-3.5 pl-2 font-normal"
          onClick={() => write(text)}
        >
          <Avatar icon={icon} name={slug} className="size-7" />
          {text}
        </Button>
      ))}
    </div>
  );
}

export const WORKING = new Set(["preparing", "queued", "starting", "running", "waiting"]);

/** Chats of bots are called like them. */
export const faceIn = (bots: Item[], title: string) => {
  const bot = bots.find((one) => one.title === title);
  return { icon: bot?.settings.icon, name: bot?.slug ?? title };
};

/** The bots one has, for every place that shows their faces. */
export function useMyBots(): Item[] {
  const [catalog, reload] = useApi<Catalog>("catalog");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a bot made or shared elsewhere on the page
  useEffect(() => {
    const again = () => void reload();
    addEventListener(CHANGED, again);
    return () => removeEventListener(CHANGED, again);
  }, [reload]);
  for (const item of catalog?.items ?? []) {
    named.set(item.kind === "bot" ? `bot-${item.slug}` : item.slug, item.title);
  }
  return (catalog?.items ?? []).filter(
    (item) => item.kind === "bot" && item.mine && item.revision > 0,
  );
}

/** A chat where a bot does what the main chat asked. The first ones were not its subthreads, and their id says it. */
export const askedByMain = (thread: EnvironmentThreadShell) =>
  isMain(thread.lineage.parentThreadId ?? "") || thread.id.startsWith("bot-");

export const atWork = (thread: EnvironmentThreadShell) =>
  askedByMain(thread) && WORKING.has(thread.latestRun?.status ?? "");
