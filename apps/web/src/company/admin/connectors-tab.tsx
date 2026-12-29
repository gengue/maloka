import { PlugIcon } from "lucide-react";
import { Fragment, useState } from "react";

import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Input } from "../../components/ui/input";
import {
  api,
  type Access,
  type Connector,
  type Group,
  type Known,
  type People,
  Refused,
  type SignInAt,
} from "../shared/api";
import { Look } from "../shared/look";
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

export const ACCESS: Record<Access, string> = {
  account: "Each person signs in",
  key: "Each person adds their own key",
  company: "One key for the whole company",
  shared: "I sign in once, for everyone",
  open: "No key needed",
};
const KINDS: Record<Connector["kind"], string> = { mcp: "", api: "API", cli: "Program" };
// Someone's own: "company" is a key given once, here theirs.
const OWN_ACCESS: [Access, string][] = [
  ["account", "By signing in"],
  ["company", "With a key"],
  ["open", "No key needed"],
];

export function ConnectorsTab() {
  const [all, reload] = useApi<Connector[]>("admin/connectors");
  const [people] = useApi<People>("admin/people");
  const [known] = useApi<Known[]>("admin/connectors/known");
  const [adding, setAdding] = useState<Known | true>();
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
  const readFile = async ([file]: File[]) => {
    if (!file) return;
    try {
      setAdding(await api<Known>("admin/connectors/read", "POST", { text: await file.text() }));
    } catch (error) {
      failed(error);
    }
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
                              KINDS[one.kind],
                              one.family && `One sign-in for all of ${one.family}`,
                              one.family ? "" : ACCESS[one.access],
                              one.groupId === null
                                ? ""
                                : `Only ${people?.groups.find((group) => group.id === one.groupId)?.name ?? "one team"}`,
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
                        {one.access === "shared" && one.people === 0 ? (
                          <Button
                            size="sm"
                            variant="outline"
                            render={<a href={`/company/connectors/${one.id}/sign-in`} />}
                          >
                            Connect
                          </Button>
                        ) : null}
                        {one.access === "shared" && one.people > 0 ? (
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
                        ) : null}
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
          <Categories all={chosen} of={(one) => one.category}>
            {(some) => <Offers list={some} onPick={setAdding} />}
          </Categories>
        </Section>
      ) : null}
      {others.length > 0 ? (
        <Section title={chosen.length > 0 || there.length > 0 ? "More" : "Ready to set up"}>
          <Categories all={others} of={(one) => one.category}>
            {(some) => <Offers list={some} onPick={setAdding} />}
          </Categories>
        </Section>
      ) : null}
      {words && there.length + offers.length === 0 ? <Note>Nothing found.</Note> : null}
      <Section
        title="Something else"
        about="Any MCP server, API or command-line program. If someone gave you a file for it, open the file."
      >
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => setAdding(true)}>
            Add connection
          </Button>
          <PickFiles
            accept=".yaml,.yml"
            label="From a file"
            onPick={(list) => void readFile(list)}
          />
        </div>
      </Section>
      {adding ? (
        <NewConnector
          groups={people?.groups ?? []}
          {...(adding === true ? {} : { known: adding })}
          onClose={() => {
            setAdding(undefined);
            void reload();
          }}
        />
      ) : null}
    </>
  );
}

const Offers = ({ list, onPick }: { list: Known[]; onPick: (one: Known) => void }) => (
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
);

/** For the company or, with own, for whoever adds it. */
export function NewConnector({
  own = false,
  groups = [],
  known,
  onClose,
}: {
  own?: boolean;
  groups?: Group[];
  /** What is already known about it. Only the rest is asked. */
  known?: Known;
  onClose: () => void;
}) {
  const {
    about = "",
    help,
    steps = [],
    parts = [],
    ownAddress,
    selfHosted,
    more = false,
    chosen: _,
    category: _category,
    icon: _icon,
    ...rest
  }: Partial<Known> = known ?? {};
  const { access = "account", env = "", entry = {} } = rest;
  // Only the site is asked, and what comes after it is always the same.
  const path = selfHosted && rest.url ? new URL(rest.url).pathname.replace(/\/$/, "") : "";
  const siteOf = (url: string) => {
    if (!selfHosted) return url;
    const site = url.trim().replace(/\/+$/, "");
    return path && site.endsWith(path) ? site.slice(0, -path.length) : site;
  };
  const [value, setValue] = useState({
    ...BLANK,
    ...rest,
    about,
    url: ownAddress ? "" : siteOf(rest.url ?? ""),
  });
  const [on, setOn] = useState(parts.filter((one) => !one.off && !more).map((one) => one.title));
  /** The other system wants an application made by hand, so it knows who asks. */
  const [application, setApplication] = useState(
    (parts.length > 0 || steps.some((step) => step.includes("{callback}"))) && !more,
  );
  const question = own ? "How do you connect?" : "How do people connect?";
  const possible = ([access]: [Access, string]) =>
    value.kind === "mcp" ||
    (((access !== "account" && access !== "shared") || rest.access === access) &&
      (value.kind !== "cli" || access !== "open"));
  const accesses = (own ? OWN_ACCESS : (Object.entries(ACCESS) as [Access, string][])).filter(
    possible,
  );
  const set = (part: Partial<typeof value>) => setValue({ ...value, ...part });
  const { issuer, authorize, token, revoke } = value.entry;
  /** Its addresses have a place for the company's tenant. */
  const needsTenant =
    !more && [issuer, authorize, token, revoke].some((one) => one?.includes("{tenant}"));
  const address = (
    <Labeled label={value.kind === "cli" && !selfHosted ? "Site it connects to" : "Address"}>
      <Input
        required
        type="url"
        placeholder={
          ownAddress ? rest.url : value.kind === "mcp" ? "https://…/mcp" : "https://api…/v1"
        }
        value={value.url}
        onChange={(event) => set({ url: event.target.value })}
      />
    </Labeled>
  );
  const technical = (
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
          set({
            kind: kind as Connector["kind"],
            access: kind === "mcp" ? "account" : kind === "api" ? "company" : "key",
            env: "",
            entry: {},
            // Back at its own type, what is known about it counts again.
            ...(kind === rest.kind ? { access, env, entry } : {}),
          })
        }
      />
      <Labeled label="Name">
        <Input
          autoFocus={!known}
          required
          maxLength={40}
          value={value.title}
          onChange={(event) => set({ title: event.target.value })}
        />
      </Labeled>
      {ownAddress || selfHosted ? null : address}
      {value.kind === "cli" ? (
        <Labeled label="Variable it reads its key from">
          <Input
            required
            placeholder="GH_TOKEN"
            value={value.env}
            onChange={(event) => set({ env: event.target.value })}
          />
        </Labeled>
      ) : null}
      {value.kind === "api" && !own ? (
        <Labeled label="OpenAPI description (optional)">
          <Input
            type="url"
            placeholder="https://…/openapi.json"
            value={value.spec}
            onChange={(event) => set({ spec: event.target.value })}
          />
        </Labeled>
      ) : null}
      <Question
        label={question}
        value={value.access}
        options={accesses}
        onChange={(access) => set({ access: access as Access })}
      />
      {value.kind !== "cli" && (value.access === "company" || value.access === "key") ? (
        <Labeled label="Header name">
          <Input
            required
            value={value.header}
            onChange={(event) => set({ header: event.target.value })}
          />
        </Labeled>
      ) : null}
    </>
  );
  return (
    <FormDialog
      title={known ? known.title : "New connection"}
      about={about}
      submit="Add"
      disabled={parts.length > 0 && on.length === 0}
      onSubmit={() =>
        api(own ? "connectors" : "admin/connectors", "POST", {
          ...value,
          url: siteOf(value.url) + path,
          parts: parts.filter((one) => on.includes(one.title)),
        }).then(onClose, (error) => {
          if (error instanceof Refused && error.status === 422 && !application)
            setApplication(true);
          else throw error;
        })
      }
      onClose={onClose}
    >
      {steps.length > 0 ? <Steps steps={steps} /> : null}
      {parts.length > 0 ? (
        <fieldset className="flex flex-col gap-2 text-sm">
          <legend className="mb-1.5 font-medium">What to connect</legend>
          {parts.map((part) => (
            <div key={part.title}>
              <label className="flex cursor-pointer items-center gap-3">
                <Checkbox
                  checked={on.includes(part.title)}
                  onCheckedChange={(yes) =>
                    setOn(yes ? [...on, part.title] : on.filter((title) => title !== part.title))
                  }
                />
                <span>
                  {part.title}
                  <span className="text-muted-foreground"> · {part.about}</span>
                </span>
              </label>
              {on.includes(part.title) && part.steps ? (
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
      ) : null}
      {ownAddress || selfHosted ? address : null}
      {known ? (
        <details className="text-sm" hidden={parts.length > 0}>
          <summary className="cursor-pointer text-muted-foreground">Details</summary>
          <div className="flex flex-col gap-4 pt-3">{technical}</div>
        </details>
      ) : (
        technical
      )}
      {needsTenant && (value.access === "account" || value.access === "shared") ? (
        <Labeled label="Tenant (ID or domain)">
          <Input
            required
            value={value.entry.tenant ?? ""}
            onChange={(event) => set({ entry: { ...value.entry, tenant: event.target.value } })}
          />
        </Labeled>
      ) : null}
      {application && (value.access === "account" || value.access === "shared") ? (
        <>
          {steps.some((step) => step.includes("{callback}")) ? null : (
            <>
              <p className="text-sm">
                This service needs an app. Create one there with this redirect address, then paste
                its ID and secret.
              </p>
              <Callback />
            </>
          )}
          <SignInApp entry={value.entry} onChange={(entry) => set({ entry })} />
        </>
      ) : null}
      {help && !more ? (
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
      {more ? (
        <p className="text-muted-foreground text-sm">
          People then connect again on their own page, to allow what is new.
        </p>
      ) : null}
      {groups.length > 0 && !more ? (
        <Question
          label="Who can see it?"
          value={String(value.groupId ?? "")}
          options={[
            ["", "Everyone"],
            ...groups.map((group) => [String(group.id), group.name] as const),
          ]}
          onChange={(id) => set({ groupId: id === "" ? null : Number(id) })}
        />
      ) : null}
    </FormDialog>
  );
}

export const Callback = () => (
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

export const Steps = ({ steps }: { steps: string[] }) => (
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
  entry,
  onChange,
}: {
  entry: SignInAt;
  onChange: (entry: SignInAt) => void;
}) => (
  <>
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

const BLANK = {
  kind: "mcp" as Connector["kind"],
  title: "",
  url: "",
  access: "account" as Access,
  header: "Authorization",
  key: "",
  env: "",
  spec: "",
  entry: {} as Known["entry"],
  groupId: null as number | null,
};
