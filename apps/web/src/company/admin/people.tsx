import { api, type People } from "../shared/api";
import { failed, Question, useApi } from "../shared/parts";

/** Changes something, and says whether that worked. */
export type Act = (path: string, method: string, body?: unknown) => Promise<boolean>;

export function usePeople(): [People | undefined, Act, reload: () => Promise<void>] {
  const [data, reload] = useApi<People>("admin/people");
  return [
    data,
    async (path, method, body) => {
      const worked = await api(`admin/${path}`, method, body).then(
        () => true,
        (error) => {
          failed(error);
          return false;
        },
      );
      await reload();
      return worked;
    },
    reload,
  ];
}

/** Which team, or none of them. */
export const TeamQuestion = ({
  label,
  none = "Everyone",
  teams,
  value,
  disabled = false,
  onChange,
}: {
  label: string;
  none?: string;
  disabled?: boolean;
  teams: { id: number; name: string }[];
  value: number | null;
  onChange: (team: number | null) => void;
}) => (
  <Question
    label={label}
    value={String(value ?? "")}
    disabled={disabled}
    options={[["", none], ...teams.map((team) => [String(team.id), team.name] as const)]}
    onChange={(id) => onChange(id === "" ? null : Number(id))}
  />
);
