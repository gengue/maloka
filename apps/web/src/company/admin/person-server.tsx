import { LoaderCircleIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { api, type Person, type Server } from "../shared/api";
import { Choice, failed, useApi, useEvery } from "../shared/parts";
import type { Act } from "./people";

export function PersonServer({ person, act }: { person: Person; act: Act }) {
  const [servers, reload] = useApi<Server[]>("admin/servers");
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    if (!servers || servers.length < 2) return; // there is no move to follow
    await Promise.all([reload(), act("people", "GET")]);
  };
  useEvery(3, refresh);
  if (!servers || servers.length < 2) return null;
  const change = async (server?: number) => {
    if (
      server !== undefined &&
      (server === person.serverId ||
        !servers.some((one) => one.id === server && one.state === "on"))
    )
      return;
    if (
      server !== undefined &&
      !confirm(
        "Their files go with them. It starts when their assistant has nothing to do, and they cannot use it for a few minutes.",
      )
    )
      return;
    await send(
      server === undefined ? "DELETE" : "POST",
      server === undefined ? undefined : { server },
    );
  };
  const send = async (method: "POST" | "DELETE", body?: object) => {
    setBusy(true);
    try {
      await api(`admin/people/${person.id}/move`, method, body);
      await refresh();
    } catch (error) {
      failed(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        Server
        <div className="w-64 max-w-full">
          <Choice
            label="Server"
            value={String(person.serverId)}
            disabled={busy || person.movingTo !== 0}
            options={[
              ...(person.serverId === 0 ? [["0", "None yet", true] as const] : []),
              ...servers.map((one) => [String(one.id), one.name, one.state !== "on"] as const),
            ]}
            onChange={(id) => void change(Number(id))}
          />
        </div>
      </div>
      {person.movingTo !== 0 ? (
        <div className="flex min-w-0 items-center gap-2 text-sm">
          <LoaderCircleIcon
            aria-hidden
            className="size-4 shrink-0 animate-spin text-muted-foreground"
          />
          <p role="status" className="min-w-0 flex-1 break-words">
            Moving to {servers.find((one) => one.id === person.movingTo)?.name ?? "server"}
          </p>
          <Button
            size="icon-sm"
            variant="ghost"
            disabled={busy}
            aria-label="Stop move"
            onClick={() => void change()}
          >
            <XIcon />
          </Button>
        </div>
      ) : null}
      {person.moveProblem ? (
        <p role="alert" className="break-words text-destructive text-sm">
          {person.moveProblem}
        </p>
      ) : null}
      {person.movingTo === 0 &&
      servers.some((one) => one.id === person.serverId && one.state === "away") ? (
        <Button
          size="sm"
          variant="outline"
          className="self-end"
          disabled={busy}
          onClick={() =>
            confirm(
              "Their server does not answer. This gives them an assistant on another one without any files or chats. Only do it if their server is lost and there is no copy. If it comes back, their old files are still on it.",
            ) && void send("POST", { empty: true })
          }
        >
          Start with empty files
        </Button>
      ) : null}
    </div>
  );
}
