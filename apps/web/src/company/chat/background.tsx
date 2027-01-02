import { useSyncExternalStore } from "react";

import { me, watchMe } from "../shared/me";
import { Scene } from "./background-scenes";

export const useBackground = () => useSyncExternalStore(watchMe, () => me.background);

const PHOTO = "photo:";
export const isPhoto = (background: string) => background.startsWith(PHOTO);

/** One's own picture, or a scene. */
export const Picture = ({ of }: { of: string }) =>
  isPhoto(of) ? (
    <img
      key={of}
      src={`/company/me/background/${of.slice(PHOTO.length)}`}
      alt=""
      draggable={false}
      className="size-full object-cover"
      // It was changed on another device since this page was opened.
      onError={(event) => (event.currentTarget.hidden = true)}
    />
  ) : (
    <Scene name={of} />
  );

/** Behind a chat. Before its first message there is little to read on it, and it is stronger. */
export function Background({ isNew }: { isNew: boolean }) {
  const background = useBackground();
  return background ? (
    <div
      aria-hidden
      data-new={isNew}
      data-photo={isPhoto(background)}
      className="company-background"
    >
      <Picture of={background} />
    </div>
  ) : null;
}
