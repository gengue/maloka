import { UploadIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { api, type Prompt } from "../shared/api";
import { me, refresh } from "../shared/me";
import { smallLogo } from "../shared/avatar";
import { done, failed, PickFiles, Section, useUnsaved } from "../shared/parts";

const save = (change: object) => api("admin/settings", "PUT", change).then(() => done("Saved"));

/** What everyone sees on the page of a new chat. */
export function CompanyMessages() {
  return (
    <>
      {me.admin ? <Identity /> : null}
      <Announce />
      <Prompts />
    </>
  );
}

function Prompts() {
  const [saved, setSaved] = useState(me.prompts ?? []);
  const [list, setList] = useState(saved);
  useUnsaved(() => list !== saved);
  const set = (index: number, part: Partial<Prompt>) =>
    setList(list.map((one, at) => (at === index ? { ...one, ...part } : one)));
  return (
    <Section
      title="Suggested prompts"
      about="Buttons under the box of a new chat. Without any, a few examples appear."
    >
      <form
        className="flex flex-col gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void save({ prompts: list }).then(() => {
            me.prompts = list;
            setSaved(list);
          }, failed);
        }}
      >
        {list.map((prompt, index) => (
          // oxlint-disable-next-line react/no-array-index-key -- they have nothing else to tell them apart
          <div key={index} className="flex items-start gap-2">
            <Input
              required
              className="w-48"
              maxLength={80}
              aria-label="Button text"
              placeholder="Button text"
              value={prompt.title}
              onChange={(event) => set(index, { title: event.target.value })}
            />
            <Textarea
              required
              rows={1}
              className="flex-1"
              maxLength={4000}
              aria-label="Prompt"
              placeholder="What it asks the assistant"
              value={prompt.text}
              onChange={(event) => set(index, { text: event.target.value })}
            />
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={`Remove ${prompt.title}`}
              onClick={() => setList(list.filter((_, at) => at !== index))}
            >
              <XIcon />
            </Button>
          </div>
        ))}
        <div className="flex justify-between">
          <Button
            size="sm"
            variant="outline"
            disabled={list.length >= 12}
            onClick={() => setList([...list, { title: "", text: "" }])}
          >
            Add prompt
          </Button>
          {list === saved ? null : (
            <Button size="sm" type="submit">
              Save
            </Button>
          )}
        </div>
      </form>
    </Section>
  );
}

function Identity() {
  const [now, setNow] = useState(me.company);
  const changed = () => now.logo !== me.company.logo || now.name.trim() !== me.company.name;
  useUnsaved(changed);
  return (
    <Section title="Company" about="Shown at the top left and on what people share with a link.">
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          // Loaded again, because it is all over the page.
          void save({ company: now }).then(() => {
            me.company = { ...now, name: now.name.trim() };
            location.reload();
          }, failed);
        }}
      >
        {now.logo ? (
          <>
            <img
              src={now.logo}
              alt="Logo"
              className="h-8 w-auto max-w-32 rounded-md object-contain dark:bg-white dark:p-0.5"
            />
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label="Remove logo"
              onClick={() => setNow({ ...now, logo: "" })}
            >
              <XIcon />
            </Button>
          </>
        ) : (
          <PickFiles
            label={
              <>
                <UploadIcon /> Logo
              </>
            }
            accept="image/*"
            onPick={([file]) =>
              file &&
              void smallLogo(file).then((logo) => setNow((before) => ({ ...before, logo })), failed)
            }
          />
        )}
        <Input
          className="min-w-48 flex-1"
          maxLength={80}
          aria-label="Company name"
          placeholder="Company name"
          value={now.name}
          onChange={(event) => setNow({ ...now, name: event.target.value })}
        />
        {changed() ? (
          <Button size="sm" type="submit">
            Save
          </Button>
        ) : null}
      </form>
    </Section>
  );
}

function Announce() {
  const [saved, setSaved] = useState(me.announcement.text);
  const [text, setText] = useState(saved);
  const [busy, setBusy] = useState(false);
  useUnsaved(() => text.trim() !== saved);
  return (
    <Section title="Announcement" about="Everyone sees it above a new chat until they close it.">
      <Textarea
        rows={2}
        maxLength={500}
        aria-label="Announcement"
        placeholder="The office is closed on Friday."
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {text.trim() === saved ? null : (
        <Button
          className="self-end"
          size="sm"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void save({ announcement: text })
              .then(refresh)
              .then(() => setSaved(text.trim()))
              .catch(failed)
              .finally(() => setBusy(false));
          }}
        >
          {text.trim() === "" ? "Remove" : "Announce"}
        </Button>
      )}
    </Section>
  );
}
