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

const EXAMPLES = [
  "Answer questions about our expense rules",
  "Turn my notes into a weekly report",
  "Check my texts for spelling and tone",
];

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
                maxLength={5000}
                disabled={busy}
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
            </Labeled>
            <div className="flex flex-wrap gap-2">
              {EXAMPLES.map((example) => (
                <Button
                  key={example}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="rounded-full font-normal"
                  disabled={busy}
                  onClick={() => setText(example)}
                >
                  {example}
                </Button>
              ))}
            </div>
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
