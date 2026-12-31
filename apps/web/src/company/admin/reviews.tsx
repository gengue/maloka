import { useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { api, type Kind, type Proposal } from "../shared/api";
import { AttachedFiles } from "../catalog/attached-files";
import { describe } from "../shared/format";
import { ItemLook } from "../shared/look";
import { me } from "../shared/me";
import { done, failed, List, Row } from "../shared/parts";

const NAMES: Record<Kind, string> = {
  skill: "Skill",
  bot: "Bot",
  routine: "Automation",
  context: "Instructions",
};

/** What people want to share with the company: to decide on it, or to see what became of one's own. */
export function Reviews({
  proposals,
  onChanged,
  onEdit,
  now,
}: {
  proposals: Proposal[];
  onChanged: () => void;
  onEdit?: (proposal: Proposal) => void;
  /** The instructions there are now, in the place of these. */
  now?: (proposal: Proposal) => string;
}) {
  const [asking, setAsking] = useState<number>();
  const [note, setNote] = useState("");
  const decide = (proposal: Proposal, how: "publish" | "reject", body?: object) =>
    api(`revisions/${proposal.id}/${how}`, "POST", body).then(
      () => {
        done(how === "publish" ? "Published" : "Sent back");
        me.waiting = Math.max(0, me.waiting - 1);
        setAsking(undefined);
        setNote("");
        onChanged();
      },
      (error) => {
        failed(error);
        onChanged(); // someone else can have changed it
      },
    );
  const older = (proposal: Proposal) =>
    proposal.kind === "context" && proposal.state === "proposed" && proposal.base !== proposal.now;
  return (
    <List>
      {proposals.map((proposal) => (
        <Row key={proposal.id}>
          <ItemLook item={proposal} />
          <details key={proposal.now} className="min-w-0 flex-1" open={older(proposal)}>
            <summary className="cursor-pointer">
              <span className="font-medium">
                {proposal.kind === "context"
                  ? `What ${proposal.groupId ? "a team" : "the company"} tells the assistant`
                  : proposal.title || proposal.slug}
              </span>{" "}
              <span className="text-muted-foreground">
                {NAMES[proposal.kind]} by {proposal.author}
              </span>
            </summary>
            <p className="mt-2 text-muted-foreground">{proposal.description}</p>
            {proposal.needs.length > 0 ? (
              <p className="mt-2">Uses {proposal.needs.join(", ")}</p>
            ) : null}
            {proposal.schedule ? <p className="mt-2">{describe(proposal.schedule)}</p> : null}
            <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-xs">
              {[
                proposal.body,
                ...Object.entries(proposal.files).map(
                  ([name, text]) => `\n--- ${name} ---\n${text}`,
                ),
              ].join("\n")}
            </pre>
            <AttachedFiles attached={proposal.attached} />
            {now && older(proposal) ? (
              <>
                <p className="mt-3 font-medium">What it says now</p>
                <pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded-lg bg-muted p-3 text-xs">
                  {now(proposal)}
                </pre>
              </>
            ) : null}
          </details>
          {proposal.state === "rejected" ? (
            <>
              <Badge variant="warning">Changes requested</Badge>
              {onEdit ? (
                <Button size="sm" variant="outline" onClick={() => onEdit(proposal)}>
                  Edit
                </Button>
              ) : null}
              {proposal.note ? <p className="w-full whitespace-pre-wrap">{proposal.note}</p> : null}
            </>
          ) : proposal.canPublish ? (
            <>
              <Button size="sm" variant="ghost" onClick={() => setAsking(proposal.id)}>
                Ask for changes
              </Button>
              <Button
                size="sm"
                onClick={() => void decide(proposal, "publish", { over: proposal.now })}
              >
                {older(proposal) ? "Replace" : "Publish"}
              </Button>
            </>
          ) : (
            <Badge variant="secondary">In review</Badge>
          )}
          {proposal.canPublish && older(proposal) ? (
            <p className="w-full text-warning-foreground">
              The instructions changed after this was suggested.
            </p>
          ) : null}
          {asking === proposal.id ? (
            <form
              className="flex w-full gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                void decide(proposal, "reject", { note });
              }}
            >
              <Input
                autoFocus
                required
                maxLength={2000}
                className="flex-1"
                aria-label="What should change?"
                placeholder="What should change?"
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
              <Button type="submit">Send</Button>
            </form>
          ) : null}
        </Row>
      ))}
    </List>
  );
}
