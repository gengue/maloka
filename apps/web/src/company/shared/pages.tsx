import {
  AlarmClockIcon,
  FolderIcon,
  type LucideIcon,
  SettingsIcon,
  ShieldIcon,
  StoreIcon,
} from "lucide-react";

import { isSimple, me } from "./me";

type To = "/skills" | "/automations" | "/files" | "/admin" | "/you";

/** What is about the person. The advanced view has the settings of T3 Code by that name. */
export const YOU = isSimple() ? "Settings" : "My account";

/** Our pages, for the sidebar and for the search. */
export const PAGES: readonly { to: To; name: string; icon: LucideIcon; short: string }[] = [
  { to: "/skills", name: "Marketplace", short: "Marketplace", icon: StoreIcon },
  { to: "/automations", name: "Automations", short: "Automations", icon: AlarmClockIcon },
  { to: "/files", name: "Files", short: "Files", icon: FolderIcon },
  { to: "/admin", name: "Admin", short: "Admin", icon: ShieldIcon },
  { to: "/you", name: YOU, short: YOU, icon: SettingsIcon },
];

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
