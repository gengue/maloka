import { useAtomValue } from "@effect/atom-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRightIcon, PlusIcon } from "lucide-react";
import { getProviderSummary } from "@t3tools/client-runtime/provider-status";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useMessages } from "gt-react";
import { lazy, Suspense, useRef, useState } from "react";

import { ProviderInstanceIcon } from "../../components/chat/ProviderInstanceIcon";
import { SettingsGroup } from "../../components/settings/SettingsGroup";
import { Button } from "../../components/ui/button";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { primaryServerProvidersAtom } from "../../state/server";
import { ofCompany } from "../chat/plain";
import { List, Row, Section } from "../shared/parts";

// They show LastPage, which is below.
const ProviderAccount = lazy(async () => {
  const { ProviderAuthenticationSection } =
    await import("../../components/settings/ProviderAuthenticationSection");
  return { default: ProviderAuthenticationSection };
});
const ChatGptAccount = lazy(async () => {
  const { CodexSetupSection } = await import("../../components/settings/CodexSetupSection");
  return { default: CodexSetupSection };
});

const AddAccount = lazy(async () => {
  const { AddProviderInstanceDialog } =
    await import("../../components/settings/AddProviderInstanceDialog");
  return { default: AddProviderInstanceDialog };
});

const OWN = { claudeAgent: "Claude", codex: "ChatGPT" } as const;

/** One's own Claude and ChatGPT, for whoever pays for them already, and any other assistant T3 Code can run. */
export function Subscriptions() {
  const environmentId = usePrimaryEnvironmentId();
  const providers = useAtomValue(primaryServerProvidersAtom);
  const [adding, setAdding] = useState(false);
  const added = useRef<ProviderInstanceId>(null);
  const navigate = useNavigate();
  const m = useMessages();
  if (environmentId === null) return null;
  const own = (Object.keys(OWN) as (keyof typeof OWN)[]).flatMap((driver) => {
    const provider = providers.find((one) => one.driver === driver && one.enabled);
    return provider ? [{ driver, provider }] : [];
  });
  const others = providers.filter(
    (one) =>
      one.enabled &&
      !ofCompany(one.instanceId) &&
      !own.some(({ provider }) => provider.instanceId === one.instanceId),
  );
  return (
    <Suspense>
      <Section title="AI accounts">
        {own.map(({ driver, provider }) => {
          const props = {
            environmentId,
            instanceId: provider.instanceId,
            provider,
            readOnly: false,
          };
          return (
            <SettingsGroup key={driver}>
              {driver === "codex" ? (
                <ChatGptAccount {...props} mode="managed" enabled onModeChange={() => {}} />
              ) : (
                <ProviderAccount {...props} environmentLabel="your assistant" />
              )}
            </SettingsGroup>
          );
        })}
        {others.length > 0 ? (
          <List>
            {others.map((one) => (
              <Row key={one.instanceId}>
                <ProviderInstanceIcon
                  driverKind={one.driver}
                  displayName={one.displayName ?? one.driver}
                  iconClassName="size-4"
                />
                <Link
                  to="/settings/providers"
                  search={{ instanceId: one.instanceId }}
                  className="flex flex-1 items-center justify-between"
                >
                  {one.displayName ?? one.driver}
                  <span className="flex items-center gap-2 text-sm text-muted-foreground">
                    {getProviderSummary(one, m).headline}
                    <ChevronRightIcon className="size-4" />
                  </span>
                </Link>
              </Row>
            ))}
          </List>
        ) : null}
        <Button size="sm" variant="outline" className="self-start" onClick={() => setAdding(true)}>
          <PlusIcon />
          Add account
        </Button>
        {adding ? (
          <AddAccount
            open
            environmentId={environmentId}
            environmentLabel="your assistant"
            signInAfterAdding={false}
            onCreated={(instanceId) => {
              added.current = instanceId;
            }}
            // Its page has what is left: to install it and to sign in.
            onOpenChange={(open) => {
              setAdding(open);
              if (!open && added.current)
                void navigate({
                  to: "/settings/providers",
                  search: { instanceId: added.current },
                });
            }}
          />
        ) : null}
      </Section>
    </Suspense>
  );
}

/** The sign-in ends on an address of the assistant's computer, which this browser cannot reach. */
export const LastPage = () => (
  <span>
    Sign in on the page that opens. It ends on a page that does not load, which is expected. Copy
    that page’s address and paste it here.
  </span>
);
