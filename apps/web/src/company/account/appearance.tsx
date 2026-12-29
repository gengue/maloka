import { Switch } from "../../components/ui/switch";
import {
  getThemePreviewStyle,
  previewColorsOf,
  type ThemeCardDefinition,
} from "../../components/settings/ThemePreviewCircles";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import type { ThemeAppearance } from "../../themePalette";
import { List, Row } from "../shared/parts";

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
      const mode = previewColorsOf(theme, appearance) ? appearance : theme.previews[0]!.mode;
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
              style={getThemePreviewStyle(previewColorsOf(theme, mode)!, mode)}
            />
          </span>
          <span className="max-w-full truncate">{theme.label}</span>
        </button>
      );
    })}
  </div>
);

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
