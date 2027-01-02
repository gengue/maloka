import { create } from "zustand";

/**
 * The place that a new chat is about to have. Connecting to a computer takes some seconds, and until then T3 Code still
 * has the chat where it was: what is sent meanwhile waits, and goes to the place that was chosen.
 */
export const useChoosing = create<{
  /** The place, and the new chat it is for. */
  going: { name: string; draft: string | null } | null;
  /** Changes with each choice, and when one comes to nothing. */
  turn: number;
}>(() => ({ going: null, turn: 0 }));

/** Starts a choice, in place of the one before. */
export function startChoosing(name: string, draft: string | null): number {
  const turn = useChoosing.getState().turn + 1;
  useChoosing.setState({ going: { name, draft }, turn });
  return turn;
}

/** The chat is there now. */
export const endChoosing = () => useChoosing.setState({ going: null });

/** The chat stays where it was, and what waited stays in its field. */
export const giveUpChoosing = () =>
  useChoosing.setState(({ going, turn }) => (going ? { going: null, turn: turn + 1 } : {}));

export const useIsChoosing = (draft: string) => useChoosing(({ going }) => going?.draft === draft);
