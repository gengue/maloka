import type { DesktopEnvironmentBootstrap } from "@t3tools/contracts/ipc";
import { create } from "zustand";

import { api } from "../shared/api";

/** What the program around this page needs to run the assistant on this computer. */
type Setup = { pass: string; files: Record<string, string>; settings: Record<string, unknown> };
type Shell = { start: (setup: Setup) => Promise<DesktopEnvironmentBootstrap> };

let here: DesktopEnvironmentBootstrap[] = [];

/** T3 Code's web asks this for the environments on this computer, as it asks its own desktop app. */
export const thisComputer = { getLocalEnvironmentBootstraps: () => here };

/** How far this computer is. "none" in a browser, which cannot run the assistant. */
export const useComputer = create<{
  state: "none" | "starting" | "ready" | "failed";
  problem: string;
}>(() => ({ state: "none", problem: "" }));

/** Starts the assistant on this computer, if this page is inside a program that can. */
export async function startComputer(): Promise<void> {
  const shell = (window as { maloka?: Shell }).maloka;
  if (!shell) return;
  useComputer.setState({ state: "starting" });
  try {
    here = [await shell.start(await api<Setup>("computer"))];
    useComputer.setState({ state: "ready" });
  } catch (error) {
    useComputer.setState({ state: "failed", problem: error instanceof Error ? error.message : "" });
    throw error;
  }
}
