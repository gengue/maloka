import { hostPreviewMimeTypeFromExtension } from "@t3tools/shared/filePreview";
import type { AssetResource } from "@t3tools/contracts/assets";

import { WORK_FOLDER } from "../shared/me";

export const projectFileResource = (
  path: string,
): Extract<AssetResource, { _tag: "draft-workspace-file" }> => ({
  _tag: "draft-workspace-file",
  cwd: WORK_FOLDER,
  path: `${WORK_FOLDER}/${path}`,
  disposition: "attachment",
});

/** Shown as what its name says it is: the environment calls every file a download. */
export const typed = (name: string, file: Blob): Blob =>
  new Blob([file], {
    type:
      hostPreviewMimeTypeFromExtension(/\.[^.]+$/.exec(name)?.[0] ?? "") ??
      (file.type || "application/octet-stream"),
  });

/** What is in a file, from an address that gives it. */
export async function contentOf(path: string, address: string): Promise<Blob> {
  const answer = await fetch(address);
  if (!answer.ok) throw new Error("This file no longer exists.");
  return typed(path, await answer.blob());
}
