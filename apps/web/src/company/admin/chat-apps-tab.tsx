import { MessagesSquareIcon } from "lucide-react";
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
import { Input } from "../../components/ui/input";
import { Switch } from "../../components/ui/switch";
import { api, type Catalog, type Channel } from "../shared/api";
import { Look } from "../shared/look";
import { me } from "../shared/me";
import {
  Choice,
  copy,
  Empty,
  failed,
  Labeled,
  List,
  Note,
  PickFiles,
  Row,
  useApi,
} from "../shared/parts";
import { when } from "../shared/format";

const SERVICES = { google: "Google Chat", clickup: "ClickUp", email: "Email" };
const LOGOS = { google: "logo:googlechat", clickup: "logo:clickup", email: "glyph:mail" };
const MAIL = { address: "", password: "", imap: "", smtp: "", checker: "" };

/** Where a team space's assistant answers besides here. */
export function ChatAppsTab() {
  const [channels, reload] = useApi<Channel[]>("admin/channels");
  const [adding, setAdding] = useState(false);
  if (!channels) return null;
  return (
    <>
      <div className="flex">
        <Button size="sm" onClick={() => setAdding(true)}>
          Connect
        </Button>
      </div>
      {channels.length === 0 ? (
        <Empty icon={MessagesSquareIcon} title="Nothing here yet">
          Connect one, and people can ask without opening this page.
        </Empty>
      ) : (
        <List>
          {channels.map((one) => (
            <Row key={one.id}>
              <Look icon={LOGOS[one.kind]} name={one.title} />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{one.title}</p>
                <p className="truncate text-muted-foreground text-xs">
                  {[
                    SERVICES[one.kind],
                    one.space || "Everyone",
                    one.bot,
                    Date.parse(one.lastAt) > 0
                      ? `Last message: ${when(one.lastAt)}`
                      : "No messages yet",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {one.note ? <p className="text-destructive text-xs">{one.note}</p> : null}
              </div>
              {one.kind === "google" ? (
                <Button size="sm" variant="outline" onClick={() => void copy(one.address)}>
                  Copy address
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="ghost-destructive"
                aria-label={`Disconnect: ${one.title}`}
                onClick={() =>
                  confirm(`Disconnect ${one.title}?`) &&
                  void api(`admin/channels/${one.id}`, "DELETE").then(reload, failed)
                }
              >
                Disconnect
              </Button>
            </Row>
          ))}
        </List>
      )}
      {adding ? (
        <NewChatApp
          onClose={() => {
            setAdding(false);
            void reload();
          }}
        />
      ) : null}
    </>
  );
}

function NewChatApp({ onClose }: { onClose: () => void }) {
  const [catalog] = useApi<Catalog>("catalog");
  const spaces = me.spaces.filter((space) => space.role === "owner");
  const [value, setValue] = useState({
    kind: "google" as Channel["kind"],
    title: "",
    key: "",
    workspace: "",
    spaceId: spaces[0]?.id ?? 0,
    itemId: null as number | null,
    membersOnly: false,
    mail: MAIL,
  });
  const [ours, setOurs] = useState(true); // a Google mailbox, whose servers are known
  const email = value.kind === "email";
  const [file, setFile] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (part: Partial<typeof value>) => setValue({ ...value, ...part });
  const setMail = (part: Partial<typeof MAIL>) => set({ mail: { ...value.mail, ...part } });
  const bots = catalog?.items.filter((item) => item.kind === "bot" && item.revision > 0) ?? [];
  const local = location.protocol !== "https:";
  return (
    <Dialog open onOpenChange={(open) => open || onClose()}>
      <DialogPopup>
        <form
          className="contents"
          onSubmit={(event) => {
            event.preventDefault();
            setBusy(true);
            api("admin/channels", "POST", value).then(onClose, (error) => {
              setBusy(false);
              failed(error);
            });
          }}
        >
          <DialogHeader>
            <DialogTitle>Connect an app</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            {spaces.length === 0 && !email ? (
              <Note>Create a team space first. Its assistant answers.</Note>
            ) : null}
            <Choice
              label="App"
              value={value.kind}
              options={Object.entries(SERVICES)}
              onChange={(kind) => {
                setFile("");
                setOurs(true);
                set({ kind: kind as Channel["kind"], key: "", workspace: "", mail: MAIL });
              }}
            />
            <Labeled label="Name">
              <Input
                autoFocus
                required
                maxLength={80}
                value={value.title}
                onChange={(event) => set({ title: event.target.value })}
              />
            </Labeled>
            {value.kind === "google" ? (
              <div className="flex items-center gap-3 text-sm">
                <span className="flex-1 truncate font-medium">{file || "Service account key"}</span>
                <PickFiles
                  label="Choose file"
                  accept=".json"
                  onPick={([picked]) =>
                    void picked?.text().then((key) => {
                      setFile(picked.name);
                      setValue((now) => ({ ...now, key }));
                    }, failed)
                  }
                />
              </div>
            ) : email ? (
              <>
                <Labeled label="Email address of the assistant">
                  <Input
                    required
                    type="email"
                    autoComplete="off"
                    value={value.mail.address}
                    onChange={(event) => setMail({ address: event.target.value })}
                  />
                </Labeled>
                <Labeled label={ours ? "App password" : "Password"}>
                  <Input
                    required
                    type="password"
                    autoComplete="new-password"
                    value={value.mail.password}
                    onChange={(event) => setMail({ password: event.target.value })}
                  />
                </Labeled>
                <Choice
                  label="Mail provider"
                  value={ours ? "google" : "other"}
                  options={[
                    ["google", "Google"],
                    ["other", "Another provider"],
                  ]}
                  onChange={(which) => {
                    setOurs(which === "google");
                    setMail({ imap: "", smtp: "", checker: "" });
                  }}
                />
                {ours
                  ? null
                  : (
                      [
                        ["imap", "Incoming server (IMAP)", "imap.example.com"],
                        ["smtp", "Outgoing server (SMTP)", "smtp.example.com"],
                        [
                          "checker",
                          "First word of Authentication-Results in a received email",
                          "mx.example.com",
                        ],
                      ] as const
                    ).map(([field, label, example]) => (
                      <Labeled key={field} label={label}>
                        <Input
                          required
                          placeholder={example}
                          value={value.mail[field]}
                          onChange={(event) => setMail({ [field]: event.target.value })}
                        />
                      </Labeled>
                    ))}
                <p className="text-muted-foreground text-xs">
                  Everyone who writes there gets an answer from their own assistant.
                </p>
              </>
            ) : (
              <>
                <Labeled label="API token of the ClickUp user that answers">
                  <Input
                    required
                    type="password"
                    autoComplete="off"
                    value={value.key}
                    onChange={(event) => set({ key: event.target.value })}
                  />
                </Labeled>
                <Labeled label="Workspace, if there are several">
                  <Input
                    value={value.workspace}
                    onChange={(event) => set({ workspace: event.target.value })}
                  />
                </Labeled>
              </>
            )}
            {spaces.length > 0 && !email ? (
              <div className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium">Which team space answers?</span>
                <Choice
                  label="Which team space answers?"
                  value={String(value.spaceId)}
                  options={spaces.map((space) => [String(space.id), space.name] as const)}
                  onChange={(id) => set({ spaceId: Number(id) })}
                />
              </div>
            ) : null}
            {bots.length > 0 ? (
              <div className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium">Bot</span>
                <Choice
                  label="Bot"
                  value={String(value.itemId ?? "")}
                  options={[
                    ["", "None"],
                    ...bots.map((bot) => [String(bot.id), bot.title] as const),
                  ]}
                  onChange={(id) => set({ itemId: id === "" ? null : Number(id) })}
                />
              </div>
            ) : null}
            {email ? null : (
              <label className="flex items-center gap-3 text-sm">
                <span className="flex-1 font-medium">Only members of the team space can ask</span>
                <Switch
                  checked={value.membersOnly}
                  onCheckedChange={(membersOnly) => set({ membersOnly })}
                />
              </label>
            )}
            {local && !email ? (
              <p className="text-muted-foreground text-xs">
                These services can only reach a public https address, and this one is not.
              </p>
            ) : null}
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={busy || (!email && (spaces.length === 0 || value.key === ""))}
            >
              Connect
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
