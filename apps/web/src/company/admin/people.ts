import { api, type People } from "../shared/api";
import { failed, useApi } from "../shared/parts";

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
