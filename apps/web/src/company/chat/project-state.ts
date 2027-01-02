import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { isListedThreadLineage } from "@t3tools/contracts/orchestrationV2";

import { chatTitle } from "../files/sharing";
import { asksFor, isNew } from "./inbox";
import { atWork, isDone, lastUse } from "./main-chat";
import { isMainOf } from "./my-projects";

type Shells = readonly EnvironmentThreadShell[];

export type ProjectState = {
  kind: "waits" | "works" | "finished" | "failed";
  /** One short line: what it is, and who or which chat. */
  text: string;
  /** The chats where the person can answer, when some wait. */
  waiting: Shells;
};

/**
 * How a project is, in one line: what waits for the person first, then what works, then what ended unseen. Nothing when it is quiet.
 * Its chats are all of them, also those where bots do what they were given.
 */
export function projectState(
  chats: Shells,
  now: number,
  isOpen: boolean,
): ProjectState | undefined {
  const at = new Date(now).toISOString();
  const listed = chats.filter(
    (one) => isListedThreadLineage(one.lineage) && !effectiveSnoozed(one, { now: at }),
  );
  const waiting = listed.filter((one) => asksFor(one));
  const say = (kind: ProjectState["kind"], what: string, who: Shells) => {
    // The main chat has no name here: the project's is right above.
    const names = new Set(who.filter((one) => !isMainOf(one)).map(({ title }) => chatTitle(title)));
    return { kind, text: [what, [...names].join(", ")].filter(Boolean).join(" · "), waiting };
  };
  const [first] = waiting;
  if (first) return say("waits", asksFor(first) ?? "", [askerIn(first, chats)]);
  const working = chats.filter(atWork).toSorted((a, b) => lastUse(b) - lastUse(a));
  if (working.length > 0) return say("works", "Working", working);
  if (isOpen) return undefined;
  const news = listed.filter((one) => !isDone(one) && isNew(one, now));
  const failed = news.filter(({ latestRun }) => latestRun?.status === "failed");
  if (failed.length > 0) return say("failed", "Failed", failed);
  return news.length > 0 ? say("finished", "Finished", news) : undefined;
}

/** What a bot asks shows on the chat that gave it the job: this finds who it was. */
function askerIn(chat: EnvironmentThreadShell, chats: Shells): EnvironmentThreadShell {
  const itself = (one: EnvironmentThreadShell) => asksFor({ ...one, pendingSubagentRequest: null });
  const family = [chat];
  for (const one of family) {
    if (itself(one) === asksFor(chat)) return one;
    family.push(
      ...chats.filter(
        ({ lineage }) => !isListedThreadLineage(lineage) && lineage.parentThreadId === one.id,
      ),
    );
  }
  return chat;
}
