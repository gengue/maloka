import {
  AppWindowIcon,
  BookOpenIcon,
  BrainIcon,
  ChartColumnIcon,
  ClipboardCheckIcon,
  CpuIcon,
  FlaskConicalIcon,
  FolderIcon,
  MegaphoneIcon,
  MessagesSquareIcon,
  PlugIcon,
  ScrollTextIcon,
  ServerIcon,
  StoreIcon,
  TerminalIcon,
  UserIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react";

import { me } from "../shared/me";

type AdminPart = {
  id: string;
  name: string;
  about: string;
  icon: LucideIcon;
  hue: number;
  /** Also for content editors. */
  content?: true;
};

/** Everything that can be set, by what it is about. */
const ALL: { name: string; parts: AdminPart[] }[] = [
  {
    name: "People",
    parts: [
      {
        id: "people",
        name: "People",
        about: "Who has access, what each may do here, and how much each person may spend.",
        icon: UserIcon,
        hue: 232,
      },
      {
        id: "teams",
        name: "Teams",
        about: "Groups to share bots and skills with. Whoever joins a team gets what it has.",
        icon: UsersIcon,
        hue: 285,
      },
      {
        id: "reviews",
        content: true,
        name: "Reviews",
        about: "What people want to share with everyone waits here for your yes.",
        icon: ClipboardCheckIcon,
        hue: 25,
      },
    ],
  },
  {
    name: "What every assistant knows",
    parts: [
      {
        id: "instructions",
        content: true,
        name: "Instructions",
        about:
          "What your company does and how it writes. The assistant reads it before every chat.",
        icon: BookOpenIcon,
        hue: 165,
      },
      {
        id: "memory",
        name: "Memory",
        about: "What the company remembers.",
        icon: BrainIcon,
        hue: 345,
      },
      {
        id: "marketplace",
        content: true,
        name: "Marketplace",
        about: "Who publishes bots and skills, and which ones everyone has.",
        icon: StoreIcon,
        hue: 305,
      },
      {
        id: "files",
        content: true,
        name: "Company files",
        about:
          "Price lists, guides, policies. The assistant can look things up in them in any chat.",
        icon: FolderIcon,
        hue: 200,
      },
      {
        id: "welcome",
        content: true,
        name: "Home screen",
        about: "Your company's logo, an announcement and suggested prompts.",
        icon: MegaphoneIcon,
        hue: 52,
      },
    ],
  },
  {
    name: "Tools",
    parts: [
      {
        id: "integrations",
        name: "Connections",
        about: "Tools and APIs the assistant can use for people. It never sees their keys.",
        icon: PlugIcon,
        hue: 320,
      },
      {
        id: "programs",
        name: "Programs",
        about: "Your company's own command-line programs, for the assistant to use.",
        icon: TerminalIcon,
        hue: 100,
      },
      {
        id: "chat-apps",
        name: "Chat apps",
        about: "Write to the assistant from Google Chat, ClickUp or email, and it answers there.",
        icon: MessagesSquareIcon,
        hue: 180,
      },
      {
        id: "models",
        name: "Models",
        about: "Which AI models people can choose, and which one they start with.",
        icon: CpuIcon,
        hue: 260,
      },
    ],
  },
  {
    name: "Control",
    parts: [
      {
        id: "usage",
        name: "Usage and limits",
        about: "What was spent, by whom and on which model, and the most that can be spent.",
        icon: ChartColumnIcon,
        hue: 130,
      },
      {
        id: "apps",
        name: "Apps",
        about: "Small programs people made with the assistant, what they use and whose they are.",
        icon: AppWindowIcon,
        hue: 140,
      },
      {
        id: "chats",
        name: "Chats",
        about: "New abilities of chats, for everyone.",
        icon: FlaskConicalIcon,
        hue: 285,
      },
      {
        id: "server",
        name: "Server",
        about: "How much room is left for everyone, and the copies kept somewhere else.",
        icon: ServerIcon,
        hue: 215,
      },
      {
        id: "activity",
        name: "Activity log",
        about: "Who changed what, and when. Conversations are private and never appear here.",
        icon: ScrollTextIcon,
        hue: 90,
      },
    ],
  },
];

/** What this person may set. */
export const myAdmin = () =>
  ALL.map(({ name, parts }) => ({
    name,
    parts: parts.filter((part) => me.admin || (me.content && part.content)),
  })).filter(({ parts }) => parts.length > 0);
