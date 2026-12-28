import { useEffect } from "react";
import { create } from "zustand";

import { ASSISTANT, Avatar } from "../shared/avatar";
import { faceIn, nameFor, useMyBots } from "./main-chat";
import { isSimple } from "../shared/me";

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

/** Learns the bot of the open chat from its first message. */
export function LearnBot({ chat, first }: { chat: string; first: string | undefined }) {
  const slug = botIn(first ?? "");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the first message arrives after the chat opens
  useEffect(() => {
    if (!slug || useChatBots.getState()[chat] === slug) return;
    useChatBots.setState({ [chat]: slug });
    localStorage.setItem(KEPT, JSON.stringify(useChatBots.getState()));
  }, [chat, slug]);
  return null;
}

/** Whose face a chat has: its bot's or the assistant's. A chat without a bot has no title here, and no face. */
export function useFace(chat: string, title: string) {
  const bots = useMyBots();
  const slug = useChatBots((known) => known[chat]) ?? botIn(title);
  if (chat.startsWith("main-")) return { icon: ASSISTANT, name: "", title: "Assistant" };
  const subthread = chat.startsWith("thread:delegated-task:");
  if (chat.startsWith("bot-") || (subthread && bots.some((one) => one.title === title))) {
    return { ...faceIn(bots, title), title };
  }
  if (!slug) return { icon: undefined, name: "", title: undefined };
  const bot = bots.find((one) => one.slug === slug);
  return { icon: bot?.settings.icon, name: slug, title: bot?.title ?? nameFor(`bot-${slug}`) };
}

/** Before the title of the open chat. */
export function HeaderFace({ chat, title }: { chat: string; title: string }) {
  const { title: bot, ...face } = useFace(chat, title);
  return bot ? <Avatar {...face} className="mr-1.5 size-7" /> : null;
}

/** Under what one wrote: who answers. */
export function Speaker({ chat }: { chat: string | undefined }) {
  const face = useFace(chat ?? "", "");
  if (!isSimple()) return null;
  return (
    <div className="company-speaker flex items-center gap-2 pt-5 font-medium text-sm">
      <Avatar icon={face.title ? face.icon : ASSISTANT} name={face.name} className="size-7" />
      {face.title ?? "Assistant"}
    </div>
  );
}

/** Where the messages of the main chat will be. */
export const AssistantFace = () => (
  <Avatar icon={ASSISTANT} name="" className="company-crew size-20" />
);
