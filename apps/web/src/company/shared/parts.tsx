import { useBlocker } from "@tanstack/react-router";
import { type LucideIcon, PlusIcon, SearchIcon, UsersIcon, XIcon } from "lucide-react";
import {
  createContext,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  use,
  useEffect,
  useRef,
  useState,
} from "react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { DraftInput } from "../../components/ui/draft-input";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { SidebarInset } from "../../components/ui/sidebar";
import { Switch } from "../../components/ui/switch";
import { toastManager } from "../../components/ui/toast";
import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../../components/ui/tooltip";
import {
  WorkspacePageContainer,
  type WorkspacePageWidth,
} from "../../components/WorkspacePageContainer";
import { WorkspacePageHeader } from "../../components/WorkspacePageHeader";
import { useNowMinute } from "../../hooks/useNowMinute";
import { cn } from "../../lib/utils";
import { api, type Colleague, type People, type Team } from "./api";
import { me } from "./me";

export function Page({
  title,
  about,
  actions,
  header,
  width = "wide",
  children,
}: {
  title: string;
  /** What the page is for, in one sentence. */
  about?: string | undefined;
  actions?: ReactNode;
  /** At the very top, over the title. */
  header?: ReactNode;
  width?: WorkspacePageWidth;
  children?: ReactNode;
}) {
  return (
    <SidebarInset className="h-dvh min-h-0 overflow-hidden" role="main">
      <WorkspacePageHeader>{header}</WorkspacePageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <WorkspacePageContainer width={width} className="pt-0">
          <div className="flex flex-wrap items-center gap-3">
            <div className="min-w-0 flex-1">
              <h1 className="truncate font-semibold text-2xl tracking-tight">{title}</h1>
              {about ? <p className="text-balance text-muted-foreground text-sm">{about}</p> : null}
            </div>
            {actions}
          </div>
          <PageTitle value={title}>{children}</PageTitle>
        </WorkspacePageContainer>
      </div>
    </SidebarInset>
  );
}

/** An icon on its own color. The color says which part of the product it is. */
export const Tile = ({
  icon: Icon,
  hue = 285,
  className,
}: {
  icon: LucideIcon;
  hue?: number;
  className?: string;
}) => {
  const style: CSSProperties & Record<"--hue", number> = { "--hue": hue };
  return (
    <span
      aria-hidden
      className={cn(
        "company-tile flex size-9 shrink-0 items-center justify-center rounded-xl [&_svg]:size-1/2",
        className,
      )}
      style={style}
    >
      <Icon />
    </span>
  );
};

/** The name of the page: the part of it that has the same one does not repeat it. */
export const PageTitle = createContext("");

export function Section({
  title,
  count,
  about,
  actions,
  children,
}: {
  title: string;
  /** How many there are of it. */
  count?: number;
  /** What it does, where the name does not say it. */
  about?: string;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const named = use(PageTitle) === title;
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-1.5">
          <h2 className={named ? "sr-only" : "font-semibold text-sm"}>{title}</h2>
          {count ? (
            <span className="text-muted-foreground text-sm tabular-nums">{count}</span>
          ) : null}
          {about ? <p className="w-full text-muted-foreground text-sm">{about}</p> : null}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** Of a group in the sidebar. */
export const Heading = ({ children }: { children: ReactNode }) => (
  <h2 className="px-2 pt-1 pb-1.5 font-semibold text-sidebar-muted-foreground text-xs">
    {children}
  </h2>
);

export const List = ({ children }: { children: ReactNode }) => (
  <ul className="divide-y rounded-2xl border bg-card">{children}</ul>
);

export const Row = ({ children }: { children: ReactNode }) => (
  <li className="flex min-h-13 flex-wrap items-center gap-3 px-4 py-2 text-sm">{children}</li>
);

export const Note = ({ children }: { children: ReactNode }) => (
  <p className="py-6 text-center text-muted-foreground text-sm">{children}</p>
);

/** What a page is for, while there is nothing in it. */
export const Empty = ({
  icon: Icon,
  title,
  children,
  actions,
}: {
  icon: LucideIcon;
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) => (
  <div className="company-empty flex flex-col items-center gap-2 rounded-2xl px-6 py-12 text-center">
    <Tile icon={Icon} className="mb-1 size-12 rounded-2xl" />
    <p className="font-semibold">{title}</p>
    <p className="max-w-sm text-balance text-muted-foreground text-sm">{children}</p>
    {actions ? <div className="mt-2 flex flex-wrap justify-center gap-2">{actions}</div> : null}
  </div>
);

/** Says something about `children`, one element, when it is pointed at. */
export const Hint = ({ text, children }: { text: ReactNode; children: ReactElement }) => (
  <Tooltip>
    <TooltipTrigger render={children} />
    <TooltipPopup>{text}</TooltipPopup>
  </Tooltip>
);

/** How much of something is used, from 0 to 1. */
export const Bar = ({
  name,
  used,
  className,
}: {
  name: string;
  used: number;
  className?: string;
}) => (
  <span
    role="meter"
    aria-label={name}
    aria-valuemin={0}
    aria-valuemax={100}
    aria-valuenow={Math.round(Math.min(used, 1) * 100)}
    className={cn("h-1.5 overflow-hidden rounded-full bg-muted", className)}
  >
    <span
      className={cn("block h-full rounded-full", used > 0.9 ? "bg-destructive" : "bg-primary")}
      style={{ width: `${Math.min(used, 1) * 100}%` }}
    />
  </span>
);

/** Whether something is on. */
export const Dot = ({ on }: { on: boolean }) => (
  <span
    role="img"
    aria-label={on ? "Online" : "Offline"}
    className={cn("size-2 shrink-0 rounded-full", on ? "bg-success" : "bg-muted-foreground/50")}
  />
);

export function Labeled({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <label className={cn("flex flex-col gap-1.5 font-medium text-sm", className)}>
      {label}
      {children}
    </label>
  );
}

/** Whether a form says something else than at first. */
export const differs = (now: object, first: object) =>
  now !== first && JSON.stringify(now) !== JSON.stringify(first);

/** Whether what was typed may go. */
export const discards = (dirty: boolean) => !dirty || confirm("Discard your changes?");

/** Asks before what was typed is lost with the page. While it is `sent`, only before the page itself is closed. */
export const useUnsaved = (dirty: () => boolean, sent = false) =>
  useBlocker({
    shouldBlockFn: () => !sent && !discards(dirty()),
    // Not when someone else signed in: then this page may not stay.
    enableBeforeUnload: () => dirty() && localStorage.getItem("company:person") === me.email,
  });

/** The same for a form that closes: what it gives does something, like closing it, when what was typed may go. */
export function useLeave(dirty: boolean, busy: boolean) {
  const left = useRef(false);
  useUnsaved(() => dirty && !left.current, busy);
  return (then: () => void) => {
    if (dirty && (busy || !discards(true))) return;
    left.current = true; // closing it can go to another address, which would ask again
    then();
  };
}

/** Does something once at a time and shows what fails. Its answer says whether it worked. */
export function useAction(): [
  busy: boolean,
  run: (work: () => Promise<unknown>) => Promise<boolean>,
] {
  const [busy, setBusy] = useState(false);
  const active = useRef(false); // a second click can come before the page shows that it is busy
  const run = async (work: () => Promise<unknown>) => {
    if (active.current) return false;
    active.current = true;
    setBusy(true);
    try {
      await work();
      return true;
    } catch (error) {
      failed(error);
      return false;
    } finally {
      active.current = false;
      setBusy(false);
    }
  };
  return [busy, run];
}

/** What is typed over something saved. What is typed while it is being saved stays. */
export function useDraft<T>(
  saved: T,
  same: (now: T, saved: T) => boolean = (now, saved) => now === saved,
) {
  const [typed, setTyped] = useState<{ value: T }>();
  const [busy, run] = useAction();
  const value = typed ? typed.value : saved;
  const dirty = !same(value, saved);
  useUnsaved(() => dirty);
  return {
    value,
    dirty,
    busy,
    set: (next: T) => setTyped({ value: next }),
    /** `work` also brings what is saved up to date, or the old one shows for a moment. */
    save: (work: (value: T) => Promise<unknown>) =>
      run(async () => {
        await work(value);
        setTyped((now) => (now === typed ? undefined : now));
      }),
  };
}

/** A dialog that asks for something and sends it. What fails is shown, and it stays open with what was written. */
export function FormDialog({
  title,
  about,
  submit,
  working = submit,
  disabled = false,
  className,
  instead = "Cancel",
  dirty = false,
  onSubmit,
  onClose,
  onInstead,
  step,
  onBack,
  children,
}: {
  title: string;
  about?: ReactNode;
  submit: string;
  /** What the button says meanwhile. */
  working?: string;
  disabled?: boolean;
  className?: string;
  /** What the other button says, and does if that is not closing it. Without one if it is null. */
  instead?: string | null;
  onInstead?: () => void;
  /** Something was typed, so closing it asks first. */
  dirty?: boolean;
  /** Nothing can be sent again until it settles. */
  onSubmit: () => Promise<void>;
  onClose: () => void;
  /** What is in the window instead of the form for now, such as a choice that needs room. Escape goes back. */
  step?: ReactNode;
  onBack?: () => void;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const leave = useLeave(dirty, busy);
  return (
    <Dialog
      open
      onOpenChange={(open, { reason }) => {
        if (open) return;
        if (step && onBack && reason === "escape-key") onBack();
        else leave(onClose);
      }}
    >
      <DialogPopup className={className}>
        {step ?? (
          <form
            className="contents"
            onSubmit={(event) => {
              event.preventDefault();
              event.stopPropagation(); // one can open from another, and React tells the other too
              setBusy(true);
              void onSubmit()
                .catch(failed)
                .finally(() => setBusy(false));
            }}
          >
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
              {about ? <DialogDescription>{about}</DialogDescription> : null}
            </DialogHeader>
            <DialogPanel inert={busy}>{children}</DialogPanel>
            <DialogFooter>
              {instead === null ? null : (
                <Button type="button" variant="ghost" onClick={() => leave(onInstead ?? onClose)}>
                  {instead}
                </Button>
              )}
              <Button type="submit" disabled={busy || disabled}>
                {busy ? working : submit}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogPopup>
    </Dialog>
  );
}

export function Tabs<T extends string>({
  value,
  options,
  labels = {},
  onChange,
}: {
  value: T;
  options: readonly T[];
  labels?: Partial<Record<T, string>>;
  onChange: (value: T) => void;
}) {
  return (
    <ToggleGroup
      className="max-w-full overflow-x-auto"
      value={[value]}
      onValueChange={([next]) => {
        const chosen = options.find((option) => option === next);
        if (chosen) onChange(chosen);
      }}
    >
      {options.map((option) => (
        <Toggle key={option} value={option} className="h-7 shrink-0 px-2.5 text-sm sm:px-3">
          {labels[option] ?? option}
        </Toggle>
      ))}
    </ToggleGroup>
  );
}

type Choosing<T extends string> = {
  label: string;
  value: T;
  options: readonly (readonly [value: T, label: string, disabled?: boolean])[];
  onChange: (value: T) => void;
  disabled?: boolean;
};

export function Choice<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: Choosing<T>) {
  return (
    <Select
      disabled={disabled}
      value={value}
      onValueChange={(next) => next !== null && onChange(next)}
    >
      <SelectTrigger aria-label={label}>
        <SelectValue>{options.find(([key]) => key === value)?.[1] ?? label}</SelectValue>
      </SelectTrigger>
      <SelectPopup>
        {options.map(([key, name, off]) => (
          <SelectItem key={key} value={key} disabled={off ?? false}>
            {name}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

/** A choice with its label above it. */
export const Question = <T extends string>(props: Choosing<T>) => (
  <div className="flex flex-col gap-1.5 text-sm">
    <span className="font-medium">{props.label}</span>
    <Choice {...props} />
  </div>
);

export const Search = ({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (text: string) => void;
}) => (
  <div className="relative min-w-0 flex-1">
    <SearchIcon className="-translate-y-1/2 pointer-events-none absolute top-1/2 left-3 z-1 size-4 text-muted-foreground" />
    <Input
      type="search"
      className="*:pl-9"
      aria-label={label}
      placeholder={label}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      // Not the form around it.
      onKeyDown={(event) => event.key === "Enter" && event.preventDefault()}
    />
  </div>
);

const PAGE = 50;

/** Longer lists than this can be searched. */
export const FEW = 8;

/** The first of a long list, and the button for more. It starts over when what was asked changes. */
export function useSome<T>(all: T[], asked = "", page = PAGE): [T[], ReactNode] {
  const [shown, setShown] = useState({ asked, many: page });
  const many = shown.asked === asked ? shown.many : page;
  return [
    all.slice(0, many),
    all.length > many ? (
      <Button
        key="more"
        className="self-center"
        size="sm"
        variant="outline"
        onClick={() => setShown({ asked, many: many + Math.max(page, PAGE) })}
      >
        Show more ({all.length - many})
      </Button>
    ) : null,
  ];
}

export function Check({
  label,
  on,
  onChange,
  disabled = false,
}: {
  label: string;
  on: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label className="flex cursor-pointer items-center gap-3">
      <Switch checked={on} disabled={disabled} onCheckedChange={onChange} />
      {label}
    </label>
  );
}

export function Amount({
  label,
  value,
  without = "No limit",
  onChange,
}: {
  label: string;
  value: number | null;
  /** What holds while there is none. */
  without?: string;
  onChange: (usd: number | null) => void;
}) {
  return (
    <label className="flex items-center justify-between gap-3">
      {label}
      <span className="flex items-center gap-2">
        $
        <DraftInput
          type="number"
          min={0}
          step="0.01"
          className="w-32"
          placeholder={without}
          value={value?.toString() ?? ""}
          onCommit={(text) => onChange(text.trim() === "" ? null : Number(text))}
        />
      </span>
    </label>
  );
}

export const monthly = (data: People, kind: string, refId: number) =>
  data.limits.find((one) => one.kind === kind && one.refId === refId && one.period === "month")
    ?.usd ?? null;

/** The last answers, for `useKept`. */
const kept = new Map<string, unknown>();

/** Like `useApi`, and shows what it said the last time until the new answer comes. Not for what people edit. */
export const useKept = <T,>(path: string) => useApi<T>(path, "", true);

/** What the company's server says at this address, if there is one, and a way to ask again. It also asks when `state` changes. */
export function useApi<T>(
  path: string | undefined,
  state = "",
  keep = false,
): [T | undefined, () => Promise<void>] {
  const [data, setData] = useState(() =>
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- what was kept for a path is what that path answered
    keep && path !== undefined ? (kept.get(path) as T | undefined) : undefined,
  );
  const asked = useRef(0);
  const load = async () => {
    if (path === undefined) return;
    const turn = ++asked.current;
    // Only the last answer counts: an earlier one can come after it.
    return api<T>(path).then((next) => {
      if (turn !== asked.current) return;
      if (keep) kept.set(path, next);
      setData(next);
    }, failed);
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync, react/exhaustive-effect-dependencies -- reads from the company's server when the page opens and when `state` changes
  useEffect(() => void load(), [load, state]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- what comes after leaving does not count
  useEffect(
    () => () => {
      asked.current++;
    },
    [],
  );
  return [data, load];
}

/** The time, in milliseconds. What shows it is drawn again each minute. */
export const useNow = () => Date.parse(`${useNowMinute()}Z`);

/** How long ago, in as little as fits. */
export function Ago({ at }: { at: number }): string {
  const now = useNow();
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}h`;
  const how: Intl.DateTimeFormatOptions =
    minutes < 6 * 24 * 60
      ? { weekday: "short" }
      : new Date(at).getFullYear() === new Date(now).getFullYear()
        ? { day: "numeric", month: "short" }
        : { month: "short", year: "numeric" };
  return new Date(at).toLocaleDateString("en", how);
}

/** Asks again while somebody looks at the page. */
export function useEvery(seconds: number, ask: () => Promise<void>): void {
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a timer that asks the company's server
  useEffect(() => {
    const timer = setInterval(() => document.hidden || void ask(), seconds * 1000);
    return () => clearInterval(timer);
  }, [seconds, ask]);
}

const NOT_CONNECTED: Record<string, string> = {
  again: "That sign-in was not finished or took too long. Connect again.",
  refused: "The other service did not accept the sign-in. Connect again.",
  permissions: "Nothing was connected. Connect again and leave the permissions marked.",
  failed: "The connection failed. Connect again.",
};

/** Why the sign-in to another service, from which one just came back, did not work. */
export function NotConnected() {
  const [why] = useState(
    () => NOT_CONNECTED[new URLSearchParams(location.search).get("connect") ?? ""],
  );
  return why ? (
    <p role="alert" className="text-destructive text-sm">
      {why}
    </p>
  ) : null;
}

export function failed(error: unknown): void {
  toastManager.add({
    type: "error",
    title: error instanceof Error ? error.message : String(error),
  });
}

export function done(title: string): void {
  toastManager.add({ type: "success", title: title });
}

/** Asks for files without showing the browser's own control. */
export function pickFiles(
  onPick: (files: File[]) => void,
  {
    accept,
    folder,
    multiple = true,
  }: { accept?: string | undefined; folder?: boolean | undefined; multiple?: boolean } = {},
): void {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = multiple;
  if (accept) input.accept = accept;
  input.webkitdirectory = folder === true;
  input.onchange = () => onPick([...(input.files ?? [])]);
  input.click();
}

/** The button for it. */
export function PickFiles({
  label,
  accept,
  folder,
  multiple = accept === undefined,
  disabled = false,
  onPick,
}: {
  label: ReactNode;
  disabled?: boolean;
  accept?: string;
  folder?: boolean;
  multiple?: boolean;
  onPick: (files: File[]) => void;
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={disabled}
      onClick={() => pickFiles(onPick, { accept, folder, multiple })}
    >
      {label}
    </Button>
  );
}

export async function copy(text: string): Promise<void> {
  try {
    // Without HTTPS there is no clipboard at all.
    await navigator.clipboard.writeText(text);
    done("Copied");
  } catch {
    failed("This browser did not allow copying. Select the text and copy it yourself.");
  }
}

export const count = (people: number) => (people === 1 ? "1 person" : `${people} people`);

/** Finds teams and colleagues. The teams are in sight before one writes. */
export function FindPeople({
  teams = [],
  without,
  onAdd,
}: {
  teams?: Team[];
  without: string[];
  onAdd: (who: { email: string; name: string; groupId: number }) => void;
}) {
  const [everyone] = useApi<Colleague[]>("colleagues");
  const [text, setText] = useState("");
  const words = text.trim().toLowerCase();
  const label = teams.length > 0 ? "Add a team or a person" : "Add people by name or email";
  const found = [
    ...teams
      .filter((team) => team.name.toLowerCase().includes(words))
      .map((team) => ({
        key: `team:${team.id}`,
        detail: count(team.people),
        who: { email: "", name: team.name, groupId: team.id },
      })),
    ...(words === "" ? [] : (everyone ?? []))
      .filter(
        (one) =>
          !without.includes(one.email) && `${one.name} ${one.email}`.toLowerCase().includes(words),
      )
      .map((one) => ({ key: one.email, detail: one.email, who: { ...one, groupId: 0 } })),
  ].slice(0, 20);
  return (
    <div className="flex flex-col gap-2">
      <Input
        type="search"
        aria-label={label}
        placeholder={label}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {found.length > 0 ? (
        <ul className="max-h-44 overflow-y-auto rounded-xl border bg-card p-1">
          {found.map(({ key, detail, who }) => (
            <li key={key}>
              <button
                type="button"
                className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-1.5 text-left text-sm hover:bg-accent"
                onClick={() => {
                  onAdd(who);
                  setText("");
                }}
              >
                {who.groupId ? <UsersIcon className="size-4 text-muted-foreground" /> : null}
                <span className="min-w-0 flex-1 truncate">{who.name || who.email}</span>
                <span className="truncate text-muted-foreground text-xs">{detail}</span>
                <PlusIcon className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      ) : words ? (
        <Note>Nobody found.</Note>
      ) : null}
    </div>
  );
}

/** Chooses colleagues, and teams if they are given. A team is written as team:<number>. */
export function PickPeople({
  value,
  onChange,
  teams = [],
  without = [],
}: {
  value: string[];
  onChange: (people: string[]) => void;
  teams?: Team[];
  without?: string[];
}) {
  return (
    <div className="flex flex-col gap-2">
      {value.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((one) => (
            <li key={one}>
              <Button
                size="xs"
                variant="secondary"
                aria-label={`Remove ${nameOf(one, teams)}`}
                onClick={() => onChange(value.filter((other) => other !== one))}
              >
                {nameOf(one, teams)}
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <FindPeople
        teams={teams.filter((team) => !value.includes(`team:${team.id}`))}
        without={[...value, ...without]}
        onAdd={({ email, groupId }) => onChange([...value, groupId ? `team:${groupId}` : email])}
      />
    </div>
  );
}

export const nameOf = (one: string, teams: Team[] = []) =>
  one.startsWith("team:")
    ? (teams.find((team) => `team:${team.id}` === one)?.name ?? "A team that is gone")
    : one;

/** A long list in parts with a title each. What has no category comes last. */
export function Categories<T>({
  all,
  of,
  children,
}: {
  all: T[];
  of: (one: T) => string | undefined;
  children: (some: T[]) => ReactNode;
}) {
  const found = Map.groupBy(all, (one) => of(one) || "");
  if (all.length === 0) return null;
  if (all.length <= FEW || found.size < 2) return children(all);
  return [...found]
    .toSorted(([a], [b]) => (a && b ? a.localeCompare(b) : a ? -1 : 1))
    .map(([name, some]) => (
      <div key={name} className="flex flex-col gap-2">
        <h3 className="mt-1 font-medium text-muted-foreground text-xs">{name || "Other"}</h3>
        {children(some)}
      </div>
    ));
}

/** What shares a sign-in is one thing to connect. By name. */
export function families<T extends { id: number; title: string; family: string }>(
  all: T[],
): [string, [T, ...T[]]][] {
  const found = new Map<string, [T, ...T[]]>();
  for (const one of all) {
    const name = one.family || one.title;
    const there = found.get(name);
    if (there) there.push(one);
    else found.set(name, [one]);
  }
  return [...found];
}
