import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { resolveThreadRequest } from "@t3tools/client-runtime/state/thread-status";
import { formatModelSlugName } from "@t3tools/shared/model";
import { useMessages } from "gt-react";
import type { ReactElement, ReactNode } from "react";

import { getDisplayModelName } from "../../components/chat/providerIconUtils";
import { resolveThreadStatusPill } from "../../components/Sidebar.logic";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import { cn } from "../../lib/utils";
import { useThreadError, useThreadProjection } from "../../state/entities";
import { useEnvironmentProvidersIgnoringCheckedAt } from "../../state/environments";
import { chatTitle } from "../files/sharing";
import { Ago } from "../shared/parts";
import { ASKS } from "./inbox";
import type { BriefItem } from "./main-chat";

/** Shows a card beside a row of the sidebar, or at once above a bot, when it is pointed at. */
export function Hover({
  card,
  above = false,
  children,
}: {
  card: ReactNode;
  above?: boolean;
  children: ReactElement;
}) {
  return (
    <Tooltip>
      {/* A row waits a moment, or the cards would flash while the pointer crosses the list. */}
      <TooltipTrigger delay={above ? 0 : 150} render={children} />
      <TooltipPopup
        side={above ? "top" : "right"}
        align={above ? "center" : "start"}
        sideOffset={above ? 8 : 14}
        className={cn("rounded-2xl px-1.5 py-1.5 text-sm", above ? "max-w-72" : "w-76 *:w-full")}
      >
        {card}
      </TooltipPopup>
    </Tooltip>
  );
}

/** Who a bot is. */
export const BotCard = ({ bot }: { bot: BriefItem }) => (
  <>
    <p className="font-semibold">{bot.title || bot.slug}</p>
    {bot.description ? (
      <p className="line-clamp-3 text-muted-foreground">{bot.description}</p>
    ) : null}
  </>
);

/** What a chat is about and how it is. With `bot`, the last chat with it. */
export function ChatCard({
  thread,
  title = chatTitle(thread.title),
  at,
  bot,
}: {
  thread: EnvironmentThreadShell;
  title?: string;
  /** When it was last used. */
  at: number;
  bot?: BriefItem;
}) {
  const last = <LastWords thread={thread} />;
  return (
    <>
      {bot ? (
        <>
          <BotCard bot={bot} />
          <div className="mt-2 rounded-xl bg-foreground/5 px-2.5 py-1.5">
            <p className="truncate font-medium">{title}</p>
            {last}
          </div>
        </>
      ) : (
        <>
          <p className="line-clamp-3 font-semibold">{title}</p>
          {last}
        </>
      )}
      <Facts thread={thread} at={at} />
    </>
  );
}

/** The last answer, or what one asked if there is none yet. The page has it only once the chat is loaded. */
function LastWords({ thread }: { thread: EnvironmentThreadShell }) {
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const chat = useThreadProjection(ref);
  const error = useThreadError(ref);
  if (chat === null) {
    return error === null && thread.itemCount > 0 ? (
      <div className="flex h-10 flex-col justify-center gap-2" aria-hidden>
        <span className="h-2.5 rounded-full bg-foreground/8" />
        <span className="h-2.5 w-2/3 rounded-full bg-foreground/8" />
      </div>
    ) : null;
  }
  const said = chat.projection.messages.filter(
    ({ role, text }) => role !== "system" && text.trim() !== "",
  );
  const answer = said.findLast(({ role }) => role === "assistant");
  const text = plain((answer ?? said.at(-1))?.text ?? "");
  // A chat without an answer is often called like the question.
  return text && text !== chatTitle(thread.title) ? (
    <p className="line-clamp-2 text-muted-foreground" dir="auto">
      {answer ? null : "You: "}
      {text}
    </p>
  ) : null;
}

function Facts({ thread, at }: { thread: EnvironmentThreadShell; at: number }) {
  const m = useMessages();
  const providers = useEnvironmentProvidersIgnoringCheckedAt().get(thread.environmentId);
  const { instanceId, model } = thread.modelSelection;
  const known = providers
    ?.find((one) => one.instanceId === instanceId)
    ?.models.find((one) => one.slug === model);
  const pill = resolveThreadStatusPill({ thread });
  const ended = ENDED[thread.latestRun?.status ?? ""];
  const asks = resolveThreadRequest(thread);
  const said = pill && m(pill.label);
  // The same word as in the list of what is new.
  const label =
    (asks && ASKS[asks]) ?? (said === "Completed" ? "Finished" : (said ?? ended?.label));
  return (
    <div className="mt-2 flex items-center gap-3 border-t pt-1.5 text-muted-foreground text-xs">
      {label ? (
        <span className="flex shrink-0 items-center gap-1.5">
          <span className={cn("size-2 rounded-full", pill?.dotClass ?? ended?.dot)} />
          {label}
        </span>
      ) : null}
      <span className="shrink-0">
        <Ago at={at} />
      </span>
      <span className="truncate">
        {known ? getDisplayModelName(known) : formatModelSlugName(model)}
      </span>
    </div>
  );
}

const ENDED: Record<string, { label: string; dot: string }> = {
  completed: { label: "Finished", dot: "bg-success" },
  failed: { label: "Failed", dot: "bg-destructive" },
};

/** The beginning of a text without the bot it starts with or the marks of Markdown. */
const plain = (text: string) =>
  text
    .slice(0, 600)
    .replace(/^\$bot-[\w-]+\s+/, "")
    .replace(/```[^]*?(```|$)/g, " ")
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)?/g, "$1")
    .replace(/^\s*(?:[-*+>]|#{1,6}|\d+\.)\s+/gm, "")
    .replace(/\*\*|__|[`|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
