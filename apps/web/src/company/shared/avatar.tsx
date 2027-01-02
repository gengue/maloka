import { PencilIcon, ShuffleIcon, UploadIcon, WandSparklesIcon } from "lucide-react";
import { type CSSProperties, type ReactNode, useId, useState } from "react";

import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { ANIMALS, Character, outfitFor, OUTFITS } from "./characters";
import { failed, Hint, PickFiles } from "./parts";

/** The assistant's own face, a round house. Its color is that of the theme. */
export const ASSISTANT = "assistant";
const LIGHT = "color-mix(in oklab, var(--primary) 78%, white)";
const HOUSE =
  "M50 22C56 22 60 26 63.5 32.5 68 42 74 50 81 59 88 68 85 80 75 80H68V79A18 16 0 0 0 32 79V80H25C15 80 12 68 19 59 26 50 32 42 36.5 32.5 40 26 44 22 50 22Z";

const COLORS: Record<string, number | null> = {
  coral: 30,
  amber: 72,
  lime: 128,
  mint: 165,
  sky: 232,
  iris: 285,
  rose: 352,
  slate: null,
};

/** A bot's character, as its settings keep it: face:tucan:natural:hat. */
type Face = { animal: string; color: string; outfit: string };
const AUTO = "auto";
const FIRST = "tucan";
const written = ({ animal, color, outfit }: Face) => `face:${animal}:${color}:${outfit}`;

/** What a bot has. Without one that exists, everyone sees the same for its name. */
function faceIn(icon: string | undefined, name: string): Face {
  const [, animal = "", color = "", outfit = ""] = (icon ?? "").split(":");
  if (Object.hasOwn(ANIMALS, animal)) return { animal, color, outfit };
  const all = Object.keys(ANIMALS);
  return { animal: all[numberOf(name) % all.length] ?? FIRST, color: "natural", outfit: AUTO };
}

type Described = {
  slug: string;
  title: string;
  description: string;
  settings: { icon?: string };
};

/** How a bot looks: what it wears goes with what it does, unless someone chose it. */
export function faceOf({ slug, title, description, settings: { icon } }: Described): string {
  if (icon?.startsWith("data:")) return icon;
  const face = faceIn(icon, slug);
  return written(
    face.outfit === AUTO ? { ...face, outfit: outfitFor(title || slug, description) } : face,
  );
}

const anyOf = (animals: string[]) => animals[Math.floor(Math.random() * animals.length)] ?? FIRST;

/** For a new bot: a character that none of these has, or that the fewest have. */
export function unusedFace(bots: readonly Described[]): string {
  const used = bots.map(({ slug, settings }) => faceIn(settings.icon, slug).animal);
  const all = Object.keys(ANIMALS);
  const count = (animal: string) => used.filter((one) => one === animal).length;
  const least = Math.min(...all.map(count));
  const free = all.filter((animal) => count(animal) === least);
  return written({ animal: anyOf(free), color: "natural", outfit: AUTO });
}

function numberOf(name: string): number {
  let sum = 7;
  for (const letter of name) sum = (sum * 31 + letter.charCodeAt(0)) >>> 0;
  return sum;
}

/** A hue that always goes with a name. */
export const hueOf = (name: string) => numberOf(name) % 360;

const paint = (color: string, light: number, strength: number) =>
  COLORS[color] == null
    ? `oklch(${light - 0.09} 0.02 260)`
    : `oklch(${light} ${strength} ${COLORS[color]})`;

/** Its color and the shade of it. Each animal has its own, until someone chooses another. */
const colorsOf = ({ animal, color }: Face): [body: string, deep: string] =>
  Object.hasOwn(COLORS, color)
    ? [paint(color, 0.74, 0.14), paint(color, 0.6, 0.15)]
    : [ANIMALS[animal]?.color ?? "", ANIMALS[animal]?.deep ?? ""];

/** The color that goes with a face, for what is around it. */
export const colorOf = (icon: string) =>
  icon.startsWith("data:") ? "var(--primary)" : colorsOf(faceIn(icon, ""))[0];

/** Someone's initial on a color of their own. */
export const Initial = ({ name, className }: { name: string; className?: string }) => (
  <span
    aria-hidden
    className={cn(
      "flex size-8 shrink-0 items-center justify-center rounded-full font-semibold text-[#17181c] text-xs",
      className,
    )}
    style={{ background: `oklch(0.84 0.1 ${hueOf(name)})` }}
  >
    {name.slice(0, 1).toUpperCase()}
  </span>
);

/** The face of a bot: one of our characters, or a picture. */
export function Avatar({
  icon,
  name,
  className,
  busy = false,
  waits = false,
  bare = false,
}: {
  icon?: string | undefined;
  /** Decides the face if there is none. */
  name: string;
  className?: string;
  /** It works. */
  busy?: boolean;
  /** It needs an answer. */
  waits?: boolean;
  /** Without what it wears, where that is too small to see. */
  bare?: boolean;
}) {
  const box = cn("size-8 shrink-0", className);
  if (icon?.startsWith("data:")) {
    return <img src={icon} alt="" className={cn(box, "rounded-[28%] object-cover")} />;
  }
  if (icon === ASSISTANT) return <House className={cn(box, busy && "busy")} />;
  const face = faceIn(icon, name);
  const animal = ANIMALS[face.animal];
  const [body, deep] = colorsOf(face);
  const outfit = face.outfit === AUTO ? outfitFor(name) : face.outfit;
  const style: CSSProperties & Record<"--body" | "--deep", string> = {
    "--body": body,
    "--deep": deep,
  };
  return (
    <svg
      aria-hidden
      viewBox="0 0 100 100"
      data-face={`${face.animal} ${outfit}`}
      className={cn(box, "company-face", busy && "busy")}
      style={style}
    >
      {animal ? <Character animal={animal} outfit={bare ? "none" : outfit} waits={waits} /> : null}
    </svg>
  );
}

function House({ className }: { className: string }) {
  const id = useId();
  return (
    <svg aria-hidden viewBox="4 4 92 92" className={cn("company-face theme", className)}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="100" gradientUnits="userSpaceOnUse">
          <stop offset="0.2" stopColor={LIGHT} />
          <stop offset="1" stopColor="var(--primary)" />
        </linearGradient>
      </defs>
      <path
        d={HOUSE}
        fill={`url(#${id})`}
        stroke={`url(#${id})`}
        strokeWidth="12"
        strokeLinejoin="round"
      />
      <g className="eyes">
        {[40, 60].map((x) => (
          <path key={x} d={`M${x - 6} 56Q${x} 46 ${x + 6} 56`} />
        ))}
      </g>
    </svg>
  );
}

/** Chooses a character, what it wears and its color, or a picture. */
export function PickAvatar({
  icon,
  slug,
  name,
  about,
  onChange,
  children,
}: {
  icon?: string | undefined;
  /** Decides the face if there is none. */
  slug: string;
  name: string;
  /** What it does, which decides what it wears until someone chooses. */
  about: string;
  onChange: (icon: string) => void;
  /** What is beside it. */
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const face = faceIn(icon, slug);
  const fitting = outfitFor(name, about);
  const worn = (one: Face) => written(one.outfit === AUTO ? { ...one, outfit: fitting } : one);
  const chosen = !icon?.startsWith("data:");
  const option = (change: Partial<Face>, label: string, content?: ReactNode) => {
    const value = { ...face, ...change };
    return (
      <Hint key={label} text={label}>
        <button
          type="button"
          aria-label={label}
          aria-pressed={chosen && written(value) === written(face)}
          className="flex cursor-pointer items-center justify-center rounded-lg p-1 hover:bg-accent aria-pressed:bg-accent aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-foreground/30"
          onClick={() => onChange(written(value))}
        >
          {content ?? <Avatar icon={worn(value)} name="" className="size-10" />}
        </button>
      </Hint>
    );
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-end gap-3">
        <ChangeLook label="Change look" open={open} onClick={() => setOpen(!open)}>
          <Avatar icon={chosen ? worn(face) : icon} name="" className="size-14" />
        </ChangeLook>
        {children}
      </div>
      {open ? (
        <div className="flex flex-col gap-3">
          <div className="flex gap-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                const others = Object.keys(ANIMALS).filter((animal) => animal !== face.animal);
                onChange(written({ ...face, animal: anyOf(others) }));
              }}
            >
              <ShuffleIcon /> Surprise me
            </Button>
            <PickFiles
              label={
                <>
                  <UploadIcon /> Image
                </>
              }
              accept="image/*"
              onPick={([file]) => file && void small(file).then(onChange, failed)}
            />
          </div>
          <div role="group" aria-label="Character" className="grid grid-cols-7 gap-1">
            {Object.entries(ANIMALS).map(([animal, one]) =>
              option(
                { animal },
                one.name,
                <Avatar
                  icon={written({ ...face, animal, outfit: "none" })}
                  name=""
                  className="size-10"
                />,
              ),
            )}
          </div>
          <div role="group" aria-label="Wears" className="grid grid-cols-7 gap-1 border-t pt-3">
            {option(
              { outfit: AUTO },
              `Automatic, by what it does: ${(OUTFITS[fitting]?.name ?? "Nothing").toLowerCase()}`,
              <WandSparklesIcon className="size-5 text-muted-foreground" />,
            )}
            {option({ outfit: "none" }, "Nothing")}
            {Object.entries(OUTFITS).map(([outfit, one]) =>
              option({ outfit }, `${one.name}: ${one.job.toLowerCase()}`),
            )}
          </div>
          <div role="group" aria-label="Color" className="flex flex-wrap gap-1 border-t pt-3">
            {["natural", ...Object.keys(COLORS)].map((color) =>
              option(
                { color },
                color === "natural" ? "Its own color" : color,
                <span
                  className="size-5 rounded-full"
                  style={{ background: colorsOf({ ...face, color })[0] }}
                />,
              ),
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** What something looks like, as the button that changes it. */
export const ChangeLook = ({
  label,
  open,
  onClick,
  children,
}: {
  label: string;
  open: boolean;
  onClick: () => void;
  children: ReactNode;
}) => (
  <button
    type="button"
    aria-label={label}
    aria-expanded={open}
    className="relative shrink-0 cursor-pointer rounded-2xl"
    onClick={onClick}
  >
    {children}
    <span className="absolute -right-1 -bottom-1 flex size-5 items-center justify-center rounded-full border bg-background text-muted-foreground">
      <PencilIcon className="size-3" />
    </span>
  </button>
);

function blank(width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const pen = canvas.getContext("2d");
  if (!pen) throw new Error("This browser cannot change images.");
  return { canvas, pen };
}

/** A picture in another size. */
export function scaled(picture: HTMLImageElement, scale: number, ground = "transparent") {
  const { canvas, pen } = blank(
    Math.max(1, Math.round(picture.width * scale)),
    Math.max(1, Math.round(picture.height * scale)),
  );
  pen.fillStyle = ground;
  pen.fillRect(0, 0, canvas.width, canvas.height);
  pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return canvas;
}

/** A picture cut to a square and made small, because everyone's list carries it. */
export async function small(file: File): Promise<string> {
  const picture = await opened(file);
  const side = Math.min(picture.width, picture.height);
  const { canvas, pen } = blank(192, 192);
  const [left, top] = [(picture.width - side) / 2, (picture.height - side) / 2];
  pen.drawImage(picture, left, top, side, side, 0, 0, 192, 192);
  return asText(canvas);
}

/** A logo made small, with its own proportions. */
export async function smallLogo(file: File): Promise<string> {
  const picture = await opened(file);
  return asText(scaled(picture, Math.min(384 / picture.width, 96 / picture.height)));
}

const SCREEN = 2560;

/** Large enough for a whole screen. As JPEG, because not every browser writes WebP. Drawn again, it loses where and when it was taken. */
export async function smallPhoto(file: File): Promise<Blob> {
  const picture = await opened(file);
  const scale = Math.min(1, SCREEN / Math.max(picture.width, picture.height));
  const canvas = scaled(picture, scale, "white");
  const photo = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.8));
  if (!photo) throw new Error("This browser could not make the picture smaller.");
  return photo;
}

/** Through an element, because it also opens SVG. */
export async function opened(file: File): Promise<HTMLImageElement> {
  const picture = new Image();
  picture.src = URL.createObjectURL(file);
  try {
    await picture.decode();
  } catch {
    throw new Error("That file is not an image this browser can open.");
  } finally {
    URL.revokeObjectURL(picture.src);
  }
  return picture;
}

function asText(canvas: HTMLCanvasElement): string {
  for (const quality of [0.85, 0.6, 0.3]) {
    const data = canvas.toDataURL("image/webp", quality);
    if (data.length < 45_000) return data;
  }
  throw new Error("That image does not get small enough. Try another.");
}
