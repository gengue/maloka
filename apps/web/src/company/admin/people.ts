import { api, type People } from "../shared/api";
import { failed, useApi } from "../shared/parts";

export type Act = (path: string, method: string, body?: unknown) => Promise<void>;

export function usePeople(): [People | undefined, Act] {
  const [data, reload] = useApi<People>("admin/people");
  return [
    data,
    (path, method, body) => api(`admin/${path}`, method, body).catch(failed).then(reload),
  ];
}
