import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { api, enter, type Role, type Space } from "../shared/api";
import { Connections } from "./connections";
import { Keys } from "./keys";
import { me } from "../shared/me";
import { Memory } from "./memory";
import {
  Choice,
  copy,
  differs,
  done,
  failed,
  Labeled,
  List,
  Page,
  PickPeople,
  Row,
  Section,
  useApi,
  useDraft,
} from "../shared/parts";
import { UsageOf } from "./usage-of";

const ROLES = new Map<Role, string>([
  ["viewer", "Can read"],
  ["editor", "Can chat and edit"],
  ["owner", "Owner"],
]);

/** Who is in the team space, and what its assistant should know. */
export function TeamPage() {
  const navigate = useNavigate();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- this page only exists in a team space
  useEffect(() => void (me.space || navigate({ to: "/" })), [navigate]);
  return me.space ? <Team id={me.space.id} /> : null;
}

function Team({ id }: { id: number }) {
  const [space, reload] = useApi<Space>(`spaces/${id}`);
  const [adding, setAdding] = useState<string[]>([]);
  if (!space) return <Page title="Team space" />;
  const owner = space.role === "owner";
  const set = (email: string, role: Role | "") =>
    api(`spaces/${id}/members`, "PUT", { email, role });
  const link = `${location.origin}/?space=${id}`;
  return (
    <Page
      title={space.name}
      about="Chats, files and automations everyone here shares."
      actions={
        <Button size="sm" variant="outline" onClick={() => void copy(link)}>
          Copy link for members
        </Button>
      }
    >
      <Section title="Members">
        <List>
          {space.members.map((member) => (
            <Row key={member.id}>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{member.name || member.email}</span>
                <span className="block truncate text-muted-foreground text-xs">{member.email}</span>
              </span>
              {owner ? (
                <div className="w-48">
                  <Choice
                    label={`Role: ${member.email}`}
                    value={member.role}
                    options={[...ROLES]}
                    onChange={(role) => void set(member.email, role).then(reload, failed)}
                  />
                </div>
              ) : (
                <span className="text-muted-foreground">{ROLES.get(member.role)}</span>
              )}
              {member.email === me.email ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    confirm(`Leave ${space.name}?`) &&
                    void set(member.email, "").then(() => enter(null), failed)
                  }
                >
                  Leave
                </Button>
              ) : owner ? (
                <Button
                  size="sm"
                  variant="ghost-destructive"
                  aria-label={`Remove ${member.email}`}
                  onClick={() => void set(member.email, "").then(reload, failed)}
                >
                  Remove
                </Button>
              ) : null}
            </Row>
          ))}
        </List>
        {owner ? (
          <form
            className="flex items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void Promise.all(adding.map((email) => set(email, "editor")))
                .then(() => setAdding([]), failed)
                .then(reload);
            }}
          >
            <div className="flex-1">
              <PickPeople
                value={adding}
                onChange={setAdding}
                without={space.members.map((member) => member.email)}
              />
            </div>
            {adding.length > 0 ? <Button type="submit">Add</Button> : null}
          </form>
        ) : null}
      </Section>
      {space.role === "viewer" ? null : (
        <>
          <About space={space} reload={reload} />
          <Memory />
          <Connections />
          {me.ai ? <Keys /> : null}
        </>
      )}
      <UsageOf />
      {owner ? (
        <Button
          className="self-start"
          variant="destructive-outline"
          onClick={() =>
            prompt(
              `This deletes the chats, files and automations of "${space.name}" for everyone, for good. Type its name to confirm.`,
            ) === space.name && void api(`spaces/${id}`, "DELETE").then(() => enter(null), failed)
          }
        >
          Delete team space
        </Button>
      ) : null}
    </Page>
  );
}

function About({ space, reload }: { space: Space; reload: () => Promise<void> }) {
  // Only what was typed is sent: someone else can change the rest.
  const draft = useDraft<Partial<Space>>({}, (typed) => !differs({ ...space, ...typed }, space));
  const { name, about } = { ...space, ...draft.value };
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void draft.save(async (typed) => {
          await api(`spaces/${space.id}`, "PATCH", typed);
          done("Saved");
          await reload();
        });
      }}
    >
      <Labeled label="Name">
        <Input
          required
          maxLength={80}
          value={name}
          onChange={(event) => draft.set({ ...draft.value, name: event.target.value })}
        />
      </Labeled>
      <Labeled label="Instructions for the assistant">
        <Textarea
          rows={5}
          maxLength={10_000}
          value={about}
          placeholder="What this team works on, how it likes things done…"
          onChange={(event) => draft.set({ ...draft.value, about: event.target.value })}
        />
      </Labeled>
      {draft.dirty ? (
        <Button className="self-end" size="sm" type="submit">
          Save
        </Button>
      ) : null}
    </form>
  );
}
