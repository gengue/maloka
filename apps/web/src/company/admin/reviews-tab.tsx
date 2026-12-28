import { FeedbackList } from "../account/feedback";
import type { Catalog } from "../shared/api";
import { me } from "../shared/me";
import { Note, useApi } from "../shared/parts";
import { Reviews } from "./reviews";

export function ReviewsTab() {
  const [catalog, reload] = useApi<Catalog>("catalog");
  const waiting = catalog?.proposals.filter((one) => one.canPublish && one.state === "proposed");
  if (!waiting) return null;
  return (
    <>
      {waiting.length === 0 ? (
        <Note>Nothing to review. What people want to share with the company appears here.</Note>
      ) : (
        <Reviews proposals={waiting} onChanged={() => void reload()} />
      )}
      {me.admin ? <FeedbackList /> : null}
    </>
  );
}
