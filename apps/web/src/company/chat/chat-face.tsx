import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { useEffect } from "react";
import { create } from "zustand";

import { api } from "../shared/api";
import { ASSISTANT, Avatar, faceOf } from "../shared/avatar";
import { BotPopover } from "./bot-popover";
import { type BriefItem, isLead, nameFor, useBots, useMyBots } from "./main-chat";
import { useProjectOf } from "./my-projects";
import { ProjectCrumb } from "./projects";
import { isSimple } from "../shared/me";

export const SUBTHREAD = "thread:delegated-task:";
const KEPT = "company:chat-bots";

/** Which bot each chat was started with. A chat's title loses it, so it is kept on this device. The server knows it too. */
const useChatBots = create<Record<string, string>>(() =>
  JSON.parse(localStorage.getItem(KEPT) ?? "{}"),
);

const botIn = (text: string) => /^\s*\$bot-([\w-]+)/.exec(text)?.[1];

function keep(bots: Record<string, string>) {
  useChatBots.setState(bots, true);
  localStorage.setItem(KEPT, JSON.stringify(bots));
}

const MOST_TURNS = 5;
let asking = false;
let again = false;

/** Learns the bots of the chats that started elsewhere. The server reads many chats in turns, the latest first. */
async function learnBots() {
  again = asking;
  if (asking) return;
  asking = true;
  try {
    for (let turn = 0; turn < MOST_TURNS; turn++) {
      const { bots, all } = await api<{ bots: Record<string, string>; all: boolean }>("chats/bots");
      keep({ ...bots, ...useChatBots.getState() });
      if (all && !again) return;
      again = false;
    }
  } catch {
    // The next chat asks again, and each says it when it opens.
  } finally {
    asking = false;
  }
}

/** Asks again when there are more chats or fewer: another device may have started one. */
export function useLearnBots(chats: number) {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- brings what the server knows to what this device keeps, once there are chats
  useEffect(() => {
    if (chats > 0) void learnBots();
  }, [chats]);
}

/** Which bot a chat is with, if this device knows. */
export function useBotOf() {
  const known = useChatBots();
  return (chat: { id: string; title: string }) => known[chat.id] ?? botIn(chat.title);
}

/** The same, for what is not a component. */
export function botOf({ id, title }: { id: string; title: string }): BriefItem | undefined {
  const slug = useChatBots.getState()[id] ?? botIn(title);
  // Chats that the assistant gave to a bot are called like it.
  return useBots
    .getState()
    .find((one) => (id.startsWith(SUBTHREAD) ? one.title === title : one.slug === slug));
}

/** Learns the bot of the open chat from its first message, once that is here: a long chat loads its end first. */
export function LearnBot({ chat, first }: { chat: string; first: string | undefined }) {
  const slug = botIn(first ?? "");
  const loaded = first !== undefined;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the first message arrives after the chat opens
  useEffect(() => {
    const { [chat]: known, ...others } = useChatBots.getState();
    if (!loaded || known === slug) return;
    keep(slug ? { ...others, [chat]: slug } : others);
  }, [chat, slug, loaded]);
  return null;
}

/** Whose face a chat has: its bot's or the assistant's. A chat without a bot has no title here, and no face. */
export function useFace(chat: string, title: string) {
  const bots = useMyBots();
  const slug = useChatBots((known) => known[chat]) ?? botIn(title);
  if (isLead(chat)) return { icon: ASSISTANT, name: "", title: "Assistant" };
  // Chats of bots are called like them.
  const named = chat.startsWith(SUBTHREAD) && bots.find((one) => one.title === title);
  const bot = named || bots.find((one) => one.slug === slug);
  if (bot) return { icon: faceOf(bot), name: bot.slug, title: bot.title, bot };
  if (!slug) return { icon: undefined, name: "", title: undefined };
  return { icon: undefined, name: slug, title: nameFor(`bot-${slug}`) };
}

/** Before the title of the open chat: its project, and who it is with. That of a bot one has says more about it. */
export function HeaderFace({
  chat,
  title,
  project,
}: {
  chat: string;
  title: string;
  project: ScopedProjectRef | null;
}) {
  const { title: known, icon, name, bot } = useFace(chat, title);
  const own = useProjectOf(project);
  const avatar = <Avatar icon={icon} name={name} className="size-7" />;
  return (
    <>
      {own ? <ProjectCrumb project={own} /> : null}
      {known && own?.id !== chat ? (
        <span className="mr-1.5 flex shrink-0">
          {bot ? <BotPopover bot={bot}>{avatar}</BotPopover> : avatar}
        </span>
      ) : null}
    </>
  );
}

/** Who asks something over the box of another chat. */
export function AskerFace({ chat, title }: { chat: string; title: string }) {
  const face = useFace(chat, title);
  return (
    <Avatar icon={face.title ? face.icon : ASSISTANT} name={face.name} className="size-6" waits />
  );
}

/** Under what one wrote: who answers. */
export function Speaker({ chat }: { chat: string | undefined }) {
  const face = useFace(chat ?? "", "");
  if (!isSimple()) return null;
  return (
    <div className="flex items-center gap-2 pt-5 font-medium text-sm">
      <Avatar icon={face.title ? face.icon : ASSISTANT} name={face.name} className="size-7" />
      {face.title ?? "Assistant"}
    </div>
  );
}

/** Where the messages of the main chat will be. */
export const AssistantFace = () => (
  <div className="company-crew">
    <Avatar icon={ASSISTANT} name="" className="size-20" />
  </div>
);
