import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import {
  createEnvironmentRpcCommand,
  executeAtomQuery,
} from "@t3tools/client-runtime/state/runtime";
import { CommandId, type EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { SourceControlRepositoryError } from "@t3tools/contracts/sourceControl";
import * as Schema from "effect/Schema";
import { ChevronDownIcon, CloudIcon, FolderIcon, LaptopIcon, XIcon } from "lucide-react";

import { useComposerDraftStore } from "../../composerDraftStore";
import { Menu, MenuPopup, MenuRadioGroup, MenuTrigger } from "../../components/ui/menu";
import { Spinner } from "../../components/ui/spinner";
import { connectionAtomRuntime } from "../../connection/runtime";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { newMessageId } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readProjects, readThreadShells } from "../../state/entities";
import { filesystemEnvironment } from "../../state/filesystem";
import { orchestrationEnvironment } from "../../state/orchestration";
import { projectEnvironment } from "../../state/projects";
import { threadEnvironment } from "../../state/threads";
import { api } from "../shared/api";
import { failed, Hint, useAction } from "../shared/parts";
import { tellRules } from "./computer";
import { reach, runCommand, useComputers, valueOf } from "./computers";
import { folderOn, until, useHere } from "./devices";
import { atWork } from "./main-chat";
import { Computers, listed } from "./place";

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
export type Folder = { path: string; isNew: boolean };

/** Whether the folder has things of the person. There nothing starts until they say so. */
export const isTheirs = ({ folder }: Where) => folder !== undefined && !folder.isNew;

/** The choice of where a new project goes: the computer, for who has one that can be chosen, and the folder. */
export function ChooseWhere({
  where,
  onChange,
  onFolder,
}: {
  where: Where;
  onChange: (where: Where) => void;
  /** Asks for the step where the folder is chosen. */
  onFolder: () => void;
}) {
  const here = useHere();
  const others = listed(useComputers());
  const [going, run] = useAction();
  const { folder } = where;
  const choose = (computer: string, find: () => Promise<EnvironmentId>) =>
    void run(async () => {
      const environmentId = await find();
      await folderOn(environmentId);
      onChange({ environmentId, computer });
    });
  const Icon = where.computer ? LaptopIcon : CloudIcon;
  return (
    <>
      {others.length > 0 || here !== null ? (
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
              <Computers
                chosen={where.environmentId}
                here={here}
                onCloud={(environmentId) => onChange({ environmentId, computer: null })}
                onHere={(environmentId, name) => choose(name, async () => environmentId)}
                onOther={(one) => choose(one.name, () => reach(one))}
              />
            </MenuRadioGroup>
          </MenuPopup>
        </Menu>
      ) : null}
      <span className="company-chip min-w-0 max-w-full">
        <Hint text={folder?.path ?? "Optional. Without one, it gets a new folder."}>
          <button
            type="button"
            className="flex min-w-0 cursor-pointer items-center gap-1.5"
            aria-label={folder ? `Folder: ${folder.path}` : "Folder"}
            disabled={going}
            onClick={onFolder}
          >
            <FolderIcon className="size-3.5 shrink-0" />
            <span className="truncate">{folder ? lastOf(folder.path) : "Folder"}</span>
          </button>
        </Hint>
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

/** The name of a project as that of a folder, as folderName does in the server. */
export const folderName = (name: string) =>
  name
    .replace(/[^\p{L}\p{M}\p{Nd}\-_.]+/gu, " ")
    .replace(/^[-. ]+/, "")
    .slice(0, 60)
    .replace(/[. ]+$/, "") || "Project";

/** As Windows and macOS see it, where a folder is the same one in capitals. */
export const isSame = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

export const inside = (folder: string, name: string) =>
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
async function freeFolder(environmentId: EnvironmentId, folder: string, name: string) {
  const first = inside(folder, folderName(name));
  const paths = Array.from({ length: 20 }, (_, n) => (n ? `${first} (${n + 1})` : first));
  const look = filesystemEnvironment.getMetadata({ environmentId, input: { paths } });
  const { entries } = valueOf(
    await executeAtomQuery(appAtomRegistry, look, { reportFailure: false, refresh: true }),
  );
  const free = paths[entries.indexOf(null)];
  if (!free) throw new Error("There are many folders with that name. Choose another name.");
  return free;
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
export async function bringRepos(
  { id, environmentId, folder }: { id: string; environmentId: EnvironmentId; folder: string },
  addresses: string[],
): Promise<boolean> {
  let all = true;
  for (const remoteUrl of addresses) {
    try {
      const name = lastOf(remoteUrl).replace(/\.git$/, "");
      const destinationPath = await freeFolder(environmentId, folder, name);
      const input = { remoteUrl, destinationPath };
      const { cwd } = await runCommand(cloneRepository, { environmentId, input });
      // T3 Code would find it by itself, but only after a while.
      const tracked = { projectId: ProjectId.make(id), trackFolders: [{ path: cwd, name }] };
      await runCommand(projectEnvironment.update, { environmentId, input: tracked }).catch(
        () => {},
      );
    } catch (error) {
      // Its message is for developers. The detail is what git said.
      failed(isCloneError(error) ? error.detail : error);
      all = false;
    }
  }
  return all;
}

const dispatch = orchestrationEnvironment.v2.dispatchCommand;
const commandId = () => CommandId.make(crypto.randomUUID());

/** Where the project works there: in a folder of the person, or in a new one next to what there is. */
function folderFor({ environmentId, folder }: Where, name: string) {
  if (folder) {
    if (!folder.isNew) return folder.path;
    const own = lastOf(folder.path);
    return freeFolder(environmentId, folder.path.slice(0, -own.length), own);
  }
  const root = workOf(environmentId);
  if (!root) throw new Error("That computer is not ready yet. Try again in a moment.");
  return freeFolder(environmentId, root, name);
}

/** Makes the project there, with its main chat. In a folder of the person, the goal waits in the box until they send it. */
export function useMakeThere(environmentId: EnvironmentId) {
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
    if (!existing())
      await runCommand(projectEnvironment.create, { environmentId, input }).catch(async (error) => {
        if (await until(existing, 2)) return; // the answer can get lost after the work was done
        await api(`projects/${id}/computer`, "DELETE");
        await tellRules(environmentId);
        throw error;
      });
    // From here on nothing is undone: the project is there, and can be used also if its first message does not get out.
    const hasAll = await bringRepos({ id, environmentId, folder }, repos);
    const threadId = ThreadId.make(id);
    const text = goal.trim();
    const how = { modelSelection, runtimeMode, interactionMode: "default" } as const;
    try {
      await runCommand(dispatch, {
        environmentId,
        input: {
          ...how,
          type: "thread.create",
          commandId: commandId(),
          threadId,
          projectId,
          title: name,
          titleRenamed: true,
          createdBy: "user",
          creationSource: "web",
          branch: null,
          worktreePath: null,
        },
      });
      await runCommand(dispatch, {
        environmentId,
        input: { type: "thread.auto-settle.set", commandId: commandId(), threadId, enabled: false },
      }).catch(() => {});
      if (!text) return;
      if (isTheirs(where) || !hasAll) return leaveInBox(environmentId, id, goal);
      await runCommand(threadEnvironment.startTurn, {
        environmentId,
        input: {
          ...how,
          threadId,
          message: { messageId: newMessageId(), role: "user", text, attachments: [] },
          createdAt: new Date().toISOString(),
        },
      });
    } catch (error) {
      failed(error);
    }
  };
}

/** Puts a project on a computer away with its chats, or brings it back. Its folder stays as it is. */
export async function archiveThere({ id, environmentId }: EnvironmentProject, archived: boolean) {
  const chats = readThreadShells().filter(
    (one) => archived && one.projectId === id && one.environmentId === environmentId,
  );
  // Also one that looks finished: a program can still run behind it. T3 Code refuses it where there is nothing to stop.
  for (const chat of chats) {
    const input = { type: "thread.stop", commandId: commandId(), threadId: chat.id } as const;
    await runCommand(dispatch, { environmentId, input }).catch((error) => {
      if (atWork(chat)) throw error;
    });
  }
  await runCommand(projectEnvironment.update, {
    environmentId,
    input: { projectId: id, archived },
  });
}
