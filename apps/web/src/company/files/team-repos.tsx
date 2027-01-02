import { Link } from "@tanstack/react-router";
import { BookmarkIcon, EllipsisIcon, GitBranchIcon, Trash2Icon } from "lucide-react";
import { useDeferredValue, useState } from "react";

import { Button } from "../../components/ui/button";
import { Checkbox } from "../../components/ui/checkbox";
import { Menu, MenuCheckboxItem, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { api, type FoundRepos, type Repo } from "../shared/api";
import { Ago, failed, FormDialog, Hint, Note, Search, Tile, useApi } from "../shared/parts";

/** A repository of a team, and how one's own copy of it is. */
export function RepoRow({
  repo,
  team,
  runs,
  reload,
}: {
  repo: Repo;
  team: number;
  runs: boolean;
  reload: () => Promise<void>;
}) {
  const at = `teams/${team}/repos/${repo.id}`;
  const change = (method: string, body?: object) =>
    void api(at, method, body).catch(failed).then(reload);
  return (
    <li className="flex min-h-15 items-center gap-2 pr-2 text-sm">
      <a
        className="flex min-w-0 flex-1 items-center gap-3 rounded-2xl py-2 pl-3"
        href={repo.url}
        target="_blank"
        rel="noreferrer"
      >
        <Tile icon={GitBranchIcon} hue={285} className="h-10 w-16 rounded-lg [&_svg]:size-5" />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{repo.name}</span>
          <span className="block truncate text-muted-foreground text-xs">Repository</span>
        </span>
      </a>
      {repo.decisions ? (
        <Hint text="Decisions, documents and tasks are saved here">
          <span className="flex shrink-0 items-center gap-1.5 text-muted-foreground text-xs">
            <BookmarkIcon className="size-3.5" />
            Decisions
          </span>
        </Hint>
      ) : null}
      <State repo={repo} />
      {runs ? (
        <Menu>
          <MenuTrigger
            render={
              <Button size="icon-sm" variant="ghost" aria-label={`More: ${repo.name}`}>
                <EllipsisIcon />
              </Button>
            }
          />
          <MenuPopup align="end">
            <MenuCheckboxItem
              checked={repo.decisions}
              closeOnClick
              onCheckedChange={(decisions) => change("PATCH", { decisions })}
            >
              Save decisions here
            </MenuCheckboxItem>
            <MenuItem variant="destructive" onClick={() => change("DELETE")}>
              <Trash2Icon />
              Remove
            </MenuItem>
          </MenuPopup>
        </Menu>
      ) : null}
    </li>
  );
}

function State({ repo: { at, problem, connect } }: { repo: Repo }) {
  if (problem && connect) {
    return (
      <Button size="sm" variant="outline" render={<Link to="/you" hash="connections" />}>
        Connect
      </Button>
    );
  }
  if (problem) {
    return (
      <Hint text={problem}>
        <button
          type="button"
          aria-label={`Not up to date: ${problem}`}
          className="shrink-0 text-warning-foreground text-xs"
        >
          Not up to date
        </button>
      </Hint>
    );
  }
  return (
    <span className="shrink-0 text-right text-muted-foreground text-xs tabular-nums">
      {at ? <Ago at={Date.parse(at)} /> : "Getting ready"}
    </span>
  );
}

export type Found = FoundRepos["found"][number];

/** Chooses repositories, among those that this person sees or by their address. */
export function AddRepos({
  from,
  there,
  onAdd,
  onClose,
}: {
  from: From;
  there: string[];
  onAdd: (chosen: Found[]) => Promise<unknown>;
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState<Found[]>([]);
  return (
    <FormDialog
      title="Add repositories"
      submit="Add"
      disabled={chosen.length === 0}
      onClose={onClose}
      onSubmit={async () => {
        await onAdd(chosen);
        onClose();
      }}
    >
      <FindRepos from={from} there={there} chosen={chosen} onChange={setChosen} />
    </FormDialog>
  );
}

/** Who is asked which ones there are. */
type From = "repos" | "projects/repos";

export function FindRepos<T extends Found>({
  from,
  there = [],
  chosen,
  onChange,
}: {
  from: From;
  /** Those that are not offered. */
  there?: string[];
  chosen: T[];
  onChange: (chosen: (T | Found)[]) => void;
}) {
  const [text, setText] = useState("");
  const words = useDeferredValue(text.trim());
  const isAddress = /[.:].*\//.test(words);
  const [all] = useApi<FoundRepos>(`${from}?find=${isAddress ? "" : encodeURIComponent(words)}`);
  const found = isAddress ? [{ url: words, name: words }] : (all?.found ?? []);
  const has = (list: Found[], url: string) => list.some((one) => one.url === url);
  const offered = [
    ...chosen.filter(({ url }) => !has(found, url)),
    ...found.filter(({ url }) => !there.includes(url)),
  ];
  return (
    <div className="flex flex-col gap-3">
      <Search label="Search or paste an address" value={text} onChange={setText} />
      {offered.length > 0 ? (
        <ul className="max-h-72 overflow-y-auto rounded-xl border bg-card p-1">
          {offered.map((one) => (
            <li key={one.url}>
              <label className="flex cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-accent">
                <Checkbox
                  checked={has(chosen, one.url)}
                  onCheckedChange={(on) =>
                    onChange(on ? [...chosen, one] : chosen.filter(({ url }) => url !== one.url))
                  }
                />
                <span className="min-w-0 truncate">{one.name}</span>
              </label>
            </li>
          ))}
        </ul>
      ) : all?.connected === false ? (
        <Button type="button" variant="outline" render={<Link to="/you" hash="connections" />}>
          Connect GitLab or GitHub
        </Button>
      ) : all ? (
        <Note>Nothing found.</Note>
      ) : null}
    </div>
  );
}
