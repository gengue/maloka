import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useAtomValue } from "@effect/atom-react";
import { useMemo } from "react";

import { ProviderModelPicker } from "../../components/chat/ProviderModelPicker";
import { SETTINGS_PICKER_TRIGGER_CLASSNAME } from "../../components/settings/settingsLayout";
import { deriveProviderInstanceEntries } from "../../providerInstances";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { primaryServerProvidersAtom } from "../../state/server";
import { List, Row, Section } from "../shared/parts";

const COMPANY = ProviderInstanceId.make("opencode");
const PREFIX = "openrouter/";

export type Start = { harness: string; model: string };

/** What new chats begin with: first the harness and then its model, with T3 Code's own picker. */
export function StartWith({
  start,
  models,
  onChange,
}: {
  start: Start;
  /** The company's, the first one first. */
  models: { id: string; name: string }[];
  onChange: (start: Start) => void;
}) {
  const environmentId = usePrimaryEnvironmentId();
  const providers = useAtomValue(primaryServerProvidersAtom);
  // Whoever chooses does not need an account in each harness, so here all of them are ready.
  const entries = useMemo(
    () =>
      deriveProviderInstanceEntries(
        providers
          .filter((one) => one.enabled && one.models.length > 0)
          .map((one) => ({
            ...one,
            installed: true,
            status: "ready" as const,
            auth: { ...one.auth, status: "authenticated" as const },
          })),
      ).filter((one) => one.isDefault),
    [providers],
  );
  const options = useMemo(
    () =>
      new Map(
        entries.map((one) => [
          one.instanceId,
          one.instanceId === COMPANY
            ? models.map(({ id, name }) => ({ slug: PREFIX + id, name }))
            : one.models,
        ]),
      ),
    [entries, models],
  );
  const own = start.harness !== "";
  if (entries.length === 0) return null;
  return (
    <Section title="New chats start with">
      <List>
        <Row>
          <span className="min-w-0 flex-1 text-muted-foreground">
            {own ? "Each person signs in with their own account" : "Paid by the company"}
          </span>
          <ProviderModelPicker
            environmentId={environmentId}
            activeInstanceId={own ? ProviderInstanceId.make(start.harness) : COMPANY}
            model={own ? start.model : PREFIX + (models[0]?.id ?? "")}
            lockedProvider={null}
            instanceEntries={entries}
            modelOptionsByInstance={options}
            popupAlign="end"
            triggerClassName={SETTINGS_PICKER_TRIGGER_CLASSNAME}
            onInstanceModelChange={(harness, model) =>
              onChange({
                harness,
                model: harness === COMPANY ? model.slice(PREFIX.length) : model,
              })
            }
          />
        </Row>
      </List>
    </Section>
  );
}
