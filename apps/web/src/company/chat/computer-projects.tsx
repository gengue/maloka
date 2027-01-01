import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { CommandId, type EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type { ModelSelection } from "@t3tools/contracts/modelSelection";
import { ChevronDownIcon, CloudIcon, CornerLeftUpIcon, FolderIcon, LaptopIcon } from "lucide-react";
import { useState } from "react";

import { useComposerDraftStore } from "../../composerDraftStore";
import { Button } from "../../components/ui/button";
import { Menu, MenuPopup, MenuRadioGroup, MenuTrigger } from "../../components/ui/menu";
import { Spinner } from "../../components/ui/spinner";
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
import { Dot, failed, FormDialog, Hint } from "../shared/parts";
import { tellRules } from "./computer";
import { type Computer, reach, useComputers, useThisName } from "./computers";
import { useFolder, useHere } from "./devices";
import { atWork } from "./main-chat";
import { listed, Place } from "./place";

// A project in a folder of one of the person's computers. Only this page reaches T3 Code there, so what the server does for
// those in the cloud (projects.go) is done here. Nothing is written in that folder, nor moved, nor deleted.

/** Where a new project goes. Null is the company's cloud, which makes a folder. On a computer no folder asks for a new one too. */
export type Where = {
  environmentId: EnvironmentId;
  computer: string;
  folder?: string;
} | null;

/** The choice of where a new project goes. It is only there for who has a computer that can be chosen. */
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
  if (others.length === 0 && mine === null) return null;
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
  const Icon = where ? LaptopIcon : CloudIcon;
  return (
    <>
      <Menu>
        <MenuTrigger
          render={
            <button
              type="button"
              className="company-chip"
              aria-label={`Where: ${where?.computer ?? "Cloud"}`}
              disabled={going}
            />
          }
        >
          {going ? <Spinner className="size-3.5" /> : <Icon className="size-3.5" />}
          {where?.computer ?? "Cloud"}
          <ChevronDownIcon className="size-3.5" />
        </MenuTrigger>
        <MenuPopup className="w-75">
          <MenuRadioGroup value={where?.environmentId ?? cloud}>
            <Place
              value={cloud}
              icon={CloudIcon}
              name="Cloud"
              isChosen={where === null}
              onChoose={() => onChange(null)}
            />
            {mine ? (
              <Place
                value={mine}
                icon={LaptopIcon}
                name={own}
                isChosen={where?.environmentId === mine}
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
                isChosen={where?.environmentId === one.environment}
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
      {where ? (
        <Hint text={where.folder ?? "Choose a folder"}>
          <button
            type="button"
            className="company-chip min-w-0 max-w-full"
            aria-label={`Folder: ${where.folder ?? "New folder"}`}
            onClick={() => setChoosing(true)}
          >
            <FolderIcon className="size-3.5 shrink-0" />
            <span className="truncate">{where.folder ? lastOf(where.folder) : "New folder"}</span>
          </button>
        </Hint>
      ) : null}
      {where && choosing ? (
        <ChooseFolder
          {...where}
          onChoose={(folder) => onChange({ ...where, folder })}
          onClose={() => setChoosing(false)}
        />
      ) : null}
    </>
  );
}

/** A folder that is there already. T3 Code lists those of the computer. */
function ChooseFolder({
  environmentId,
  computer,
  onChoose,
  onClose,
}: {
  environmentId: EnvironmentId;
  computer: string;
  onChoose: (folder: string) => void;
  onClose: () => void;
}) {
  const [at, setAt] = useState("~/");
  const { data, error, isPending } = useEnvironmentQuery(
    filesystemEnvironment.browse({ environmentId, input: { partialPath: at } }),
  );
  const taken = useProjects().find(
    (one) => one.environmentId === environmentId && one.workspaceRoot === data?.parentPath,
  );
  const folders = data?.entries.filter(({ name }) => !name.startsWith(".")) ?? [];
  const into = (path: string) => setAt(`${path.replace(/[\\/]+$/, "")}/`);
  return (
    <FormDialog
      title={`Folder on ${computer}`}
      submit="Use this folder"
      disabled={!data || taken !== undefined}
      onSubmit={async () => {
        onChoose(data!.parentPath);
        onClose();
      }}
      onClose={onClose}
    >
      <div className="flex flex-col gap-2">
        <div className="flex items-center gap-1">
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label="Up"
            disabled={!data}
            onClick={() => into(`${data!.parentPath.replace(/[\\/]+$/, "")}/..`)}
          >
            <CornerLeftUpIcon />
          </Button>
          <span className="min-w-0 flex-1 truncate font-medium text-sm">
            {data?.parentPath ?? "…"}
          </span>
          {isPending ? <Spinner className="size-4" /> : null}
        </div>
        {error ? <p className="text-destructive text-sm">{String(error)}</p> : null}
        {taken ? (
          <p className="text-muted-foreground text-sm">
            {taken.id === "work"
              ? "Chats without a project work here. Choose another."
              : `${taken.title} is in this folder${taken.archivedAt ? ", archived" : ""}.`}
          </p>
        ) : null}
        <div className="-mx-2 flex h-64 flex-col overflow-y-auto">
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
      </div>
    </FormDialog>
  );
}

/** The name of a project as that of a folder, as folderName does in the server. */
const folderName = (name: string) =>
  name
    .replace(/[^\p{L}\p{M}\p{Nd}\-_.]+/gu, " ")
    .replace(/^[-. ]+/, "")
    .slice(0, 60)
    .replace(/[. ]+$/, "") || "Project";

export const lastOf = (folder: string) => folder.split(/[\\/]/).findLast(Boolean) ?? folder;

/** Saves the goal of a project on a computer. Its assistant reads it from then on, or from the next time the app opens there. */
export async function saveGoal(
  { id, environmentId, folder }: { id: string; environmentId: EnvironmentId; folder: string },
  goal: string,
): Promise<void> {
  await api(`projects/${id}/computer`, "PUT", { goal, environment: environmentId, folder });
  await tellRules(environmentId);
}

/** Makes the project there, with its main chat. In a folder of the person, the goal waits in the box until they send it. */
export function useMakeThere(environmentId: EnvironmentId) {
  const create = useAtomCommand(projectEnvironment.create, { reportFailure: false });
  const dispatch = useAtomCommand(orchestrationEnvironment.v2.dispatchCommand, {
    reportFailure: false,
  });
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const look = useAtomQueryRunner(filesystemEnvironment.getMetadata, {
    reportFailure: false,
    refresh: true,
  });
  /** One that is not there yet, where the other work of the assistant is. */
  const newFolder = async (name: string) => {
    const root = readProjects().find(
      (one) => one.environmentId === environmentId && one.id === "work",
    )?.workspaceRoot;
    if (!root) throw new Error("That computer is not ready yet. Try again in a moment.");
    const first = `${root}${root.includes("\\") ? "\\" : "/"}${folderName(name)}`;
    const paths = Array.from({ length: 20 }, (_, n) => (n ? `${first} (${n + 1})` : first));
    const found = await look({ environmentId, input: { paths } });
    if (found._tag === "Failure") throw squashAtomCommandFailure(found);
    const free = paths[found.value.entries.indexOf(null)];
    if (!free) throw new Error("There are many folders with that name. Choose another name.");
    return free;
  };
  const { defaultRuntimeMode: runtimeMode } = useEnvironmentSettings(environmentId);
  return async (
    id: string,
    { folder: chosen, name, goal }: { folder?: string | undefined; name: string; goal: string },
    modelSelection: ModelSelection,
  ) => {
    const existing = () =>
      readProjects().find((one) => one.environmentId === environmentId && one.id === id);
    const folder = existing()?.workspaceRoot ?? chosen ?? (await newFolder(name));
    await saveGoal({ id, environmentId, folder }, goal);
    const projectId = ProjectId.make(id);
    const input = {
      projectId,
      title: name,
      workspaceRoot: folder,
      createWorkspaceRootIfMissing: chosen === undefined,
      defaultModelSelection: null,
    };
    const made = existing() ? null : await create({ environmentId, input });
    if (made?._tag === "Failure" && !(await soon(() => existing() !== undefined))) {
      await api(`projects/${id}/computer`, "DELETE");
      await tellRules(environmentId);
      throw squashAtomCommandFailure(made);
    }
    // From here on nothing is undone: the project is there, and can be used also if its first message does not get out.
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
    if (chosen !== undefined) {
      const chat = scopeThreadRef(environmentId, threadId);
      return useComposerDraftStore.getState().setPrompt(chat, goal.trim());
    }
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
