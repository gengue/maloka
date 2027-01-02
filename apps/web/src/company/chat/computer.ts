import {
  bootstrapRemoteBearerSession,
  fetchRemoteSessionState,
} from "@t3tools/client-runtime/authorization";
import { fetchRemoteEnvironmentDescriptor } from "@t3tools/client-runtime/environment";
import type { DesktopBridge, DesktopEnvironmentBootstrap } from "@t3tools/contracts/ipc";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import type * as HttpClient from "effect/http/HttpClient";
import { create } from "zustand";

import { api } from "../shared/api";

/** What the program around this page needs to run the assistant on this computer. */
type Setup = { pass: string; files: Record<string, string>; settings: Record<string, unknown> };
type Shell = {
  start: (setup: Setup) => Promise<DesktopEnvironmentBootstrap>;
  /** Not in the first versions of the app. It has what T3 Code asks for SSH, and nothing else. */
  ssh?: DesktopBridge;
  /** Lets the person's other devices use this computer. Not in the first versions either. */
  remote?: (on: boolean) => Promise<void>;
  /** Answers when a new version of the app waits for a restart. Not in the first versions either. */
  downloaded?: () => Promise<void>;
  restart?: () => Promise<void>;
  /** Gives a chat a window of its own. Not in the first versions either. */
  popouts?: Pick<DesktopBridge, "allowThreadPopout" | "revealThreadPopout" | "revealWindow">;
};
declare global {
  interface Window {
    /** Only in our desktop app. */
    maloka?: Shell;
  }
}
const shell = window.maloka;

/** Whether this page is in our desktop app. */
export const isInProgram = shell !== undefined;

/** Whether this computer can be used from the person's other devices. */
export const canServeOthers = shell?.remote !== undefined;
export const serveOthers = async (on: boolean) => shell?.remote?.(on);

/** Whether a new version of the app waits. Never in a browser, nor in an app that cannot restart by itself. */
export const useNewVersion = create(() => false);
void shell?.downloaded?.().then(
  () => useNewVersion.setState(true, true),
  () => {},
);
export const restartToUpdate = async () => shell?.restart?.();

let here: DesktopEnvironmentBootstrap[] = [];

/** T3 Code's web asks this for the environments on this computer, as it asks its own desktop app. */
export const thisComputer = { getLocalEnvironmentBootstraps: () => here };

/** How far this computer is. "none" in a browser, which cannot run the assistant. */
export const useComputer = create<
  { state: "none" | "starting" | "ready" } | { state: "failed"; problem: string }
>(() => ({ state: "none" }));

const ENVIRONMENT = "company:this-environment";

/** What the assistant here needs, with the goals of the projects on this computer. */
const setup = () =>
  api<Setup>(`computer?environment=${encodeURIComponent(localStorage.getItem(ENVIRONMENT) ?? "")}`);

export const isThisComputer = (environment: string) =>
  shell !== undefined && environment === localStorage.getItem(ENVIRONMENT);

/** Gives the assistant here its rules again, if this is that computer. Any other gets them when its app opens, also if this fails. */
export async function tellRules(environment: string): Promise<void> {
  if (!shell || !isThisComputer(environment)) return;
  try {
    await shell.start(await setup());
  } catch (error) {
    console.error("rules", error);
  }
}

/** Starts the assistant on this computer, if this page is inside a program that can. */
export async function startComputer(): Promise<void> {
  if (!shell) return;
  useComputer.setState({ state: "starting" });
  try {
    const started = await shell.start(await setup());
    here = [started];
    useComputer.setState({ state: "ready" });
    await learnEnvironment(started).catch((error) => console.error("computer", error));
  } catch (error) {
    useComputer.setState({ state: "failed", problem: error instanceof Error ? error.message : "" });
    throw error;
  }
}

/** T3 Code's name for this computer, which is known once it runs. */
async function learnEnvironment({ httpBaseUrl }: DesktopEnvironmentBootstrap): Promise<void> {
  if (!httpBaseUrl) return;
  const { environmentId } = await ask(fetchRemoteEnvironmentDescriptor({ httpBaseUrl }));
  if (environmentId === localStorage.getItem(ENVIRONMENT)) return;
  localStorage.setItem(ENVIRONMENT, environmentId);
  await tellRules(environmentId);
}

const ask = <A, E>(what: Effect.Effect<A, E, HttpClient.HttpClient>) =>
  Effect.runPromise(what.pipe(Effect.provide(FetchHttpClient.layer))).catch((error) => {
    // T3 Code's web looks for this sign, to explain that the device has another version.
    const broken = error?._tag === "EnvironmentInternalError" || error?.status === 500;
    throw new Error(`${broken ? "[ssh_http:500] " : ""}${error?.message ?? error}`);
  });

/** T3 Code's web asks this for other devices over SSH, as it asks its own desktop app. A browser cannot reach them that way. */
const ssh = shell?.ssh;
export const sshBridge: DesktopBridge | undefined = ssh && {
  ...ssh,
  // Without a claim: a connection that was given up stays open until the app closes, and serves the next try.
  ensureSshEnvironment: async (device, options) => {
    try {
      return await ssh.ensureSshEnvironment(device, { ...options, claimTunnel: false });
    } catch (error) {
      // Ours is newer than the one at work there, and would have to change its data to get in.
      if (String(error).includes("ServerOwnsDatabaseError"))
        throw new Error("An older T3 Code is running there. Update it, or use its link.", {
          cause: error,
        });
      throw error;
    }
  },
  fetchSshEnvironmentDescriptor: (httpBaseUrl) =>
    ask(fetchRemoteEnvironmentDescriptor({ httpBaseUrl })),
  bootstrapSshBearerSession: (httpBaseUrl, credential) =>
    ask(bootstrapRemoteBearerSession({ httpBaseUrl, credential })),
  fetchSshSessionState: (httpBaseUrl, bearerToken) =>
    ask(fetchRemoteSessionState({ httpBaseUrl, bearerToken })),
};
