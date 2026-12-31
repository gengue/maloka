import { UsersIcon, XIcon } from "lucide-react";
import { type FormEvent, useState } from "react";

import { Button } from "../../components/ui/button";
import { DraftInput } from "../../components/ui/draft-input";
import { Input } from "../../components/ui/input";
import type { People } from "../shared/api";
import { hueOf } from "../shared/avatar";
import { shortModel } from "../shared/format";
import { Check, Empty, FEW, List, Note, PickPeople, Search, Tile, useSome } from "../shared/parts";
import { type Act, usePeople } from "./people";

/** Groups of people to share with and to give models to. */
export function TeamsTab() {
  const [data, act] = usePeople();
  const [text, setText] = useState("");
  const words = text.trim().toLowerCase();
  const [some, more] = useSome(
    (data?.groups ?? []).filter((one) => one.name.toLowerCase().includes(words)),
    words,
  );
  if (!data) return null;
  /** Without those of a provider that the company has no more. */
  const modelsOf = ({ models }: { models: readonly string[] }) =>
    models.length === 0 ? data.models : models.filter((one) => data.models.includes(one));
  return (
    <>
      <form
        className="flex gap-2"
        onSubmit={(event: FormEvent<HTMLFormElement>) => {
          event.preventDefault();
          const input = event.currentTarget.elements.namedItem("name") as HTMLInputElement;
          const name = input.value;
          void act("groups", "POST", { name }).then((worked) => {
            if (worked && input.value === name) input.value = "";
          });
        }}
      >
        <Input
          required
          name="name"
          className="flex-1"
          maxLength={80}
          aria-label="Name"
          placeholder="Name of a new team"
        />
        <Button type="submit" variant="outline">
          Add team
        </Button>
      </form>
      {data.groups.length > FEW ? (
        <Search label="Search teams" value={text} onChange={setText} />
      ) : null}
      {data.groups.length > 0 && some.length === 0 ? <Note>Nothing found.</Note> : null}
      {some.length > 0 ? (
        <List>
          {some.map((group) => (
            <li key={group.id} className="px-4 text-sm">
              <details>
                <summary className="flex min-h-15 cursor-pointer items-center gap-3">
                  <Tile icon={UsersIcon} hue={hueOf(group.name)} />
                  <span className="flex-1 font-medium">{group.name}</span>
                  <span className="text-muted-foreground">
                    {people(data.people.filter((one) => one.groups.includes(group.id)).length)}
                  </span>
                  <span className="truncate text-muted-foreground">
                    {data.models.length === 0
                      ? null
                      : group.models.length > 0
                        ? modelsOf(group).map(shortModel).join(", ") || "No models"
                        : "All models"}
                  </span>
                </summary>
                <div className="flex flex-col gap-3 pb-4">
                  <p className="font-medium">Team name</p>
                  <DraftInput
                    required
                    aria-label="Team name"
                    maxLength={80}
                    value={group.name}
                    onCommit={(name) =>
                      name.trim() && void act(`groups/${group.id}`, "PATCH", { name })
                    }
                  />
                  <p className="font-medium">People</p>
                  <Members group={group.id} data={data} act={act} />
                  <Check
                    label="Power assistants"
                    on={group.power}
                    onChange={(power) => void act(`groups/${group.id}`, "PATCH", { power })}
                  />
                  {data.models.length > 0 ? (
                    <p className="font-medium">Models they can use</p>
                  ) : null}
                  {data.models.map((model) => (
                    <Check
                      key={model}
                      label={shortModel(model)}
                      on={modelsOf(group).includes(model)}
                      disabled={modelsOf(group).length === 1 && modelsOf(group).includes(model)}
                      onChange={(on) => {
                        const now = modelsOf(group);
                        const next = on ? [...now, model] : now.filter((one) => one !== model);
                        // An empty list allows all of them, also those added later.
                        // Not if some are of an earlier provider: they are for when the company goes back to it.
                        const all =
                          data.models.every((one) => next.includes(one)) &&
                          group.models.every((one) => data.models.includes(one));
                        void act(`groups/${group.id}`, "PATCH", { models: all ? [] : next });
                      }}
                    />
                  ))}
                  <Button
                    className="self-end"
                    size="sm"
                    variant="ghost-destructive"
                    onClick={() =>
                      confirm(
                        `Delete the team ${group.name}? Its people keep its bots, skills and shared automations. Its files, instructions, notes, connections, programs and limit are deleted. A server that is only for this team is then for everyone.`,
                      ) && void act(`groups/${group.id}`, "DELETE")
                    }
                  >
                    Delete team
                  </Button>
                </div>
              </details>
            </li>
          ))}
        </List>
      ) : null}
      {more}
      {data.groups.length === 0 ? (
        <Empty icon={UsersIcon} title="No teams yet">
          Give it a name, such as Sales, and add people. Then share a bot with the whole team at
          once.
        </Empty>
      ) : null}
    </>
  );
}

const people = (many: number) => (many === 1 ? "1 person" : `${many || "No"} people`);

/** Who is in a team. What is shared with it follows them in and out. */
function Members({ group, data, act }: { group: number; data: People; act: Act }) {
  const inside = data.people.filter((one) => one.groups.includes(group));
  const move = (email: string, member: boolean) => {
    const person = data.people.find((one) => one.email === email);
    if (person)
      void act(`people/${person.id}`, "PATCH", member ? { join: group } : { leave: group });
  };
  return (
    <>
      <ul className="flex flex-wrap gap-1.5">
        {inside.map((one) => (
          <li key={one.id}>
            <Button
              size="xs"
              variant="secondary"
              title="Remove"
              onClick={() => move(one.email, false)}
            >
              {one.name || one.email}
              {one.editorOf.includes(group) ? " · Team lead" : null}
              {one.space ? " · Team space" : null}
              <XIcon />
            </Button>
          </li>
        ))}
      </ul>
      <PickPeople
        value={[]}
        without={inside.map((one) => one.email)}
        onChange={([email]) => email && move(email, true)}
      />
    </>
  );
}
