import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { SparklesIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { create } from "zustand";

import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "../../components/ui/dialog";
import { chatText } from "../files/sharing";
import { api, type Catalog, type Content } from "../shared/api";
import { done, failed } from "../shared/parts";
import { BLANK, type Edit, ItemEditor } from "./item-editor";

type Ready = Pick<ComponentProps<typeof ItemEditor>, "draft" | "catalog" | "edits">;
type Work = { title: string; ready?: Ready };

const useWork = create<{ work: Work | null }>(() => ({ work: null }));

/** Ends this one. By then the dialog can be about another chat. */
const close = (work: Work) =>
  useWork.setState((state) => (state.work === work ? { work: null } : state));

/** How a chat began, and more of how it ended. */
const short = (text: string) =>
  text.length > 80_000 ? `${text.slice(0, 20_000)}\n\n[…]\n\n${text.slice(-60_000)}` : text;

type Chat = Pick<EnvironmentThreadShell, "id" | "environmentId">;

/** Writes something from a chat, and opens it to be read and saved. */
async function write(
  title: string,
  chat: Chat,
  from: (chat: string, catalog: Catalog) => Promise<Omit<Ready, "catalog"> | undefined>,
) {
  const work: Work = { title };
  useWork.setState({ work });
  // Whoever closes it meanwhile wants nothing sent or opened.
  const closed = () => useWork.getState().work !== work;
  try {
    const [catalog, text] = await Promise.all([api<Catalog>("catalog"), chatText(chat)]);
    if (closed()) return;
    const written = await from(short(text), catalog);
    if (closed()) return;
    useWork.setState({ work: written ? { title, ready: { ...written, catalog } } : null });
  } catch (error) {
    if (closed()) return;
    close(work);
    failed(error);
  }
}

export const makeSkill = (chat: Chat) =>
  write("Writing the skill…", chat, async (text) => ({
    draft: {
      ...BLANK,
      ...(await api<Pick<Content, "title" | "description" | "body">>(
        "catalog/draft/skill",
        "POST",
        { chat: text },
      )),
    },
  }));

/** Changes a bot's instructions with what one had to correct in a chat with it. */
export const improveBot = (chat: Chat, id: number | undefined) =>
  write("Reading the chat…", chat, async (text, catalog) => {
    const bot = botIn(catalog, id);
    const { body, edits } = await api<{ body: string; edits: Edit[] }>(
      "catalog/draft/improvement",
      "POST",
      { body: bot.body, chat: text },
    );
    if (edits.length > 0) return { draft: { ...bot, body }, edits };
    done("Nothing to improve from this chat");
    return undefined;
  });

let lastEdit = 0;

/** Opens a bot to be changed, from wherever it is. The last one that was asked for stays. */
export async function editBot(id: number) {
  const edit = ++lastEdit;
  try {
    const catalog = await api<Catalog>("catalog");
    if (edit !== lastEdit) return;
    useWork.setState({ work: { title: "", ready: { draft: botIn(catalog, id), catalog } } });
  } catch (error) {
    failed(error);
  }
}

function botIn(catalog: Catalog, id: number | undefined) {
  const bot = catalog.items.find((item) => item.id === id);
  if (!bot) throw new Error("This bot is not there anymore.");
  return bot;
}

export function MakeSkill() {
  const work = useWork((state) => state.work);
  if (work === null) return null;
  if (work.ready) return <ItemEditor {...work.ready} onClose={() => close(work)} />;
  return (
    <Dialog open onOpenChange={(open) => open || close(work)}>
      <DialogPopup className="max-w-xs">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2" role="status">
            <SparklesIcon className="size-4 motion-safe:animate-pulse" />
            {work.title}
          </DialogTitle>
        </DialogHeader>
      </DialogPopup>
    </Dialog>
  );
}
