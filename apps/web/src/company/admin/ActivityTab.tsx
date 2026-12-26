import { useCallback, useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import { api, type Entry } from "../shared/api";
import { when } from "../shared/format";
import { Choice, failed, List, Note, Row, Search } from "../shared/parts";

/** What to look at, and the first words of the actions in it. */
const AREAS: [string, string, string[]][] = [
  ["", "Everything", []],
  [
    "people",
    "People and teams",
    [
      "role",
      "groups",
      "let in",
      "shut out",
      "version",
      "stop assistant",
      "delete data",
      "add person",
      "change person",
      "add group",
      "rename group",
      "group models",
      "remove group",
      "create team space",
      "change team space",
      "delete team space",
      "team space member",
    ],
  ],
  ["limits", "Limits", ["limit"]],
  [
    "sharing",
    "Bots, skills and sharing",
    [
      "publish",
      "propose",
      "reject",
      "withdraw",
      "share",
      "change page",
      "change sharing",
      "stop sharing",
    ],
  ],
  [
    "connections",
    "Connections and keys",
    [
      "connect",
      "disconnect",
      "add connector",
      "remove connector",
      "create API key",
      "delete API key",
    ],
  ],
  [
    "apps",
    "Apps",
    [
      "publish app",
      "allow app",
      "change app",
      "restore app",
      "turn on app",
      "turn off app",
      "delete app",
      "give app",
    ],
  ],
  ["sign-in", "Sign-ins", ["sign-in", "sign out"]],
];

const PAGE = 100;

export function ActivityTab() {
  const [list, setList] = useState<Entry[]>();
  const [more, setMore] = useState(false);
  const [text, setText] = useState("");
  const [area, setArea] = useState("");
  const load = useCallback(
    async (before: number) => {
      const ask = new URLSearchParams({ words: text.trim(), before: String(before) });
      for (const word of AREAS.find(([id]) => id === area)![2]) ask.append("about", word);
      return api<Entry[]>(`admin/audit?${ask}`);
    },
    [text, area],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the company's server for what is searched
  useEffect(() => {
    let old = false;
    const wait = setTimeout(
      () =>
        load(0).then((found) => {
          if (old) return;
          setList(found);
          setMore(found.length === PAGE);
        }, failed),
      250,
    );
    return () => {
      old = true;
      clearTimeout(wait);
    };
  }, [load]);
  return (
    <>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Search label="Search by person or what changed" value={text} onChange={setText} />
        <div className="sm:w-60">
          <Choice
            label="What to show"
            value={area}
            options={AREAS.map(([id, name]) => [id, name] as const)}
            onChange={setArea}
          />
        </div>
      </div>
      {list?.length === 0 ? <Note>Nothing found.</Note> : null}
      {list && list.length > 0 ? (
        <List>
          {list.map((entry) => (
            <Row key={entry.id}>
              <span className="min-w-0 flex-1">
                <span className="block break-words">{said(entry)}</span>
                <span className="block text-muted-foreground text-xs">
                  {entry.actor || "The system"}
                </span>
              </span>
              <span className="whitespace-nowrap text-muted-foreground text-xs">
                {when(entry.at)}
              </span>
            </Row>
          ))}
        </List>
      ) : null}
      {more && list ? (
        <Button
          className="self-center"
          size="sm"
          variant="outline"
          onClick={() =>
            void load(list.at(-1)!.id).then((next) => {
              setList([...list, ...next]);
              setMore(next.length === PAGE);
            }, failed)
          }
        >
          Show more
        </Button>
      ) : null}
    </>
  );
}

const WORDS: Record<string, string> = {
  "sign-in": "Signed in",
  "sign-in on a computer": "Signed in on a computer",
  "role admin": "Made an admin",
  "role member": "Made a member",
  "role content": "Made a content editor",
  "role owner": "Made an owner",
  groups: "Changed the teams of",
  "let in": "Restored access for",
  "shut out": "Removed access for",
  "add person": "Added",
  "change person": "Changed",
  "add group": "Added the team",
  "rename group": "Renamed a team",
  "group models": "Changed the models of the team",
  "remove group": "Deleted the team",
  "add connector": "Added the integration",
  "remove connector": "Removed the integration",
  limit: "Changed the limit of",
  "delete data": "Deleted the data of",
  "stop assistant": "Stopped the assistant of",
  propose: "Sent for review",
  publish: "Published",
  reject: "Asked for changes to",
  withdraw: "Removed for everyone",
  connect: "Connected to",
  "connect app": "Connected an app",
  "disconnect apps": "Disconnected all apps",
};

/** What the server wrote down, as one would say it. What has no words here is shown as it is. */
function said({ action, target }: Entry): string {
  const words = WORDS[action] ?? action.charAt(0).toUpperCase() + action.slice(1);
  return target ? `${words}: ${target}` : words;
}
