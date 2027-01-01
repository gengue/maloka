import type { ProviderDriverKind } from "@t3tools/contracts/providerInstance";
import type { ServerProviderSkill } from "@t3tools/contracts/server";

import { isSimple } from "../shared/me";
import { Avatar } from "../shared/avatar";
import { isLead, useBots } from "./main-chat";

const ID = "bot:";

/** The bots that "@" offers, before anything else. */
export const botsFor = (query: string, provider: ProviderDriverKind) =>
  isSimple()
    ? useBots
        .getState()
        .filter(({ title }) => title.toLowerCase().includes(query.trim().toLowerCase()))
        .slice(0, 6)
        .map((bot) => {
          const name = `bot-${bot.slug}`;
          const skill: ServerProviderSkill = { name, path: name, enabled: true };
          return {
            id: ID + bot.slug,
            type: "skill" as const,
            provider,
            skill,
            label: bot.title,
            description: bot.description,
          };
        })
    : [];

export const isBotOption = (id: string) => id.startsWith(ID);

const botWith = (id: string) => useBots.getState().find(({ slug }) => id === ID + slug);

/**
 * What choosing it writes. A chat that starts with a bot is that bot's. In any other place its name is enough: the assistant
 * there gives it the job.
 */
export function botText(id: string, before: string, chat: string | null): string | undefined {
  const bot = botWith(id);
  if (!bot) return undefined;
  const starts = chat === null && before.trim() === "";
  return starts ? `$bot-${bot.slug} ` : `@${bot.title} `;
}

export function BotOption({ id }: { id: string }) {
  const bot = botWith(id);
  return bot ? <Avatar icon={bot.settings.icon} name={bot.slug} className="size-5" /> : null;
}

/** What the box to write says while it is empty. */
export const placeholderFor = (chat: string | null, otherwise: string) =>
  isSimple() && chat !== null && isLead(chat) ? "Ask, or call a bot with @" : otherwise;
