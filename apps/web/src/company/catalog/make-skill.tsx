import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { SparklesIcon } from "lucide-react";
import { create } from "zustand";

import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "../../components/ui/dialog";
import { chatText } from "../files/sharing";
import { api, type Catalog, type Content } from "../shared/api";
import { failed } from "../shared/parts";
import { BLANK, ItemEditor } from "./item-editor";

type Work = { ready?: { draft: Content; catalog: Catalog } };

const useWork = create<{ work: Work | null }>(() => ({ work: null }));

/** Ends this one. By then the dialog can be about another chat. */
const close = (work: Work) =>
  useWork.setState((state) => (state.work === work ? { work: null } : state));

/** How a chat began, and more of how it ended. */
const short = (text: string) =>
  text.length > 80_000 ? `${text.slice(0, 20_000)}\n\n[…]\n\n${text.slice(-60_000)}` : text;

/** Writes a skill from a chat, and opens it to be read and saved. */
export async function makeSkill(chat: Pick<EnvironmentThreadShell, "id" | "environmentId">) {
  const work: Work = {};
  useWork.setState({ work });
  // Whoever closes it meanwhile wants nothing sent or opened.
  const closed = () => useWork.getState().work !== work;
  try {
    const [catalog, text] = await Promise.all([api<Catalog>("catalog"), chatText(chat)]);
    if (closed()) return;
    const written = await api<Pick<Content, "title" | "description" | "body">>(
      "catalog/draft/skill",
      "POST",
      { chat: short(text) },
    );
    if (closed()) return;
    useWork.setState({ work: { ready: { draft: { ...BLANK, ...written }, catalog } } });
  } catch (error) {
    if (closed()) return;
    close(work);
    failed(error);
  }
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
            Writing the skill…
          </DialogTitle>
        </DialogHeader>
      </DialogPopup>
    </Dialog>
  );
}
