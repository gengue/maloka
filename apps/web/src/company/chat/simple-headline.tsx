import {
  FileTextIcon,
  GlobeIcon,
  type LucideIcon,
  MailIcon,
  MegaphoneIcon,
  ScaleIcon,
  SparklesIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { Link } from "@tanstack/react-router";

import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { usePrimaryEnvironmentId } from "../../state/environments";
import type { DraftId } from "../../composerDraftStore";
import { ASSISTANT, Avatar, faceOf } from "../shared/avatar";
import { BotCard, Hover } from "./hover-card";
import { Inbox } from "./inbox";
import { useMyBots } from "./main-chat";
import { useProjectOf } from "./my-projects";
import { useNewChat } from "./new-chat";
import { CONNECT_AI, useOwnModel } from "./own-model";
import { ProjectMark } from "./projects";
import { me } from "../shared/me";
import { failed, Hint, Tile, useNow } from "../shared/parts";
import { ChoosePlace } from "./place";

const READ = "company:announcement";

type Draft = { draftId: DraftId | null; activeProjectRef: ScopedProjectRef | null };

/** Above the box of a new chat: who is there to help, and what the company announces. */
export function SimpleHeadline(draft: Draft) {
  const environmentId = usePrimaryEnvironmentId();
  const hour = new Date(useNow()).getHours();
  const greeting =
    hour < 5 || hour >= 19 ? "Good evening" : hour < 12 ? "Good morning" : "Good afternoon";
  const name = me.name.split(/[\s@]/)[0];
  const project = useProjectOf(draft.activeProjectRef);
  if (project)
    return (
      <div data-company-home className="flex flex-col items-center gap-3 pb-2">
        <ProjectMark project={project} className="size-14" />
        <h1 className="text-balance text-center font-semibold text-2xl">{project.title}</h1>
      </div>
    );
  return (
    <div data-company-home className="flex flex-col items-center gap-4 pb-2">
      <Announcement />
      <Crew />
      <h1 className="text-balance text-center font-semibold text-3xl text-foreground tracking-tight sm:text-4xl">
        {me.space ? me.space.name : `${greeting}${name ? `, ${name}` : ""}`}
      </h1>
      <p className="text-balance text-center text-muted-foreground">What can I help you with?</p>
      <ChoosePlace {...draft} />
      {me.ai || environmentId === null ? null : <ConnectAi environmentId={environmentId} />}
    </div>
  );
}

/** The company pays for no model, and this person has no account yet. */
function ConnectAi({ environmentId }: { environmentId: EnvironmentId }) {
  if (useOwnModel(environmentId) !== null) return null;
  return <Button render={<Link {...CONNECT_AI} />}>Connect your AI account</Button>;
}

/** The assistant between one's bots. A click on a bot starts a chat with it. */
function Crew() {
  const chat = useNewChat();
  const bots = useMyBots().slice(0, 4);
  const half = Math.ceil(bots.length / 2);
  const face = (bot: (typeof bots)[number]) => (
    <Hover key={bot.id} above card={<BotCard bot={bot} />}>
      <button
        type="button"
        aria-label={`Ask ${bot.title}`}
        className="cursor-pointer rounded-full transition-transform motion-safe:hover:-translate-y-1.5 focus-visible:outline-2 focus-visible:outline-ring"
        onClick={() => void chat(`$bot-${bot.slug} `).catch(failed)}
      >
        <Avatar icon={faceOf(bot)} name={bot.slug} className="size-11 sm:size-13" />
      </button>
    </Hover>
  );
  return (
    <div className="company-crew flex items-end justify-center gap-1.5">
      {bots.slice(0, half).map(face)}
      <Avatar icon={ASSISTANT} name="" className="size-20 sm:size-24" />
      {bots.slice(half).map(face)}
    </div>
  );
}

const EXAMPLES: { title: string; text: string; icon: LucideIcon }[] = [
  { title: "Draft an email", text: "Draft an email to ", icon: MailIcon },
  {
    title: "Compare options",
    text: "Compare these options in a table and recommend one: ",
    icon: ScaleIcon,
  },
  {
    title: "Summarize a file",
    text: "Summarize the file I attach in five points.",
    icon: FileTextIcon,
  },
  {
    title: "Look something up",
    text: "Search the web and tell me, with sources: ",
    icon: GlobeIcon,
  },
];
const HUES = [285, 52, 165, 232];

/** Under the box of a new chat: what is new in one's chats, and what one could ask. Choosing one writes it, to be finished. */
export function Starters({ project }: { project: ScopedProjectRef | null }) {
  const chat = useNewChat();
  const isInProject = useProjectOf(project) !== undefined;
  const prompts: { title: string; text: string; icon?: LucideIcon }[] = me.prompts?.length
    ? me.prompts
    : EXAMPLES;
  if (isInProject) return null;
  // More than one row of tall cards does not fit on a small screen.
  const many = prompts.length > 4;
  return (
    // The box is in the middle of the page, and higher on a phone: this is what is left under it.
    <div className="max-h-[calc(50dvh-1rem)] overflow-y-auto max-sm:max-h-[calc(50dvh-5rem)] [@media(max-height:34rem)]:max-h-32">
      <Inbox />
      <div
        className={cn(
          "grid gap-2.5 p-1 pt-5",
          many ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-[repeat(auto-fit,minmax(8.5rem,1fr))]",
        )}
      >
        {prompts.map(({ title, text, icon }, n) => (
          <Hint key={title} text={text}>
            <button
              type="button"
              className={cn(
                "company-lift flex cursor-pointer rounded-2xl border bg-card text-left font-medium text-sm focus-visible:outline-2 focus-visible:outline-ring",
                many
                  ? "items-center gap-2.5 px-3 py-2 max-sm:*:first:hidden"
                  : "flex-col items-start gap-3 p-3.5",
              )}
              onClick={() => void chat(text).catch(failed)}
            >
              <Tile icon={icon ?? SparklesIcon} hue={HUES[n % HUES.length] ?? 285} />
              <span className={many ? "line-clamp-3 min-w-0 flex-1 leading-snug" : undefined}>
                {title}
              </span>
            </button>
          </Hint>
        ))}
      </div>
    </div>
  );
}

function Announcement() {
  const { id, text } = me.announcement;
  const [read, setRead] = useState(() => localStorage.getItem(READ) === id);
  if (!text || read) return null;
  return (
    <div className="flex w-full items-center gap-3 rounded-2xl border bg-card px-4 py-3 text-sm">
      <Tile icon={MegaphoneIcon} hue={52} />
      <p className="flex-1 whitespace-pre-wrap">{text}</p>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label="Close announcement"
        onClick={() => {
          localStorage.setItem(READ, id);
          setRead(true);
        }}
      >
        <XIcon />
      </Button>
    </div>
  );
}
