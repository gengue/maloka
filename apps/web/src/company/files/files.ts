import { hostPreviewMimeTypeFromExtension } from "@t3tools/shared/filePreview";
import type { AssetResource } from "@t3tools/contracts/assets";

/** The same in every environment. */
export const WORK_FOLDER = "/home/node/work";

export const projectFileResource = (
  path: string,
): Extract<AssetResource, { _tag: "draft-workspace-file" }> =>
  ({
    _tag: "draft-workspace-file",
    cwd: WORK_FOLDER,
    path: `${WORK_FOLDER}/${path}`,
    disposition: "attachment",
  }) as Extract<AssetResource, { _tag: "draft-workspace-file" }>;

/** Shown as what its name says it is: the environment calls every file a download. */
export const typed = (name: string, file: Blob): Blob =>
  new Blob([file], {
    type:
      hostPreviewMimeTypeFromExtension(/\.[^.]+$/.exec(name)?.[0] ?? "") ??
      (file.type || "application/octet-stream"),
  });
