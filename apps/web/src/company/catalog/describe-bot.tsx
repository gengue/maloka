import { SparklesIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Textarea } from "../../components/ui/textarea";
import { api, type Content } from "../shared/api";
import { failed, Labeled } from "../shared/parts";

type Draft = Partial<Pick<Content, "title" | "description" | "body" | "needs">> & {
  starters: string[];
  connections?: number[];
};

/** The start of a new bot: one says what it should do, and the rest is written for them. */
export function DescribeBot({
  onClose,
  onDraft,
}: {
  onClose: () => void;
  onDraft: (draft: Draft) => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // Whoever closes it meanwhile wants nothing opened.
  const closed = useRef(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the answer that is still on its way that the dialog is gone
  useEffect(() => {
    closed.current = false;
    return () => {
      closed.current = true;
    };
  }, []);
  const write = () => {
    setBusy(true);
    void api<Draft>("catalog/draft", "POST", { text }).then(
      (draft) => closed.current || onDraft(draft),
      (error) => {
        if (closed.current) return;
        setBusy(false);
        failed(error);
      },
    );
  };
  return (
    <Dialog open onOpenChange={(open) => open || onClose()}>
      <DialogPopup className="max-w-xl">
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            write();
          }}
        >
          <DialogHeader>
            <DialogTitle>New bot</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <Labeled label="What should it do?">
              <Textarea
                autoFocus
                required
                rows={4}
                placeholder="Turn my notes into a weekly report"
                maxLength={5000}
                disabled={busy}
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            </Labeled>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onDraft({ starters: [] })}>
              Fill it in myself
            </Button>
            <Button type="submit" disabled={busy}>
              <SparklesIcon />
              {busy ? "Writing…" : "Continue"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
