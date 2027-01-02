import { useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import { api, type Entry } from "../shared/api";
import { when } from "../shared/format";
import { Choice, failed, List, Note, Row, Search } from "../shared/parts";

/** What to look at, and the first words of the actions in it. With a dot at the end they are the whole action. */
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
      "size ",
      "move",
      "stop move",
      "start empty",
      "stop assistant",
      "delete data",
      "add person",
      "change person",
      "add group",
      "rename group",
      "group models",
      "group size",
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
      "publish.",
      "publish page",
      "verify",
      "unverify",
      "add for everyone",
      "stop adding for everyone",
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
  const [found, setFound] = useState<{ list: Entry[]; more: boolean }>();
  const [text, setText] = useState("");
  const [area, setArea] = useState("");
  const load = async (before: number) => {
    const ask = new URLSearchParams({ words: text.trim(), before: String(before) });
    for (const word of AREAS.find(([id]) => id === area)?.[2] ?? []) ask.append("about", word);
    return api<Entry[]>(`admin/audit?${ask}`);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the company's server for what is searched
  useEffect(() => {
    let old = false;
    const wait = setTimeout(() => {
      load(0).then((list) => old || setFound({ list, more: list.length === PAGE }), failed);
    }, 250);
    return () => {
      old = true;
      clearTimeout(wait);
    };
  }, [load]);
  const list = found?.list;
  const last = found?.more ? found.list.at(-1) : undefined;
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
      {found && last ? (
        <Button
          className="self-center"
          size="sm"
          variant="outline"
          onClick={() =>
            void load(last.id).then((next) => {
              const all = { list: [...found.list, ...next], more: next.length === PAGE };
              // Something else can have been searched meanwhile.
              setFound((now) => (now === found ? all : now));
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
  "add connector": "Added the connection",
  "remove connector": "Removed the connection",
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
