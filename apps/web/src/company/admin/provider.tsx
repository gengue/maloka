import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import { api, type Offer } from "../shared/api";
import { me } from "../shared/me";
import { FormDialog, Labeled, List, Note, Question, Row, Search, Section } from "../shared/parts";

export type Provider = {
  kind: (typeof KINDS)[number][0];
  url: string;
  /** Whether there is a key. Nobody can read it. */
  key: boolean;
  /** Whether the server was set up with one for OpenRouter. */
  openRouterKey: boolean;
};
/** USD for a million tokens. */
export type Price = { input: number; output: number };

const KINDS = [
  ["openrouter", "OpenRouter"],
  ["openai", "OpenAI"],
  ["anthropic", "Anthropic"],
  ["google", "Gemini"],
  ["custom", "Another address"],
  ["none", "Nobody: each person uses their own account"],
] as const;

/** Who answers for the company, and is paid by it. */
export function ProviderSection({
  provider,
  silent,
  onChanged,
}: {
  provider: Provider;
  /** It did not answer now. */
  silent: boolean;
  onChanged: () => Promise<void>;
}) {
  const [changing, setChanging] = useState(false);
  const { kind, url } = provider;
  return (
    <Section title="Provider">
      <List>
        <Row>
          <div className="min-w-0 flex-1">
            <p className="font-medium">
              {kind === "none"
                ? "Each person uses their own account"
                : KINDS.find(([one]) => one === kind)?.[1]}
            </p>
            {kind === "none" ? (
              <p className="text-muted-foreground text-xs">
                Off: chat apps, webhooks, emails, API keys, bots’ and skills’ drafts, and learning
                from chats.
              </p>
            ) : null}
            {url ? <p className="truncate text-muted-foreground text-xs">{url}</p> : null}
            {silent ? <p className="text-destructive text-xs">It does not answer.</p> : null}
          </div>
          <Button size="sm" variant="outline" onClick={() => setChanging(true)}>
            Change
          </Button>
        </Row>
      </List>
      {changing ? (
        <ChangeProvider
          now={provider}
          onClose={() => setChanging(false)}
          onSaved={async () => {
            setChanging(false);
            await onChanged();
          }}
        />
      ) : null}
    </Section>
  );
}

type Choosing = { offered: Offer[]; models: string[]; prices: Record<string, Price> };

function ChangeProvider({
  now,
  onClose,
  onSaved,
}: {
  now: Provider;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [kind, setKind] = useState(now.kind);
  const [url, setUrl] = useState(now.url);
  const [key, setKey] = useState("");
  /** The second step: what this provider has. */
  const [choosing, setChoosing] = useState<Choosing>();
  const [search, setSearch] = useState("");
  const asked = { kind, url: kind === "custom" ? url : "", key };
  const hasKey =
    kind === now.kind && url.trim() === now.url
      ? now.key
      : kind === "openrouter" && now.openRouterKey;
  const look = async () => {
    const { offered, chosen } = await api<{ offered: Offer[]; chosen: string[] }>(
      "admin/provider",
      "POST",
      asked,
    );
    const prices = Object.fromEntries(
      offered.flatMap(({ id, input, output }) =>
        input === null || output === null ? [] : [[id, { input, output }]],
      ),
    );
    setChoosing({ offered, models: chosen, prices });
  };
  const save = async (models: string[], prices: Record<string, Price>) => {
    await api("admin/provider", "PUT", {
      ...asked,
      models,
      ...(kind === "custom"
        ? { prices: Object.fromEntries(models.map((id) => [id, prices[id] ?? FREE])) }
        : {}),
    });
    me.ai = kind !== "none";
    await onSaved();
  };
  if (choosing) {
    const { offered, models, prices } = choosing;
    const words = search.trim().toLowerCase();
    const shown = offered
      .filter(({ id, name }) => `${name} ${id}`.toLowerCase().includes(words))
      .toSorted((a, b) => Number(models.includes(b.id)) - Number(models.includes(a.id)))
      .slice(0, 50);
    return (
      <FormDialog
        title="Models"
        about="The first one you choose is the default. Prices are for a million tokens."
        submit="Save"
        disabled={models.length === 0}
        className="max-w-xl"
        instead="Back"
        onInstead={() => setChoosing(undefined)}
        onSubmit={() => save(models, prices)}
        onClose={onClose}
      >
        <div className="flex flex-col gap-3">
          <Search label="Search models" value={search} onChange={setSearch} />
          {shown.length === 0 ? <Note>Nothing found</Note> : null}
          <List>
            {shown.map(({ id, name }) => {
              const on = models.includes(id);
              const price = prices[id];
              return (
                <Row key={id}>
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                    <Checkbox
                      checked={on}
                      onCheckedChange={(yes) =>
                        setChoosing({
                          ...choosing,
                          models: yes ? [...models, id] : models.filter((one) => one !== id),
                        })
                      }
                    />
                    <span className="truncate">{name}</span>
                    {models[0] === id ? (
                      <span className="text-muted-foreground text-xs">Default</span>
                    ) : null}
                  </label>
                  {kind !== "custom" && price ? (
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {priceOf(price)}
                    </span>
                  ) : null}
                  {kind === "custom" && on ? (
                    <PriceFields
                      name={name}
                      price={price ?? FREE}
                      onChange={(to) =>
                        setChoosing({ ...choosing, prices: { ...prices, [id]: to } })
                      }
                    />
                  ) : null}
                </Row>
              );
            })}
          </List>
        </div>
      </FormDialog>
    );
  }
  return (
    <FormDialog
      title="Provider"
      submit={kind === "none" ? "Save" : "Next"}
      onSubmit={kind === "none" ? () => save([], {}) : look}
      onClose={onClose}
    >
      <div className="flex flex-col gap-4">
        <Question
          label="Provider"
          value={kind}
          options={KINDS}
          onChange={(to) => {
            setKind(to);
            setKey("");
          }}
        />
        {kind === "custom" ? (
          <Labeled label="Address">
            <Input
              required
              type="url"
              placeholder="https://models.example.com/v1"
              value={url}
              onChange={(event) => setUrl(event.target.value)}
            />
          </Labeled>
        ) : null}
        {kind === "none" ? (
          <p className="text-muted-foreground text-sm">
            This turns off chat apps, webhooks, emails, API keys, bots’ and skills’ drafts, and
            learning from chats.
          </p>
        ) : (
          <Labeled label="Key">
            <Input
              type="password"
              autoComplete="off"
              required={!hasKey && kind !== "custom"}
              placeholder={
                hasKey ? "The one that is there" : kind === "custom" ? "If it needs one" : ""
              }
              value={key}
              onChange={(event) => setKey(event.target.value)}
            />
          </Labeled>
        )}
      </div>
    </FormDialog>
  );
}

const FREE: Price = { input: 0, output: 0 };

export const priceOf = ({ input, output }: Price) =>
  `$${input.toFixed(2)} in, $${output.toFixed(2)} out`;

function PriceFields({
  name,
  price,
  onChange,
}: {
  name: string;
  price: Price;
  onChange: (price: Price) => void;
}) {
  return (
    <span className="flex items-center gap-2 text-muted-foreground text-xs">
      {(["input", "output"] as const).map((part) => (
        <label key={part} className="flex items-center gap-1">
          $
          <Input
            required
            type="number"
            min={0}
            step="any"
            className="w-20"
            aria-label={`${name}, ${part}`}
            value={Number.isNaN(price[part]) ? "" : price[part]}
            onChange={(event) => onChange({ ...price, [part]: event.target.valueAsNumber })}
          />
          {part === "input" ? "in" : "out"}
        </label>
      ))}
    </span>
  );
}

/** What a model of the company's own address costs, which only the company knows. */
export function PriceDialog({
  model,
  onSave,
  onClose,
}: {
  model: Offer;
  onSave: (price: Price) => Promise<void>;
  onClose: () => void;
}) {
  const [price, setPrice] = useState<Price>({
    input: model.input ?? 0,
    output: model.output ?? 0,
  });
  return (
    <FormDialog
      title={model.name}
      about="What a million tokens cost."
      submit="Save"
      onSubmit={() => onSave(price)}
      onClose={onClose}
    >
      <PriceFields name={model.name} price={price} onChange={setPrice} />
    </FormDialog>
  );
}

/** On the pages of what only works with a model that the company pays for. */
export const NoModel = () => (
  <p className="text-muted-foreground text-sm">
    Off until the company has a{" "}
    <Link to="/admin" hash="models" className="underline">
      model provider
    </Link>
    .
  </p>
);
