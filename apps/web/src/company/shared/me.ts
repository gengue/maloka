import type { ClientSettings } from "@t3tools/contracts/settings";
import { useSyncExternalStore } from "react";

import "./simple.css";
import { startComputer } from "../chat/computer";
import { api, arrive, currentSpace, enter, type Me, Refused } from "./api";

/** The person signed in. Set before the app loads, so it can be read anywhere. */
export let me: Me;

/** An administrator gets in also while their assistant does not answer: its server can be the one to bring people back from. */
export let withoutAssistant = false;

/** Their assistant still starts, while they are already in Admin. */
let starting = false;

const watching = new Set<() => void>();
const changed = () => {
  for (const tell of watching) tell();
};
export const watchMe = (tell: () => void) => {
  watching.add(tell);
  return () => void watching.delete(tell);
};
export const useAssistant = () =>
  useSyncExternalStore(watchMe, () => (starting ? "starting" : withoutAssistant ? "off" : "on"));
export const useLimits = () => useSyncExternalStore(watchMe, () => me.limits);

let choice = 0;
let kept: string | undefined; // what the server has
let saving: Promise<unknown> = Promise.resolve();

/** One after another, so that the last choice stays. Once it is answered, the page shows what the server has. */
function keepBackground(send: () => Promise<string>): Promise<unknown> {
  const mine = ++choice;
  const saved = saving.then(send).then((background) => {
    kept = background;
  });
  saving = saved
    .catch(() => {})
    .then(() => {
      if (mine === choice) showBackground(kept ?? "");
    });
  return saved;
}

function showBackground(background: string) {
  kept ??= me.background;
  me.background = background;
  changed();
}

export function saveBackground(background: string): Promise<unknown> {
  showBackground(background);
  return keepBackground(async () => {
    await api("me", "PATCH", { background });
    return background;
  });
}

export function savePhoto(made: () => Promise<Blob>): Promise<unknown> {
  kept ??= me.background;
  return keepBackground(async () => {
    const answer = await api<{ background: string }>("me/background", "PUT", await made());
    return answer.background;
  });
}

let asked = 0;
/** Asks again for what changes while the page is open. */
export async function refresh(): Promise<void> {
  const turn = ++asked;
  const { limits, announcement } = await api<Me>("me");
  if (turn !== asked) return; // an earlier answer can come later
  Object.assign(me, { limits, announcement });
  changed();
}

/** Whether the person chose the interface for people who do not program. */
export const isSimple = () => me.mode !== "advanced";

/** The same in every environment. */
export const WORK_FOLDER = "/home/node/work";
const SETTINGS = "t3code:client-settings:v1";

/** Runs before T3 Code's own code: finds out who this is and waits for their environment. */
export async function start(): Promise<void> {
  arrive();
  tellSpace();
  // Asked for together with who this is, to save a round trip. What goes wrong is dealt with below.
  const folder = prepareFolder();
  folder.catch(() => {});
  try {
    me = await api<Me>("me");
  } catch (error) {
    if (error instanceof Refused && error.status === 401) return new Promise(() => {}); // it is on its way to the sign-in page
    if (currentSpace() === null) throw error;
    enter(null); // no longer in that team space
    return new Promise(() => {});
  }
  document.title = me.product;
  document.documentElement.dataset.mode = isSimple() ? "simple" : "advanced";
  // T3 Code's settings and the person's devices live in the browser. Someone else's must not carry over on a shared computer.
  if (localStorage.getItem("company:person") !== me.email) {
    localStorage.clear();
    await forgetDatabases();
    localStorage.setItem("company:person", me.email);
    // The same start as in index.html, which clear() just undid.
    localStorage.setItem("t3code:theme", "maloka");
    localStorage.setItem("t3code:theme-appearance-mode", "system");
    const settings: Partial<ClientSettings> = {
      language: "en",
      onboardingCompletedAt: new Date().toISOString(),
      githubStarPromptDismissed: true,
      environmentIdentificationMode: "none",
      toolCallVisibility: isSimple() ? "hideSuccessful" : "showAll",
    };
    localStorage.setItem(SETTINGS, JSON.stringify(settings));
  }
  // On until the person turns it off. It was not there for those who came earlier.
  if (!localStorage.getItem("company:popouts")) {
    saveSettings({ threadPopoutWindowsEnabled: true });
    localStorage.setItem("company:popouts", "on");
  }
  // Then the other tabs start again, so that none stays connected to the devices of whoever was here before.
  addEventListener("storage", ({ key, newValue }) => {
    if (key === "company:person" && newValue !== me.email) location.reload();
  });
  // Admin does not need the assistant, so it does not wait for it to start.
  withoutAssistant = starting = me.admin && location.pathname === "/admin";
  const wait = async () => {
    try {
      await folder;
      withoutAssistant = false;
    } catch (error) {
      if (!me.admin) throw error;
      console.error("assistant", error);
      withoutAssistant = true;
    } finally {
      starting = false;
      changed();
    }
  };
  const ready = wait();
  if (!withoutAssistant) await ready;
  // The page does not wait for it: without this computer everything else works.
  if (currentSpace() === null) startComputer().catch((error) => console.error("computer", error));
}

/** Other tabs let go of theirs when asked, and T3 Code makes them again. */
async function forgetDatabases() {
  const all = await indexedDB.databases();
  await Promise.all(
    all.map(
      ({ name = "" }) =>
        new Promise((done, failed) => {
          const request = indexedDB.deleteDatabase(name);
          request.onsuccess = request.onblocked = done;
          request.onerror = failed;
        }),
    ),
  );
}

/** T3 Code asks for its own addresses. In a team space they say which one. */
function tellSpace(): void {
  const space = currentSpace();
  if (space === null) return;
  const own = /^\/(ws$|api\/|\.well-known\/|oauth\/|mcp\/)/;
  const inSpace = (address: string | URL) => {
    const url = new URL(address, location.href);
    if (url.host === location.host && own.test(url.pathname)) {
      url.searchParams.set("space", space);
    }
    return url.href;
  };
  const { fetch, WebSocket } = globalThis;
  globalThis.fetch = (input, init) =>
    input instanceof Request
      ? fetch(new Request(inSpace(input.url), input), init)
      : fetch(inSpace(input), init);
  globalThis.WebSocket = class extends WebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(inSpace(url), protocols);
    }
  };
  // For what the browser loads by itself, such as images. See resolveAssetUrl.
  Object.assign(globalThis, { inSpace });
}

/** In a team space every message says who wrote it, for the team and for the assistant. */
export function signed(text: string): string {
  if (!me.space || text.startsWith("/")) return text;
  const [mentions = ""] = /^(?:\$[\w-]+\s+)*/.exec(text) ?? [];
  return `${mentions}${me.name || me.email}: ${text.slice(mentions.length)}`;
}

/** Changing the interface loads the page again, because it is read once. */
export async function chooseMode(mode: "simple" | "advanced"): Promise<void> {
  await api("me", "PATCH", { mode });
  saveSettings({ toolCallVisibility: mode === "simple" ? "hideSuccessful" : "showAll" });
  location.assign("/");
}

/** Before T3 Code reads them, which it does once. */
function saveSettings(some: Partial<ClientSettings>) {
  const settings: Partial<ClientSettings> = JSON.parse(localStorage.getItem(SETTINGS) ?? "{}");
  localStorage.setItem(SETTINGS, JSON.stringify({ ...settings, ...some }));
}

/** Everyone starts with one project, so nobody has to know what a project is. */
async function prepareFolder() {
  const wrong = () => new Error("Your workspace did not start. Reload the page to try again.");
  const isThere = async () => {
    const listed = await fetch("/api/projects");
    if (!listed.ok) throw wrong();
    const { projects }: { projects?: { id: string }[] } = await listed.json();
    return projects?.some((project) => project.id === "work") ?? false;
  };
  if (await isThere()) return;
  const made = await fetch("/api/projects/mutate", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      type: "project.create",
      commandId: crypto.randomUUID(),
      projectId: "work",
      title: "Work",
      workspaceRoot: WORK_FOLDER,
      createWorkspaceRootIfMissing: true,
    }),
  });
  // Another tab can have made it first.
  if (!made.ok && !(await isThere())) throw wrong();
}
