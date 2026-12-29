import { CircleDollarSignIcon, PencilIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { api, type Offer, type OtherOffer } from "../shared/api";
import { PriceDialog, priceOf, type Price, type Provider, ProviderSection } from "./provider";
import { StartWith, type Start } from "./start-with";
import { failed, List, Note, Row, Section } from "../shared/parts";

const KINDS: Record<string, string> = {
  image: "Images",
  embeddings: "Embeddings",
  rerank: "Rerank",
  text: "Text",
};

type Models = {
  offered: Offer[];
  chosen: string[];
  others: OtherOffer[];
  more: string[];
  names: Record<string, string>;
  start: Start;
  provider: Provider;
  /** How T3 Code calls them: this and then the id. */
  prefix: string;
  silent: boolean;
};

/** Which models people can choose. */
export function ModelsTab() {
  const [data, setData] = useState<Models>();
  const load = () => api<Models>("admin/models").then(setData);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads from the company's server when the page opens
  useEffect(() => void api<Models>("admin/models").then(setData, failed), []);
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);
  const [pricing, setPricing] = useState<Offer>();
  const [renaming, setRenaming] = useState<{ id: string; name: string }>();
  if (!data) return null;
  const { chosen, more, names, offered, others, start, provider, prefix, silent } = data;
  const own = provider.kind === "custom";
  // One change at a time, because each one sends the whole list. If the new list does not come, nothing more can be changed here.
  const change = async (what: object) => {
    setSaving(true);
    try {
      await api("admin/settings", "PUT", what);
    } catch (error) {
      failed(error);
      setSaving(false);
      return;
    }
    setRenaming(undefined);
    setPricing(undefined);
    await load().then(() => setSaving(false), failed);
  };
  const save = (models: string[], prices?: Record<string, Price>) => change({ models, prices });
  const saveMore = (moreModels: string[]) => void change({ moreModels });
  const words = search.trim().toLowerCase();
  const found = [
    ...offered,
    ...others.filter((other) => !offered.some((one) => one.id === other.id)),
  ].filter(
    (one) =>
      !chosen.includes(one.id) &&
      !more.includes(one.id) &&
      `${one.name} ${one.id}`.toLowerCase().includes(words),
  );
  const aboutOther = (id: string) => {
    const model = others.find((one) => one.id === id);
    return (
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{model?.name ?? id}</span>
        <span className="block truncate text-muted-foreground text-xs">
          {model?.gives.map((kind) => KINDS[kind] ?? kind).join(", ")}
        </span>
      </span>
    );
  };
  const about = (id: string) => {
    const model = offered.find((one) => one.id === id);
    return (
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{names[id] ?? model?.name ?? id}</span>
        {model ? (
          <span className="block truncate text-muted-foreground text-xs tabular-nums">
            {names[id] ? `${model.name} · ` : ""}
            {model.input === null || model.output === null
              ? null
              : priceOf({ input: model.input, output: model.output })}
          </span>
        ) : null}
      </span>
    );
  };
  return (
    <fieldset disabled={saving} className="contents">
      <ProviderSection provider={provider} silent={silent} onChanged={load} />
      <StartWith
        start={start}
        prefix={prefix}
        models={chosen.map((id) => ({
          id,
          name: names[id] ?? offered.find((one) => one.id === id)?.name ?? id,
        }))}
        onChange={(next) =>
          void change(
            next.harness === "opencode"
              ? { start: next, models: [next.model, ...chosen.filter((id) => id !== next.model)] }
              : { start: next },
          )
        }
      />
      {provider.kind === "none" ? null : (
        <>
          <Section
            title="Paid by the company"
            about="Prices are for a million tokens, about 750,000 words."
          >
            <List>
              {chosen.map((id) =>
                renaming?.id === id ? (
                  <Row key={id}>
                    <form
                      className="flex w-full items-center gap-2"
                      onSubmit={(event) => {
                        event.preventDefault();
                        void change({ modelNames: { [id]: renaming.name } });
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
                    {own ? (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Price of ${id}`}
                        title="Price"
                        onClick={() => setPricing(offered.find((one) => one.id === id))}
                      >
                        <CircleDollarSignIcon />
                      </Button>
                    ) : null}
                    {chosen.length > 1 ? (
                      <Button
                        size="sm"
                        variant="ghost-destructive"
                        aria-label={`Remove ${id}`}
                        onClick={() => void save(chosen.filter((one) => one !== id))}
                      >
                        Remove
                      </Button>
                    ) : null}
                  </Row>
                ),
              )}
            </List>
          </Section>
          {more.length > 0 ? (
            <Section title="Not for chats" about="Assistants and other programs can call them.">
              <List>
                {more.map((id) => (
                  <Row key={id}>
                    {aboutOther(id)}
                    <Button
                      size="sm"
                      variant="ghost-destructive"
                      aria-label={`Remove ${id}`}
                      onClick={() => saveMore(more.filter((one) => one !== id))}
                    >
                      Remove
                    </Button>
                  </Row>
                ))}
              </List>
            </Section>
          ) : null}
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
                    {"gives" in one ? aboutOther(one.id) : about(one.id)}
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        "gives" in one
                          ? saveMore([...more, one.id])
                          : own
                            ? setPricing(one)
                            : void save([...chosen, one.id])
                      }
                    >
                      Add
                    </Button>
                  </Row>
                ))}
              </List>
            )}
          </Section>
        </>
      )}
      {pricing ? (
        <PriceDialog
          model={pricing}
          onSave={(price) => save([...new Set([...chosen, pricing.id])], { [pricing.id]: price })}
          onClose={() => setPricing(undefined)}
        />
      ) : null}
    </fieldset>
  );
}
