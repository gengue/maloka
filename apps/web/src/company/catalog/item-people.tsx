import { UsersIcon, XIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Switch } from "../../components/ui/switch";
import { api, type Item, type Team } from "../shared/api";
import { me } from "../shared/me";
import { Choice, count, done, FindPeople, failed, List, Row, useApi } from "../shared/parts";

type Role = "use" | "edit" | "own";
type Who = { email: string; name: string; groupId: number; role: Role; given: boolean };
const ROLES: [Role, string][] = [
  ["use", "Can use"],
  ["edit", "Can edit"],
  ["own", "Owner"],
];

/** Who has a bot, a skill or an automation, and what they may do with it. */
export function ItemPeople({
  item,
  open,
  onClose,
}: {
  item: Item;
  /** Giving it to the whole company needs nobody's yes. */
  open: boolean;
  onClose: (saved: boolean) => void;
}) {
  const [now, setNow] = useState<{ private: boolean; people: Who[] }>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads from the company's server once for each item
  useEffect(() => {
    api<{ private: boolean; people: Who[] }>(`catalog/${item.id}/people`).then(setNow, (error) => {
      failed(error);
      onClose(false); // so that one can ask again
    });
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- onClose is new on each render
  }, [item.id]);
  return now ? <Form item={item} open={open} now={now} onClose={onClose} /> : null;
}

function Form({
  item,
  open,
  now,
  onClose,
}: {
  item: Item;
  open: boolean;
  now: { private: boolean; people: Who[] };
  onClose: (saved: boolean) => void;
}) {
  const [closed, setClosed] = useState(now.private);
  const [people, setPeople] = useState(now.people);
  const [teams] = useApi<Team[]>("teams");
  // Someone always owns it.
  const owners = people.filter((who) => who.role === "own").length;
  // Others decide on giving it to the whole company.
  const asks = now.private && !closed && !me.content && !open;
  const save = () =>
    (asks
      ? api(`catalog/${item.id}/propose`, "POST")
      : api(`catalog/${item.id}/people`, "PUT", { private: closed, people })
    ).then(() => {
      done(asks ? "Sent for review" : "Saved");
      onClose(true);
    }, failed);
  return (
    <Dialog open onOpenChange={(open) => open || onClose(false)}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Share “{item.title}”</DialogTitle>
          <DialogDescription>
            {item.kind === "routine"
              ? "Each person runs their own copy."
              : "Nobody sees your chats with it."}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <Choice
            label="Who can use it?"
            value={closed ? "people" : "company"}
            options={[
              ["people", "Specific people"],
              ["company", "Everyone"],
            ]}
            onChange={(value) => setClosed(value === "people")}
          />
          {asks ? null : (
            <>
              <p className="font-medium text-sm">{closed ? "Shared with" : "Who can change it"}</p>
              {people.length > 0 ? (
                <List>
                  {people.map((who, n) =>
                    !closed && who.role === "use" && !who.given ? null : (
                      <Row key={`${who.email}${who.groupId}`}>
                        {who.groupId ? (
                          <UsersIcon className="size-4 shrink-0 text-muted-foreground" />
                        ) : null}
                        <div className="min-w-0 flex-1">
                          <p className="truncate">{who.name || who.email}</p>
                          {who.groupId ? (
                            <p className="text-muted-foreground text-xs">
                              {count(teams?.find((team) => team.id === who.groupId)?.people ?? 0)}
                            </p>
                          ) : null}
                          {who.groupId && item.kind !== "routine" && runs(who.groupId) ? (
                            <label className="mt-1.5 flex cursor-pointer items-center gap-2 text-xs">
                              <Switch
                                checked={who.given}
                                onCheckedChange={(given) =>
                                  setPeople(people.with(n, { ...who, given }))
                                }
                              />
                              Add it for the whole team
                            </label>
                          ) : null}
                        </div>
                        <div className="w-32 shrink-0 *:min-w-0">
                          <Choice
                            label={`Role of ${who.name || who.email}`}
                            value={who.role}
                            options={who.role === "own" && owners === 1 ? ROLES.slice(2) : ROLES}
                            onChange={(role) =>
                              setPeople(people.with(n, { ...who, role: role as Role }))
                            }
                          />
                        </div>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          disabled={who.role === "own" && owners === 1}
                          aria-label={`Remove ${who.email || who.name}`}
                          onClick={() => setPeople(people.toSpliced(n, 1))}
                        >
                          <XIcon />
                        </Button>
                      </Row>
                    ),
                  )}
                </List>
              ) : null}
              <FindPeople
                teams={(teams ?? []).filter(
                  (team) => !people.some((who) => who.groupId === team.id),
                )}
                without={people.map((who) => who.email)}
                onAdd={(who) =>
                  setPeople([...people, { ...who, role: closed ? "use" : "edit", given: false }])
                }
              />
            </>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onClose(false)}>
            Cancel
          </Button>
          <Button onClick={() => void save()}>{asks ? "Submit for review" : "Save"}</Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

/** Whoever looks after the team, or the company. */
export const runs = (team: number) =>
  me.content || me.groups.some((group) => group.id === team && group.editor);
