import { useState } from "react";

import { Button } from "../../components/ui/button";
import { ItemView } from "../catalog/item-view";
import { needsOf } from "../catalog/needs";
import { api, isUnverified, type Catalog, type Item } from "../shared/api";
import { ItemLook } from "../shared/look";
import { me } from "../shared/me";
import { failed, List, Note, Row, Section, useApi, useSome } from "../shared/parts";
import { textFor } from "./context-tab";
import { FeedbackList } from "./feedback-list";
import { Reviews } from "./reviews";

export function ReviewsTab() {
  const [catalog, reload] = useApi<Catalog>("catalog");
  const waiting = catalog?.proposals.filter((one) => one.canPublish && one.state === "proposed");
  if (!waiting) return null;
  const unverified = me.content ? catalog!.items.filter(isUnverified) : [];
  return (
    <>
      {waiting.length === 0 ? (
        unverified.length > 0 ? null : (
          <Note>Nothing to review. What people want to share with the company appears here.</Note>
        )
      ) : (
        <Reviews
          proposals={waiting}
          onChanged={() => void reload()}
          now={(proposal) => textFor(catalog!, proposal.groupId)?.body ?? ""}
        />
      )}
      {me.content ? <NotVerified catalog={catalog!} items={unverified} reload={reload} /> : null}
      {me.admin ? <FeedbackList /> : null}
    </>
  );
}

/** What people published themselves. */
function NotVerified({
  catalog,
  items,
  reload,
}: {
  catalog: Catalog;
  items: Item[];
  reload: () => Promise<void>;
}) {
  const [shown, setShown] = useState<number>();
  const [some, more] = useSome(items);
  const open = catalog.items.find((item) => item.id === shown);
  return (
    <>
      {items.length > 0 ? (
        <Section title="Not verified">
          <List>
            {some.map((item) => (
              <Row key={item.id}>
                <ItemLook item={item} />
                <button
                  type="button"
                  className="min-w-0 flex-1 cursor-pointer text-left"
                  onClick={() => setShown(item.id)}
                >
                  <p className="truncate font-medium">{item.title}</p>
                  <p className="truncate text-muted-foreground text-xs">{item.description}</p>
                </button>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={`Verify: ${item.title}`}
                  onClick={() =>
                    void api(`catalog/${item.id}`, "PATCH", {
                      verified: true,
                      revision: item.revision,
                    }).then(reload, failed)
                  }
                >
                  Verify
                </Button>
              </Row>
            ))}
          </List>
          {more}
        </Section>
      ) : null}
      {open ? (
        <ItemView
          key={open.id}
          item={open}
          open={catalog.open}
          uses={needsOf(open, catalog)}
          onClose={() => setShown(undefined)}
          onChanged={() => void reload()}
        />
      ) : null}
    </>
  );
}
