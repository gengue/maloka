import { useState } from "react";

import { Button } from "../../components/ui/button";
import { Textarea } from "../../components/ui/textarea";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { projectEnvironment } from "../../state/projects";
import { useEnvironmentQuery } from "../../state/query";
import { useAtomCommand } from "../../state/use-atom-command";
import { me, WORK_FOLDER } from "../shared/me";
import { done, failed, Section, Tabs, useDraft } from "../shared/parts";
import { useNewChat } from "../chat/new-chat";
import { Notes } from "./notes";

const FILE = { cwd: WORK_FOLDER, relativePath: ".memory.md" };

const INTERVIEW =
  "Get to know me. Ask me up to six short questions, one at a time, about my work, what I do every week, who I work with and how I like your answers. Skip what you already know. At the end, save what will help you later in your memory and suggest two things you could do for me.";

const COMPANY = "company";

/** All that is remembered: about this person, in each of their teams and in the company. */
export function MemoryTab() {
  const [whose, setWhose] = useState("me");
  const [opened, setOpened] = useState<string[]>([]);
  const teams = me.groups.map((group) => String(group.id));
  return (
    <>
      <Tabs
        value={whose}
        options={["me", ...teams, COMPANY]}
        labels={{
          me: "Me",
          [COMPANY]: "Company",
          ...Object.fromEntries(me.groups.map((group) => [group.id, group.name])),
        }}
        onChange={(next) => {
          setWhose(next);
          if (next !== "me" && !opened.includes(next)) setOpened([...opened, next]);
        }}
      />
      {/* What was opened stays there, with what was typed. */}
      <div hidden={whose !== "me"}>
        <Memory />
      </div>
      {opened.map((one) => (
        <div key={one} hidden={whose !== one}>
          <Notes groupId={one === COMPANY ? null : Number(one)} />
        </div>
      ))}
    </>
  );
}

/** What the assistant wrote down about whoever it works for, to read and correct. */
export function Memory() {
  const environmentId = usePrimaryEnvironmentId();
  const file = useEnvironmentQuery(
    environmentId === null
      ? null
      : projectEnvironment.readFile({ environmentId, input: { ...FILE, allowMissing: true } }),
  );
  const write = useAtomCommand(projectEnvironment.writeFile, { reportFailure: false });
  const chat = useNewChat();
  const draft = useDraft(file.data?.contents ?? "");
  if (environmentId === null || !file.isSuccess) return null;
  const save = async (contents: string) => {
    const result = await write({ environmentId, input: { ...FILE, contents } });
    if (result._tag === "Failure") throw new Error("The memory could not be saved. Try again.");
    done("Saved");
    file.refresh();
  };
  return (
    <Section
      title={me.space ? "What the assistant remembers" : "What the assistant remembers about you"}
    >
      <Textarea
        aria-label="Memory"
        rows={Math.min(12, Math.max(3, draft.value.split("\n").length))}
        value={draft.value}
        placeholder="Nothing yet. It adds notes as you chat."
        onChange={(event) => draft.set(event.target.value)}
      />
      <div className="flex justify-end gap-2">
        {me.space ? null : (
          <Button size="sm" variant="outline" onClick={() => void chat(INTERVIEW).catch(failed)}>
            Start a “Get to know me” chat
          </Button>
        )}
        {draft.dirty ? (
          <Button size="sm" onClick={() => void draft.save(save)}>
            Save
          </Button>
        ) : null}
      </div>
    </Section>
  );
}
