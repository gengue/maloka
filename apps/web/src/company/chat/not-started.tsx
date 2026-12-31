import { BotOffIcon } from "lucide-react";

import { Button } from "../../components/ui/button";
import { Empty } from "../shared/parts";

/** In place of a new chat, for an administrator: the rest of the app works without the assistant. */
export const NotStarted = () => (
  <div className="m-auto w-full max-w-lg p-4">
    <Empty
      icon={BotOffIcon}
      title="Your assistant did not start"
      actions={
        <Button size="sm" onClick={() => location.reload()}>
          Try again
        </Button>
      }
    >
      Admin still works.
    </Empty>
  </div>
);
