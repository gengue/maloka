import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import {
  ArchiveIcon,
  ArrowLeftIcon,
  AudioLinesIcon,
  BellIcon,
  BotIcon,
  BrainIcon,
  ChartColumnIcon,
  CodeXmlIcon,
  GlobeIcon,
  KeyboardIcon,
  LaptopIcon,
  type LucideIcon,
  MessageCirclePlusIcon,
  MessageSquareTextIcon,
  PaletteIcon,
  PlugIcon,
  UserIcon,
  UsersIcon,
} from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";

import {
  revealSettingsSearchTarget,
  searchSettings,
  type SettingsPath,
} from "../../components/settings/settingsSearch";
import { useAvailableSettingsSearchItems } from "../../components/settings/useAvailableSettingsSearchItems";
import { useRenderedSettingsPathname } from "../../components/settings/useRenderedSettingsPathname";
import { Button } from "../../components/ui/button";
import {
  SidebarGroup,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebarMobile,
} from "../../components/ui/sidebar";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { inPlain } from "../chat/plain";
import { me } from "../shared/me";
import { Heading, PageTitle, Search } from "../shared/parts";
import { Asked, MoreSettings, RareSettings } from "./all-settings";
import { HidePrivate } from "./appearance";
import { NotifyMeAlone } from "./notify-me";
import { MayDo, RemindLater } from "./new-chats";

export type Setting = {
  name: string;
  icon: LucideIcon;
  /** Ours have a part of the address of their own. The rest are pages of T3 Code. */
  to: "/you" | "/team" | SettingsPath;
  hash?: string;
  /** What else someone may look for. */
  words?: string;
};

const ours = (name: string, icon: LucideIcon, words = ""): Setting => ({
  name,
  icon,
  to: "/you",
  hash: name.toLowerCase().replaceAll(" ", "-"),
  words,
});

const NEW_CHATS: Setting = {
  name: "New chats",
  icon: MessageCirclePlusIcon,
  to: "/settings/threads",
  words: "model permissions ask remind later",
};
const ACCOUNTS = ours("AI accounts", BotIcon, "claude chatgpt subscription");
const VOICE: Setting = { name: "Voice", icon: AudioLinesIcon, to: "/settings/voice" };
const BROWSER: Setting = { name: "Browser", icon: GlobeIcon, to: "/settings/browser" };
const DEVELOPERS = ours("For developers", CodeXmlIcon, "advanced view api keys version licenses");
const APP: Setting[] = [
  {
    name: "Appearance",
    icon: PaletteIcon,
    to: "/settings/appearance",
    words:
      "dark light theme background wallpaper photo picture text size hide private details share screen",
  },
  {
    name: "Notifications",
    icon: BellIcon,
    to: "/settings/general",
    words: "sound notify google chat email",
  },
  { name: "Writing", icon: MessageSquareTextIcon, to: "/settings/chat", words: "enter send" },
  { name: "Shortcuts", icon: KeyboardIcon, to: "/settings/keybindings", words: "keys" },
  { name: "Archived chats", icon: ArchiveIcon, to: "/settings/archived" },
];

/** What one can set, each thing once. In a team, what is the team's. */
export const mySettings = (): { name: string; parts: Setting[] }[] =>
  me.space
    ? [
        {
          name: "Team",
          parts: [
            { name: me.space.name, icon: UsersIcon, to: "/team", words: "members memory usage" },
          ],
        },
        {
          name: "Assistant",
          parts: [ACCOUNTS, NEW_CHATS, VOICE, BROWSER],
        },
        { name: "App", parts: [...APP, DEVELOPERS] },
      ]
    : [
        {
          name: "You",
          parts: [
            ours("About you", UserIcon),
            ours("Memory", BrainIcon, "notes remember"),
            ...(me.groups.some((group) => group.editor) ? [ours("Teams I lead", UsersIcon)] : []),
            ours("Usage", ChartColumnIcon, "limit spent space files"),
          ],
        },
        {
          name: "Assistant",
          parts: [
            ACCOUNTS,
            ours("Connections", PlugIcon, "integrations"),
            NEW_CHATS,
            VOICE,
            BROWSER,
          ],
        },
        {
          name: "App",
          parts: [...APP, ours("Devices", LaptopIcon, "computers servers phone email"), DEVELOPERS],
        },
      ];

/** T3 Code's pages without an entry of their own. */
const PARENT: Record<string, string> = {
  "/settings/providers": "AI accounts",
  "/settings/open-source-licenses": "For developers",
};

const inSettings = (pathname: string) =>
  pathname === "/you" || pathname === "/team" || pathname.startsWith("/settings");

export const useInSettings = () =>
  useLocation({ select: (location) => inSettings(location.pathname) });

/** The setting that is on screen. Without a part in the address, the first. */
export function useSetting(): Setting | undefined {
  const at = useLocation({ select: ({ pathname, hash }) => `${pathname}#${hash}` });
  const [pathname = "", hash = ""] = at.split("#");
  const all = mySettings().flatMap(({ parts }) => parts);
  return (
    all.find((one) =>
      one.hash === undefined ? one.to === pathname : pathname === "/you" && one.hash === hash,
    ) ??
    all.find((one) => (pathname === "/you" ? one.to === "/you" : one.name === PARENT[pathname]))
  );
}

/** In the sidebar, in place of the bots and chats. */
export function SettingsParts() {
  const navigate = useNavigate();
  const m = useMessages();
  const current = useSetting();
  const [text, setText] = useState("");
  const words = text.trim().toLowerCase();
  const available = useAvailableSettingsSearchItems();
  const groups = mySettings();
  const all = groups.flatMap(({ parts }) => parts);
  const line = (one: Setting) => (
    <SidebarMenuItem key={one.name}>
      <SidebarMenuButton
        isActive={!words && one.name === current?.name}
        className="gap-3"
        render={<Link to={one.to} hash={one.hash ?? ""} data-goes />}
      >
        <one.icon />
        <span className="flex-1 truncate">{one.name}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  );
  const pages = all.filter((one) => `${one.name} ${one.words}`.toLowerCase().includes(words));
  const single = searchSettings(text, available, (words) => inPlain(m(words))).slice(0, 12);
  return (
    <>
      <SidebarGroup className="shrink-0 gap-2">
        <Link to="/" data-goes className="company-foot font-semibold">
          <ArrowLeftIcon className="size-4 text-sidebar-muted-foreground" />
          Settings
        </Link>
        <Search label="Find a setting" value={text} onChange={setText} />
      </SidebarGroup>
      {words ? (
        <SidebarGroup>
          <SidebarMenu>
            {pages.map(line)}
            {single.map((item) => {
              const id = item.targetId ?? item.id;
              const page = all.find((one) => one.to === item.to);
              return (
                <SidebarMenuItem key={item.id}>
                  <SidebarMenuButton
                    data-goes
                    className="h-auto py-1.5"
                    onClick={() => {
                      revealSettingsSearchTarget(id);
                      void navigate({
                        to: item.to,
                        hash: id,
                        hashScrollIntoView: false,
                        state: { settingsTargetHighlight: true },
                      });
                    }}
                  >
                    <span className="min-w-0">
                      <span className="block truncate">{inPlain(m(item.title))}</span>
                      <span className="block truncate text-sidebar-muted-foreground text-xs">
                        {page?.name ?? PARENT[item.to]}
                      </span>
                    </span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
          {pages.length + single.length === 0 ? (
            <p className="px-2 py-6 text-center text-sidebar-muted-foreground text-sm">
              Nothing found.
            </p>
          ) : null}
        </SidebarGroup>
      ) : (
        groups.map(({ name, parts }) => (
          <SidebarGroup key={name}>
            <Heading>{name}</Heading>
            <SidebarMenu>{parts.map(line)}</SidebarMenu>
          </SidebarGroup>
        ))
      )}
    </>
  );
}

/** Around T3 Code's settings pages, which would open in a window of their own. */
export function SettingsFrame({
  area,
  restore,
  children,
}: {
  /** What F6 needs to get here. */
  area: ComponentProps<"div">;
  /** Sets everything as it was at first. */
  restore: ReactNode;
  children: ReactNode;
}) {
  const page = useRenderedSettingsPathname();
  const setting = useSetting();
  const target = useLocation({
    select: (location) => (location.pathname === page ? location.hash : ""),
  });
  return (
    <SidebarInset className="flex h-dvh min-h-0 flex-col overflow-hidden" role="main">
      <PageTitle value={setting?.name ?? ""}>
        <RareSettings page={page} target={target}>
          <WorkspacePageHeader>
            <AllSettings />
            <Asked>
              <div className="flex md:ml-auto">{restore}</div>
            </Asked>
          </WorkspacePageHeader>
          <div {...area} className="flex min-h-0 flex-1 flex-col">
            {children}
          </div>
        </RareSettings>
      </PageTitle>
    </SidebarInset>
  );
}

/** On a phone the list is in the sidebar, which is closed. */
export function AllSettings() {
  const { setOpenMobile } = useSidebarMobile();
  return (
    <Button
      size="sm"
      variant="ghost"
      className="ml-auto md:hidden"
      onClick={() => setOpenMobile(true)}
    >
      All settings
    </Button>
  );
}

const TITLES: Record<string, string> = { "/settings/open-source-licenses": "Licenses" };

export function SettingsTitle() {
  const page = useRenderedSettingsPathname();
  const setting = useSetting();
  return (
    <h1 className="-mt-3 font-semibold text-2xl tracking-tight">{TITLES[page] ?? setting?.name}</h1>
  );
}

const ADDED: Record<string, ReactNode> = {
  "/settings/general": <NotifyMeAlone />,
  "/settings/appearance": <HidePrivate />,
  "/settings/threads": (
    <>
      <MayDo />
      <RemindLater />
    </>
  ),
};

/** Below T3 Code's own on a page: ours, and the way to what few people need. */
export function SettingsRest() {
  return (
    <>
      {ADDED[useRenderedSettingsPathname()]}
      <MoreSettings />
    </>
  );
}
