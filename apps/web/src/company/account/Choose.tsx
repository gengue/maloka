import { CodeXmlIcon, MessageCircleIcon } from "lucide-react";

import { chooseMode, me } from "../shared/me";
import { failed } from "../shared/parts";

/** The first thing a new person sees. */
export function Choose() {
  const options = [
    {
      mode: "simple",
      icon: MessageCircleIcon,
      name: "Simple",
      text: "Chat, skills and automations",
    },
    {
      mode: "advanced",
      icon: CodeXmlIcon,
      name: "Advanced",
      text: "Everything in Simple, plus code, terminal and Git",
    },
  ] as const;
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-8 bg-background p-6 text-center text-foreground">
      <div className="flex flex-col gap-2">
        <p className="text-muted-foreground text-sm">{me.product}</p>
        <h1 className="text-balance text-2xl tracking-tight sm:text-3xl">
          How do you want to work?
        </h1>
      </div>
      <div className="grid w-full max-w-lg gap-3 sm:grid-cols-2">
        {options.map(({ mode, icon: Icon, name, text }) => (
          <button
            key={mode}
            type="button"
            onClick={() => void chooseMode(mode).catch(failed)}
            className="flex cursor-pointer flex-col items-center gap-3 rounded-2xl border bg-card p-8 transition-colors hover:bg-accent focus-visible:outline-2 focus-visible:outline-ring"
          >
            <Icon className="size-7 text-muted-foreground" strokeWidth={1.5} />
            <span className="font-medium">{name}</span>
            <span className="text-muted-foreground text-sm">{text}</span>
          </button>
        ))}
      </div>
      <p className="text-muted-foreground text-xs">You can switch at any time.</p>
    </main>
  );
}
