import type { DesktopBridge } from "@t3tools/contracts/ipc";

type Popouts = Pick<DesktopBridge, "allowThreadPopout" | "revealThreadPopout" | "revealWindow">;

/** How T3 Code's web gives a chat a window of its own. Not in a browser, nor in the first versions of our app. */
export const popoutBridge =
  typeof window === "undefined"
    ? undefined
    : (window.desktopBridge ?? (window as { maloka?: { popouts?: Popouts } }).maloka?.popouts);
