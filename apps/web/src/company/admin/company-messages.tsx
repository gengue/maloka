import { XIcon } from "lucide-react";
import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { api, type Prompt } from "../shared/api";
import { me } from "../shared/me";
import { done, failed, Section } from "../shared/parts";

const save = (change: object) => api("admin/settings", "PUT", change).then(() => done("Saved"));

/** What everyone sees on the page of a new chat. */
export function CompanyMessages() {
  return (
    <>
      <Announce />
      <Prompts />
    </>
  );
}

function Prompts() {
  const [saved, setSaved] = useState(me.prompts ?? []);
  const [list, setList] = useState(saved);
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

function Announce() {
  const [saved, setSaved] = useState(me.announcement.text);
  const [text, setText] = useState(saved);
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
          onClick={() =>
            void save({ announcement: text }).then(() => {
              setSaved(text.trim());
              me.announcement = { id: String(Date.now()), text: text.trim() };
            }, failed)
          }
        >
          {text.trim() === "" ? "Remove" : "Announce"}
        </Button>
      )}
    </Section>
  );
}
