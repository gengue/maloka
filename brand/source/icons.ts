// Writes every logo and icon from the two drawings: the mark and the word.
import { writeFileSync, mkdirSync } from "node:fs";
import { execFileSync as run } from "node:child_process";
import { MARK } from "./mark.ts";
import { word } from "./word.ts";
const out = "../..",
  ink = "#10291d",
  sun = "#ff9f45",
  paper = "#f4f3e6",
  roof = "#14523a",
  night = "#123b2a",
  d = MARK.replace(/(\.\d*?)0+(?=\D)/g, "$1").replace(/\.(?=\D)/g, "");
mkdirSync(out + "/brand/logo", { recursive: true });
mkdirSync(out + "/apps/web/public", { recursive: true });
const svg = (w: number, h: number, inner: string, attrs = "") =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}"${attrs}>${inner}</svg>\n`;
const save = (f: string, t: string) => writeFileSync(`${out}/${f}`, t);
const png = (src: string, size: number, f: string) =>
  run("rsvg-convert", ["-w", String(size), "-h", String(size), "-o", `${out}/${f}`], {
    input: src,
  });
// Tile of 100 with the mark `s` wide in its centre. Its box is y 14 to 87.
const tile = (s: number, rx: number) =>
  svg(
    100,
    100,
    `<rect width="100" height="100" rx="${rx}" fill="${night}"/><path fill="${sun}" transform="translate(${50 - 50 * s} ${+(50 - 50.5 * s).toFixed(2)}) scale(${s})" d="${d}"/>`,
  );
save("brand/logo/mark.svg", svg(100, 100, `<path d="${d}"/>`, ' fill="currentColor"'));
const w = word(17),
  W = 142 + Math.ceil(w.w) + 17;
const lock = (c: string, m: string) =>
  svg(
    W - 2,
    102,
    `<g color="${c}"><path fill="${m}" transform="translate(0 -2.7) scale(1.18)" d="${d}"/><g transform="translate(142 0)">${w.svg}</g></g>`,
  );
save("brand/logo/logo-on-light.svg", lock(ink, roof));
save("brand/logo/logo-on-dark.svg", lock(paper, sun));
save("brand/logo/app-icon.svg", tile(0.72, 22));
save("apps/web/public/favicon.svg", tile(0.86, 22));
for (const s of [16, 32]) png(tile(0.88, 22), s, `apps/web/public/favicon-${s}x${s}.png`);
png(tile(0.88, 22), 48, "brand/logo/48.png");
run("magick", [
  `${out}/apps/web/public/favicon-16x16.png`,
  `${out}/apps/web/public/favicon-32x32.png`,
  `${out}/brand/logo/48.png`,
  `${out}/apps/web/public/favicon.ico`,
]);
run("rm", [`${out}/brand/logo/48.png`]);
png(tile(0.72, 0), 180, "apps/web/public/apple-touch-icon.png");
for (const s of [192, 512]) png(tile(0.72, 22), s, `apps/web/public/icon-${s}x${s}.png`);
png(tile(0.6, 0), 512, "apps/web/public/icon-maskable-512x512.png");
// The desktop app's. macOS expects room around the tile.
mkdirSync(out + "/apps/desktop/icons", { recursive: true });
png(tile(0.72, 22), 1024, "apps/desktop/icons/icon.png");
png(
  svg(
    1024,
    1024,
    `<g transform="translate(100 100) scale(8.24)">${tile(0.72, 22).replace(/^<svg[^>]*>|<\/svg>\n$/g, "")}</g>`,
  ),
  1024,
  "apps/desktop/icons/mac.png",
);
const icon = (src: string, sizes: string, purpose: string) => ({ src, sizes, type: "image/png", purpose });
save(
  "apps/web/public/manifest.webmanifest",
  JSON.stringify(
    {
      id: "/",
      name: "T3 Code",
      short_name: "T3 Code",
      start_url: "/",
      scope: "/",
      display: "standalone",
      background_color: "#08130d",
      theme_color: "#08130d",
      icons: [
        icon("/icon-192x192.png", "192x192", "any"),
        icon("/icon-512x512.png", "512x512", "any"),
        icon("/icon-maskable-512x512.png", "512x512", "maskable"),
      ],
    },
    null,
    2,
  ) + "\n",
);
