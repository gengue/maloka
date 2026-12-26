import { GlobeIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { api, type Shares } from "../shared/api";
import { me } from "../shared/me";
import { useApi } from "../shared/parts";
import { ChangeShare } from "../files/SharedList";
import { AUDIENCE, shareLink } from "../files/sharing";

/** A link to something shared here, as it looks in a chat: what it is, who can open it, and the way to share it. */
export function PageCard({ id, label }: { id: string; label: string }) {
  const [shares, reload] = useApi<Shares>("shares");
  const [changing, setChanging] = useState(false);
  const own = shares?.mine.find((one) => one.id === id);
  const shared = own ?? shares?.others.find((one) => one.id === id);
  const title = shared?.title ?? label;
  return (
    <span className="my-1 flex w-full max-w-md items-center gap-3 rounded-xl border bg-card px-4 py-3">
      <GlobeIcon className="size-5 shrink-0 text-muted-foreground" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{title}</span>
        <span className="block truncate text-muted-foreground text-xs">
          {own && shares?.needs[id] === "allow"
            ? "Needs your OK"
            : own
              ? AUDIENCE[own.access]
              : (shared as { author?: string } | undefined)?.author}
        </span>
      </span>
      {own && me.space?.role !== "viewer" ? (
        <Button
          size="sm"
          variant={shares?.needs[id] === "allow" ? "default" : "ghost"}
          onClick={() => setChanging(true)}
        >
          {shares?.needs[id] === "allow" ? "Allow" : "Share"}
        </Button>
      ) : null}
      <Button
        size="sm"
        variant="outline"
        className="text-foreground! no-underline!"
        render={
          <a href={shareLink(id)} target="_blank" rel="noreferrer" aria-label={`Open: ${title}`} />
        }
      >
        Open
      </Button>
      {changing && own ? (
        <ChangeShare
          shared={own}
          onClose={() => {
            setChanging(false);
            void reload();
          }}
        />
      ) : null}
    </span>
  );
}

/** Which one a link opens, if it opens one of ours. */
export const sharedId = (href: string | undefined) =>
  href?.startsWith(`${location.origin}/shared/`)
    ? /^[a-z0-9]+/.exec(href.slice(location.origin.length + 8))?.[0]
    : undefined;
