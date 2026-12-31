import {
  AlarmClockIcon,
  type LucideIcon,
  SettingsIcon,
  ShapesIcon,
  ShieldIcon,
  StoreIcon,
} from "lucide-react";

import { mySettings } from "../account/settings";
import { myAdmin } from "../admin/admin";
import { isSimple, me } from "./me";

type To = "/skills" | "/automations" | "/library" | "/admin" | "/you" | "/team";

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
export const companyPages = (go: Go) =>
  myPages().map(({ to, name, icon }) => found(go, { to, hash: "", name, icon }));

/** What is inside of Admin and of what is about the person: only for whoever searches. */
export const companyParts = (go: Go) => [
  ...myAdmin().flatMap(({ parts }) =>
    parts.map(({ id, name, about, icon }) =>
      found(go, { to: "/admin", hash: id, name, icon, about, place: "Admin" }),
    ),
  ),
  ...mySettings().flatMap(({ parts }) =>
    parts.flatMap(({ to, hash = "", name, icon, words = "" }) =>
      to === "/you" || to === "/team"
        ? [found(go, { to, hash, name, icon, about: words, place: YOU })]
        : [],
    ),
  ),
];

type Go = (to: To, hash: string) => Promise<void>;

const found = (
  go: Go,
  {
    to,
    hash,
    name,
    icon: Icon,
    about,
    place,
  }: { to: To; hash: string; name: string; icon: LucideIcon; about?: string; place?: string },
) => ({
  kind: "action" as const,
  value: `company:${to}${hash && `#${hash}`}`,
  title: name,
  searchTerms: about ? [name, about] : [name],
  ...(place ? { description: place } : {}),
  icon: <Icon className="size-4 text-icon-muted" />,
  run: () => go(to, hash),
});
