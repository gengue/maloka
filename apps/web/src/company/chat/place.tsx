import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ScopedProjectRef } from "@t3tools/contracts/environment";
import {
  CheckIcon,
  ChevronDownIcon,
  CloudIcon,
  LaptopIcon,
  type LucideIcon,
  PlusIcon,
  ServerIcon,
} from "lucide-react";
import { type ReactElement, type ReactNode, useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import { Dialog, DialogPanel, DialogPopup, DialogTitle } from "../../components/ui/dialog";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../../components/ui/menu";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "../../components/ui/popover";
import { Spinner } from "../../components/ui/spinner";
import { composerTargetKey, type DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { moveDraftToProject } from "../../lib/moveDraftToProject";
import { useProjects } from "../../state/entities";
import { readEnvironment, usePrimaryEnvironmentId } from "../../state/environments";
import { AddComputer } from "./add-computer";
import { endChoosing, giveUpChoosing, startChoosing, useChoosing } from "./choosing";
import { isInProgram, useComputer } from "./computer";
import {
  type Computer,
  type Computers,
  lookForComputers,
  named,
  reach,
  useComputers,
  useThisName,
} from "./computers";
import { useDeviceName, useDevices, useFolder, useHere, useOtherComputer } from "./devices";
import { offlineSince } from "../shared/format";
import { me } from "../shared/me";
import { Dot, failed, useApi } from "../shared/parts";
import { useProjectOf } from "./my-projects";

// Where an assistant works: in the company's cloud, on the computer in front of the person, on another of theirs, or on a server.

/** The app is not for these. An iPad says that it is a Mac. */
const isPhone =
  /Android|iPhone|iPad/.test(navigator.userAgent) ||
  (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));

type Installer = { name: string; system: string };

/** What a place is called, with its sign. */
export function usePlace(environment: EnvironmentId | null) {
  const primary = usePrimaryEnvironmentId();
  const device = useDeviceName(environment);
  const other = useOtherComputer(environment);
  const own = useThisName();
  if (environment === null || environment === primary)
    return { name: "Cloud", icon: CloudIcon, cloud: true };
  if (other !== null) return { name: other, icon: LaptopIcon, cloud: false, other: true };
  if (device !== null) return { name: device, icon: ServerIcon, cloud: false, device: true };
  return isInProgram
    ? { name: own ?? "This computer", icon: LaptopIcon, cloud: false }
    : { name: "Another computer", icon: LaptopIcon, cloud: false, other: true };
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
  const { name, cloud, device, other } = usePlace(environment);
  return (
    <Popover>
      <PopoverTrigger render={trigger}>{children}</PopoverTrigger>
      <PopoverPopup align="end" className="w-80">
        <div className="flex flex-col gap-2 text-sm">
          <PopoverTitle className="text-base">Works in: {name}</PopoverTitle>
          <p className="text-muted-foreground">
            {cloud
              ? "The assistant uses a private computer in your company's cloud. It keeps working after you close this page."
              : other
                ? "The assistant uses the files and programs of this other computer. It stops when it sleeps."
                : device
                  ? "The assistant is the one installed on this server, with its files and programs."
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

/** Beside the title of an open chat. A project in the cloud says nothing about it. */
export function PlaceSign({
  environment,
  projectId,
}: {
  environment: EnvironmentId;
  projectId: string | undefined;
}) {
  const { name, icon: Icon, cloud } = usePlace(environment);
  const project = useProjectOf(projectId ? { environmentId: environment, projectId } : null);
  if (project && cloud) return null;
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

/** Before a chat starts: the choice of where it works. The computer in front of the person is only apart in our app: a browser cannot use it. */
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
  const computers = useComputers();
  const servers = useDevices();
  const here = useHere();
  const own = useThisName() ?? "This computer";
  const folder = useFolder();
  const going = useChoosing((now) => now.name);
  const [asking, setAsking] = useState<"computer" | "app">();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- whoever leaves the page while a computer connects does not go there any more
  useEffect(() => giveUpChoosing, []);
  const chosen = activeProjectRef?.environmentId ?? primary;
  const now = usePlace(chosen);
  const { name, icon: Icon } = going === null ? now : { name: going, icon: LaptopIcon };
  const cloud = projects.find((one) => one.id === "work" && one.environmentId === primary);
  const mine = projects.find((one) => one.environmentId === here);
  const goTo = async (project: EnvironmentProject) => {
    if (project.environmentId === chosen) return;
    if (draftId !== null && moveDraftToProject(draftId, project)) return;
    const draft = draftId && useComposerDraftStore.getState().getComposerDraft(draftId);
    const prompt = draft?.prompt ?? "";
    await open(scopeProjectRef(project.environmentId, project.id), { prompt }); // the bot's name goes along
  };
  const choose = (to: string, find: () => Promise<EnvironmentProject | undefined>) => {
    const turn = startChoosing(to, draftId && composerTargetKey(draftId));
    const isStillIt = () => useChoosing.getState().turn === turn;
    return find()
      .then((project) => (project && isStillIt() ? goTo(project) : undefined))
      .then(
        () => isStillIt() && endChoosing(),
        (error) => {
          if (!isStillIt()) return;
          giveUpChoosing();
          failed(error);
        },
      );
  };
  const chooseComputer = (one: Computer) => choose(one.name, async () => folder(await reach(one)));
  const chooseServer = (environment: EnvironmentId) =>
    choose(readEnvironment(environment)?.label ?? "Server", () => folder(environment));
  const mark = (environment: string) => going === null && environment === chosen;
  return (
    <div role="group" aria-label="Where it works" className="flex max-w-full justify-center">
      <Menu onOpenChange={(isOpen) => isOpen && !me.space && void lookForComputers()}>
        <MenuTrigger
          render={
            <Button
              variant="outline"
              className="max-w-full rounded-full before:rounded-full"
              aria-label={`Works in: ${name}`}
              aria-busy={going !== null}
            />
          }
        >
          {going === null ? <Icon /> : <Spinner />}
          <span className="max-w-60 truncate">{name}</span>
          <ChevronDownIcon />
        </MenuTrigger>
        <MenuPopup className="w-75">
          <MenuRadioGroup value={going === null ? chosen : null}>
            <Place
              value={primary}
              icon={CloudIcon}
              name="Cloud"
              isChosen={mark(primary ?? "")}
              onChoose={() => void choose("Cloud", async () => cloud)}
            />
            {mine ? (
              <Place
                value={mine.environmentId}
                icon={LaptopIcon}
                name={own}
                isChosen={mark(mine.environmentId)}
                onChoose={() => void choose(own, async () => mine)}
              >
                {own === "This computer" ? <Dot on /> : "This computer"}
              </Place>
            ) : isInProgram ? (
              <MenuItem className="min-h-10 gap-3 sm:min-h-9" onClick={() => setAsking("app")}>
                <LaptopIcon />
                <span className="truncate">{own}</span>
              </MenuItem>
            ) : null}
            {me.space
              ? null
              : listed(computers).map((one) => (
                  <Place
                    key={one.id}
                    value={one.environment || String(one.id)}
                    icon={LaptopIcon}
                    name={one.name}
                    isOff={!one.ready || !one.online}
                    isChosen={one.online && mark(one.environment)}
                    onChoose={() => void chooseComputer(one)}
                  >
                    {!one.ready ? (
                      `Update ${me.product} there`
                    ) : one.online ? (
                      <Dot on />
                    ) : (
                      offlineSince(one.usedAt)
                    )}
                  </Place>
                ))}
            {me.space
              ? null
              : servers.map(({ environmentId, label, connection }) => (
                  <Place
                    key={environmentId}
                    value={environmentId}
                    icon={ServerIcon}
                    name={label}
                    isOff={connection.phase !== "connected"}
                    isChosen={mark(environmentId)}
                    onChoose={() => void chooseServer(environmentId)}
                  >
                    {connection.phase === "connected" ? <Dot on /> : "Offline"}
                  </Place>
                ))}
          </MenuRadioGroup>
          {me.space ? null : (
            <>
              <MenuSeparator />
              {/* Without the use from elsewhere, the app is still how a computer works. */}
              {computers.offered || isInProgram || isPhone ? null : (
                <MenuItem className="min-h-10 gap-3 sm:min-h-9" onClick={() => setAsking("app")}>
                  <LaptopIcon />
                  Get the app
                </MenuItem>
              )}
              <MenuItem className="min-h-10 gap-3 sm:min-h-9" onClick={() => setAsking("computer")}>
                <PlusIcon />
                Add a computer
              </MenuItem>
            </>
          )}
        </MenuPopup>
      </Menu>
      {asking === "computer" ? (
        <AddComputer
          onClose={() => setAsking(undefined)}
          onStart={async (one) => void chooseComputer(one)}
          onServer={(one) => void chooseServer(one)}
        />
      ) : null}
      {asking === "app" ? (
        <Dialog open onOpenChange={(isOpen) => isOpen || setAsking(undefined)}>
          <DialogPopup className="max-w-sm">
            <DialogPanel>
              <GetComputer />
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      ) : null}
    </div>
  );
}

/** The computers to show: those that can be used, on or not, and those that only miss a newer app. Each once, though signed in twice. */
export function listed({ offered, list }: Computers): Computer[] {
  if (!offered) return [];
  const used = list.filter((one) => one.remote || !one.ready);
  const here = list.find((one) => one.this);
  return used.filter(
    (one) =>
      !one.this &&
      (one.environment === "" ||
        (one.environment !== here?.environment && named(used, one.environment) === one)),
  );
}

/** One place to choose. What is beside its name says whether it is on. */
export function Place({
  value,
  icon: Icon,
  name,
  isOff = false,
  isChosen,
  onChoose,
  children,
}: {
  value: string | null;
  icon: LucideIcon;
  name: string;
  isOff?: boolean;
  isChosen: boolean;
  onChoose: () => void;
  children?: ReactNode;
}) {
  return (
    <MenuRadioItem
      closeOnClick
      value={value}
      disabled={isOff}
      className="min-h-10 sm:min-h-9"
      onClick={onChoose}
    >
      <span className="flex items-center gap-3">
        <Icon className="text-muted-foreground" />
        <span className="min-w-16 flex-1 truncate">{name}</span>
        {isChosen ? (
          <CheckIcon />
        ) : typeof children === "string" ? (
          <span className="truncate text-muted-foreground text-xs">{children}</span>
        ) : (
          children
        )}
      </span>
    </MenuRadioItem>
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
      A web page cannot open the files and programs of your computer. The app can.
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
    <DialogTitle className="pr-8">{title}</DialogTitle>
    <div className="text-muted-foreground">{children}</div>
  </div>
);
