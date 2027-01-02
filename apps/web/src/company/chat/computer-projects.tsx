import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  createEnvironmentRpcCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { CommandId, type EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { SourceControlRepositoryError } from "@t3tools/contracts/sourceControl";
import * as Schema from "effect/Schema";
import {
  ChevronDownIcon,
  CloudIcon,
  CornerLeftUpIcon,
  FolderIcon,
  FolderPlusIcon,
  LaptopIcon,
  XIcon,
} from "lucide-react";
import { useState } from "react";

import { useComposerDraftStore } from "../../composerDraftStore";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Menu, MenuPopup, MenuRadioGroup, MenuTrigger } from "../../components/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../../components/ui/popover";
import { Spinner } from "../../components/ui/spinner";
import { connectionAtomRuntime } from "../../connection/runtime";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { newMessageId } from "../../lib/utils";
import { readProjects, readThreadShells, useProjects } from "../../state/entities";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { filesystemEnvironment } from "../../state/filesystem";
import { orchestrationEnvironment } from "../../state/orchestration";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { api } from "../shared/api";
import { offlineSince } from "../shared/format";
import { me } from "../shared/me";
import { Dot, failed, Hint } from "../shared/parts";
import { tellRules } from "./computer";
import { type Computer, reach, useComputers, useThisName } from "./computers";
import { useFolder, useHere } from "./devices";
import { atWork } from "./main-chat";
import { listed, Place } from "./place";

// Where a project is: the company's cloud or one of the person's computers, and a folder there. Only this page reaches T3 Code on
// a computer, so what the server does for those in the cloud (projects.go) is done here. In a folder that was there already
// nothing is written, moved or deleted, except for the repositories that the person adds.

/** Where a new project goes. Without a folder it gets a new one with its name. */
export type Where = {
  environmentId: EnvironmentId;
  /** Null for the company's cloud. */
  computer: string | null;
  folder?: Folder | undefined;
};
type Folder = { path: string; isNew: boolean };

/** Whether the folder has things of the person. There nothing starts until they say so. */
export const isTheirs = ({ folder }: Where) => folder !== undefined && !folder.isNew;

/** The choice of where a new project goes: the computer, for who has one that can be chosen, and the folder. */
export function ChooseWhere({
  where,
  onChange,
}: {
  where: Where;
  onChange: (where: Where) => void;
}) {
  const computers = useComputers();
  const cloud = usePrimaryEnvironmentId();
  const here = useHere();
  const own = useThisName() ?? "This computer";
  const ready = useFolder();
  const [going, setGoing] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const others = me.space ? [] : listed(computers);
  const mine = me.space ? null : here;
  const { folder } = where;
  const choose = async (computer: string, find: () => Promise<EnvironmentId>) => {
    setGoing(true);
    try {
      const environmentId = await find();
      await ready(environmentId);
      onChange({ environmentId, computer });
    } catch (error) {
      failed(error);
    } finally {
      setGoing(false);
    }
  };
  const chooseOther = (one: Computer) => choose(one.name, () => reach(one));
  const Icon = where.computer ? LaptopIcon : CloudIcon;
  return (
    <>
      {others.length > 0 || mine !== null ? (
        <Menu>
          <MenuTrigger
            render={
              <button
                type="button"
                className="company-chip"
                aria-label={`Where: ${where.computer ?? "Cloud"}`}
                disabled={going}
              />
            }
          >
            {going ? <Spinner className="size-3.5" /> : <Icon className="size-3.5" />}
            {where.computer ?? "Cloud"}
            <ChevronDownIcon className="size-3.5" />
          </MenuTrigger>
          <MenuPopup className="w-75">
            <MenuRadioGroup value={where.environmentId}>
              <Place
                value={cloud}
                icon={CloudIcon}
                name="Cloud"
                isChosen={where.computer === null}
                onChoose={() => cloud && onChange({ environmentId: cloud, computer: null })}
              />
              {mine ? (
                <Place
                  value={mine}
                  icon={LaptopIcon}
                  name={own}
                  isChosen={where.environmentId === mine}
                  onChoose={() => void choose(own, async () => mine)}
                >
                  {own === "This computer" ? <Dot on /> : "This computer"}
                </Place>
              ) : null}
              {others.map((one) => (
                <Place
                  key={one.id}
                  value={one.environment || String(one.id)}
                  icon={LaptopIcon}
                  name={one.name}
                  isOff={!one.ready || !one.online}
                  isChosen={where.environmentId === one.environment}
                  onChoose={() => void chooseOther(one)}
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
            </MenuRadioGroup>
          </MenuPopup>
        </Menu>
      ) : null}
      <span className="company-chip min-w-0 max-w-full">
        <Popover open={choosing} onOpenChange={setChoosing}>
          <Hint text={folder?.path ?? "Optional. Without one, it gets a new folder."}>
            <PopoverTrigger
              className="flex min-w-0 cursor-pointer items-center gap-1.5"
              aria-label={folder ? `Folder: ${folder.path}` : "Folder"}
              disabled={going}
            >
              <FolderIcon className="size-3.5 shrink-0" />
              <span className="truncate">{folder ? lastOf(folder.path) : "Folder"}</span>
            </PopoverTrigger>
          </Hint>
          <PopoverPopup
            align="start"
            width="md"
            aria-label={where.computer ? `Folder on ${where.computer}` : "Folder in the cloud"}
          >
            <ChooseFolder
              {...where}
              onChoose={(folder) => {
                onChange({ ...where, folder });
                setChoosing(false);
              }}
            />
          </PopoverPopup>
        </Popover>
        {folder ? (
          <button
            type="button"
            aria-label="Remove the folder"
            onClick={() => onChange({ ...where, folder: undefined })}
          >
            <XIcon className="size-3.5" />
          </button>
        ) : null}
      </span>
    </>
  );
}

/** A folder that is there already, which T3 Code lists, or the name of a new one. It is made with the project. */
function ChooseFolder({
  environmentId,
  computer,
  folder,
  onChoose,
}: Where & { onChoose: (folder: Folder) => void }) {
  // In the cloud, only the work folder is the person's.
  const top = computer === null ? workOf(environmentId) : undefined;
  const start = folder && !folder.isNew ? folder.path : (top ?? "~");
  const [at, setAt] = useState(`${start}/`);
  const [name, setName] = useState<string>();
  const { data, error, isPending } = useEnvironmentQuery(
    filesystemEnvironment.browse({ environmentId, input: { partialPath: at } }),
  );
  const taken = useProjects().find(
    (one) => one.environmentId === environmentId && one.workspaceRoot === data?.parentPath,
  );
  const folders = data?.entries.filter(({ name }) => !name.startsWith(".")) ?? [];
  const into = (path: string) => setAt(`${path.replace(/[\\/]+$/, "")}/`);
  const isNew = name !== undefined;
  const isThere =
    isNew && data !== null && data.entries.some((one) => isSame(one.name, folderName(name)));
  const path = data?.parentPath ?? "";
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation(); // or React would also send the one of the project
        onChoose({ path: isNew ? inside(path, folderName(name)) : path, isNew });
      }}
    >
      <div className="flex items-center gap-1">
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          aria-label="Up"
          disabled={!data || path === top}
          onClick={() => into(`${path.replace(/[\\/]+$/, "")}/..`)}
        >
          <CornerLeftUpIcon />
        </Button>
        <Hint text={path}>
          <span className="min-w-0 flex-1 truncate font-medium text-sm">
            {path === top ? "Files" : lastOf(path) || "…"}
          </span>
        </Hint>
        {isPending ? <Spinner className="size-4" /> : null}
        <Hint text="New folder">
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="New folder"
            aria-pressed={isNew}
            disabled={!data}
            onClick={() => setName(isNew ? undefined : "")}
          >
            <FolderPlusIcon />
          </Button>
        </Hint>
      </div>
      {isNew ? (
        <Input
          autoFocus
          maxLength={60}
          placeholder="Name of the new folder"
          aria-label="Name of the new folder"
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
      ) : null}
      {isThere ? (
        <p className="text-muted-foreground text-sm">There is a folder with this name.</p>
      ) : null}
      {error ? <p className="text-destructive text-sm">{String(error)}</p> : null}
      {taken && !isNew && path !== top ? (
        <p className="text-muted-foreground text-sm">
          {taken.id === "work"
            ? "Chats without a project work here. Choose another."
            : `${taken.title} is in this folder${taken.archivedAt ? ", archived" : ""}.`}
        </p>
      ) : null}
      <div className="-mx-2 flex h-40 flex-col overflow-y-auto">
        {folders.map(({ name, fullPath }) => (
          <button
            key={fullPath}
            type="button"
            className="company-foot"
            onClick={() => into(fullPath)}
          >
            <FolderIcon className="size-4 shrink-0 text-muted-foreground" />
            <span className="truncate">{name}</span>
          </button>
        ))}
      </div>
      <Button
        type="submit"
        size="sm"
        disabled={!data || (isNew ? !name.trim() || isThere : taken !== undefined)}
      >
        Use this folder
      </Button>
    </form>
  );
}

/** The name of a project as that of a folder, as folderName does in the server. */
const folderName = (name: string) =>
  name
    .replace(/[^\p{L}\p{M}\p{Nd}\-_.]+/gu, " ")
    .replace(/^[-. ]+/, "")
    .slice(0, 60)
    .replace(/[. ]+$/, "") || "Project";

/** As Windows and macOS see it, where a folder is the same one in capitals. */
const isSame = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

const inside = (folder: string, name: string) =>
  `${folder.replace(/[\\/]+$/, "")}${folder.includes("\\") ? "\\" : "/"}${name}`;

/** Where the assistant works there when a chat has no project. */
export const workOf = (environmentId: EnvironmentId) =>
  readProjects().find((one) => one.environmentId === environmentId && one.id === "work")
    ?.workspaceRoot;

export const lastOf = (folder: string) => folder.split(/[\\/]/).findLast(Boolean) ?? folder;

/** Saves the goal of a project on a computer. Its assistant reads it from then on, or from the next time the app opens there. */
export async function saveGoal(
  { id, environmentId, folder }: { id: string; environmentId: EnvironmentId; folder: string },
  goal: string,
): Promise<void> {
  await api(`projects/${id}/computer`, "PUT", { goal, environment: environmentId, folder });
  await tellRules(environmentId);
}

/** Leaves the goal in the box to write, where the person sends it or not. */
export const leaveInBox = (environmentId: EnvironmentId, chat: string, goal: string) =>
  useComposerDraftStore
    .getState()
    .setPrompt(scopeThreadRef(environmentId, ThreadId.make(chat)), goal.trim());

/** The first folder with this name that is not there yet, in one that is. */
function useFreeFolder(environmentId: EnvironmentId) {
  const look = useAtomQueryRunner(filesystemEnvironment.getMetadata, {
    reportFailure: false,
    refresh: true,
  });
  return async (folder: string, name: string) => {
    const first = inside(folder, folderName(name));
    const paths = Array.from({ length: 20 }, (_, n) => (n ? `${first} (${n + 1})` : first));
    const found = await look({ environmentId, input: { paths } });
    if (found._tag === "Failure") throw squashAtomCommandFailure(found);
    const free = paths[found.value.entries.indexOf(null)];
    if (!free) throw new Error("There are many folders with that name. Choose another name.");
    return free;
  };
}

const isCloneError = Schema.is(SourceControlRepositoryError);
const cloneRepository = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "company:clone-repository",
  tag: WS_METHODS.sourceControlCloneRepository,
});

/**
 * Brings repositories into the folder of a project on a computer, with the access to git that it has. It says which could not
 * be brought, and gives whether all were.
 */
export function useClone(environmentId: EnvironmentId) {
  const clone = useAtomCommand(cloneRepository, { reportFailure: false });
  const update = useAtomCommand(projectEnvironment.update, { reportFailure: false });
  const freeFolder = useFreeFolder(environmentId);
  return async (id: string, folder: string, addresses: string[]) => {
    const bring = async (remoteUrl: string) => {
      const name = lastOf(remoteUrl).replace(/\.git$/, "");
      const input = { remoteUrl, destinationPath: await freeFolder(folder, name) };
      const cloned = await clone({ environmentId, input });
      if (cloned._tag === "Failure") {
        const error = squashAtomCommandFailure(cloned);
        // Its message is for developers. The detail is what git said.
        throw isCloneError(error) ? new Error(error.detail) : error;
      }
      // T3 Code would find it by itself, but only after a while.
      const trackFolders = [{ path: cloned.value.cwd, name }];
      await update({ environmentId, input: { projectId: ProjectId.make(id), trackFolders } });
    };
    let all = true;
    for (const address of addresses) {
      await bring(address).catch((error) => {
        failed(error);
        all = false;
      });
    }
    return all;
  };
}

/** Makes the project there, with its main chat. In a folder of the person, the goal waits in the box until they send it. */
export function useMakeThere(environmentId: EnvironmentId) {
  const create = useAtomCommand(projectEnvironment.create, { reportFailure: false });
  const dispatch = useAtomCommand(orchestrationEnvironment.v2.dispatchCommand, {
    reportFailure: false,
  });
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const freeFolder = useFreeFolder(environmentId);
  const clone = useClone(environmentId);
  const folderFor = async (where: Where, name: string) => {
    if (where.folder && isTheirs(where)) return where.folder.path;
    if (where.folder) {
      const own = lastOf(where.folder.path);
      return freeFolder(where.folder.path.slice(0, -own.length), own);
    }
    const root = workOf(environmentId);
    if (!root) throw new Error("That computer is not ready yet. Try again in a moment.");
    return freeFolder(root, name);
  };
  const { defaultRuntimeMode: runtimeMode } = useEnvironmentSettings(environmentId);
  return async (
    id: string,
    where: Where,
    { name, goal, repos }: { name: string; goal: string; repos: string[] },
    modelSelection: ModelSelection,
  ) => {
    const existing = () =>
      readProjects().find((one) => one.environmentId === environmentId && one.id === id);
    const folder = existing()?.workspaceRoot ?? (await folderFor(where, name));
    await saveGoal({ id, environmentId, folder }, goal);
    const projectId = ProjectId.make(id);
    const input = {
      projectId,
      title: name,
      workspaceRoot: folder,
      createWorkspaceRootIfMissing: !isTheirs(where),
      defaultModelSelection: null,
    };
    const made = existing() ? null : await create({ environmentId, input });
    if (made?._tag === "Failure" && !(await soon(() => existing() !== undefined))) {
      await api(`projects/${id}/computer`, "DELETE");
      await tellRules(environmentId);
      throw squashAtomCommandFailure(made);
    }
    // From here on nothing is undone: the project is there, and can be used also if its first message does not get out.
    const hasAll = await clone(id, folder, repos);
    const threadId = ThreadId.make(id);
    const commandId = () => CommandId.make(crypto.randomUUID());
    const started = await dispatch({
      environmentId,
      input: {
        type: "thread.create",
        commandId: commandId(),
        threadId,
        projectId,
        title: name,
        titleRenamed: true,
        createdBy: "user",
        creationSource: "web",
        modelSelection,
        runtimeMode,
        interactionMode: "default",
        branch: null,
        worktreePath: null,
      },
    });
    if (started._tag === "Failure") return failed(squashAtomCommandFailure(started));
    await dispatch({
      environmentId,
      input: { type: "thread.auto-settle.set", commandId: commandId(), threadId, enabled: false },
    });
    if (!goal.trim()) return;
    if (isTheirs(where) || !hasAll) return leaveInBox(environmentId, id, goal);
    const message = { messageId: newMessageId(), role: "user" as const, text: goal.trim() };
    const sent = await startTurn({
      environmentId,
      input: {
        threadId,
        message: { ...message, attachments: [] },
        modelSelection,
        runtimeMode,
        interactionMode: "default",
        createdAt: new Date().toISOString(),
      },
    });
    if (sent._tag === "Failure") failed(squashAtomCommandFailure(sent));
  };
}

/** Puts a project on a computer away with its chats, or brings it back. Its folder stays as it is. */
export function useArchiveThere() {
  const dispatch = useAtomCommand(orchestrationEnvironment.v2.dispatchCommand, {
    reportFailure: false,
  });
  const update = useAtomCommand(projectEnvironment.update, { reportFailure: false });
  return async ({ id, environmentId }: EnvironmentProject, archived: boolean) => {
    if (archived) {
      // Also one that looks finished: a program can still run behind it. T3 Code refuses it where there is nothing to stop.
      for (const chat of readThreadShells().filter(
        (one) => one.projectId === id && one.environmentId === environmentId,
      )) {
        const stopped = await dispatch({
          environmentId,
          input: {
            type: "thread.stop",
            commandId: CommandId.make(crypto.randomUUID()),
            threadId: chat.id,
          },
        });
        if (stopped._tag === "Failure" && atWork(chat)) throw squashAtomCommandFailure(stopped);
      }
    }
    const changed = await update({ environmentId, input: { projectId: id, archived } });
    if (changed._tag === "Failure") throw squashAtomCommandFailure(changed);
  };
}

/** Whether something is so within a moment: an answer can get lost after the work was done. */
async function soon(is: () => boolean) {
  for (let tries = 0; !is() && tries < 20; tries++)
    await new Promise((next) => setTimeout(next, 100));
  return is();
}
