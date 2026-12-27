import { PencilIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { api, type Offer } from "../shared/api";
import { failed, List, Note, Row, Section, useApi } from "../shared/parts";

const price = (usd: number) => `$${usd.toFixed(2)}`;

/** Which models people can choose. */
export function ModelsTab() {
  const [data, reload] = useApi<{
    offered: Offer[];
    chosen: string[];
    names: Record<string, string>;
  }>("admin/models");
  const [search, setSearch] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string }>();
  if (!data) return null;
  const { chosen, names, offered } = data;
  const save = (models: string[]) =>
    void api("admin/settings", "PUT", { models }).then(reload, failed);
  const rename = ({ id, name }: { id: string; name: string }) =>
    void api("admin/settings", "PUT", { modelNames: { ...names, [id]: name } }).then(() => {
      setRenaming(undefined);
      reload();
    }, failed);
  const words = search.trim().toLowerCase();
  const found = offered.filter(
    (one) => !chosen.includes(one.id) && `${one.name} ${one.id}`.toLowerCase().includes(words),
  );
  const about = (id: string) => {
    const model = offered.find((one) => one.id === id);
    return (
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{names[id] ?? model?.name ?? id}</span>
        {model ? (
          <span className="block truncate text-muted-foreground text-xs tabular-nums">
            {names[id] ? `${model.name} · ` : ""}
            {price(model.input)} in, {price(model.output)} out
          </span>
        ) : null}
      </span>
    );
  };
  return (
    <>
      <Section title="People can use" about="Prices are for a million tokens, about 750,000 words.">
        <List>
          {chosen.map((id, index) =>
            renaming?.id === id ? (
              <Row key={id}>
                <form
                  className="flex w-full items-center gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    rename(renaming);
                  }}
                >
                  <Input
                    autoFocus
                    aria-label="Name"
                    placeholder={offered.find((one) => one.id === id)?.name ?? id}
                    maxLength={60}
                    value={renaming.name}
                    onChange={(event) => setRenaming({ id, name: event.target.value })}
                  />
                  <Button size="sm" variant="ghost" onClick={() => setRenaming(undefined)}>
                    Cancel
                  </Button>
                  <Button size="sm" type="submit">
                    Save
                  </Button>
                </form>
              </Row>
            ) : (
              <Row key={id}>
                {about(id)}
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label={`Rename ${id}`}
                  title="Rename"
                  onClick={() => setRenaming({ id, name: names[id] ?? "" })}
                >
                  <PencilIcon />
                </Button>
                {index === 0 ? (
                  <span className="text-muted-foreground">Default</span>
                ) : (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => save([id, ...chosen.filter((one) => one !== id)])}
                    >
                      Make default
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost-destructive"
                      aria-label={`Remove ${id}`}
                      onClick={() => save(chosen.filter((one) => one !== id))}
                    >
                      Remove
                    </Button>
                  </>
                )}
              </Row>
            ),
          )}
        </List>
      </Section>
      <Section title="Add a model">
        <Input
          type="search"
          aria-label="Search models"
          placeholder="Search models"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
        {words === "" ? null : found.length === 0 ? (
          <Note>Nothing found</Note>
        ) : (
          <List>
            {found.slice(0, 20).map((one) => (
              <Row key={one.id}>
                {about(one.id)}
                <Button size="sm" variant="outline" onClick={() => save([...chosen, one.id])}>
                  Add
                </Button>
              </Row>
            ))}
          </List>
        )}
      </Section>
    </>
  );
}
