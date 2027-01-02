import { BadgeCheckIcon, SparklesIcon, UploadIcon, type LucideIcon } from "lucide-react";
import { type ReactNode, useDeferredValue, useState } from "react";

import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import type { Content } from "./api";
import { Avatar, ChangeLook, faceOf, hueOf, small } from "./avatar";
import { GLYPHS } from "./glyphs";
import { failed, Hint, PickFiles, Search, Tile } from "./parts";

/** What stands for something: the logo of a service, one of our drawings on a color of its own, or a picture. */
export function Look({
  icon = "",
  name,
  fallback = SparklesIcon,
  className,
}: {
  icon?: string | undefined;
  /** Decides the color. */
  name: string;
  /** Where nothing is known. */
  fallback?: LucideIcon;
  className?: string;
}) {
  const [missing, setMissing] = useState("");
  const box = cn("size-9 shrink-0 rounded-xl", className);
  if (icon.startsWith("data:"))
    return <img src={icon} alt="" className={cn(box, "object-cover")} />;
  if (icon.startsWith("logo:") && missing !== icon) {
    // White also in the dark: that is what logos are made for.
    return (
      <span
        aria-hidden
        className={cn(
          box,
          "flex items-center justify-center bg-white ring-1 ring-black/10 ring-inset",
        )}
      >
        <img
          src={`/assets/logos/${icon.slice(5)}.svg`}
          alt=""
          className="size-3/5 object-contain"
          onError={() => setMissing(icon)}
        />
      </span>
    );
  }
  return (
    <Tile
      icon={GLYPHS[icon.slice(6)] ?? fallback}
      hue={hueOf(name)}
      {...(className ? { className } : {})}
    />
  );
}

/** What stands for something of the catalog, in a list. */
export const ItemLook = ({
  item,
}: {
  item: Pick<Content, "kind" | "slug" | "title" | "description" | "settings"> & { icon: string };
}) =>
  item.kind === "bot" ? (
    <Avatar icon={faceOf(item)} name={item.slug} className="size-9" />
  ) : item.kind === "context" ? null : (
    <Look icon={item.icon} name={item.slug} />
  );

/** Someone who looks after what the company shares has seen it. */
export const Verified = ({ className }: { className?: string }) => (
  <Hint text="Verified by your company">
    <BadgeCheckIcon
      role="img"
      aria-label="Verified"
      className={cn("size-4.5 shrink-0 fill-info text-background", className)}
    />
  </Hint>
);

/** Chooses a drawing, a logo or a picture. Without one, it is chosen for them. */
export function PickLook({
  icon,
  automatic,
  name,
  onChange,
  children,
}: {
  icon: string | undefined;
  /** What it has if nobody chooses. */
  automatic: string | undefined;
  name: string;
  onChange: (icon: string | undefined) => void;
  /** What is beside it. */
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const words = useDeferredValue(text.toLowerCase().replace(/[^a-z0-9]/g, ""));
  // The names of all the logos, once someone looks for one.
  const [logos, setLogos] = useState<string[]>([]);
  const found = [
    ...(words.length > 1 ? logos : COMMON)
      .filter((one) => one.includes(words))
      .toSorted((a, b) => Number(b.startsWith(words)) - Number(a.startsWith(words)))
      .slice(0, 27)
      .map((one) => `logo:${one}`),
    ...Object.keys(GLYPHS)
      .filter((one) => one.replaceAll("-", "").includes(words))
      .map((one) => `glyph:${one}`),
  ];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-end gap-3">
        <ChangeLook
          label="Change icon"
          open={open}
          onClick={() => {
            setOpen(!open);
            if (logos.length === 0)
              void fetch("/assets/logos/names.json")
                .then((response): Promise<string[]> => response.json())
                .then(setLogos, failed);
          }}
        >
          <Look icon={icon || automatic} name={name} className="size-14" />
        </ChangeLook>
        {children}
      </div>
      {open ? (
        <>
          <div className="flex gap-2">
            <Search label="Search icons and logos" value={text} onChange={setText} />
            <PickFiles
              label={
                <>
                  <UploadIcon /> Image
                </>
              }
              accept="image/*"
              onPick={([file]) => file && void small(file).then(onChange, failed)}
            />
            {icon ? (
              <Button type="button" size="sm" variant="ghost" onClick={() => onChange(undefined)}>
                Automatic
              </Button>
            ) : null}
          </div>
          <div className="grid max-h-56 grid-cols-[repeat(auto-fill,minmax(2.75rem,1fr))] gap-1 overflow-y-auto p-0.5">
            {found.map((one) => (
              <button
                key={one}
                type="button"
                aria-label={one.slice(one.indexOf(":") + 1)}
                aria-pressed={one === icon}
                className="flex cursor-pointer items-center justify-center rounded-lg p-1 hover:bg-accent aria-pressed:bg-accent aria-pressed:ring-1 aria-pressed:ring-foreground/30 aria-pressed:ring-inset"
                onClick={() => onChange(one)}
              >
                <Look icon={one} name={name} />
              </button>
            ))}
          </div>
        </>
      ) : null}
    </div>
  );
}

/** Those to start from, before anyone searches. */
const COMMON = [
  "github",
  "gitlab",
  "slack",
  "gmail",
  "googledrive",
  "googlesheets",
  "googlecalendar",
  "notion",
  "jira",
];
