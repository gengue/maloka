import { lazy, Suspense } from "react";

import { Dialog, DialogPopup, DialogTitle } from "../../components/ui/dialog";

const Preview = lazy(async () => {
  const { AttachmentFilePreview } = await import("../../components/files/AttachmentFilePreview");
  return { default: AttachmentFilePreview };
});

/** What is in a file, over the page. */
export const FilePreview = ({
  name,
  file,
  onClose,
}: {
  name: string;
  file: Blob;
  onClose: () => void;
}) => (
  <Dialog open onOpenChange={(open) => open || onClose()}>
    <DialogPopup className="h-[min(85dvh,52rem)] max-w-4xl overflow-hidden" showCloseButton={false}>
      <DialogTitle className="sr-only">{name}</DialogTitle>
      <Suspense>
        <Preview
          name={name}
          mimeType={file.type}
          sizeBytes={file.size}
          file={file}
          origin="File"
          onClose={onClose}
        />
      </Suspense>
    </DialogPopup>
  </Dialog>
);
