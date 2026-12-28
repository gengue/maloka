import { useAtomValue } from "@effect/atom-react";
import type { ConnectionTarget } from "@t3tools/client-runtime/connection";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { type EnvironmentId, ProjectId } from "@t3tools/contracts/baseSchemas";
import { mSource } from "gt-react";

import {
  formatDesktopSshConnectionError,
  parseManualDesktopSshTarget,
  parsePairingUrlFields,
} from "../../components/settings/ConnectionsSettings.logic";
import { environmentCatalog } from "../../connection/catalog";
import { isDesktopLocalConnectionTarget } from "../../connection/desktopLocal";
import { connectPairing, connectSshEnvironment } from "../../connection/onboarding";
import { readProjects } from "../../state/entities";
import { readEnvironment, useEnvironments } from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import { useAtomCommand } from "../../state/use-atom-command";
import { sshBridge } from "./computer";
import { ofCompany } from "./plain";

// The person's other devices, like a server of their own. T3 Code connects them, and their assistants are the ones installed there.

/** Not the company's cloud, nor the computer in front of the person. */
const isDevice = (target: ConnectionTarget) =>
  target._tag !== "PrimaryConnectionTarget" && !isDesktopLocalConnectionTarget(target);

export const useDevices = () =>
  useEnvironments().environments.filter((one) => isDevice(one.entry.target));

/** The device's name, if it is one. */
export const useDeviceName = (environment: EnvironmentId) =>
  useAtomValue(environmentCatalog.catalogValueAtom, ({ entries }) => {
    const target = entries.get(environment)?.target;
    return target && isDevice(target) ? target.label : null;
  });

export const useOfCompany = (instanceId: string, environment: EnvironmentId) =>
  useDeviceName(environment) === null && ofCompany(instanceId);

/** Connects to what the person wrote: a link that T3 Code shows on the device or, in the app, what they would give to ssh. */
export function useConnectDevice() {
  const pair = useAtomCommand(connectPairing, { reportFailure: false });
  const ssh = useAtomCommand(connectSshEnvironment, { reportFailure: false });
  return async (written: string): Promise<EnvironmentId | undefined> => {
    const link = parsePairingUrlFields(written);
    if (!link && !sshBridge) throw new Error("This is not a T3 Code link.");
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

/** The folder where the simple view works on a device, made the first time. */
export function useFolder() {
  const create = useAtomCommand(projectEnvironment.create, { reportFailure: false });
  return async (environmentId: EnvironmentId) => {
    const find = () =>
      readProjects().find((one) => one.environmentId === environmentId && one.id === WORK);
    // One that was just added is not connected yet.
    await until(() => readEnvironment(environmentId)?.connection.phase === "connected");
    if (find()) return find();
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
    return find();
  };
}

/** Waits for something, but not for more than ten seconds. */
async function until(done: () => boolean) {
  for (let tries = 0; !done() && tries < 100; tries++)
    await new Promise((next) => setTimeout(next, 100));
}
