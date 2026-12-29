// Every Maloka theme. `node themes.ts` checks the contrast and writes themes.json.
import { writeFileSync } from "node:fs";
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a: string, b: string, t: number) =>
  "#" +
  rgb(a)
    .map((v, i) =>
      Math.round(v + (rgb(b)[i]! - v) * t)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("");
type Seeds = {
  canvas: string;
  side: string;
  text: string;
  muted: string;
  tint?: string;
  primary: string;
  /** Text on the primary color. */
  on: string;
  accent: string;
  onAccent: string;
  focus: string;
  /** What is new and the terminal's cursor, if not the focus color. */
  notice?: string;
  bubble: string;
  /** The selected row. */
  active: string;
};
type Palette = Record<string, string>;
export type Theme = { id: string; name: string; label: string; note: string; light: Palette; dark: Palette };

/** Every color T3 Code asks for, from the few that a theme chooses. */
const full = (s: Seeds, dark: boolean): Palette => {
  const up = (t: number) => mix(s.canvas, s.tint ?? s.text, t),
    side = (t: number) => mix(s.side, s.active, t);
  const err = dark
    ? ["#ff5a5f", "#ff9a9a", mix(s.canvas, "#ff3b4f", 0.2)]
    : ["#d92d3a", "#a81828", "#fdeceb"];
  const warn = dark
    ? ["#ff9d2e", "#ffb866", mix(s.canvas, "#ff9d2e", 0.18)]
    : ["#e07b00", "#8f4700", "#fff0dc"];
  const notice = s.notice ?? s.focus;
  const card = dark ? up(0.07) : s.canvas,
    soft = up(dark ? 0.09 : 0.05),
    line = up(dark ? 0.16 : 0.13);
  return {
    canvas: s.canvas,
    chrome: s.side,
    toolbar: s.canvas,
    toolbarBorder: line,
    toolbarControl: soft,
    toolbarControlHover: up(dark ? 0.16 : 0.1),
    surface: dark ? up(0.05) : s.canvas,
    surfaceRaised: card,
    surfaceOverlay: dark ? up(0.09) : s.canvas,
    text: s.text,
    textMuted: s.muted,
    border: line,
    input: up(dark ? 0.27 : 0.24),
    accent: s.accent,
    accentForeground: s.onAccent,
    focus: s.focus,
    secondary: soft,
    muted: soft,
    mutedForeground: s.muted,
    placeholder: s.muted,
    error: err[0],
    errorForeground: err[1],
    errorSurface: err[2],
    warning: warn[0],
    warningForeground: warn[1],
    warningSurface: warn[2],
    update: notice,
    updateForeground: notice,
    updateSurface: mix(s.canvas, notice, dark ? 0.14 : 0.09),
    accentSurface: up(dark ? 0.15 : 0.08),
    messageSurface: s.bubble,
    messageAction: s.primary,
    messageActionForeground: s.on,
    messageActionHover: mix(s.primary, dark ? "#ffffff" : s.text, 0.18),
    codeBackground: dark ? mix(s.canvas, s.side, 0.6) : up(0.035),
    searchMatchBackground: dark ? mix(s.canvas, s.accent, 0.32) : mix(s.canvas, "#ffc41f", 0.5),
    searchMatchForeground: s.text,
    searchMatchActiveBackground: dark ? s.primary : "#ffb300",
    searchMatchActiveForeground: dark ? s.on : s.text,
    sidebar: s.side,
    sidebarForeground: s.text,
    sidebarMutedForeground: mix(s.text, s.side, dark ? 0.22 : 0.2),
    sidebarControlSurface: side(0.4),
    sidebarRowHover: side(0.4),
    sidebarRowActive: s.active,
    sidebarRowSelected: s.active,
    sidebarBorder: side(0.6),
    terminalCursor: notice,
    terminalSelection: s.bubble,
    terminalScrollbar: line,
    terminalScrollbarHover: up(dark ? 0.27 : 0.24),
  };
};
const T = (id: string, name: string, label: string, note: string, l: Seeds, d: Seeds): Theme => ({
  id,
  name,
  label,
  note,
  light: full(l, false),
  dark: full(d, true),
});
export const themes = [
  T(
    "maloka",
    "MALOKA_THEME",
    "Maloka",
    "The Amazon. By day the green of the forest and annatto red; by night the fire inside the maloka.",
    {
      canvas: "#ffffff",
      side: "#dcebc6",
      text: "#10291d",
      muted: "#51665a",
      tint: "#1d5a3c",
      primary: "#14523a",
      on: "#f3ffd9",
      accent: "#ee6c3f",
      onAccent: "#10291d",
      focus: "#14523a",
      notice: "#b83a14",
      bubble: "#dcebc6",
      active: "#bfd99b",
    },
    {
      canvas: "#0f1f17",
      side: "#08130d",
      text: "#f4f3e6",
      muted: "#a3b5a5",
      tint: "#a9d8b4",
      primary: "#ff9f45",
      on: "#2a1204",
      accent: "#ff9f45",
      onAccent: "#2a1204",
      focus: "#ffb264",
      bubble: "#1f4a34",
      active: "#1c3d2b",
    },
  ),
  T(
    "soft-passion-fruit",
    "SOFT_PASSION_FRUIT_THEME",
    "Soft passion fruit",
    "Quiet greys, with the yellow only in the details. By day the button is dark: yellow text on white cannot be read.",
    {
      canvas: "#ffffff",
      side: "#f5f3f5",
      text: "#2b1029",
      muted: "#6f5a6d",
      primary: "#33202f",
      on: "#ffc41f",
      accent: "#ffc41f",
      onAccent: "#2b1029",
      focus: "#9b2360",
      bubble: "#fff0c0",
      active: "#ffe07a",
    },
    {
      canvas: "#1f1b1f",
      side: "#151215",
      text: "#f7f4f7",
      muted: "#aaa1a9",
      primary: "#ffc41f",
      on: "#2b1029",
      accent: "#ffc41f",
      onAccent: "#2b1029",
      focus: "#ffc41f",
      bubble: "#43383f",
      active: "#352f35",
    },
  ),
];
const lum = (h: string) => {
  const c = rgb(h).map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};
const pairs: [string, string][] = [
  ["text", "canvas"],
  ["textMuted", "canvas"],
  ["textMuted", "surfaceRaised"],
  ["mutedForeground", "muted"],
  ["placeholder", "surface"],
  ["text", "messageSurface"],
  ["text", "sidebar"],
  ["sidebarMutedForeground", "sidebar"],
  ["sidebarMutedForeground", "sidebarRowHover"],
  ["sidebarForeground", "sidebarRowActive"],
  ["messageActionForeground", "messageAction"],
  ["messageActionForeground", "messageActionHover"],
  ["messageAction", "canvas"],
  ["focus", "canvas"],
  ["accentForeground", "accent"],
  ["errorForeground", "errorSurface"],
  ["warningForeground", "warningSurface"],
  ["updateForeground", "updateSurface"],
  ["searchMatchForeground", "searchMatchBackground"],
];
let bad = 0;
for (const t of themes)
  for (const m of ["light", "dark"] as const)
    for (const [f, b] of pairs) {
      const c = ratio(t[m][f]!, t[m][b]!);
      if (c < 4.5) {
        bad++;
        console.log("LOW", t.id, m, f, b, c.toFixed(2));
      }
    }
console.log(bad ? `${bad} below 4.5` : "all pairs >= 4.5");
writeFileSync(new URL("themes.json", import.meta.url), JSON.stringify(themes, null, 1) + "\n");
