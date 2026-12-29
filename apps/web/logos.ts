// Writes the logos of known services, one small file for each. prepare.sh downloads the two packages that they come from.
// Usage: node logos.ts <@iconify-json/logos> <simple-icons> <where to put them>
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";

type Icon = { body: string; width?: number; height?: number; left?: number; top?: number };
type Mark = { title: string; slug?: string; hex: string; license?: { type: string } };

const [colored = "", plain = "", to = ""] = process.argv.slice(2);
const read = <T>(file: string) => JSON.parse(readFileSync(file, "utf8")) as T;
/** The same as logoOf in the server: only small letters and digits. */
const nameOf = (text: string) => text.toLowerCase().replace(/[^a-z0-9]/g, "");
const logos = new Map<string, string>();

// In their own colors. Many have two: with their name written, and with "-icon" at the end only the drawing.
const set = read<{ icons: Record<string, Icon>; width?: number; height?: number }>(`${colored}/icons.json`);
for (const [name, { body, width = set.width ?? 16, height = set.height ?? 16, left = 0, top = 0 }] of Object.entries(set.icons)) {
  const shape = width / height;
  const drawing = name.endsWith("-icon");
  const key = nameOf(name.replace(/-icon$/, ""));
  if (shape < 0.6 || shape > 1.7 || body.length > 8000 || (logos.has(key) && !drawing)) continue;
  logos.set(key, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${left} ${top} ${width} ${height}">${body}</svg>`);
}

// The rest in one color, that of the brand. Those too light for a white background are black. A few have a license of their own.
const FREE = ["CC0-1.0", "MIT", "Apache-2.0", "BSD-3-Clause", "Unlicense"];
for (const { title, slug, hex, license } of read<Mark[]>(`${plain}/data/simple-icons.json`)) {
  const file = slug ?? slugOf(title);
  if (logos.has(nameOf(title)) || (license && !FREE.includes(license.type))) continue;
  const [red = 0, green = 0, blue = 0] = [0, 2, 4].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  const color = 0.3 * red + 0.59 * green + 0.11 * blue > 215 ? "000" : hex;
  logos.set(
    nameOf(title),
    readFileSync(`${plain}/icons/${file}.svg`, "utf8")
      .replace(/<title>.*?<\/title>/, "")
      .replace("<svg ", `<svg fill="#${color}" `),
  );
}

// What people call them.
const ALSO = {
  bigquery: "googlebigquery",
  gmail: "googlegmail",
  googleworkspace: "google",
  microsoft365: "microsoft",
  teams: "microsoftteams",
  postgres: "postgresql",
};
for (const [name, other] of Object.entries(ALSO)) {
  const logo = logos.get(other);
  if (!logo) throw new Error(`There is no logo of ${other}`);
  logos.set(name, logo);
}

mkdirSync(to, { recursive: true });
const written: string[] = [];
for (const [name, logo] of logos) {
  // They are only shown as pictures, where nothing in them runs. Still, none has a reason to bring any of this.
  if (!name || /<script|<foreignObject|\son\w+=|href="(?!#)/i.test(logo)) continue;
  writeFileSync(`${to}/${name}.svg`, logo);
  written.push(name);
}
// Those that the two do not have, or where they have another company of the same name, are here.
const ours = new URL("./logos/", import.meta.url);
cpSync(ours, to, { recursive: true });
for (const file of readdirSync(ours)) {
  const name = file.replace(".svg", "");
  if (!written.includes(name)) written.push(name);
}
// To search among them.
writeFileSync(`${to}/names.json`, JSON.stringify(written.sort()));

/** How simple-icons names its files. */
function slugOf(title: string): string {
  const letters: Record<string, string> = { "+": "plus", ".": "dot", "&": "and", đ: "d", ħ: "h", ı: "i", ĸ: "k", ŀ: "l", ł: "l", ß: "ss", ŧ: "t", ø: "o" };
  return title
    .toLowerCase()
    .replace(/[+.&đħıĸŀłßŧø]/g, (letter) => letters[letter] ?? "")
    .normalize("NFD")
    .replace(/[^a-z\d]/g, "");
}
