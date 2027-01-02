import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useEffect } from "react";
import { create } from "zustand";

import { Button } from "../../components/ui/button";
import { useProjects, useVisibleThreadShells } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { Avatar, faceOf } from "../shared/avatar";
import { api, CHANGED, type Item } from "../shared/api";
import { me } from "../shared/me";
import { failed } from "../shared/parts";

/** The bots and skills, by the name that assistants know them by. */
export const useNamed = create<ReadonlyMap<string, BriefItem>>(() => new Map());

/** What people call a bot or a skill that a message starts with. */
export const nameFor = (skill: string) => useNamed.getState().get(skill)?.title;

export const isMain = (thread: string) => thread.startsWith("main-");

/** The assistant leads these: its own chat, and the main one of each project. */
export const isLead = (thread: string) => isMain(thread) || thread.startsWith("project-");

/** By the box of a chat that the assistant leads, while it is empty: what one could ask the bots. T3 Code shows in the chat which are working. */
export function MainChat({ write }: { write: (text: string) => void }) {
  const ideas = useMyBots()
    .flatMap((bot) =>
      (bot.settings.starters ?? [])
        .filter(Boolean)
        .slice(0, 2)
        .map((text) => ({ slug: bot.slug, icon: faceOf(bot), text })),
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

/** The chats to show here: not those of a project that was put away. A team's space does not show those on one's own devices. */
export function useChats(awayToo?: string): EnvironmentThreadShell[] {
  const cloud = usePrimaryEnvironmentId();
  const away = new Set(
    useProjects().flatMap(({ id, archivedAt }) => (archivedAt && id !== awayToo ? [id] : [])),
  );
  return useVisibleThreadShells().filter(
    (one) =>
      one.archivedAt === null &&
      !away.has(one.projectId) &&
      (!me.space || one.environmentId === cloud),
  );
}

const WORKING = new Set(["preparing", "queued", "starting", "running", "waiting"]);

/** Without what "brief" leaves out. canPublish only counts for a private bot. */
export type BriefItem = Omit<Item, "body" | "files" | "role" | "icon">;

/** The bots one has, asked for once for every place that shows their faces: each chat and each answer is one. */
export const useBots = create<BriefItem[]>(() => []);
const FRESH = 30_000;
let asked = 0;
let turn = 0;
let shown = 0;

async function loadBots() {
  const mine = ++turn;
  asked = Date.now();
  try {
    const { items } = await api<{ items: BriefItem[] }>("catalog?brief");
    if (mine < shown) return; // a newer answer came first
    shown = mine;
    useNamed.setState(
      new Map(
        items.map((item) => [item.kind === "bot" ? `bot-${item.slug}` : item.slug, item] as const),
      ),
      true,
    );
    setBots(items.filter((item) => item.kind === "bot" && item.mine && item.revision > 0));
  } catch (error) {
    asked = 0;
    failed(error);
  }
}

/** What was chosen while the server does not have all of it yet, which its answers would undo. */
const chosen = new Map<number, boolean>();
let pinning = Promise.resolve();
let unsent = 0;

/** The pinned ones come first wherever bots are. */
const setBots = (bots: BriefItem[]) =>
  useBots.setState(
    bots
      .map((bot) => ({ ...bot, pinned: chosen.get(bot.id) ?? bot.pinned }))
      .toSorted((a, b) => Number(b.pinned) - Number(a.pinned)),
    true,
  );

/** Shown at once, and sent one after another. The answer brings the bots again, also if the server said no. */
export function pinBot({ id, pinned }: Pick<BriefItem, "id" | "pinned">) {
  chosen.set(id, !pinned);
  setBots(useBots.getState());
  unsent++;
  pinning = pinning
    .then(() => api(`catalog/${id}/pin`, pinned ? "DELETE" : "PUT"))
    .catch((error: unknown) => {
      failed(error);
      void loadBots();
    })
    .then(() => {
      if (--unsent === 0) chosen.clear();
    });
}

/** Whether this person may change it, or at least ask for a change. */
export const mayEdit = (bot: Pick<BriefItem, "canPublish" | "private">) =>
  me.space?.role !== "viewer" && (bot.canPublish || !bot.private);

addEventListener(CHANGED, () => void loadBots());

export function useMyBots(): BriefItem[] {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- others can share a bot at any time, so opening a chat looks again
  useEffect(() => {
    if (Date.now() - asked > FRESH) void loadBots();
  }, []);
  return useBots();
}

/** A chat where a bot does what the assistant asked. */
export const askedByLead = (thread: EnvironmentThreadShell) =>
  isLead(thread.lineage.parentThreadId ?? "");

export const atWork = (thread: EnvironmentThreadShell) =>
  WORKING.has(thread.latestRun?.status ?? "");

/** T3 Code calls it settled: by hand, or by itself after a week without use. A new message brings it back. */
export const isDone = (thread: EnvironmentThreadShell) => thread.settledOverride === "settled";

export const lastUse = (thread: EnvironmentThreadShell) =>
  Date.parse(thread.latestUserMessageAt ?? thread.createdAt);

/** Where a chat opens. */
export const wayTo = ({
  environmentId,
  id,
}: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
  ({ to: "/$environmentId/$threadId", params: { environmentId, threadId: id } }) as const;
