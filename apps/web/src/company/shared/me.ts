import type { ClientSettings } from "@t3tools/contracts/settings";

import "./simple.css";
import { startComputer } from "../chat/computer";
import { api, currentSpace, enter, type Me } from "./api";

/** The person signed in. Set before the app loads, so it can be read anywhere. */
export let me: Me;

/** An administrator gets in also while their assistant does not answer: its server can be the one to bring people back from. */
export let withoutAssistant = false;

/** Whether the person chose the interface for people who do not program. */
export const isSimple = () => me.mode !== "advanced";

/** The same in every environment. */
export const WORK_FOLDER = "/home/node/work";
const SETTINGS = "t3code:client-settings:v1";

/** Runs before T3 Code's own code: finds out who this is and waits for their environment. */
export async function start(): Promise<void> {
  const here = new URL(location.href);
  if (here.searchParams.has("space")) {
    // A link into a team space, as people send them to each other.
    const space = Number(here.searchParams.get("space"));
    here.searchParams.delete("space");
    enter(space > 0 ? space : null, here.pathname + here.search);
    return new Promise(() => {});
  }
  tellSpace();
  // Asked for together with who this is, to save a round trip. What goes wrong is dealt with below.
  const folder = prepareFolder();
  folder.catch(() => {});
  try {
    me = await api<Me>("me");
  } catch (error) {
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
  // Then the other tabs start again, so that none stays connected to the devices of whoever was here before.
  addEventListener("storage", ({ key, newValue }) => {
    if (key === "company:person" && newValue !== me.email) location.reload();
  });
  await folder.catch((error) => {
    if (!me.admin) throw error;
    console.error("assistant", error);
    withoutAssistant = true;
  });
  // The page does not wait for it: without this computer everything else works.
  if (currentSpace() === null) startComputer().catch((error) => console.error("computer", error));
}

/** Other tabs let go of theirs when asked, and T3 Code makes them again. */
async function forgetDatabases() {
  const all = await indexedDB.databases();
  await Promise.all(
    all.map(
      ({ name }) =>
        new Promise((done, failed) => {
          const request = indexedDB.deleteDatabase(name!);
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
  const settings: Partial<ClientSettings> = JSON.parse(localStorage.getItem(SETTINGS) ?? "{}");
  const toolCallVisibility = mode === "simple" ? "hideSuccessful" : "showAll";
  localStorage.setItem(SETTINGS, JSON.stringify({ ...settings, toolCallVisibility }));
  location.assign("/");
}

/** Everyone starts with one project, so nobody has to know what a project is. */
async function prepareFolder() {
  const wrong = () => new Error("Your workspace did not start. Reload the page to try again.");
  const isThere = async () => {
    const listed = await fetch("/api/projects");
    if (!listed.ok) throw wrong();
    const { projects } = (await listed.json()) as { projects?: { id: string }[] };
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
