import { SparklesIcon } from "lucide-react";
import { useState } from "react";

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

type Draft = Pick<Content, "title" | "description" | "body" | "needs"> & { starters: string[] };

/** The start of a new bot: one says what it should do, and the rest is written for them. */
export function DescribeBot({
  onClose,
  onDraft,
}: {
  onClose: () => void;
  onDraft: (draft?: Draft) => void;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const write = () => {
    setBusy(true);
    void api<Draft>("catalog/draft", "POST", { text }).then(onDraft, (error) => {
      setBusy(false);
      failed(error);
    });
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
            <Button type="button" variant="ghost" onClick={() => onDraft()}>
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
