import { create } from "zustand";

import type { Audience } from "../shared/api";
import { WORK_FOLDER } from "./files";

export type ToShare = {
  kind: "file" | "chat";
  /** The file's path or the chat's id. */
  source: string;
  title: string;
  content: () => Promise<Blob>;
};

/** What the share dialog is open for. */
export const useSharing = create<{ item: ToShare | null }>(() => ({ item: null }));

export const share = (item: ToShare | null) => useSharing.setState({ item });

/** Without the skill or bot a chat was started with. */
export const chatTitle = (title: string) => title.replace(/^\$[\w-]+\s+(?=\S)/, "");

export const shareLink = (id: string) => `${location.origin}/shared/${id}`;

export const AUDIENCE: Record<Audience, string> = {
  private: "Only you",
  company: "Everyone in the company",
  people: "Teams and people I choose",
  anyone: "Anyone with the link",
};

export const shareChat = (id: string, title: string) =>
  share({ kind: "chat", source: id, title, content: () => chatText(id) });

type Item = { item: { type: string; text?: string; inputIntent?: string } };

/** The conversation as text: what people wrote and what the assistant answered, without its steps. */
async function chatText(id: string): Promise<Blob> {
  const answer = await fetch(`/api/orchestration/threads/${encodeURIComponent(id)}/transcript`, {
    headers: { "x-t3-orchestration-protocol": "2" },
  });
  if (!answer.ok) throw new Error("This chat could not be read. Try again.");
  const { items } = (await answer.json()) as { items: Item[] };
  const parts = items.flatMap(({ item }) => {
    const text = item.text?.trim();
    if (!text) return [];
    if (item.type === "user_message") return [text.replace(/^/gm, "> ")];
    return item.type === "assistant_message" ? [text] : [];
  });
  if (parts.length === 0) throw new Error("There is nothing to share in this chat yet.");
  // Addresses of the environment mean nothing to whoever reads the copy.
  return new Blob([parts.join("\n\n").replaceAll(`${WORK_FOLDER}/`, "")]);
}
