import { ExternalLinkIcon, RotateCwIcon, SendIcon } from "lucide-react";
import { useState } from "react";

import { ExpandedImageDialog } from "../../components/chat/ExpandedImageDialog";
import type { ExpandedImagePreview } from "../../components/chat/ExpandedImagePreview";
import { Button } from "../../components/ui/button";
import { api, type Feedback, type FeedbackEntry } from "../shared/api";
import { when } from "../shared/format";
import { Choice, failed, Hint, List, Row, Section, useApi, useSome } from "../shared/parts";

const picture = (one: FeedbackEntry, n: number) => `/company/admin/feedback/${one.id}/images/${n}`;

/** What people wrote, for administrators, and the app that passes it on. */
export function FeedbackList() {
  const [now, reload] = useApi<Feedback>("admin/feedback");
  const [some, more] = useSome(now?.list ?? []);
  const [shown, setShown] = useState<ExpandedImagePreview>();
  if (!now || (now.list.length === 0 && now.apps.length === 0 && !now.app)) return null;
  const change = (path: string, method: string, body?: unknown) =>
    void api(`admin/feedback/${path}`, method, body).then(reload, failed);
  return (
    <Section
      title="Feedback"
      actions={
        now.apps.length > 0 || now.app ? (
          <div className="flex items-center gap-2 whitespace-nowrap text-muted-foreground text-sm">
            Send to
            <Choice
              label="Send to"
              value={now.app}
              options={[
                ["", "Only here"],
                ...now.apps.map(({ id, title }) => [id, title] as const),
              ]}
              onChange={(app) => change("app", "PUT", { app })}
            />
          </div>
        ) : null
      }
    >
      {some.length > 0 ? (
        <List>
          {some.map((one) => (
            <Row key={one.id}>
              <div className="min-w-48 flex-1">
                <p className="whitespace-pre-wrap break-words">{one.text}</p>
                <Hint text={details(one)}>
                  <p className="w-fit text-muted-foreground text-xs">
                    {[one.name || one.email, one.context.page, one.context.device, when(one.at)]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </Hint>
              </div>
              {one.images > 0 ? (
                <button
                  type="button"
                  aria-label={one.images === 1 ? "Screenshot" : `${one.images} screenshots`}
                  className="relative shrink-0 cursor-pointer"
                  onClick={() =>
                    setShown({
                      index: 0,
                      images: Array.from({ length: one.images }, (_, n) => ({
                        src: picture(one, n),
                        name: `Screenshot ${n + 1}`,
                      })),
                    })
                  }
                >
                  <img
                    src={picture(one, 0)}
                    alt=""
                    loading="lazy"
                    className="h-10 w-16 rounded-lg border object-cover object-top"
                  />
                  {one.images > 1 ? (
                    <span className="-top-1.5 -right-1.5 absolute flex size-4.5 items-center justify-center rounded-full bg-primary font-medium text-primary-foreground text-xs">
                      {one.images}
                    </span>
                  ) : null}
                </button>
              ) : null}
              <Passed one={one} to={now.app} onSend={() => change(`${one.id}/send`, "POST")} />
              <Button size="sm" variant="outline" onClick={() => change(`${one.id}`, "DELETE")}>
                Done
              </Button>
            </Row>
          ))}
        </List>
      ) : null}
      {more}
      {shown ? <ExpandedImageDialog preview={shown} onClose={() => setShown(undefined)} /> : null}
    </Section>
  );
}

const details = ({ context }: FeedbackEntry) =>
  [context.space || "Personal", context.model, context.version].filter(Boolean).join(" · ");

/** What came of passing it on: where it is now, why it is not there, or the way to send it. */
function Passed({ one, to, onSend }: { one: FeedbackEntry; to: string; onSend: () => void }) {
  if (one.url)
    return (
      <Hint text="Open the issue">
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="Open the issue"
          render={<a href={one.url} target="_blank" rel="noreferrer" />}
        >
          <ExternalLinkIcon />
        </Button>
      </Hint>
    );
  if (!to || one.state === "sent" || (one.state === "waiting" && !one.problem)) return null;
  const name = one.problem ? "Try again" : "Send";
  return (
    <Hint text={one.problem || name}>
      <Button size="icon-sm" variant="ghost" aria-label={name} onClick={onSend}>
        {one.problem ? <RotateCwIcon className="text-warning-foreground" /> : <SendIcon />}
      </Button>
    </Hint>
  );
}
