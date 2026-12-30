import { useEffect } from "react";
import { create } from "zustand";

import { ASSISTANT, Avatar } from "../shared/avatar";
import { BotPopover } from "./bot-popover";
import { type BriefItem, isMain, nameFor, useBots, useMyBots } from "./main-chat";
import { isSimple } from "../shared/me";

const SUBTHREAD = "thread:delegated-task:";
const KEPT = "company:chat-bots";

/** Which bot each chat was started with. A chat's title loses it, so it is kept on this device. */
const useChatBots = create<Record<string, string>>(
  () => JSON.parse(localStorage.getItem(KEPT) ?? "{}") as Record<string, string>,
);

const botIn = (text: string) => /^\s*\$bot-([\w-]+)/.exec(text)?.[1];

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
    useChatBots.setState(slug ? { ...others, [chat]: slug } : others, true);
    localStorage.setItem(KEPT, JSON.stringify(useChatBots.getState()));
  }, [chat, slug, loaded]);
  return null;
}

/** Whose face a chat has: its bot's or the assistant's. A chat without a bot has no title here, and no face. */
export function useFace(chat: string, title: string) {
  const bots = useMyBots();
  const slug = useChatBots((known) => known[chat]) ?? botIn(title);
  if (isMain(chat)) return { icon: ASSISTANT, name: "", title: "Assistant" };
  const subthread = chat.startsWith(SUBTHREAD);
  // Chats of bots are called like them.
  const named = subthread && bots.find((one) => one.title === title);
  if (named) return { icon: named.settings.icon, name: named.slug, title };
  if (!slug) return { icon: undefined, name: "", title: undefined };
  const bot = bots.find((one) => one.slug === slug);
  return { icon: bot?.settings.icon, name: slug, title: bot?.title ?? nameFor(`bot-${slug}`) };
}

/** Before the title of the open chat. That of a bot one has says more about it. */
export function HeaderFace({ chat, title }: { chat: string; title: string }) {
  const { title: name, ...face } = useFace(chat, title);
  const bot = useMyBots().find((one) => one.slug === face.name);
  if (!name) return null;
  const avatar = <Avatar {...face} className="size-7" />;
  return (
    <span className="mr-1.5 flex shrink-0">
      {bot ? <BotPopover bot={bot}>{avatar}</BotPopover> : avatar}
    </span>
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
