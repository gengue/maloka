import { useLocation, useParams } from "@tanstack/react-router";
import { ChevronRightIcon, ImagePlusIcon, XIcon } from "lucide-react";
import { useState } from "react";

import { APP_VERSION } from "../../branding";
import { Button } from "../../components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../../components/ui/collapsible";
import { Textarea } from "../../components/ui/textarea";
import { clientPresentationMetadata } from "../../connection/clientMetadata";
import { useThreadShell } from "../../state/entities";
import { resolveThreadRouteRef } from "../../threadRoutes";
import { isInProgram } from "../chat/computer";
import { api, type FeedbackContext, type Me } from "../shared/api";
import { opened, scaled } from "../shared/avatar";
import { shortModel } from "../shared/format";
import { me } from "../shared/me";
import { PAGES } from "../shared/pages";
import { done, failed, FormDialog, PickFiles, useApi } from "../shared/parts";

const MOST = 4;

/** The server adds the space itself. */
type Context = Omit<FeedbackContext, "space">;

export function SendFeedback({ onClose }: { onClose: () => void }) {
  const context = useContext();
  const [text, setText] = useState("");
  const [images, setImages] = useState<string[]>([]);
  // How much is still going on: pictures can be added while others are made small.
  const [adding, setAdding] = useState(0);
  const add = (files: Iterable<File>) => {
    const pictures = [...files].filter((file) => file.type.startsWith("image/"));
    if (pictures.length === 0) return false;
    setAdding((n) => n + 1);
    void Promise.all(pictures.slice(0, MOST - images.length).map(smallScreenshot))
      .then(
        (more) => setImages((before) => [...new Set([...before, ...more])].slice(0, MOST)),
        failed,
      )
      .finally(() => setAdding((n) => n - 1));
    return true;
  };
  return (
    // What is dropped or pasted anywhere in the window gets here.
    <div
      className="contents"
      onPaste={(event) => add(event.clipboardData.files) && event.preventDefault()}
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        add(event.dataTransfer.files);
      }}
    >
      <FormDialog
        title="Send feedback"
        submit="Send"
        disabled={adding > 0}
        onClose={onClose}
        onSubmit={async () => {
          await api("feedback", "POST", {
            text,
            context,
            images: images.map((image) => image.slice(image.indexOf(",") + 1)),
          });
          onClose();
          done("Sent. Thank you!");
        }}
      >
        <div className="flex flex-col gap-3">
          <Textarea
            autoFocus
            required
            rows={5}
            maxLength={5000}
            aria-label="Feedback"
            placeholder="What works well, or what doesn't?"
            value={text}
            onChange={(event) => setText(event.target.value)}
          />
          <div className="flex flex-wrap items-center gap-3">
            {images.map((image, n) => (
              <span key={image} className="relative">
                <img
                  src={image}
                  alt={`Screenshot ${n + 1}`}
                  className="h-16 w-24 rounded-lg border object-cover object-top"
                />
                <Button
                  type="button"
                  size="icon-xs"
                  variant="secondary"
                  aria-label={`Remove screenshot ${n + 1}`}
                  className="-top-2 -right-2 absolute rounded-full"
                  onClick={() => setImages(images.filter((other) => other !== image))}
                >
                  <XIcon />
                </Button>
              </span>
            ))}
            {images.length < MOST ? (
              <PickFiles
                accept="image/*"
                multiple
                disabled={adding > 0}
                label={
                  <>
                    <ImagePlusIcon /> Screenshot
                  </>
                }
                onPick={add}
              />
            ) : null}
          </div>
          <Details context={context} />
        </div>
      </FormDialog>
    </div>
  );
}

/** All that goes with the message, in sight before it is sent. */
function Details({ context }: { context: Context }) {
  // Asked again, because an administrator can have chosen another since this page was opened.
  const [now = me] = useApi<Me>("me");
  const rows = [
    ["To", ["Administrators", now.feedbackTo]],
    ["From", [me.name || me.email]],
    ["Page", [context.page, me.space?.name ?? "Personal"]],
    ["Model", [context.model]],
    ["Device", [context.device]],
    ["Version", [context.version]],
  ] as const;
  return (
    <Collapsible className="text-sm">
      <CollapsibleTrigger className="group flex items-center gap-1.5 text-muted-foreground">
        <ChevronRightIcon className="size-4 transition-transform group-data-panel-open:rotate-90" />
        With your name, page and device
      </CollapsibleTrigger>
      <CollapsiblePanel>
        <dl className="grid grid-cols-[auto_1fr] gap-x-6 gap-y-1.5 pt-2 pl-5.5">
          {rows.map(([name, values]) => {
            const value = values.filter(Boolean).join(", ");
            return value ? (
              <div key={name} className="contents">
                <dt className="text-muted-foreground">{name}</dt>
                <dd className="min-w-0 break-words">{value}</dd>
              </div>
            ) : null;
          })}
        </dl>
      </CollapsiblePanel>
    </Collapsible>
  );
}

/** Where the person is and with what. Nothing of the chat itself, not even its title. */
function useContext(): Context {
  const { pathname } = useLocation();
  const chat = resolveThreadRouteRef(useParams({ strict: false }));
  const model = useThreadShell(chat)?.modelSelection;
  const { os, browser } = clientPresentationMetadata({
    appVersion: APP_VERSION,
    hosted: false,
    identity: navigator,
    desktopBridge: undefined,
  });
  const page = PAGES.find(({ to }) => pathname.startsWith(to))?.name;
  return {
    page: page ?? (chat ? "Chat" : "New chat"),
    model: model ? `${shortModel(model.model)}, ${model.instanceId}`.slice(0, 200) : "",
    device: `${isInProgram ? "Desktop app" : `${browser} ${majorVersion()}`.trim()}, ${os}, ${innerWidth} × ${innerHeight}`,
    version: `T3 Code ${APP_VERSION}`,
  };
}

/** The browser's version. Most say that they are others too, so the order matters. */
const majorVersion = () =>
  [/Edg\w*\/(\d+)/, /OPR\/(\d+)/, /(?:Firefox|FxiOS|CriOS|Chrome)\/(\d+)/, /Version\/(\d+)/]
    .map((name) => name.exec(navigator.userAgent)?.[1])
    .find(Boolean) ?? "";

const LARGEST = 190_000; // some issue trackers take no more than 200 KB

// Large and rough is easier to read than small and fine. Safari cannot write WebP, and writes a PNG instead.
const WAYS = ["image/webp", "image/jpeg"].flatMap((type) =>
  [0.85, 0.5, 0.25].map((quality) => [type, quality] as const),
);

/** A picture made small with its text still readable, as an address. Drawn again, it loses where and when it was taken. */
async function smallScreenshot(file: File): Promise<string> {
  const picture = await opened(file);
  for (const edge of [2000, 1600, 1200, 800]) {
    const scale = Math.min(1, edge / Math.max(picture.width, picture.height));
    const canvas = scaled(picture, scale, "white"); // what is transparent would be black in a JPEG
    for (const [type, quality] of WAYS) {
      const data = canvas.toDataURL(type, quality);
      if (data.startsWith(`data:${type}`) && data.length * 0.75 <= LARGEST) return data;
    }
  }
  throw new Error("That image does not get small enough. Try another.");
}
