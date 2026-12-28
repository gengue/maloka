import {
  AppWindowIcon,
  FileTextIcon,
  MessageCircleIcon,
  PanelsTopLeftIcon,
  Share2Icon,
} from "lucide-react";
import { type ReactNode, useState } from "react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { api, type Shared, type Shares, type Team } from "../shared/api";
import { AppSettings } from "./app-settings";
import { when } from "../shared/format";
import { me } from "../shared/me";
import {
  copy,
  done,
  Empty,
  failed,
  List,
  nameOf,
  Row,
  Section,
  Tile,
  useApi,
} from "../shared/parts";
import { Audiences } from "./share-dialog";
import { AUDIENCE, shareLink } from "./sharing";

/** Copies of files and chats behind a link: one's own and those of others. */
export function SharedList() {
  const [shares, reload] = useApi<Shares>("shares");
  const [teams] = useApi<Team[]>("teams");
  const [changing, setChanging] = useState<Shared>();
  if (!shares) return null;
  const { mine, others, needs } = shares;
  if (mine.length + others.length === 0) {
    return (
      <Empty icon={Share2Icon} title="Nothing has a link yet">
        Ask the assistant for a page, such as a report, or for an app that keeps what people enter.
        Files and chats get a link with Share in their menu.
      </Empty>
    );
  }
  return (
    <>
      {mine.length > 0 ? (
        <Section title={me.space ? "Shared by this team space" : "Shared by you"}>
          <List>
            {mine.map((one) => (
              <Row key={one.id}>
                <Tile icon={KINDS[one.kind][0]} name={one.title} hue={KINDS[one.kind][1]} />
                <Title id={one.id} title={one.title}>
                  {one.access === "people"
                    ? one.people.map((who) => nameOf(who, teams ?? [])).join(", ")
                    : AUDIENCE[one.access]}
                </Title>
                {needs[one.id] === "off" ? <Badge variant="secondary">Off</Badge> : null}
                {needs[one.id] === "allow" ? <Badge variant="warning">Needs your OK</Badge> : null}
                <Button size="sm" variant="ghost" onClick={() => void copy(shareLink(one.id))}>
                  Copy link
                </Button>
                {me.space?.role === "viewer" ? null : (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`${one.kind === "app" ? "Settings" : "Change access"}: ${one.title}`}
                    onClick={() => setChanging(one)}
                  >
                    {one.kind === "app" ? "Settings" : "Change access"}
                  </Button>
                )}
              </Row>
            ))}
          </List>
        </Section>
      ) : null}
      {others.length > 0 ? (
        <Section title="Shared with you">
          <List>
            {others.map((one) => (
              <Row key={one.id}>
                <Tile icon={KINDS[one.kind][0]} name={one.title} hue={KINDS[one.kind][1]} />
                <Title id={one.id} title={one.title}>
                  {one.author}, {when(one.updatedAt)}
                </Title>
              </Row>
            ))}
          </List>
        </Section>
      ) : null}
      {changing ? (
        <ChangeShare
          shared={changing}
          onClose={() => {
            setChanging(undefined);
            void reload();
          }}
        />
      ) : null}
    </>
  );
}

const KINDS = {
  page: [PanelsTopLeftIcon, 180],
  app: [AppWindowIcon, 140],
  file: [FileTextIcon, 232],
  chat: [MessageCircleIcon, 285],
} as const;

const Title = ({ id, title, children }: { id: string; title: string; children: ReactNode }) => (
  <a className="min-w-0 flex-1" href={shareLink(id)} target="_blank" rel="noreferrer">
    <span className="block truncate font-medium">{title}</span>
    <span className="block truncate text-muted-foreground text-xs">{children}</span>
  </a>
);

/** Who can open it, its link, and how to stop. */
export function ChangeShare({ shared, onClose }: { shared: Shared; onClose: () => void }) {
  const [access, setAccess] = useState(shared.access);
  const [people, setPeople] = useState(shared.people);
  // Pages and apps live behind their link; of files and chats only a copy does.
  const only = shared.kind === "page" || shared.kind === "app";
  const act = (method: string, body?: object) =>
    (method !== "DELETE" ||
      !only ||
      confirm(
        `Delete ${shared.title}${shared.kind === "app" ? " and its data" : ""}? This cannot be undone.`,
      )) &&
    void api(`shares/${shared.id}`, method, body).then(() => {
      done(method === "DELETE" ? (only ? "Deleted" : "No longer shared") : "Saved");
      onClose();
    }, failed);
  return (
    <Dialog open onOpenChange={(open) => open || onClose()}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>{shared.title}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <Audiences
            mayBePrivate={only}
            mayBePublic={shared.kind !== "app"}
            access={access}
            people={people}
            onAccess={setAccess}
            onPeople={setPeople}
          />
          {shared.kind === "app" ? <AppSettings id={shared.id} access={shared.access} /> : null}
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost-destructive" onClick={() => act("DELETE")}>
            {only ? `Delete ${shared.kind}` : "Stop sharing"}
          </Button>
          <Button variant="outline" onClick={() => void copy(shareLink(shared.id))}>
            Copy link
          </Button>
          <Button
            disabled={access === "people" && people.length === 0}
            onClick={() => act("PATCH", { access, people })}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
