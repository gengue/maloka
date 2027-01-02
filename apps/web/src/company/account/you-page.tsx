import { Link, useNavigate } from "@tanstack/react-router";
import { SettingsIcon } from "lucide-react";
import type { ComponentType } from "react";

import { APP_VERSION } from "../../branding";
import { Button } from "../../components/ui/button";
import { Textarea } from "../../components/ui/textarea";
import { signOut } from "./account-menu";
import { api } from "../shared/api";
import { Apps } from "./apps";
import { Connections } from "./connections";
import { CompanyWords } from "../admin/context-tab";
import { Computers } from "./computers";
import { Keys } from "./keys";
import { LedTeams } from "./led-teams";
import { MemoryTab } from "./memory";
import { Servers } from "./servers";
import { AllSettings, mySettings, useSetting } from "./settings";
import { Subscriptions } from "./subscriptions";
import { UsageOf } from "./usage-of";
import { chooseMode, isSimple, me } from "../shared/me";
import { YOU } from "../shared/pages";
import { done, failed, List, Page, Row, Section, Tabs, useDraft } from "../shared/parts";

const SHOW: Record<string, ComponentType> = {
  "About you": About,
  Memory: MemoryTab,
  "Teams I lead": LedTeams,
  Usage: UsageOf,
  "AI accounts": Subscriptions,
  Connections: () => <Connections />,
  Devices,
  "For developers": Developers,
};

/** What is about the person. In the simple view its parts are in the sidebar, with T3 Code's settings. */
export function YouPage() {
  const navigate = useNavigate();
  const setting = useSetting();
  const name = setting?.name ?? "";
  const Show = SHOW[name];
  const parts = mySettings()
    .flatMap((group) => group.parts)
    .filter((one) => one.to === "/you");
  return (
    <Page
      title={isSimple() ? name : YOU}
      width={isSimple() ? "readable" : "wide"}
      header={isSimple() ? <AllSettings /> : null}
      actions={
        isSimple() ? null : (
          <Button size="sm" variant="ghost" render={<Link to="/settings/general" />}>
            <SettingsIcon />
            App settings
          </Button>
        )
      }
    >
      {isSimple() ? null : (
        <Tabs
          value={name}
          options={parts.map((one) => one.name)}
          onChange={(next) =>
            void navigate({
              to: "/you",
              hash: parts.find((one) => one.name === next)?.hash ?? "",
              replace: true,
            })
          }
        />
      )}
      {Show ? <Show /> : null}
    </Page>
  );
}

function Devices() {
  return (
    <>
      <Computers />
      <Servers />
      <Apps />
    </>
  );
}

function About() {
  const draft = useDraft(me.about);
  const save = async (about: string) => {
    await api("me", "PATCH", { about });
    me.about = about;
    done("Saved");
  };
  return (
    <>
      <Section title="What the assistant should know about you">
        <Textarea
          aria-label="About you"
          rows={5}
          maxLength={10_000}
          value={draft.value}
          placeholder="Your role, what you work on, how you like answers…"
          onChange={(event) => draft.set(event.target.value)}
        />
        {draft.dirty ? (
          <Button className="self-end" size="sm" onClick={() => void draft.save(save)}>
            Save
          </Button>
        ) : null}
      </Section>
      {me.profile ? (
        <Section title="From your company's records">
          <p className="whitespace-pre-wrap rounded-xl border bg-card p-4 text-sm">{me.profile}</p>
        </Section>
      ) : null}
      <CompanyWords />
    </>
  );
}

function Developers() {
  return (
    <>
      {me.space || !me.ai ? null : <Keys />}
      <List>
        <Row>
          <div className="flex-1">
            <p>View</p>
            <p className="text-muted-foreground text-xs">Advanced is for developers.</p>
          </div>
          <Tabs
            value={isSimple() ? "Simple" : "Advanced"}
            options={["Simple", "Advanced"]}
            onChange={(next) =>
              void chooseMode(next === "Simple" ? "simple" : "advanced").catch(failed)
            }
          />
        </Row>
        <Row>
          <div className="flex-1">
            <p>Version</p>
            <p className="text-muted-foreground text-xs">
              T3 Code {APP_VERSION}. Made by a Colombian.
            </p>
          </div>
          <Button size="sm" variant="ghost" render={<Link to="/settings/open-source-licenses" />}>
            Licenses
          </Button>
        </Row>
        {isSimple() ? null : (
          <Row>
            <span className="flex-1 text-muted-foreground">{me.email}</span>
            <Button size="sm" variant="outline" onClick={signOut}>
              Sign out
            </Button>
          </Row>
        )}
      </List>
    </>
  );
}
