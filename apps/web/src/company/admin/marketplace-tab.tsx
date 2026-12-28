import { XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Switch } from "../../components/ui/switch";
import { api, type Catalog, type Item } from "../shared/api";
import { ItemLook, Verified } from "../shared/look";
import { me } from "../shared/me";
import { FEW, failed, List, Note, Row, Search, Section, useApi, useSome } from "../shared/parts";

/** How things get into the marketplace, and what every account has from it. */
export function MarketplaceTab() {
  const [catalog, reload] = useApi<Catalog>("catalog");
  const [text, setText] = useState("");
  const words = text.trim().toLowerCase();
  const all = (catalog?.items ?? []).filter(
    (item) =>
      item.groupId === null &&
      !item.private &&
      item.revision > 0 &&
      (item.kind === "bot" || item.kind === "skill"),
  );
  const [some, more] = useSome(all.filter((item) => item.everyone));
  if (!catalog) return null;
  const found =
    words === ""
      ? []
      : all.filter((item) => !item.everyone && item.title.toLowerCase().includes(words));
  const give = (item: Item, everyone: boolean) =>
    void api(`catalog/${item.id}`, "PATCH", { everyone, revision: item.revision }).then(
      reload,
      failed,
    );
  const row = (item: Item) => (
    <Row key={item.id}>
      <ItemLook item={item} />
      <span className="flex min-w-0 flex-1 items-center gap-1">
        <span className="truncate font-medium">{item.title}</span>
        {catalog.open && item.verified ? <Verified /> : null}
      </span>
      {item.everyone ? (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`No longer for everyone: ${item.title}`}
          onClick={() => give(item, false)}
        >
          <XIcon />
        </Button>
      ) : (
        <Button
          size="sm"
          variant="outline"
          aria-label={`For everyone: ${item.title}`}
          onClick={() => give(item, true)}
        >
          Add
        </Button>
      )}
    </Row>
  );
  return (
    <>
      {me.admin ? (
        <List>
          <Row>
            <label className="flex flex-1 cursor-pointer items-center justify-between gap-4">
              <span>
                <span className="block font-medium">Require review</span>
                <span className="block text-muted-foreground">
                  {catalog.open
                    ? "People publish on their own. What you verify gets a badge."
                    : "Someone says yes before the whole company sees it."}
                </span>
              </span>
              <Switch
                checked={!catalog.open}
                onCheckedChange={(review) =>
                  void api("admin/settings", "PUT", { openMarket: !review }).then(reload, failed)
                }
              />
            </label>
          </Row>
        </List>
      ) : null}
      <Section
        title="Everyone has these"
        about="New accounts too. They stay up to date, and nobody can remove them."
      >
        <Search label="Add a bot or a skill" value={text} onChange={setText} />
        {words === "" ? null : found.length > 0 ? (
          <List>{found.slice(0, FEW).map(row)}</List>
        ) : (
          <Note>Nothing found.</Note>
        )}
        {some.length > 0 ? <List>{some.map(row)}</List> : null}
        {more}
      </Section>
    </>
  );
}
