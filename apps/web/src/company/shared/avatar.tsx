import { PencilIcon, ShuffleIcon, UploadIcon } from "lucide-react";
import { type ReactNode, useId, useState } from "react";

import { Button } from "../../components/ui/button";
import { cn } from "../../lib/utils";
import { failed, PickFiles } from "./parts";

const ball = (cx: number, cy: number, r: number) => (
  <circle key={`${cx} ${cy}`} cx={cx} cy={cy} r={r} />
);
const around = (points: number, out: number, into: number) =>
  Array.from({ length: points * 2 }, (_, n) => {
    const angle = (n * Math.PI) / points - Math.PI / 2;
    const far = n % 2 ? into : out;
    return `${(50 + far * Math.cos(angle)).toFixed(1)},${(52 + far * Math.sin(angle)).toFixed(1)}`;
  }).join(" ");

// Drawn in 100 × 100. A thick line of the same color rounds their corners.
const SHAPES: Record<string, { body: ReactNode; eyes?: number }> = {
  pebble: {
    body: (
      <path d="M50 15C74 13 88 30 86 53 84 77 69 87 48 86 26 85 13 71 15 48 17 28 29 17 50 15Z" />
    ),
  },
  star: { body: <polygon points={around(5, 36, 25)} />, eyes: 52 },
  bloom: {
    body: (
      <>
        {Array.from({ length: 7 }, (_, n) =>
          ball(50 + 25 * Math.cos(n * 0.8976), 50 + 25 * Math.sin(n * 0.8976), 15),
        )}
        {ball(50, 50, 26)}
      </>
    ),
  },
  cloud: {
    body: (
      <>
        {ball(29, 58, 19)}
        {ball(50, 42, 24)}
        {ball(72, 57, 20)}
        <rect x="24" y="52" width="54" height="26" rx="12" />
      </>
    ),
    eyes: 54,
  },
  drop: {
    body: <path d="M50 13C60 30 80 42 80 62A30 27 0 0 1 20 62C20 42 40 30 50 13Z" />,
    eyes: 60,
  },
  gem: { body: <polygon points="50,20 80,50 50,80 20,50" /> },
  block: { body: <rect x="20" y="20" width="60" height="60" rx="6" /> },
  ghost: { body: <path d="M22 80V46A28 29 0 0 1 78 46V80L64 72 50 80 36 72Z" />, eyes: 46 },
  hat: {
    body: <path d="M50 20C60 32 66 48 70 64L82 72C62 82 38 82 18 72L30 64C34 48 40 32 50 20Z" />,
    eyes: 60,
  },
  cat: {
    body: <path d="M20 22L38 30Q50 26 62 30L80 22 82 54C82 74 68 84 50 84 32 84 18 74 18 54Z" />,
    eyes: 54,
  },
  sun: { body: <polygon points={around(10, 39, 31)} /> },
  house: {
    body: (
      <path d="M50 22C56 22 60 26 63.5 32.5 68 42 74 50 81 59 88 68 85 80 75 80H68V79A18 16 0 0 0 32 79V80H25C15 80 12 68 19 59 26 50 32 42 36.5 32.5 40 26 44 22 50 22Z" />
    ),
    eyes: 53,
  },
  bean: {
    body: (
      <path d="M36 18C56 14 62 30 60 40 76 38 88 50 84 66 78 86 50 88 32 74 14 60 14 24 36 18Z" />
    ),
    eyes: 50,
  },
};
/** The assistant's own face, a round house. Its color is that of the theme. */
export const ASSISTANT = "face:house:theme:happy";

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
const EYES: Record<string, (y: number) => ReactNode> = {
  calm: (y) => (
    <>
      {[40, 60].map((x) => (
        <ellipse key={x} cx={x} cy={y} rx="3.6" ry="6" />
      ))}
    </>
  ),
  happy: (y) => (
    <g className="line">
      {[40, 60].map((x) => (
        <path key={x} d={`M${x - 6} ${y + 3}Q${x} ${y - 7} ${x + 6} ${y + 3}`} />
      ))}
    </g>
  ),
  sleepy: (y) => (
    <g className="line">
      {[40, 60].map((x) => (
        <path key={x} d={`M${x - 6} ${y - 1}Q${x} ${y + 6} ${x + 6} ${y - 1}`} />
      ))}
    </g>
  ),
  curious: (y) => (
    <>
      {[40, 60].map((x) => (
        <g key={x}>
          <circle cx={x} cy={y} r="6.5" />
          <circle cx={x + 2} cy={y - 2.5} r="2" className="white" />
        </g>
      ))}
    </>
  ),
};
const names = (of: object) => Object.keys(of).filter((name) => name !== "none");

/** Everyone sees the same face for a bot nobody chose one for. */
function faceOf(name: string): string {
  const sum = numberOf(name);
  const pick = (of: object, from: number) => {
    const all = names(of).filter((one) => one !== "house");
    return all[from % all.length];
  };
  return `face:${pick(SHAPES, sum)}:${pick(COLORS, sum >>> 5)}:${pick(EYES, sum >>> 9)}`;
}

function numberOf(name: string): number {
  let sum = 7;
  for (const letter of name) sum = (sum * 31 + letter.charCodeAt(0)) >>> 0;
  return sum;
}

/** A hue that always goes with a name. */
export const hueOf = (name: string) => numberOf(name) % 360;

const paint = (color: string, light: number, strength: number) =>
  color === "theme"
    ? light > 0.7
      ? "color-mix(in oklab, var(--primary) 78%, white)"
      : "var(--primary)"
    : COLORS[color] == null
      ? `oklch(${light - 0.09} 0.02 260)`
      : `oklch(${light} ${strength} ${COLORS[color]})`;

/** The color that goes with a face, for what is around it. */
export function colorOf(icon: string | undefined, name: string): string {
  if (icon && !icon.startsWith("face:")) return "var(--primary)";
  return paint((icon ?? faceOf(name)).split(":")[2] ?? "", 0.77, 0.14);
}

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

/** The face of a bot: one of our characters, a picture, or an emoji. */
export function Avatar({
  icon,
  name,
  className,
  busy = false,
}: {
  icon?: string | undefined;
  /** Decides the face if none was chosen. */
  name: string;
  className?: string;
  busy?: boolean;
}) {
  const id = useId();
  const box = cn("size-8 shrink-0", className);
  if (icon?.startsWith("data:")) {
    return <img src={icon} alt="" className={cn(box, "rounded-[28%] object-cover")} />;
  }
  if (icon && !icon.startsWith("face:")) {
    return (
      <span aria-hidden className={cn(box, "company-emoji flex items-center justify-center")}>
        {icon}
      </span>
    );
  }
  const [, shape = "", color = "", eyes = ""] = (icon ?? faceOf(name)).split(":");
  const { body, eyes: height = 50 } = SHAPES[shape] ?? SHAPES.pebble!;
  const fill = paint(color, 0.77, 0.14);
  const deep = paint(color, 0.66, 0.17);
  return (
    <svg
      aria-hidden
      viewBox="4 4 92 92"
      className={cn(box, "company-face", color === "theme" && "theme", busy && "busy")}
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="100" gradientUnits="userSpaceOnUse">
          <stop offset="0.2" stopColor={fill} />
          <stop offset="1" stopColor={deep} />
        </linearGradient>
      </defs>
      <g fill={`url(#${id})`} stroke={`url(#${id})`} strokeWidth="12" strokeLinejoin="round">
        {body}
      </g>
      <g className="eyes">{(EYES[eyes] ?? EYES.calm!)(height)}</g>
    </svg>
  );
}

/** Chooses a character, its color and its look, or a picture. */
export function PickAvatar({
  icon,
  name,
  onChange,
  children,
}: {
  icon?: string | undefined;
  name: string;
  onChange: (icon: string) => void;
  /** What is beside it. */
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const now = icon?.startsWith("face:") ? icon : faceOf(name);
  const [, shape = "", color = "", eyes = ""] = now.split(":");
  const option = (value: string, label: string, content: ReactNode, on: boolean) => (
    <button
      key={value}
      type="button"
      aria-label={label}
      aria-pressed={on}
      className="flex cursor-pointer items-center justify-center rounded-lg p-1 hover:bg-accent aria-pressed:bg-accent aria-pressed:ring-1 aria-pressed:ring-inset aria-pressed:ring-foreground/30"
      onClick={() => onChange(value)}
    >
      {content}
    </button>
  );
  const chosen = !icon || icon.startsWith("face:");
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-end gap-3">
        <ChangeLook label="Change look" open={open} onClick={() => setOpen(!open)}>
          <Avatar icon={icon} name={name} className="size-14 text-5xl" />
        </ChangeLook>
        {children}
      </div>
      {open ? (
        <div className="flex flex-col gap-2">
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="outline" onClick={() => onChange(anyFace())}>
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
          <div className="grid grid-cols-6 gap-1">
            {names(SHAPES)
              .filter((one) => one !== "house")
              .map((one) => {
                const value = `face:${one}:${color}:${eyes}`;
                return option(
                  value,
                  one,
                  <Avatar icon={value} name="" className="size-9" />,
                  chosen && one === shape,
                );
              })}
          </div>
          <div className="flex flex-wrap gap-1">
            {names(COLORS).map((one) =>
              option(
                `face:${shape}:${one}:${eyes}`,
                one,
                <span
                  className="size-5 rounded-full"
                  style={{
                    background:
                      COLORS[one] == null
                        ? "oklch(0.68 0.02 260)"
                        : `oklch(0.77 0.14 ${COLORS[one]})`,
                  }}
                />,
                chosen && one === color,
              ),
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            {names(EYES).map((one) => {
              const value = `face:${shape}:${color}:${one}`;
              return option(
                value,
                one,
                <Avatar icon={value} name="" className="size-6" />,
                chosen && one === eyes,
              );
            })}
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

const anyOf = <T,>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)]!;

function anyFace(): string {
  const shape = anyOf(names(SHAPES).filter((one) => one !== "house"));
  return `face:${shape}:${anyOf(names(COLORS))}:${anyOf(names(EYES))}`;
}

/** A picture cut to a square and made small, because everyone's list carries it. */
export async function small(file: File): Promise<string> {
  const picture = await opened(file);
  const side = Math.min(picture.width, picture.height);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 192;
  canvas
    .getContext("2d")!
    .drawImage(
      picture,
      (picture.width - side) / 2,
      (picture.height - side) / 2,
      side,
      side,
      0,
      0,
      192,
      192,
    );
  return asText(canvas);
}

/** A logo made small, with its own proportions. */
export async function smallLogo(file: File): Promise<string> {
  const picture = await opened(file);
  const scale = Math.min(384 / picture.width, 96 / picture.height);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  canvas.getContext("2d")!.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return asText(canvas);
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
