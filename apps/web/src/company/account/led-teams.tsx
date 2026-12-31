import { Link } from "@tanstack/react-router";
import { FolderIcon } from "lucide-react";

import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { ContextEditor, textFor } from "../admin/context-tab";
import { Reviews } from "../admin/reviews";
import { api, type Catalog, type LedTeam } from "../shared/api";
import { Initial } from "../shared/avatar";
import { me } from "../shared/me";
import { failed, List, PickPeople, Row, Section, useApi } from "../shared/parts";

/** The teams this person runs: who is in them, what they spend together and what their assistants know. */
export function LedTeams() {
  const [catalog, reload] = useApi<Catalog>("catalog");
  if (!catalog) return null;
  return me.groups
    .filter((group) => group.editor)
    .map((group) => {
      const item = textFor(catalog, group.id);
      const suggested = catalog.proposals.filter(
        (one) => one.kind === "context" && one.groupId === group.id && one.canPublish,
      );
      return (
        <Section
          key={group.id}
          title={group.name}
          actions={
            <Button
              size="sm"
              variant="ghost"
              render={<Link to="/library" hash={`files/${group.id}`} />}
            >
              <FolderIcon />
              Files
            </Button>
          }
        >
          <Members id={group.id} />
          <p className="mt-2 font-medium text-sm">What every assistant in the team knows</p>
          {suggested.length > 0 ? (
            <Reviews
              proposals={suggested}
              now={() => item?.body ?? ""}
              onChanged={() => void reload()}
            />
          ) : null}
          <ContextEditor groupId={group.id} item={item} reload={reload} />
        </Section>
      );
    });
}

function Members({ id }: { id: number }) {
  const [team, reload] = useApi<LedTeam>(`teams/${id}`);
  if (!team) return null;
  const set = (email: string, member: boolean) =>
    void api(`teams/${id}/members`, "PUT", { email, member }).then(reload, failed);
  return (
    <>
      <p className="text-muted-foreground text-sm">
        {team.spent === null
          ? "What the team spends appears once it has three people."
          : `About $${team.spent} spent together this month.`}
      </p>
      <List>
        {team.members.map((one) => (
          <Row key={one.email}>
            <Initial name={one.name || one.email} className="size-8 text-sm" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{one.name || one.email}</span>
              <span className="block truncate text-muted-foreground text-xs">{one.email}</span>
            </span>
            {one.lead ? (
              <Badge variant="secondary">Team lead</Badge>
            ) : (
              <Button
                size="sm"
                variant="ghost-destructive"
                aria-label={`Remove ${one.email}`}
                onClick={() => set(one.email, false)}
              >
                Remove
              </Button>
            )}
          </Row>
        ))}
      </List>
      <PickPeople
        value={[]}
        without={team.members.map((one) => one.email)}
        onChange={([email]) => email && set(email, true)}
      />
    </>
  );
}
