import type { BriefItem } from "./main-chat";

/** How many bots are in the sidebar, unless someone pinned more. The rest are in the Marketplace. */
const MOST = 6;
const FORGOTTEN = 14 * 24 * 60 * 60 * 1000;

/** The pinned bots, in the same order always, and then those that were used or added lately. */
export function botsInUse<T>(
  bots: readonly BriefItem[],
  /** The last chat with each, by the bot's name. */
  chats: ReadonlyMap<string, T>,
  lastUse: (chat: T) => number,
  now: number,
): { bot: BriefItem; thread: T | undefined }[] {
  const rows = bots.map((bot) => {
    const thread = chats.get(bot.slug);
    return { bot, thread, at: Math.max(Date.parse(bot.addedAt), thread ? lastUse(thread) : 0) };
  });
  const pinned = rows.filter(({ bot }) => bot.pinned);
  const lately = rows
    .filter(({ bot, at }) => !bot.pinned && at > now - FORGOTTEN)
    .toSorted((a, b) => b.at - a.at);
  return [...pinned, ...lately.slice(0, Math.max(0, MOST - pinned.length))];
}
