import { useAtomValue } from "@effect/atom-react";
import type { ConnectionTarget } from "@t3tools/client-runtime/connection";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { type EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { mSource } from "gt-react";

import {
  formatDesktopSshConnectionError,
  parseManualDesktopSshTarget,
  parsePairingUrlFields,
} from "../../components/settings/ConnectionsSettings.logic";
import { environmentCatalog } from "../../connection/catalog";
import { useNewThreadHandler } from "../../hooks/useHandleNewThread";
import { isDesktopLocalConnectionTarget } from "../../connection/desktopLocal";
import { connectPairing, connectSshEnvironment } from "../../connection/onboarding";
import { readProjects } from "../../state/entities";
import { readEnvironment, useEnvironments } from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { sshBridge } from "./computer";
import { type Computer, isComputer, reach, useComputerName, useComputers } from "./computers";
import { ofCompany } from "./plain";

// The person's servers. T3 Code connects them, and their assistants are the ones installed there. The computers where they
// are signed in to the app are not among them: those have the company's assistants, as the cloud has.

/** Not the company's cloud, nor the computer in front of the person. */
const isDevice = (target: ConnectionTarget) =>
  target._tag !== "PrimaryConnectionTarget" && !isDesktopLocalConnectionTarget(target);

export function useDevices() {
  const computers = useComputers();
  return useEnvironments().environments.filter(
    (one) => isDevice(one.entry.target) && !isComputer(computers, one.environmentId),
  );
}

/** Whether a place goes off with the app: this computer, and where the app started T3 Code over SSH. */
export function useIsOfApp() {
  const { entries } = useAtomValue(environmentCatalog.catalogValueAtom);
  return (environment: EnvironmentId) => {
    const target = entries.get(environment)?.target;
    return (
      target !== undefined &&
      (isDesktopLocalConnectionTarget(target) || target._tag === "SshConnectionTarget")
    );
  };
}

/** The computer in front of the person, if this is the app. */
export const useHere = (): EnvironmentId | null =>
  useAtomValue(
    environmentCatalog.catalogValueAtom,
    ({ entries }) =>
      [...entries].find(([, { target }]) => isDesktopLocalConnectionTarget(target))?.[0] ?? null,
  );

/** The server's name, if it is one. */
export function useDeviceName(environment: EnvironmentId | null): string | null {
  const isMine = useComputers((now) => environment !== null && isComputer(now, environment));
  const name = useAtomValue(environmentCatalog.catalogValueAtom, ({ entries }) => {
    const target = environment === null ? undefined : entries.get(environment)?.target;
    return target && isDevice(target) ? target.label : null;
  });
  return isMine ? null : name;
}

/** The name of another computer of the person's, if it is one. */
export function useOtherComputer(environment: EnvironmentId | null): string | null {
  const here = useHere();
  const name = useComputerName(environment);
  return environment === here ? null : name;
}

export const useOfCompany = (instanceId: string, environment: EnvironmentId) =>
  useDeviceName(environment) === null && ofCompany(instanceId);

/** Connects to what the person wrote: a link that T3 Code shows on the device or, in the app, what they would give to ssh. */
export function useConnectDevice() {
  const pair = useAtomCommand(connectPairing, { reportFailure: false });
  const ssh = useAtomCommand(connectSshEnvironment, { reportFailure: false });
  return async (written: string): Promise<EnvironmentId | undefined> => {
    const link = parsePairingUrlFields(written);
    if (!link && !sshBridge) throw new Error("That link does not work here.");
    const result = link
      ? await pair(link)
      : await ssh({
          target: parseManualDesktopSshTarget({ host: written, username: "", port: "" }),
          label: "",
        });
    if (result._tag === "Success") return result.value;
    if (isAtomCommandInterrupted(result)) return undefined;
    throw new Error(formatDesktopSshConnectionError(squashAtomCommandFailure(result), mSource));
  };
}

const WORK = ProjectId.make("work");

/** The folder where the simple view works on a server or computer. On a server it is made the first time. */
export function useFolder() {
  const create = useAtomCommand(projectEnvironment.create, { reportFailure: false });
  return async (environmentId: EnvironmentId) => {
    const find = () =>
      readProjects().find((one) => one.environmentId === environmentId && one.id === WORK);
    // One that was just added is not connected yet.
    const isConnected = () => readEnvironment(environmentId)?.connection.phase === "connected";
    await until(isConnected);
    if (!isConnected()) throw new Error("It does not answer. Try again.");
    await until(() => find() !== undefined, 1);
    const known = find();
    if (known) return known;
    const result = await create({
      environmentId,
      input: {
        projectId: WORK,
        title: "Maloka",
        workspaceRoot: "~/Maloka",
        createWorkspaceRootIfMissing: true,
        defaultModelSelection: null,
      },
    });
    // The list of folders comes a moment later, and may already have had it.
    await until(() => find() !== undefined);
    if (!find() && result._tag === "Failure") throw squashAtomCommandFailure(result);
    const made = find();
    if (!made) throw new Error("It does not answer. Try again.");
    return made;
  };
}

/** Starts a chat on another computer. */
export function useStartOn() {
  const folder = useFolder();
  const open = useNewThreadHandler();
  return async (computer: Computer) => {
    const project = await folder(await reach(computer));
    await open(scopeProjectRef(project.environmentId, project.id));
  };
}

/** Waits for something, but not for long. */
async function until(done: () => boolean, seconds = 15) {
  for (let tries = 0; !done() && tries < seconds * 10; tries++)
    await new Promise((next) => setTimeout(next, 100));
}
