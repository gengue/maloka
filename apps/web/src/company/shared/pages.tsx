import {
  AlarmClockIcon,
  type LucideIcon,
  SettingsIcon,
  ShapesIcon,
  ShieldIcon,
  StoreIcon,
} from "lucide-react";

import { isSimple, me } from "./me";

type To = "/skills" | "/automations" | "/library" | "/admin" | "/you";

/** What is about the person. The advanced view has the settings of T3 Code by that name. */
export const YOU = isSimple() ? "Settings" : "My account";

/** Our pages, for the sidebar and for the search. */
export const PAGES: readonly { to: To; name: string; icon: LucideIcon }[] = [
  { to: "/library", name: "Library", icon: ShapesIcon },
  { to: "/automations", name: "Automations", icon: AlarmClockIcon },
  { to: "/skills", name: "Marketplace", icon: StoreIcon },
  { to: "/admin", name: "Admin", icon: ShieldIcon },
  { to: "/you", name: YOU, icon: SettingsIcon },
];

/** Those that are always in sight in the simple view. */
export const DOCK = PAGES.slice(0, 3);

export const myPages = () => PAGES.filter(({ to }) => to !== "/admin" || me.content);

/** The same pages in T3 Code's search. */
export const companyPages = (go: (to: To) => Promise<void>) =>
  myPages().map(({ to, name, icon: Icon }) => ({
    kind: "action" as const,
    value: `company:${to}`,
    title: name,
    searchTerms: [name],
    icon: <Icon className="size-4 text-icon-muted" />,
    run: () => go(to),
  }));
