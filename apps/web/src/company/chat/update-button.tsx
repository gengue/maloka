import { useAtomValue } from "@effect/atom-react";
import { ArrowUpCircleIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { environmentThreadShells } from "../../state/threads";
import { failed } from "../shared/parts";
import { restartToUpdate, useNewVersion } from "./computer";
import { useIsOfApp } from "./devices";
import { WORKING } from "./main-chat";

/** Only in the desktop app, once a new version of it waits. T3 Code's own notices are about the assistants. */
export const UpdateButton = () => (useNewVersion() ? <Restart /> : null);

function Restart() {
  const [restarting, setRestarting] = useState(false);
  const isOfApp = useIsOfApp();
  // Also those that a filter of T3 Code's hides.
  const busy = useAtomValue(environmentThreadShells.threadShellsAtom).some(
    (one) => isOfApp(one.environmentId) && WORKING.has(one.latestRun?.status ?? ""),
  );
  const restart = async () => {
    if (busy && !confirm("An assistant is working. Stop it and restart?")) return;
    setRestarting(true);
    await restartToUpdate().catch(failed);
    setRestarting(false);
  };
  return (
    <div className="shrink-0 px-2.5 pb-2.5">
      <Button
        variant="outline"
        className="w-full rounded-full before:rounded-full"
        disabled={restarting}
        onClick={() => void restart()}
      >
        {restarting ? <Spinner /> : <ArrowUpCircleIcon className="text-primary" />}
        Restart to update
      </Button>
    </div>
  );
}
