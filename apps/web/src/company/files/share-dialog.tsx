import { useState } from "react";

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
import { Input } from "../../components/ui/input";
import { api, type Audience, type Shares, type Team } from "../shared/api";
import { me } from "../shared/me";
import { Choice, copy, failed, PickPeople, useApi } from "../shared/parts";
import { AUDIENCE, share, shareLink, type ToShare, useSharing } from "./sharing";

/** Puts a copy of a file or a chat behind a link. */
export function ShareDialog() {
  const item = useSharing((state) => state.item);
  return item === null ? null : <Open key={`${item.kind}${item.source}`} item={item} />;
}

function Open({ item }: { item: ToShare }) {
  const [shares] = useApi<Shares>("shares");
  const before = shares?.mine.find((one) => one.kind === item.kind && one.source === item.source);
  return shares === undefined ? null : (
    <Form
      item={item}
      access={before?.access ?? "company"}
      people={before?.people ?? []}
      again={before !== undefined}
    />
  );
}

function Form(props: { item: ToShare; access: Audience; people: string[]; again: boolean }) {
  const { item, again } = props;
  const [access, setAccess] = useState(props.access);
  const [people, setPeople] = useState(props.people);
  const [link, setLink] = useState<string>();
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const { kind, source, title } = item;
      const ask = new URLSearchParams({ kind, source, title, access });
      for (const email of people) ask.append("with", email);
      const { id } = await api<{ id: string }>(`shares?${ask}`, "POST", await item.content());
      setLink(shareLink(id));
    } catch (error) {
      failed(error);
    }
    setBusy(false);
  };
  return (
    <Dialog open onOpenChange={(open) => open || share(null)}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Share “{item.title}”</DialogTitle>
          <DialogDescription>
            {again
              ? "Already shared. Sharing again updates the copy and keeps the link."
              : "They see a copy as it is now, not later changes."}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {link ? (
            <div className="flex gap-2">
              <Input
                readOnly
                aria-label="Link"
                className="flex-1"
                value={link}
                onFocus={(event) => event.target.select()}
              />
              <Button onClick={() => void copy(link)}>Copy link</Button>
            </div>
          ) : (
            <Audiences access={access} people={people} onAccess={setAccess} onPeople={setPeople} />
          )}
        </DialogPanel>
        <DialogFooter>
          <Button variant="ghost" onClick={() => share(null)}>
            {link ? "Done" : "Cancel"}
          </Button>
          {link ? null : (
            <Button
              disabled={busy || (access === "people" && people.length === 0)}
              onClick={() => void save()}
            >
              {again ? "Update link" : "Create link"}
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function Audiences({
  access,
  people,
  mayBePrivate = false,
  mayBePublic = true,
  onAccess,
  onPeople,
}: {
  /** A page is behind a link from the start, also when only its owner opens it. */
  mayBePrivate?: boolean;
  mayBePublic?: boolean;
  access: Audience;
  people: string[];
  onAccess: (access: Audience) => void;
  onPeople: (people: string[]) => void;
}) {
  const offered = (Object.keys(AUDIENCE) as Audience[]).filter(
    (one) =>
      (one !== "anyone" || (mayBePublic && (me.publicLinks || access === "anyone"))) &&
      (one !== "private" || mayBePrivate),
  );
  const [teams] = useApi<Team[]>("teams");
  return (
    <>
      <div className="flex flex-col gap-1.5 text-sm">
        <span className="font-medium">Who can open it?</span>
        <Choice
          label="Who can open it?"
          value={access}
          options={offered.map((one) => [
            one,
            one === "private" && me.space ? "Only this team space" : AUDIENCE[one],
          ])}
          onChange={(next) => onAccess(next as Audience)}
        />
      </div>
      {access === "people" ? (
        <PickPeople value={people} teams={teams ?? []} onChange={onPeople} />
      ) : null}
    </>
  );
}
