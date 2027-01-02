// The company's part of the server. Everything under /company is ours, the rest is T3 Code's.

import type { ScheduledTaskSchedule } from "@t3tools/contracts/scheduledTask";

export type Group = { id: number; name: string; models: string[]; editor: boolean; power: boolean };
export type Me = {
  product: string;
  /** Whose this is. Each is empty until an administrator sets it. */
  company: { name: string; logo: string };
  name: string;
  email: string;
  /** What this person may do: owners also administer, and administrators also edit content. */
  owner: boolean;
  admin: boolean;
  content: boolean;
  mode: "simple" | "advanced" | null;
  about: string;
  /** Behind the chats: the name of a scene, "photo:" and the hash of one's own picture, or nothing. */
  background: string;
  profile: string;
  groups: Group[];
  limits: { kind: string; period: string; used: number }[];
  /** The team space this page is in, if any. */
  space: { id: number; name: string; role: Role } | null;
  spaces: { id: number; name: string; role: Role }[];
  prompts: Prompt[] | null;
  announcement: { id: string; text: string };
  /** Proposals this person can decide on. */
  waiting: number;
  publicLinks: boolean;
  /** Whether this person is told when an automation here finishes, and which way. */
  notices: { on: boolean; how: string; first: string };
  /** The app that gets what people write to the administrators, by name. Empty if there is none. */
  feedbackTo: string;
  /** Whether the assistant has a screen that one can watch. */
  screen: boolean;
  /** Whether the company pays for a model that this account may use. Some things do not work with one's own subscription. */
  ai: boolean;
};
export type Channel = {
  id: number;
  kind: "google" | "clickup" | "email";
  title: string;
  address: string;
  membersOnly: boolean;
  space: string;
  bot: string;
  /** 1970 if nothing was ever written. */
  lastAt: string;
  /** The last problem. */
  note: string;
};
export type Key = {
  id: number;
  name: string;
  author: string;
  usedAt: string | null;
};
/** What goes with a message to the administrators. */
export type FeedbackContext = {
  page: string;
  space: string;
  model: string;
  device: string;
  version: string;
};
export type FeedbackEntry = {
  id: number;
  text: string;
  at: string;
  name: string;
  email: string;
  /** Earlier messages have none. */
  context: Partial<FeedbackContext>;
  /** How many pictures it has. */
  images: number;
  state: "kept" | "waiting" | "sent" | "failed";
  /** Where the app put it, if it said so. */
  url: string;
  /** Why the app did not get it. */
  problem: string;
};
export type Feedback = {
  list: FeedbackEntry[];
  /** The app that gets them. Empty: none. */
  app: string;
  apps: { id: string; title: string }[];
};
export type Role = "viewer" | "editor" | "owner";
export type Prompt = { title: string; text: string };
/** People an administrator, or the company's records, put together. */
export type Team = { id: number; name: string; people: number };
export type LedTeam = {
  id: number;
  name: string;
  members: { email: string; name: string; lead: boolean }[];
  /** Together, in whole dollars. Null while the team is too small to tell without saying who. */
  spent: number | null;
};
export type Colleague = { email: string; name: string };
export type Space = {
  id: number;
  name: string;
  about: string;
  role: Role;
  members: { id: number; email: string; name: string; role: Role }[];
};
export type Audience = "private" | "people" | "company" | "anyone";
export type Shared = {
  id: string;
  kind: "file" | "chat" | "page" | "app";
  source: string;
  title: string;
  access: Audience;
  people: string[];
  version: number;
  updatedAt: string;
  /** There is a picture of this version. */
  pictured: boolean;
};
export type Shares = {
  mine: Shared[];
  others: (Pick<Shared, "id" | "kind" | "title" | "version" | "updatedAt" | "pictured"> & {
    author: string;
  })[];
  /** Apps of one's own that wait for an answer, or are off. */
  needs: Record<string, "allow" | "off">;
};
/** Who made something: a person, or a chat and the bot it is with, if any. */
export type Maker = { person: string } | { chat: string; bot?: string };
export type WorkFile = {
  path: string;
  size: number;
  modified: string;
  by: Maker | null;
  /** The version before this one, or 0. Only of a team's file. */
  before?: number;
};
export type Library = {
  files: WorkFile[];
  /** Who made each page and app. */
  published: Record<string, Maker>;
};
/** An app: what it asks for, what it was allowed, and what one can go back to. */
export type Program = {
  hosts: Asked[];
  integrations: Asked[];
  ai: boolean;
  aiAllowed: boolean;
  alwaysOn: boolean;
  alwaysOnAllowed: boolean;
  off: boolean;
  note: string;
  version: number;
  versions: { version: number; at: string }[];
  copies: { name: string; at: string }[];
};
type Asked = { name: string; title: string; allowed: boolean; private: boolean };
/** An app as administrators see it. */
export type RunningApp = {
  id: number;
  title: string;
  owner: string;
  ownerEmail: string;
  gone: boolean;
  access: Exclude<Audience, "anyone">;
  off: boolean;
  note: string;
  on: boolean;
  reaches: string[];
  ai: boolean;
  alwaysOn: boolean;
};
export type Offer = { id: string; name: string; input: number | null; output: number | null };
export type OtherOffer = { id: string; name: string; gives: string[] };
/** T3 Code's own, and with a time of the day also what only our pages know. */
export type Schedule = FixedTime | Exclude<ScheduledTaskSchedule, { type: "fixed_time" }>;
export type FixedTime = Extract<ScheduledTaskSchedule, { type: "fixed_time" }> & {
  /** Other times of the same day. */
  more?: string[];
  /** Once a month instead, on this day. 0 is the last one. */
  monthDay?: number;
};
export type Kind = "context" | "skill" | "routine" | "bot";
export type Attached = { hash: string; size: number };
export type Content = {
  groupId: number | null;
  kind: Kind;
  slug: string;
  title: string;
  description: string;
  body: string;
  files: Record<string, string>;
  /** Those that are not a text to read, by path. Their content comes when one is opened. */
  attached: Record<string, Attached>;
  needs: string[];
  schedule: Schedule | null;
  /** Its look, if its author chose one. The rest only a bot has. */
  /** A bot also says which connections it works with. Some may not be there for who reads it. */
  settings: { icon?: string; starters?: string[]; connections?: number[] };
};
/** Of a bot or a skill, the list has no texts and files: the whole one comes when it is opened. */
export type Item = Listed | Whole;
type Listed = Omit<Content, "kind" | "body" | "files" | "attached"> & {
  kind: "bot" | "skill";
} & InCatalog;
export type Whole = Content & InCatalog;
type InCatalog = {
  id: number;
  everyone: boolean;
  revision: number;
  people: number;
  mine: boolean;
  canPublish: boolean;
  /** Only the people it is shared with see it. */
  private: boolean;
  role: "own" | "edit" | "use" | "";
  /** Those it is shared with. */
  teams: string[];
  /** A team one is in has it, without adding it. */
  given: boolean;
  /** What to show for a skill or an automation: its author's choice, or an automatic one. */
  icon: string;
  /** What it is for, such as "Data". Empty until a model has chosen. */
  topic: string;
  /** Kept at the top of one's bots. */
  pinned: boolean;
  /** When one added it, or 1970. */
  addedAt: string;
  /** Someone who looks after what the company shares has seen this version. */
  verified: boolean;
  /** Who wrote this version, and when. */
  author: string;
  changedAt: string;
};
/** Whether the list has all of it. */
export const isWhole = (item: Item): item is Whole =>
  item.kind === "routine" || item.kind === "context";
/** For the whole company, and nobody who looks after what it shares has seen it. */
export const isUnverified = (item: Item) =>
  !item.verified &&
  !item.private &&
  item.groupId === null &&
  item.revision > 0 &&
  item.kind !== "context";
export type Proposal = Content & {
  id: number;
  itemId: number;
  author: string;
  state: "proposed" | "rejected";
  note: string;
  canPublish: boolean;
  icon: string;
  /** The version it was written from, and the one there is now. */
  base: number;
  now: number;
};
export type Catalog = {
  items: Item[];
  proposals: Proposal[];
  groups: Group[];
  /** People publish for everyone without a review. */
  open: boolean;
};
/** An automation here that was made from one in the catalog, or shared there. */
export type Copied = { task: string; item: number; shared: boolean; newer: boolean };
export type Revision = { id: number; body: string; createdAt: string; author: string };
export type Found = Pick<
  Content,
  "slug" | "title" | "description" | "body" | "files" | "attached"
> & {
  skipped: number;
  /** Its SKILL.md is not valid, and the description says so. */
  unreadable?: boolean;
};
export type Size = { memoryGb: number; cpus: number; filesGb: number };
export type Server = {
  id: number;
  name: string;
  groupId: number | null;
  paused: boolean;
  state: "on" | "preparing" | "away" | "new";
  problem: string;
  people: number;
  used: number;
  room: number;
  memory: { free: number; total: number };
  disk: { free: number; total: number };
  cpus: number;
};
export type Person = {
  id: number;
  email: string;
  name: string;
  role: "member" | "content" | "admin" | "owner";
  space: boolean;
  disabled: boolean;
  image: string | null;
  size: "" | "normal" | "power";
  power: boolean;
  screen: boolean;
  monthUsd: number;
  groups: number[];
  editorOf: number[];
  serverId: number;
  movingTo: number;
  moveProblem: string;
  /** 1970 if they never used it. */
  lastAt: string;
};
type Limit = { kind: string; refId: number; period: string; usd: number };
export type People = {
  people: Person[];
  groups: Group[];
  limits: Limit[];
  running: number[];
  /** Whether the server has the programs for a screen, which are an extra. */
  screens: boolean;
  images: string[];
  models: string[];
};
export type Usage = {
  days: { day: string; usd: number }[];
  people: { email: string; name: string; usd: number }[];
  groups: { name: string; usd: number }[];
  models: { model: string; usd: number }[];
};
export type Entry = { id: number; at: string; actor: string; action: string; target: string };
export type Access = "open" | "company" | "key" | "account" | "shared";
/** What a definition file, or a known integration, fills in. */
export type Known = {
  title: string;
  about: string;
  category?: string;
  /** The logo of the service, if there is one. */
  icon?: string;
  kind: Connector["kind"];
  url: string;
  access: Access;
  header?: string;
  env?: string;
  spec?: string;
  help?: string;
  entry: SignInAt;
  /** The address is an example: every company has its own. */
  ownAddress?: boolean;
  /** Some companies have their own; the address is the usual one. */
  selfHosted?: boolean;
  /** What to do there first. {callback} is our address. */
  steps?: string[];
  /** Several servers with one sign-in. */
  parts?: Part[];
  /** The company has some of its parts already; these are the rest. */
  more?: boolean;
  /** This company starts with it. */
  chosen?: boolean;
};
type Part = {
  title: string;
  about: string;
  kind?: string;
  url: string;
  scopes: string[];
  off?: boolean;
  steps?: string[];
};
export type SignInAt = Partial<
  Record<
    "issuer" | "authorize" | "token" | "revoke" | "clientId" | "clientSecret" | "tenant",
    string
  >
> & { scopes?: string[] | null };
export type Hook = { id: number; title: string; usedAt: string };
type AnyConnector = {
  id: number;
  /** What assistants call it. */
  slug: string;
  groupId: number | null;
  kind: "mcp" | "api" | "cli";
  title: string;
  access: Access;
  about: string;
  /** Those with the same one share a sign-in. */
  family: string;
  /** The logo of the service, if there is one. */
  icon: string;
  category?: string;
};
/** As the person or the team space that uses it sees it. */
export type Connector = AnyConnector & {
  /** Added by this person or team space, not by the company. */
  mine: boolean;
  ready: boolean;
  /** Its own, such as that of Gmail, where `icon` is that of its family. */
  logo?: string;
  /** Only of a program that an administrator uploaded. */
  command?: string;
};
/** As administrators see it: one of the company, with how many people connected. */
export type CompanyConnector = AnyConnector & { url?: string; people: number } & (
    | { command?: never }
    | {
        /** Only of a program that an administrator uploaded. */
        command: string;
        updatedAt: string;
        /** Where its newest version comes from, and why the last look there brought nothing. */
        source?: string;
        trouble?: string;
        /** The program that it is another environment of. */
        partOf?: number;
      }
  );
/** What is in the files of a program. */
export type UploadedProgram = Known & {
  command: string;
  hosts?: string[];
  /** More places where the same program works, each with its command. */
  environments?: { title: string; command: string; hosts: string[] | null }[];
  /** It has a program.yaml, so there is little left to ask. */
  defined?: boolean;
  /** Which file it was, if it came from an address. */
  seen?: string;
};
/** Something that a team, or without one the whole company, remembers. */
export type SharedNote = {
  id: number;
  groupId: number | null;
  text: string;
  /** Or the chat group that it comes from, and then the source is the message. */
  author: string;
  source: string;
  /** When it was said, not when it was read. */
  at: string;
  /** The note that contradicts it, until someone keeps one of the two. */
  against: number | null;
  /** What it took the place of. */
  before: string;
  canChange: boolean;
};
/** A version of a file that a team shares. */
export type TeamFile = {
  id: number;
  path: string;
  size: number;
  createdAt: string;
  author: string;
  byAssistant: boolean;
  /** The version before this one, or 0. */
  before: number;
};
export type Repo = {
  id: number;
  url: string;
  name: string;
  /** The team keeps here what it decides. */
  decisions: boolean;
  /** When one's own copy was last up to date, and why it is not. */
  at: string | null;
  problem: string;
  /** One has not signed in there. */
  connect: boolean;
};
/** What T3 Code does not know of a project. */
export type ProjectMore = { id: string; goal: string; repos: Repo[] };
export type FoundRepos = { connected: boolean; found: { url: string; name: string }[] };
export type CompanyFile = { path: string; size: number; updatedAt: string };

const SPACE = "company:space";

/** The team space this tab is in. Each tab has its own, so two can be open side by side. */
export const currentSpace = () => sessionStorage.getItem(SPACE);

/** Loads the app again in a team space, or in one's own without one. */
export function enter(next: number | null, page = "/"): void {
  const to = new URL(page, location.origin);
  to.searchParams.set("space", String(next ?? 0));
  location.assign(to);
}

/** The new page takes the space from its address, so that whoever decides to stay on the old one stays in its space. */
export function arrive(): void {
  const here = new URL(location.href);
  const next = here.searchParams.get("space");
  if (next === null) return;
  if (Number(next) > 0) sessionStorage.setItem(SPACE, next);
  else sessionStorage.removeItem(SPACE);
  here.searchParams.delete("space");
  history.replaceState(history.state, "", here);
}

/** Tells what stays on screen that something was saved. */
export const CHANGED = "company:changed";

export async function api<T = void>(path: string, method = "GET", body?: unknown): Promise<T> {
  const form = body instanceof FormData; // it says its own type
  const raw = body instanceof Blob;
  const space = currentSpace();
  const response = await fetch(`/company/${path}`, {
    method,
    headers: {
      ...(space !== null && { "x-space": space }),
      ...(body !== undefined &&
        !form && { "content-type": raw ? "application/octet-stream" : "application/json" }),
    },
    body: body === undefined ? null : raw || form ? body : JSON.stringify(body),
  });
  if (response.status === 401) {
    location.assign("/login");
    // Whoever has something unsaved can stay, and their form has to work again. What only reads gives the page time to leave.
    if (method === "GET") await new Promise((resolve) => setTimeout(resolve, 5000));
    throw new Refused("Sign in again.", 401);
  }
  if (response.ok && method !== "GET") dispatchEvent(new Event(CHANGED));
  const text = await response.text();
  if (!response.ok) throw new Refused(reasonIn(text) ?? "Something failed.", response.status);
  const answer = text === "" ? undefined : JSON.parse(text);
  return answer;
}

/** What the company's server says went wrong. Something between it and the browser can answer with a page instead. */
function reasonIn(text: string): string | undefined {
  try {
    const said: { error?: string } = JSON.parse(text);
    return said.error;
  } catch {
    return undefined;
  }
}

export class Refused extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
