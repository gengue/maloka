import { useAtomValue } from "@effect/atom-react";
import { lazy, Suspense } from "react";

import { SettingsGroup } from "../../components/settings/SettingsGroup";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { primaryServerProvidersAtom } from "../../state/server";
import { Section } from "../shared/parts";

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

const OWN = { claudeAgent: "Claude", codex: "ChatGPT" } as const;

/** One's own Claude and ChatGPT, for whoever pays for them already. */
export function Subscriptions() {
  const environmentId = usePrimaryEnvironmentId();
  const providers = useAtomValue(primaryServerProvidersAtom);
  if (environmentId === null) return null;
  const own = (Object.keys(OWN) as (keyof typeof OWN)[]).flatMap((driver) => {
    const provider = providers.find((one) => one.driver === driver && one.enabled);
    return provider ? [{ driver, provider }] : [];
  });
  if (own.length === 0) return null;
  return (
    <Suspense>
      <Section title="Your own subscriptions">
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
