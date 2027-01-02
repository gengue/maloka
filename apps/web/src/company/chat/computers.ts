import {
  type ConnectionCatalogEntry,
  connectionRouteId,
  connectionRoutes,
  routeHttpBaseUrl,
} from "@t3tools/client-runtime/connection";
import {
  type AtomCommand,
  type AtomCommandResult,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { create } from "zustand";

import { environmentCatalog } from "../../connection/catalog";
import { connectPairing } from "../../connection/onboarding";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readEnvironment } from "../../state/environments";
import { api } from "../shared/api";
import { serveOthers } from "./computer";

// The person's computers where they are signed in to the app. T3 Code reaches one as an environment, at an address that
// our server gives to each session. So after signing in again it is another address, and the page connects by itself.

export type Computer = {
  id: number;
  name: string;
  createdAt: string;
  usedAt: string | null;
  /** The one that this page is on. */
  this: boolean;
  /** Its app can be used from elsewhere. An older one cannot. */
  ready: boolean;
  /** The person allowed it there. */
  remote: boolean;
  online: boolean;
  /** T3 Code's name for it. Empty until it was on once. */
  environment: string;
  /** Where this session reaches it. Empty if it never asked. */
  address: string;
};
export type Computers = { offered: boolean; list: Computer[] };

const LAST = "company:computers";
const ANSWERED = "company:computer-answered";

type Kept = Computers & {
  /** The environments that this page connected. Any other is a server that the person added, and stays. */
  joined: string[];
};

/** What the server last said. It is kept, so that names are there before it answers, or if it does not. */
export const useComputers = create<Kept>(() => ({
  offered: false,
  list: [],
  joined: [],
  ...JSON.parse(localStorage.getItem(LAST) ?? "{}"),
}));

function change(next: Partial<Kept>): void {
  const now = useComputers.getState();
  const text = JSON.stringify({ ...now, ...next });
  if (text === JSON.stringify(now)) return; // every chat in the list reads it
  localStorage.setItem(LAST, text);
  useComputers.setState(next);
}

/** What the computer in front of the person is called everywhere else too. Null in a browser, which does not know. */
export const useThisName = (): string | null =>
  useComputers(({ list }) => list.find((one) => one.this)?.name ?? null);

/** Those that chats can work on, besides the one in front of the person. */
export const reachable = ({ offered, list }: Computers) =>
  offered ? list.filter((one) => one.remote && !one.this) : [];

export const named = (list: Computer[], environment: string) => {
  // Signed in twice, a computer is there twice. The one that is on says its name now.
  const same = list.filter((one) => one.environment === environment);
  return same.find((one) => one.online) ?? same.at(-1);
};

/** The name of the computer that this environment is, or null if it is something else. */
export const useComputerName = (environment: EnvironmentId | null): string | null =>
  useComputers(({ list, joined }) =>
    environment !== null && joined.includes(environment)
      ? (named(list, environment)?.name ?? "Another computer")
      : null,
  );

export const isComputer = ({ joined }: Kept, environment: string) => joined.includes(environment);

let turn = 0;
let shown = 0;

/** Asks the server again, and puts right what does not fit with the answer. */
export async function lookForComputers(): Promise<void> {
  const mine = ++turn;
  try {
    const { offered, list } = await api<Computers>("computers");
    if (mine < shown) return; // a newer answer came first
    shown = mine;
    change({ offered, list });
    connectAll();
  } catch (error) {
    console.error("computers", error); // it asks again soon
  }
}

const read = () => appAtomRegistry.get(environmentCatalog.catalogValueAtom);
const entryOf = ({ environment }: Computer) => read().entries.get(EnvironmentId.make(environment));

function connectAll(): void {
  if (!read().isReady) return;
  const now = useComputers.getState();
  const used = reachable(now);
  for (const environment of now.joined)
    if (!used.some((one) => one.environment === environment))
      void leave(environment).catch((error) => console.error("computers", error));
  const here = now.list.find((one) => one.this)?.environment;
  for (const one of used) {
    if (!one.online || (one.environment !== "" && one.environment === here)) continue;
    if (entryOf(one)?.enabled === false) continue; // turned off in T3 Code's own settings
    if (!isWrong(one) && phaseOf(one) === "connected") tries.delete(one.id);
    else if (mayTry(one.id))
      void reach(one).catch((error) => console.error(`computer ${one.name}`, error));
  }
}

const SECOND = 1000;
/** How often each was tried since it last worked, and when it may be tried again. */
const tries = new Map<number, { many: number; after: number }>();

function mayTry(id: number): boolean {
  const { many, after } = tries.get(id) ?? { many: 0, after: 0 };
  if (joining.has(id) || Date.now() < after) return false;
  tries.set(id, {
    many: many + 1,
    after: Date.now() + Math.min(20 * 2 ** many, 300) * SECOND,
  });
  return true;
}

const phaseOf = ({ environment }: Computer) =>
  readEnvironment(EnvironmentId.make(environment))?.connection.phase;

/** Whether it takes a new code: it is not known here, it is at another address, or it no longer lets this browser in. */
function isWrong(one: Computer): boolean {
  const entry = entryOf(one);
  return (
    !entry?.enabled ||
    one.address === "" ||
    !own(entry).some((route) => originOf(route) === new URL(one.address).origin) ||
    phaseOf(one) === "error"
  );
}

type Route = ReturnType<typeof connectionRoutes>[number];

/** The ways to it that this page made, and not a link that the person added. T3 Code finds others by itself, and drops those with them. */
const own = (entry: ConnectionCatalogEntry) =>
  connectionRoutes(entry).filter(
    (route) =>
      route.target._tag === "BearerConnectionTarget" &&
      /^https?:\/\/pc-[a-z2-7]{26}\./.test(originOf(route) ?? "") &&
      !(
        route.profile._tag === "Some" &&
        route.profile.value._tag === "BearerConnectionProfile" &&
        route.profile.value.learned
      ),
  );

const originOf = (route: Route) => {
  const base = routeHttpBaseUrl(route);
  return base === null ? null : new URL(base).origin;
};

const joining = new Map<number, Promise<EnvironmentId>>();

/** Connects to a computer, or does nothing if it is connected. */
export function reach({ id }: Computer): Promise<EnvironmentId> {
  const at = joining.get(id);
  if (at) return at;
  const one = useComputers.getState().list.find((now) => now.id === id);
  if (!one) return Promise.reject(new Error("That computer is signed out."));
  if (!isWrong(one)) {
    const environment = EnvironmentId.make(one.environment);
    // T3 Code waits longer after each try, also when the computer is back since.
    if (phaseOf(one) === "connected") return Promise.resolve(environment);
    return runCommand(environmentCatalog.retryNow, environment).then(() => environment);
  }
  const next = join(one).finally(() => joining.delete(id));
  joining.set(id, next);
  return next;
}

async function join({ id }: Computer): Promise<EnvironmentId> {
  const { address, code, environment } = await api<
    Record<"address" | "code" | "environment", string>
  >(`computers/${id}/connect`, "POST");
  const environmentId = EnvironmentId.make(environment);
  shown = ++turn; // an answer from before does not know this
  const { list, joined } = useComputers.getState();
  change({
    list: list.map((one) => (one.id === id ? { ...one, address, environment } : one)),
    joined: [...new Set([...joined, environment])],
  });
  await runCommand(connectPairing, {
    host: address,
    pairingCode: code,
    expectedEnvironmentId: environmentId,
  });
  await dropRoutes(environmentId, new URL(address).origin);
  return environmentId;
}

/** Forgets a computer that was signed out or turned off. A way to it over SSH, which the person added, stays. */
async function leave(environment: string): Promise<void> {
  await dropRoutes(EnvironmentId.make(environment));
  const { joined } = useComputers.getState();
  change({ joined: joined.filter((one) => one !== environment) });
}

async function dropRoutes(environmentId: EnvironmentId, except?: string): Promise<void> {
  const entry = read().entries.get(environmentId);
  for (const route of entry ? own(entry) : [])
    if (originOf(route) !== except)
      await runCommand(environmentCatalog.removeRoute, {
        environmentId,
        routeId: connectionRouteId(route.target),
      });
}

/** What came of a command of T3 Code. What went wrong is thrown. */
export function valueOf<A>(result: AtomCommandResult<A, unknown>): A {
  if (result._tag === "Success") return result.value;
  throw squashAtomCommandFailure(result);
}

export const runCommand = async <W, A, E>(command: AtomCommand<W, A, E>, input: W): Promise<A> =>
  valueOf(await runAtomCommand(appAtomRegistry, command, input, { reportFailure: false }));

/** Whether the person said yes or no on this computer. The question comes once. */
export const hasAnswered = () => localStorage.getItem(ANSWERED) !== null;
export const answer = () => localStorage.setItem(ANSWERED, "yes");

/** Lets the person's other devices use the computer in front of them, or not any more. */
export async function allowHere({ id }: Computer, remote: boolean): Promise<void> {
  answer();
  try {
    await api(`computers/${id}`, "PATCH", { remote });
    await serveOthers(remote).catch(async (error) => {
      if (remote) await api(`computers/${id}`, "PATCH", { remote: false }); // it would seem to work
      throw error;
    });
  } finally {
    await lookForComputers();
  }
}
