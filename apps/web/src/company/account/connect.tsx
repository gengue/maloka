import { useEffect, useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { api, type Connector, currentSpace } from "../shared/api";
import { me } from "../shared/me";
import { done, failed } from "../shared/parts";

/** Where one signs in to a service. The browser goes there by itself, so the address says for which team space it is. */
export function signInAt(id: number, more: Record<string, string> = {}): string {
  const space = currentSpace();
  const asks = new URLSearchParams({ ...(space === null ? {} : { space }), ...more }).toString();
  return `/company/connectors/${id}/sign-in${asks && `?${asks}`}`;
}

/** Looks again when one comes back: the desktop app, and some links, sign in somewhere else. */
export function useComingBack(waits: boolean, reload: () => Promise<void>): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sign-in is in another tab, and coming back is how the browser tells
  useEffect(() => {
    if (!waits) return;
    const look = () => void reload();
    addEventListener("focus", look);
    return () => removeEventListener("focus", look);
  }, [waits, reload]);
}

/** The desktop app shows no pages of others, so there it opens in the browser. */
const go = (signIn: string) =>
  window.maloka ? void window.open(signIn, "_blank") : location.assign(signIn);

/** Signs in, or asks for one's key right there. */
export function Connect({
  one,
  signIn,
  label = "Connect",
  onConnected,
}: {
  one: Connector;
  /** Its address. */
  signIn: string;
  label?: string;
  /** With a key. Who signs in leaves the page. */
  onConnected: () => unknown;
}) {
  /** What is written of the key, once it is asked for. */
  const [key, setKey] = useState<string>();
  if (me.space?.role === "viewer") return null;
  if (key === undefined) {
    return (
      <Button
        size="sm"
        variant="outline"
        onClick={() => (one.access === "key" ? setKey("") : go(signIn))}
      >
        {label}
      </Button>
    );
  }
  return (
    <form
      className="flex flex-1 gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void api(`connectors/${one.id}/key`, "PUT", { key }).then(() => {
          done("Connected");
          setKey(undefined);
          return onConnected();
        }, failed);
      }}
    >
      <Input
        autoFocus
        required
        type="password"
        autoComplete="off"
        className="flex-1"
        aria-label="Your key"
        placeholder="Your key"
        value={key}
        onChange={(event) => setKey(event.target.value)}
      />
      <Button type="submit">Save</Button>
      <Button type="button" variant="ghost" onClick={() => setKey(undefined)}>
        Cancel
      </Button>
    </form>
  );
}
