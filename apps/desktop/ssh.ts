// The person's own devices, reached over SSH as T3 Code's desktop app does it: T3 Code's code, unmodified. parts.ts makes one file of this
// inside T3 Code's source, where these imports are.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as NodeServices from "@effect/platform-node/NodeServices";
import type { DesktopSshEnvironmentEnsureOptions, DesktopSshEnvironmentTarget } from "@t3tools/contracts/ipc";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NetService from "@t3tools/shared/Net";
import { SshPasswordPrompt, type SshPasswordRequest } from "@t3tools/ssh/auth";
import { resolveSshTarget } from "@t3tools/ssh/command";
import { discoverSshHosts } from "@t3tools/ssh/config";
import { SshEnvironmentManager } from "@t3tools/ssh/tunnel";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";

type Options = {
  /** The T3 Code that a device without one gets. */
  version: string;
  /** Says to a device which app started its T3 Code. */
  launcher: string;
  /** T3 Code's own program, which on Windows also gives ssh the password. */
  t3: string;
  /** Asks the person, who can also say no. */
  password: (request: SshPasswordRequest) => Promise<string | null>;
};

export function connect({ version, launcher, t3, password }: Options) {
  const prompt = SshPasswordPrompt.of({ isAvailable: true, request: (request) => Effect.promise(() => password(request)) });
  const runtime = ManagedRuntime.make(
    SshEnvironmentManager.layer({ resolveCliRunner: Effect.succeed({ archiveVersion: version }), resolveLauncherId: Effect.succeed(launcher) }).pipe(
      Layer.provideMerge(Layer.succeed(SshPasswordPrompt, prompt)),
      Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, NodeHttpClient.layerUndici, NetService.layer)),
      Layer.provideMerge(Layer.mergeAll(Layer.succeed(HostProcess.ExecutablePath, t3), Layer.succeed(HostProcess.IsExecutable, true))),
    ),
  );
  type Needs = ManagedRuntime.ManagedRuntime.Services<typeof runtime>;
  const run = async <A, E>(what: Effect.Effect<A, E, Needs>) => {
    const exit = await runtime.runPromiseExit(what);
    if (Exit.isSuccess(exit)) return exit.value;
    const why = Cause.squash(exit.cause);
    throw new Error(why instanceof Error ? why.message : String(why));
  };
  const manager = <A, E>(use: (it: SshEnvironmentManager["Service"]) => Effect.Effect<A, E, Needs>) => run(Effect.flatMap(SshEnvironmentManager, use));
  const starting = new Set<Promise<unknown>>();
  return {
    hosts: () => run(discoverSshHosts({})),
    resolve: (alias: string) => run(resolveSshTarget(alias.trim())),
    ensure: (target: DesktopSshEnvironmentTarget, options?: DesktopSshEnvironmentEnsureOptions) => {
      const connected = manager((it) => it.ensureEnvironment(target, options));
      starting.add(connected);
      return connected.finally(() => starting.delete(connected));
    },
    disconnect: (target: DesktopSshEnvironmentTarget) => manager((it) => it.disconnectEnvironment(target)),
    /** Ends the connections, and the T3 Code that was started for them. One that ran by itself goes on. For good: it forgets the passwords too. */
    close: async () => {
      const closeAll = () => manager((it) => it.closeAllTunnels);
      await closeAll();
      // What was still connecting can be closed only once it is there.
      if (starting.size > 0) await Promise.allSettled(starting).then(closeAll);
      await runtime.dispose();
    },
    /** After the computer slept. */
    check: () => manager((it) => it.markTunnelsUnverified),
  };
}
