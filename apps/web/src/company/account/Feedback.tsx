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
import { api, type FeedbackEntry } from "../shared/api";
import { when } from "../shared/format";
import { done, failed, List, Row, Section, useApi } from "../shared/parts";

export function SendFeedback({ onClose }: { onClose: () => void }) {
  const [text, setText] = useState("");
  return (
    <Dialog open onOpenChange={(open) => open || onClose()}>
      <DialogPopup>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            void api("feedback", "POST", { text }).then(() => {
              onClose();
              done("Sent. Thank you!");
            }, failed);
          }}
        >
          <DialogHeader>
            <DialogTitle>Send feedback</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <Textarea
              autoFocus
              required
              rows={5}
              maxLength={5000}
              aria-label="Feedback"
              placeholder="What works well, or what doesn't? The administrators read it."
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Send</Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/** What people wrote, for administrators. */
export function FeedbackList() {
  const [list, reload] = useApi<FeedbackEntry[]>("admin/feedback");
  if (!list?.length) return null;
  return (
    <Section title="Feedback">
      <List>
        {list.map((one) => (
          <Row key={one.id}>
            <div className="min-w-0 flex-1">
              <p className="whitespace-pre-wrap break-words">{one.text}</p>
              <p className="text-muted-foreground text-xs">
                {one.name || one.email} · {when(one.at)}
              </p>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void api(`admin/feedback/${one.id}`, "DELETE").then(reload, failed)}
            >
              Done
            </Button>
          </Row>
        ))}
      </List>
    </Section>
  );
}
