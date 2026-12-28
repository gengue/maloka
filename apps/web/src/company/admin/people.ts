import { api, type People, type Person } from "../shared/api";
import { failed, useApi } from "../shared/parts";

export type Act = (path: string, method: string, body?: unknown) => Promise<void>;

export function usePeople(): [People | undefined, Act] {
  const [data, reload] = useApi<People>("admin/people");
  return [
    data,
    (path, method, body) => api(`admin/${path}`, method, body).catch(failed).then(reload),
  ];
}

/** A person's teams, with one changed. */
export const teamsWith = (person: Person, id: number, member: boolean, editor: boolean) => [
  ...person.groups
    .filter((one) => one !== id)
    .map((one) => ({ id: one, editor: person.editorOf.includes(one) })),
  ...(member ? [{ id, editor }] : []),
];
