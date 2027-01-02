import { PlugIcon } from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";

import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import {
  api,
  type Access,
  type CompanyConnector,
  type Group,
  type Known,
  Refused,
  type SignInAt,
  type Team,
} from "../shared/api";
import { Look } from "../shared/look";
import { TeamQuestion } from "./people";
import {
  Categories,
  Choice,
  copy,
  count,
  failed,
  families,
  FormDialog,
  Labeled,
  List,
  Note,
  PickFiles,
  Question,
  Row,
  Search,
  Section,
  useApi,
  NotConnected,
} from "../shared/parts";

/** How people connect. */
export const WAYS: [Access, string][] = [
  ["account", "Each person signs in"],
  ["key", "Each person adds their own key"],
  ["company", "One key for the whole company"],
  ["shared", "I sign in once, for everyone"],
  ["open", "No key needed"],
];
export const ACCESS = new Map(WAYS);
// Someone's own: "company" is a key given once, here theirs.
const OWN_WAYS: [Access, string][] = [
  ["account", "By signing in"],
  ["company", "With a key"],
  ["open", "No key needed"],
];
export const signsIn = (access: Access) => access === "account" || access === "shared";

/** What the lists call each kind, how people connect to a new one, and how its address looks. */
const KINDS: Record<
  Known["kind"],
  Record<"name" | "address" | "example", string> & { access: Access }
> = {
  mcp: { name: "", access: "account", address: "Address", example: "https://…/mcp" },
  api: { name: "API", access: "company", address: "Address", example: "https://api…/v1" },
  cli: {
    name: "Program",
    access: "key",
    address: "Site it connects to",
    example: "https://api…/v1",
  },
};
type Part = NonNullable<Known["parts"]>[number];
/** One that nothing is known about yet. */
const NEW: Known = { title: "", about: "", kind: "mcp", url: "", access: "account", entry: {} };

export function ConnectorsTab() {
  const [all, reload] = useApi<CompanyConnector[]>("admin/connectors");
  const [teams] = useApi<Team[]>("teams");
  const [known] = useApi<Known[]>("admin/connectors/known");
  const [adding, setAdding] = useState<Known>();
  const [text, setText] = useState("");
  if (!all) return null;
  const connectors = all.filter((one) => !one.command); // those have a page of their own
  const words = text.trim().toLowerCase();
  const fits = (...said: string[]) => said.join(" ").toLowerCase().includes(words);
  const there = families(connectors).filter(([name, parts]) =>
    fits(name, ...parts.flatMap((one) => [one.title, one.category ?? ""])),
  );
  const isThere = (one: Known) =>
    connectors.some((other) =>
      [other.title, other.family, other.url].some((said) => said === one.title || said === one.url),
    );
  /** What is not in use yet: all of it, or the parts that a system still has. */
  const left = (one: Known): Known[] => {
    if (!isThere(one)) return [one];
    if (!connectors.some((other) => other.family === one.title)) return [];
    const parts = (one.parts ?? []).filter(
      (part) => !connectors.some((other) => other.title === part.title),
    );
    const about = `Add ${parts.map((part) => part.title).join(", ")}`;
    return parts.length > 0 ? [{ ...one, about, parts, steps: [], more: true }] : [];
  };
  const offers = (known ?? [])
    .flatMap(left)
    .filter((one) =>
      fits(
        one.title,
        one.about,
        one.category ?? "",
        ...(one.parts ?? []).map((part) => part.title),
      ),
    );
  const chosen = offers.filter((one) => one.chosen);
  const others = offers.filter((one) => !one.chosen);
  const close = () => {
    setAdding(undefined);
    void reload();
  };
  return (
    <>
      <NotConnected />
      <Search label="Search connections" value={text} onChange={setText} />
      {there.length > 0 ? (
        <Section title="In use">
          <Categories all={there} of={([, [one]]) => one.category}>
            {(some) => (
              <List>
                {some.map(([name, parts]) => (
                  <Fragment key={name}>
                    {parts.map((one) => (
                      <Row key={one.id}>
                        <Look icon={one.icon} name={name} fallback={PlugIcon} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium">{one.title}</p>
                          <p className="truncate text-muted-foreground text-xs">
                            {[
                              KINDS[one.kind].name,
                              one.family
                                ? `One sign-in for all of ${one.family}`
                                : ACCESS.get(one.access),
                              one.groupId === null
                                ? ""
                                : `Only ${teams?.find((team) => team.id === one.groupId)?.name ?? "one team"}`,
                              one.access === "account" || one.access === "key"
                                ? one.people === 0
                                  ? "Nobody connected yet"
                                  : `${count(one.people)} connected`
                                : "",
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        </div>
                        {one.access !== "shared" ? null : one.people === 0 ? (
                          <SignIn id={one.id} />
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              confirm(
                                `Disconnect ${one.family || one.title}? Nobody can use it until an administrator connects it again.`,
                              ) &&
                              void api(`connectors/${one.id}/key`, "DELETE").then(reload, failed)
                            }
                          >
                            Disconnect
                          </Button>
                        )}
                        <Remove one={one} reload={reload} />
                      </Row>
                    ))}
                  </Fragment>
                ))}
              </List>
            )}
          </Categories>
        </Section>
      ) : null}
      {chosen.length > 0 ? (
        <Section title="Chosen for your company" about="Ready to set up.">
          <Offers all={chosen} onPick={setAdding} />
        </Section>
      ) : null}
      {others.length > 0 ? (
        <Section title={chosen.length > 0 || there.length > 0 ? "More" : "Ready to set up"}>
          <Offers all={others} onPick={setAdding} />
        </Section>
      ) : null}
      {words && there.length + offers.length === 0 ? <Note>Nothing found.</Note> : null}
      <Section
        title="Something else"
        about="Any MCP server, API or command-line program. If someone gave you a file for it, open the file."
      >
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setAdding(NEW)}>
            Add connection
          </Button>
          <PickFiles
            accept=".yaml,.yml"
            label="From a file"
            onPick={([file]) =>
              void file
                ?.text()
                .then((text) => api<Known>("admin/connectors/read", "POST", { text }))
                .then(setAdding, failed)
            }
          />
        </div>
      </Section>
      {!adding ? null : adding.more ? (
        <MoreParts known={adding} onClose={close} />
      ) : (
        <NewConnector groups={teams ?? []} known={adding} onClose={close} />
      )}
    </>
  );
}

/** For the one sign-in that everyone uses. */
export const SignIn = ({ id }: { id: number }) => (
  <Button size="sm" variant="outline" render={<a href={`/company/connectors/${id}/sign-in`} />}>
    Connect
  </Button>
);

export const Remove = ({ one, reload }: { one: CompanyConnector; reload: () => Promise<void> }) => (
  <Button
    size="sm"
    variant="ghost-destructive"
    aria-label={`Remove: ${one.title}`}
    onClick={() =>
      confirm(`Remove ${one.title} for everyone?`) &&
      void api(`admin/connectors/${one.id}`, "DELETE").then(reload, failed)
    }
  >
    Remove
  </Button>
);

const Offers = ({ all, onPick }: { all: Known[]; onPick: (one: Known) => void }) => (
  <Categories all={all} of={(one) => one.category}>
    {(list) => (
      <ul className="grid gap-3 sm:grid-cols-2">
        {list.map((one) => (
          <li key={one.title}>
            <button
              type="button"
              className="company-lift flex h-full w-full cursor-pointer items-start gap-3.5 rounded-2xl border bg-card p-4 text-left focus-visible:outline-2 focus-visible:outline-ring"
              onClick={() => onPick(one)}
            >
              <Look icon={one.icon} name={one.title} fallback={PlugIcon} className="size-10" />
              <span className="min-w-0">
                <span className="block font-semibold text-sm">{one.title}</span>
                <span className="block text-muted-foreground text-sm">{one.about}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    )}
  </Categories>
);

/** What is sent, with what is known already. */
const formOf = ({
  title,
  about,
  kind,
  url,
  access,
  header = "Authorization",
  env = "",
  spec = "",
  entry,
}: Known) => ({
  title,
  about,
  kind,
  url,
  access,
  header,
  env,
  spec,
  entry,
  key: "",
  groupId: null as number | null,
});

/** The parts that a system still has. They share its sign-in, so nothing else is asked. */
function MoreParts({ known, onClose }: { known: Known; onClose: () => void }) {
  const [parts, setParts] = useState<Part[]>([]);
  return (
    <FormDialog
      title={known.title}
      about={known.about}
      submit="Add"
      disabled={parts.length === 0}
      onSubmit={() => api("admin/connectors", "POST", { ...formOf(known), parts }).then(onClose)}
      onClose={onClose}
    >
      <PickParts all={known.parts ?? []} value={parts} onChange={setParts} />
      <p className="text-muted-foreground text-sm">
        People then connect again on their own page, to allow what is new.
      </p>
    </FormDialog>
  );
}

const PickParts = ({
  all,
  value,
  onChange,
}: {
  all: Part[];
  value: Part[];
  onChange: (parts: Part[]) => void;
}) =>
  all.length === 0 ? null : (
    <fieldset className="flex flex-col gap-2 text-sm">
      <legend className="mb-1.5 font-medium">What to connect</legend>
      {all.map((part) => (
        <div key={part.title}>
          <label className="flex cursor-pointer items-center gap-3">
            <Checkbox
              checked={value.includes(part)}
              onCheckedChange={(yes) =>
                onChange(all.filter((one) => (one === part ? yes : value.includes(one))))
              }
            />
            <span>
              {part.title}
              <span className="text-muted-foreground"> · {part.about}</span>
            </span>
          </label>
          {value.includes(part) && part.steps ? (
            <ul className="list-disc space-y-1 py-1 pl-11 text-muted-foreground">
              {part.steps.map((step) => (
                <li key={step}>
                  <Step text={step} />
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ))}
    </fieldset>
  );

/** Of one that can be on a company's own site only that is asked: what comes after it is always the same. */
const pathOf = ({ selfHosted, url }: Known) =>
  selfHosted ? new URL(url).pathname.replace(/\/$/, "") : "";
const siteOf = (known: Known, url: string) => {
  if (!known.selfHosted) return url;
  const site = url.trim().replace(/\/+$/, "");
  const path = pathOf(known);
  return path && site.endsWith(path) ? site.slice(0, -path.length) : site;
};

type Form = ReturnType<typeof formOf>;

/** What most people need not know of one that is known already. */
function Technical({
  own,
  known,
  value,
  address,
  onChange,
}: {
  own: boolean;
  known: Known;
  value: Form;
  address: ReactNode;
  onChange: (part: Partial<Form>) => void;
}) {
  const blank = known === NEW;
  const first = formOf(known);
  const ways = (own ? OWN_WAYS : WAYS).filter(([access]) => {
    if (value.kind === "mcp") return true;
    if (signsIn(access)) return !blank && known.access === access;
    return value.kind !== "cli" || access !== "open";
  });
  return (
    <>
      <Choice
        label="Type"
        value={value.kind}
        options={[
          ["mcp", "Tools (MCP)"],
          ["api", "API"],
          ...(own ? [] : [["cli", "Command-line program"] as const]),
        ]}
        onChange={(kind) =>
          // Back at its own type, what is known about it counts again.
          onChange(
            kind === first.kind
              ? { kind, access: first.access, env: first.env, entry: first.entry }
              : { kind, access: KINDS[kind].access, env: "", entry: {} },
          )
        }
      />
      <Labeled label="Name">
        <Input
          autoFocus={blank}
          required
          maxLength={40}
          value={value.title}
          onChange={(event) => onChange({ title: event.target.value })}
        />
      </Labeled>
      {address}
      {value.kind === "cli" ? (
        <Labeled label="Variable it reads its key from">
          <Input
            required
            placeholder="GH_TOKEN"
            value={value.env}
            onChange={(event) => onChange({ env: event.target.value })}
          />
        </Labeled>
      ) : null}
      {value.kind === "api" && !own ? (
        <Labeled label="OpenAPI description (optional)">
          <Input
            type="url"
            placeholder="https://…/openapi.json"
            value={value.spec}
            onChange={(event) => onChange({ spec: event.target.value })}
          />
        </Labeled>
      ) : null}
      <Question
        label={own ? "How do you connect?" : "How do people connect?"}
        value={value.access}
        options={ways}
        onChange={(access) => onChange({ access })}
      />
      {value.kind !== "cli" && (value.access === "company" || value.access === "key") ? (
        <Labeled label="Header name">
          <Input
            required
            value={value.header}
            onChange={(event) => onChange({ header: event.target.value })}
          />
        </Labeled>
      ) : null}
    </>
  );
}

/** For the company or, with own, for whoever adds it. */
export function NewConnector({
  own = false,
  groups = [],
  known = NEW,
  onClose,
}: {
  own?: boolean;
  groups?: Pick<Group, "id" | "name">[];
  /** What is already known about it. Only the rest is asked. */
  known?: Known;
  onClose: () => void;
}) {
  const { help, steps = [], parts = [], ownAddress, selfHosted } = known;
  const blank = known === NEW;
  const [value, setValue] = useState({
    ...formOf(known),
    url: ownAddress ? "" : siteOf(known, known.url),
  });
  const [chosen, setChosen] = useState(parts.filter((one) => !one.off));
  const explained = steps.some((step) => step.includes("{callback}"));
  /** The other system wants an application made by hand, so it knows who asks. */
  const [application, setApplication] = useState(parts.length > 0 || explained);
  const set = (part: Partial<typeof value>) => setValue({ ...value, ...part });
  const address = (
    <Labeled label={selfHosted ? "Address" : KINDS[value.kind].address}>
      <Input
        required
        type="url"
        placeholder={ownAddress ? known.url : KINDS[value.kind].example}
        value={value.url}
        onChange={(event) => set({ url: event.target.value })}
      />
    </Labeled>
  );
  const { issuer, authorize, token, revoke } = value.entry;
  /** Its addresses have a place for the company's tenant. */
  const needsTenant = [issuer, authorize, token, revoke].some((one) => one?.includes("{tenant}"));
  const asksSite = ownAddress || selfHosted;
  const technical = (
    <Technical
      own={own}
      known={known}
      value={value}
      address={asksSite ? null : address}
      onChange={set}
    />
  );
  return (
    <FormDialog
      title={blank ? "New connection" : known.title}
      about={known.about}
      submit="Add"
      disabled={parts.length > 0 && chosen.length === 0}
      onSubmit={() =>
        api(own ? "connectors" : "admin/connectors", "POST", {
          ...value,
          url: siteOf(known, value.url) + pathOf(known),
          parts: chosen,
        }).then(onClose, (error) => {
          if (error instanceof Refused && error.status === 422 && !application)
            setApplication(true);
          else throw error;
        })
      }
      onClose={onClose}
    >
      <Steps steps={steps} />
      <PickParts all={parts} value={chosen} onChange={setChosen} />
      {asksSite ? address : null}
      {blank ? (
        technical
      ) : (
        <details className="text-sm" hidden={parts.length > 0}>
          <summary className="cursor-pointer text-muted-foreground">Details</summary>
          <div className="flex flex-col gap-4 pt-3">{technical}</div>
        </details>
      )}
      {signsIn(value.access) ? (
        <>
          {needsTenant ? (
            <Labeled label="Tenant (ID or domain)">
              <Input
                required
                value={value.entry.tenant ?? ""}
                onChange={(event) => set({ entry: { ...value.entry, tenant: event.target.value } })}
              />
            </Labeled>
          ) : null}
          {application ? (
            <SignInApp
              how={
                explained
                  ? ""
                  : "This service needs an app. Create one there with this redirect address, then paste its ID and secret."
              }
              entry={value.entry}
              onChange={(entry) => set({ entry })}
            />
          ) : null}
        </>
      ) : null}
      {help ? (
        <a className="self-start text-sm underline" href={help} target="_blank" rel="noreferrer">
          {steps.length > 0 ? "More help" : "Where to get it"}
        </a>
      ) : null}
      {value.access === "company" ? (
        <Labeled label="Key">
          <Input
            required
            type="password"
            autoComplete="off"
            value={value.key}
            onChange={(event) => set({ key: event.target.value })}
          />
        </Labeled>
      ) : null}
      {groups.length > 0 ? (
        <TeamQuestion
          label="Who can see it?"
          teams={groups}
          value={value.groupId}
          onChange={(groupId) => set({ groupId })}
        />
      ) : null}
    </FormDialog>
  );
}

const Callback = () => (
  <span className="my-1.5 flex gap-2">
    <Input readOnly aria-label="Redirect address" value={CALLBACK} />
    <Button type="button" variant="outline" onClick={() => void copy(CALLBACK)}>
      Copy
    </Button>
  </span>
);

/** A step, with its links to click and our address to copy. */
const Step = ({ text }: { text: string }) =>
  text.split(/(\{callback\}|https:\/\/\S+)/).map((piece) =>
    piece === "{callback}" ? (
      <Callback key={piece} />
    ) : piece.startsWith("https://") ? (
      <a
        key={piece}
        className="underline"
        href={piece.replaceAll("{callback}", encodeURIComponent(CALLBACK))}
        target="_blank"
        rel="noreferrer"
      >
        Open
      </a>
    ) : (
      piece
    ),
  );

export const Steps = ({ steps }: { steps: string[] }) =>
  steps.length === 0 ? null : (
    <ol className="list-decimal space-y-2 pl-5 text-sm">
      {steps.map((step) => (
        <li key={step}>
          <Step text={step} />
        </li>
      ))}
    </ol>
  );

/** What the other system gave for the application made there. */
export const SignInApp = ({
  how,
  entry,
  onChange,
}: {
  /** How to make it, with our address. Empty if its steps say so. */
  how: string;
  entry: SignInAt;
  onChange: (entry: SignInAt) => void;
}) => (
  <>
    {how ? (
      <>
        <p className="text-sm">{how}</p>
        <Callback />
      </>
    ) : null}
    <Labeled label="Client ID">
      <Input
        required
        value={entry.clientId ?? ""}
        onChange={(event) => onChange({ ...entry, clientId: event.target.value })}
      />
    </Labeled>
    <Labeled label="Client secret">
      <Input
        type="password"
        autoComplete="off"
        value={entry.clientSecret ?? ""}
        onChange={(event) => onChange({ ...entry, clientSecret: event.target.value })}
      />
    </Labeled>
  </>
);

const CALLBACK = `${location.origin}/connected`;
