import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { useMessages } from "gt-react";
import { SettingsIcon } from "lucide-react";
import { useState } from "react";

import { NotificationSettings } from "../../components/settings/NotificationSettings";
import { SettingsScopeProvider } from "../../components/settings/SettingsScopeContext";
import { SettingsGroup } from "../../components/settings/SettingsGroup";
import { SettingsSectionIcon } from "../../components/settings/SettingsSidebarNav";
import { SETTINGS_NAV_LABELS, settingsNavGroups } from "../../components/settings/settingsSearch";
import { Button } from "../../components/ui/button";
import { Textarea } from "../../components/ui/textarea";
import { signOut } from "./account-menu";
import { api } from "../shared/api";
import { Apps } from "./apps";
import { Connections } from "./connections";
import { CompanyWords } from "../admin/context-tab";
import { Computers } from "./computers";
import { Devices } from "./devices";
import { Keys } from "./keys";
import { LedTeams } from "./led-teams";
import { MemoryTab } from "./memory";
import { Subscriptions } from "./subscriptions";
import { UsageOf } from "./usage-of";
import { chooseMode, isSimple, me } from "../shared/me";
import { YOU } from "../shared/pages";
import { done, failed, List, Page, Row, Section, Tabs } from "../shared/parts";

const TABS = [
  "About you",
  "Memory",
  "Teams I lead",
  "Connections",
  "Usage",
  "Preferences",
] as const;

/** How the address names a tab, so that it is still open when one comes back from another page. */
const inAddress = (tab: string) => tab.toLowerCase().replaceAll(" ", "-");

export function YouPage() {
  const navigate = useNavigate();
  const leads = me.groups.some((group) => group.editor);
  const tabs = TABS.filter((one) => leads || one !== "Teams I lead");
  const open = useLocation({ select: (location) => location.hash });
  const tab = tabs.find((one) => inAddress(one) === open) ?? "About you";
  return (
    <Page title={me.space ? "Team space settings" : YOU} icon={SettingsIcon} hue={352}>
      {me.space ? null : (
        <Tabs
          value={tab}
          options={tabs}
          onChange={(next) => void navigate({ to: "/you", hash: inAddress(next), replace: true })}
        />
      )}
      {me.space || tab === "About you" ? <About /> : null}
      {!me.space && tab === "Memory" ? <MemoryTab /> : null}
      {!me.space && tab === "Teams I lead" ? <LedTeams /> : null}
      {!me.space && tab === "Connections" ? (
        <>
          <Subscriptions />
          <Connections />
          <Apps />
          <Devices />
          <Computers />
          <Keys />
        </>
      ) : null}
      {!me.space && tab === "Usage" ? <UsageOf /> : null}
      {me.space || tab === "Preferences" ? <Preferences /> : null}
    </Page>
  );
}

function About() {
  const [about, setAbout] = useState(me.about);
  const [saved, setSaved] = useState(me.about);
  const save = () =>
    api("me", "PATCH", { about }).then(() => {
      me.about = about;
      setSaved(about);
      done("Saved");
    }, failed);
  return (
    <>
      <Section title="What the assistant should know about you">
        <Textarea
          aria-label="About you"
          rows={5}
          maxLength={10_000}
          value={about}
          placeholder="Your role, what you work on, how you like answers…"
          onChange={(event) => setAbout(event.target.value)}
        />
        {about === saved ? null : (
          <Button className="self-end" size="sm" onClick={() => void save()}>
            Save
          </Button>
        )}
      </Section>
      {me.profile ? (
        <Section title="From your company's records">
          <p className="whitespace-pre-wrap rounded-xl border bg-card p-4 text-sm">{me.profile}</p>
        </Section>
      ) : null}
      {me.space ? null : <CompanyWords />}
    </>
  );
}

function Preferences() {
  return (
    <>
      {isSimple() ? <SettingsPages /> : null}
      <List>
        {isSimple() ? null : (
          <Row>
            <span className="flex-1">Appearance, chat, shortcuts, voice</span>
            <Button size="sm" variant="outline" render={<Link to="/settings/appearance" />}>
              Open
            </Button>
          </Row>
        )}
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
          <span className="flex-1 text-muted-foreground">{me.email}</span>
          <Button size="sm" variant="outline" onClick={signOut}>
            Sign out
          </Button>
        </Row>
      </List>
      {me.space ? null : (
        <SettingsGroup>
          <SettingsScopeProvider deviceOnly search={{}} onChange={() => {}}>
            <NotificationSettings />
          </SettingsScopeProvider>
        </SettingsGroup>
      )}
    </>
  );
}

/** T3 Code's own settings, a page each. */
const SettingsPages = () => {
  const words = useMessages();
  return (
    <nav aria-label="Settings" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {settingsNavGroups(false)
        .flatMap((group) => group.paths)
        .map((to) => (
          <Button key={to} variant="outline" className="justify-start" render={<Link to={to} />}>
            <SettingsSectionIcon to={to} />
            {words(SETTINGS_NAV_LABELS[to])}
          </Button>
        ))}
    </nav>
  );
};
