import { ImagePlusIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Spinner } from "../../components/ui/spinner";
import { Switch } from "../../components/ui/switch";
import {
  getThemePreviewStyle,
  type ThemeCardDefinition,
} from "../../components/settings/ThemePreviewCircles";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import type { ThemeAppearance } from "../../themePalette";
import { isPhoto, Picture, useBackground } from "../chat/background";
import { SCENES } from "../chat/background-scenes";
import { smallPhoto } from "../shared/avatar";
import { saveBackground, savePhoto } from "../shared/me";
import { failed, List, pickFiles, Row, useAction } from "../shared/parts";

/** A theme is one click: which one for the day and which for the night is under More. */
export const ThemeCircles = ({
  themes,
  used,
  appearance,
  onUse,
}: {
  themes: readonly ThemeCardDefinition[];
  used: string;
  appearance: ThemeAppearance;
  onUse: (id: string) => void;
}) => (
  <div role="group" aria-label="Theme" className="flex flex-wrap gap-x-2 gap-y-4 pt-1">
    {themes.map((theme) => {
      const preview = theme.previews.find(({ mode }) => mode === appearance) ?? theme.previews[0];
      return (
        <button
          key={theme.id}
          type="button"
          aria-pressed={theme.id === used}
          className="group flex w-21 cursor-pointer flex-col items-center gap-2 text-muted-foreground text-xs outline-none aria-pressed:font-medium aria-pressed:text-foreground"
          onClick={() => onUse(theme.id)}
        >
          <span className="flex size-13 items-center justify-center rounded-full group-focus-visible:ring-2 group-focus-visible:ring-ring/60 group-focus-visible:ring-inset group-aria-pressed:ring-2 group-aria-pressed:ring-primary group-aria-pressed:ring-inset">
            <span
              className="size-11 rounded-full"
              style={preview && getThemePreviewStyle(preview.colors, preview.mode)}
            />
          </span>
          <span className="max-w-full truncate">{theme.label}</span>
        </button>
      );
    })}
  </div>
);

/** Behind one's chats, on every device. */
export function ChooseBackground() {
  const used = useBackground();
  const [busy, run] = useAction();
  const choose = (background: string) => void saveBackground(background).catch(failed);
  const upload = (file: File | undefined) =>
    void (file && run(async () => savePhoto(await smallPhoto(file))));
  const tile = (name: string, pressed: boolean, onClick: () => void, picture: ReactNode) => (
    <button
      key={name}
      type="button"
      aria-pressed={pressed}
      disabled={busy}
      className="group flex cursor-pointer flex-col items-center gap-1 text-muted-foreground text-xs outline-none aria-pressed:font-medium aria-pressed:text-foreground"
      onClick={onClick}
    >
      <span className="w-full rounded-2xl p-1 group-focus-visible:ring-2 group-focus-visible:ring-ring/60 group-focus-visible:ring-inset group-aria-pressed:ring-2 group-aria-pressed:ring-primary group-aria-pressed:ring-inset">
        <span className="company-scene flex aspect-8/5 items-center justify-center overflow-hidden rounded-xl border">
          {picture}
        </span>
      </span>
      {name}
    </button>
  );
  return (
    <>
      <h3 className="flex min-h-8 items-center px-3 pt-5 font-semibold text-base text-foreground sm:px-4">
        Background
      </h3>
      <div
        role="group"
        aria-label="Background"
        className="grid grid-cols-[repeat(auto-fill,minmax(7.5rem,1fr))] gap-x-3 gap-y-4 px-3 pt-1 sm:px-4"
      >
        {tile("None", used === "", () => choose(""), null)}
        {Object.entries(SCENES).map(([id, { name }]) =>
          tile(name, used === id, () => choose(id), <Picture of={id} />),
        )}
        {tile(
          "Your photo",
          isPhoto(used),
          () => pickFiles(([file]) => upload(file), { accept: "image/*", multiple: false }),
          busy ? <Spinner /> : isPhoto(used) ? <Picture of={used} /> : <ImagePlusIcon />,
        )}
      </div>
    </>
  );
}

export function HidePrivate() {
  const on = useClientSettings((settings) => settings.broadcastMode);
  return (
    <List>
      <Row>
        <label className="flex flex-1 cursor-pointer items-center justify-between gap-3">
          <span>
            <span className="block">Hide private details</span>
            <span className="block text-muted-foreground text-xs">
              Emails, addresses and keys, for when you share your screen.
            </span>
          </span>
          <Switch
            checked={on}
            onCheckedChange={(broadcastMode) => void updateClientSettings({ broadcastMode })}
          />
        </label>
      </Row>
    </List>
  );
}
