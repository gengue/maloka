import {
  DEFAULT_SNOOZE_PRESETS,
  MAX_SNOOZE_PRESETS,
  type SnoozePresetSetting,
} from "@t3tools/contracts/settings";
import { managedRuntimeModeDenial } from "@t3tools/client-runtime/contract-labels";
import { useMessages } from "gt-react";
import { PlusIcon, XIcon } from "lucide-react";

import {
  resolveRuntimeModeOption,
  runtimeModeOptions,
} from "../../components/chat/runtimeModeConfig";
import { useSettingsScope } from "../../components/settings/SettingsScopeContext";
import {
  useScopedSettings,
  useUpdateScopedSettings,
} from "../../components/settings/useScopedSettings";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../../components/ui/menu";
import { firstManagedDenial } from "../../state/managedPolicy";
import { Section } from "../shared/parts";

/** How much the assistant does by itself in a new chat. */
export function MayDo() {
  const m = useMessages();
  const { connectedEnvironments } = useSettingsScope();
  const { defaultRuntimeMode } = useScopedSettings();
  const update = useUpdateScopedSettings();
  return (
    <Section title="What it may do">
      <div role="group" aria-label="What it may do" className="grid gap-3 sm:grid-cols-2">
        {runtimeModeOptions.map((mode) => {
          const { label, description, icon: Icon } = resolveRuntimeModeOption(mode, m);
          const denied = firstManagedDenial(
            connectedEnvironments.map((one) => one.serverConfig?.managedPolicy),
            (policy) => managedRuntimeModeDenial(policy, mode, m),
          );
          return (
            <button
              key={mode}
              type="button"
              aria-pressed={mode === defaultRuntimeMode}
              disabled={denied !== undefined}
              className="company-choice"
              onClick={() => update({ defaultRuntimeMode: mode })}
            >
              <Icon className="size-4.5 shrink-0" />
              <span>
                <span className="block font-medium">{label}</span>
                <span className="block text-muted-foreground text-xs">{denied ?? description}</span>
              </span>
            </button>
          );
        })}
      </div>
    </Section>
  );
}

const MOMENTS: readonly SnoozePresetSetting[] = [
  { kind: "after", minutes: 30 },
  ...DEFAULT_SNOOZE_PRESETS,
  { kind: "at", day: "saturday", time: "09:00" },
  { kind: "after", minutes: 7 * 24 * 60 },
];

const UNITS = [
  [24 * 60, "day"],
  [60, "hour"],
  [1, "minute"],
] as const;

function nameOf(moment: SnoozePresetSetting): string {
  if (moment.kind === "at")
    return `${moment.day.slice(0, 1).toUpperCase()}${moment.day.slice(1)} ${moment.time}`;
  const [size, unit] = UNITS.find(([one]) => moment.minutes % one === 0) ?? UNITS[2];
  const many = moment.minutes / size;
  return `${many} ${unit}${many === 1 ? "" : "s"}`;
}

/** The moments that a chat's "Remind me later" offers. Other ones are written under More. */
export function RemindLater() {
  const { snoozePresets } = useScopedSettings();
  const update = useUpdateScopedSettings();
  const names = new Set(snoozePresets.map(nameOf));
  const others = MOMENTS.filter((moment) => !names.has(nameOf(moment)));
  return (
    <Section title="Remind me later">
      <ul className="flex flex-wrap gap-2">
        {snoozePresets.map((moment) => (
          <li key={nameOf(moment)} className="company-chip">
            {nameOf(moment)}
            <button
              type="button"
              aria-label={`Remove: ${nameOf(moment)}`}
              onClick={() =>
                update({ snoozePresets: snoozePresets.filter((one) => one !== moment) })
              }
            >
              <XIcon className="size-3.5" />
            </button>
          </li>
        ))}
        {others.length > 0 && snoozePresets.length < MAX_SNOOZE_PRESETS ? (
          <li>
            <Menu>
              <MenuTrigger render={<button type="button" className="company-chip" />}>
                <PlusIcon className="size-3.5" />
                Add
              </MenuTrigger>
              <MenuPopup align="start">
                {others.map((moment) => (
                  <MenuItem
                    key={nameOf(moment)}
                    onClick={() => update({ snoozePresets: [...snoozePresets, moment] })}
                  >
                    {nameOf(moment)}
                  </MenuItem>
                ))}
              </MenuPopup>
            </Menu>
          </li>
        ) : null}
      </ul>
    </Section>
  );
}
