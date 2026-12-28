import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import { CloudIcon, LaptopIcon, PlusIcon, ServerIcon } from "lucide-react";
import { type ReactElement, type ReactNode, useState } from "react";

import { Button } from "../../components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../../components/ui/popover";
import { type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { cn } from "../../lib/utils";
import { moveDraftToProject } from "../../lib/moveDraftToProject";
import { useProjects } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { AddDevice } from "./add-device";
import { useComputer } from "./computer";
import { useDeviceName, useDevices, useFolder } from "./devices";
import { me } from "../shared/me";
import { failed, Hint, useApi } from "../shared/parts";

// Where an assistant works: in the company's cloud, on the computer in front of the person, or on another device of theirs.

type Installer = { name: string; system: string };

/** What a place is called, with its sign. */
export function usePlace(environment: EnvironmentId) {
  const primary = usePrimaryEnvironmentId();
  const device = useDeviceName(environment);
  if (environment === primary) return { name: "Cloud", icon: CloudIcon, cloud: true };
  return device === null
    ? { name: "This computer", icon: LaptopIcon, cloud: false }
    : { name: device, icon: ServerIcon, cloud: false, device: true };
}

/** Explains where this chat works. It stays there: another place needs another chat. */
export function PlaceHelp({
  environment,
  trigger,
  children,
}: {
  environment: EnvironmentId;
  trigger: ReactElement<Record<string, unknown>>;
  children: ReactNode;
}) {
  const { name, cloud, device } = usePlace(environment);
  return (
    <Popover>
      <PopoverTrigger render={trigger}>{children}</PopoverTrigger>
      <PopoverPopup align="end" className="w-80">
        <div className="flex flex-col gap-2 text-sm">
          <PopoverTitle className="text-base">Works in: {name}</PopoverTitle>
          <p className="text-muted-foreground">
            {cloud
              ? "The assistant uses a private computer in your company's cloud. It keeps working after you close this page."
              : device
                ? "The assistant is the one installed on this device, with its files and programs."
                : "The assistant uses the files and programs of this computer. It stops when the app closes or the computer sleeps."}
          </p>
          <p className="text-muted-foreground">
            A chat stays where it started. To change the place, start a new chat.
          </p>
        </div>
      </PopoverPopup>
    </Popover>
  );
}

/** Beside the title of an open chat. */
export function PlaceSign({ environment }: { environment: EnvironmentId }) {
  const { name, icon: Icon } = usePlace(environment);
  return (
    <PlaceHelp
      environment={environment}
      trigger={
        <button
          type="button"
          aria-label={`Works in: ${name}`}
          className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
        />
      }
    >
      <Icon className="size-4" />
    </PlaceHelp>
  );
}

/** Before a chat starts: the choice of where it works. Without this computer, it says how to get it. */
export function ChoosePlace({
  draftId,
  activeProjectRef,
}: {
  draftId: DraftId | null;
  activeProjectRef: ScopedProjectRef | null;
}) {
  const primary = usePrimaryEnvironmentId();
  const projects = useProjects();
  const open = useNewThreadHandler();
  const mine = useDevices();
  const devices = me.space ? [] : mine;
  const folder = useFolder();
  const [adding, setAdding] = useState(false);
  const chosen = activeProjectRef?.environmentId;
  const cloud = projects.find((one) => one.environmentId === primary);
  const computer = projects.find(
    ({ environmentId }) =>
      environmentId !== primary && !mine.some((one) => one.environmentId === environmentId),
  );
  const choose = (project: typeof cloud) => {
    if (!project || project.environmentId === activeProjectRef?.environmentId) return;
    if (draftId !== null && moveDraftToProject(draftId, project)) return;
    const draft = draftId && useComposerDraftStore.getState().getComposerDraft(draftId);
    const prompt = draft?.prompt ?? "";
    void open(scopeProjectRef(project.environmentId, project.id), { prompt }); // the bot's name goes along
  };
  const chooseDevice = (environment: EnvironmentId) => folder(environment).then(choose, failed);
  const look = (on: boolean) => ({
    size: "sm" as const,
    variant: on ? ("secondary" as const) : ("ghost" as const),
    "aria-pressed": on,
    className: cn("rounded-full", !on && "text-muted-foreground"),
  });
  return (
    <div
      role="group"
      aria-label="Where it works"
      className="flex flex-wrap items-center justify-center gap-1 rounded-3xl border bg-background/60 p-1"
    >
      <Button {...look(chosen === undefined || chosen === primary)} onClick={() => choose(cloud)}>
        <CloudIcon />
        Cloud
      </Button>
      {computer ? (
        <Button {...look(chosen === computer.environmentId)} onClick={() => choose(computer)}>
          <LaptopIcon />
          This computer
        </Button>
      ) : (
        <Popover>
          <PopoverTrigger render={<Button {...look(false)} aria-pressed={undefined} />}>
            <LaptopIcon />
            This computer
          </PopoverTrigger>
          <PopoverPopup className="w-80">
            <GetComputer />
          </PopoverPopup>
        </Popover>
      )}
      {devices.map(({ environmentId, label, connection }) => (
        <Button
          key={environmentId}
          {...look(chosen === environmentId)}
          disabled={connection.phase !== "connected"}
          onClick={() => void chooseDevice(environmentId)}
        >
          <ServerIcon />
          <span className="max-w-40 truncate">{label}</span>
        </Button>
      ))}
      {me.space ? null : (
        <Hint text="Add a device">
          <Button
            size="icon-sm"
            variant="ghost"
            className="rounded-full text-muted-foreground"
            aria-label="Add a device"
            onClick={() => setAdding(true)}
          >
            <PlusIcon />
          </Button>
        </Hint>
      )}
      {adding ? (
        <AddDevice onClose={() => setAdding(false)} onAdded={(one) => void chooseDevice(one)} />
      ) : null}
    </div>
  );
}

/** Why this computer cannot be chosen now, and what to do about it. */
function GetComputer() {
  const { state, problem } = useComputer();
  if (me.space)
    return <Why title="Team chats work in the cloud">So the whole team can use them.</Why>;
  if (state === "starting") return <Why title="Getting this computer ready">One moment.</Why>;
  if (state === "failed")
    return (
      <Why title="This computer did not start">
        {problem} Close the {me.product} app and open it again.
      </Why>
    );
  if (state === "ready") return <Why title="Connecting to this computer">One moment.</Why>;
  return (
    <Why title={`Use the ${me.product} app`}>
      A web page cannot open the files and programs of your computer. The app can: sign in there and
      choose “This computer”.
      <Installers />
    </Why>
  );
}

function Installers() {
  const [installers] = useApi<Installer[]>("installers");
  if (!installers) return null;
  if (installers.length === 0)
    return <span className="mt-2 block text-foreground">Ask your administrator for the app.</span>;
  return (
    <span className="mt-3 flex flex-wrap gap-2">
      <span className="w-full text-foreground">Its address: {location.host}</span>
      {installers.map(({ name, system }) => (
        <Button
          key={name}
          size="sm"
          render={<a href={`/company/installers/${encodeURIComponent(name)}`} download={name} />}
        >
          Download for {system}
        </Button>
      ))}
    </span>
  );
}

const Why = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="flex flex-col gap-1.5 text-sm">
    <PopoverTitle className="text-base">{title}</PopoverTitle>
    <div className="text-muted-foreground">{children}</div>
  </div>
);
