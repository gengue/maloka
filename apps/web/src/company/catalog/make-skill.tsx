import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { SparklesIcon } from "lucide-react";
import type { ComponentProps } from "react";
import { create } from "zustand";

import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "../../components/ui/dialog";
import { chatText } from "../files/sharing";
import { api, type Catalog, type Content, type Whole } from "../shared/api";
import { done, failed } from "../shared/parts";
import { BLANK, type Edit, ItemEditor } from "./item-editor";

type Ready = Pick<ComponentProps<typeof ItemEditor>, "draft" | "catalog" | "edits">;
/** The title says what is being written. */
type Work = { kind: "writing"; title: string } | { kind: "ready"; editor: Ready };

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
  from: (chat: string, closed: () => boolean) => Promise<Omit<Ready, "catalog"> | undefined>,
) {
  const work: Work = { kind: "writing", title };
  useWork.setState({ work });
  // Whoever closes it meanwhile wants nothing sent or opened.
  const closed = () => useWork.getState().work !== work;
  try {
    const [catalog, text] = await Promise.all([api<Catalog>("catalog"), chatText(chat)]);
    if (closed()) return;
    const written = await from(short(text), closed);
    if (closed()) return;
    useWork.setState({ work: written ? { kind: "ready", editor: { ...written, catalog } } : null });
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
  write("Reading the chat…", chat, async (text, closed) => {
    const bot = await botOf(id);
    if (closed()) return undefined;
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
    const [catalog, draft] = await Promise.all([api<Catalog>("catalog"), botOf(id)]);
    if (edit !== lastEdit) return;
    useWork.setState({ work: { kind: "ready", editor: { draft, catalog } } });
  } catch (error) {
    failed(error);
  }
}

async function botOf(id: number | undefined) {
  if (id === undefined) throw new Error("This bot is not there anymore.");
  return api<Whole>(`catalog/${id}`);
}

export function MakeSkill() {
  const work = useWork((state) => state.work);
  if (work === null) return null;
  if (work.kind === "ready") return <ItemEditor {...work.editor} onClose={() => close(work)} />;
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
