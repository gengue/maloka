import { MessageCirclePlusIcon, PencilIcon, PinIcon, PinOffIcon } from "lucide-react";
import { type ReactElement, useState } from "react";

import { Button } from "../../components/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { editBot } from "../catalog/make-skill";
import { Avatar } from "../shared/avatar";
import { me } from "../shared/me";
import { failed, Hint } from "../shared/parts";
import { type BriefItem, mayEdit, pinBot } from "./main-chat";
import { useNewChat } from "./new-chat";

/** Who a bot is and what can be done with it, behind its face. */
export function BotPopover({ bot, children }: { bot: BriefItem; children: ReactElement }) {
  const chat = useNewChat();
  const [open, setOpen] = useState(false);
  const pin = bot.pinned ? "Unpin" : "Pin";
  const then = (act: () => unknown) => () => {
    setOpen(false);
    act();
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        aria-label={`About ${bot.title}`}
        className="cursor-pointer rounded-full transition-transform hover:scale-110 focus-visible:outline-2 focus-visible:outline-ring"
      >
        {children}
      </PopoverTrigger>
      <PopoverPopup align="start" width="md">
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-3">
            <Avatar icon={bot.settings.icon} name={bot.slug} className="size-14" />
            <p className="min-w-0 flex-1 font-semibold">{bot.title}</p>
          </div>
          {bot.description ? (
            <p className="text-muted-foreground text-sm">{bot.description}</p>
          ) : null}
          {me.space?.role === "viewer" ? null : (
            <div className="flex gap-2">
              <Button
                size="sm"
                className="flex-1"
                onClick={then(() => void chat(`$bot-${bot.slug} `).catch(failed))}
              >
                <MessageCirclePlusIcon />
                New chat
              </Button>
              {mayEdit(bot) ? (
                <Button
                  size="sm"
                  variant="outline"
                  className="flex-1"
                  onClick={then(() => void editBot(bot.id))}
                >
                  <PencilIcon />
                  Edit
                </Button>
              ) : null}
              <Hint text={pin}>
                <Button
                  size="icon-sm"
                  variant="outline"
                  aria-label={`${pin}: ${bot.title}`}
                  onClick={() => pinBot(bot)}
                >
                  {bot.pinned ? <PinOffIcon /> : <PinIcon />}
                </Button>
              </Hint>
            </div>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}
