// Makes the site's pages from ../docs and takes its icon from ../brand. docs stays plain Markdown, and docs/README.md gives the sections and their order.
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const docs = join(root, "docs");
const out = join(import.meta.dirname, "src/content/docs/docs");
const github = "https://github.com/gengue/maloka/blob/main/";

type Section = { label: string; items: { label: string; slug: string }[] };
const sidebar: Section[] = [];
const pages = new Map<string, string>(); // file -> description

for (const line of readFileSync(join(docs, "README.md"), "utf8").split("\n")) {
  const section = line.match(/^## (.+)/);
  if (section) sidebar.push({ label: section[1]!, items: [] });
  const page = line.match(/^- \[(.+?)\]\((.+?)\.md\): (.+)/);
  if (!page) continue;
  sidebar.at(-1)!.items.push({ label: page[1]!, slug: `docs/${page[2]}` });
  pages.set(join(docs, `${page[2]}.md`), page[3]!);
}
if (!pages.size) throw new Error("docs/README.md lists no pages");

/** Pages of the site link to each other, everything else to GitHub. The site takes a picture from where it is. */
function link(from: string, target: string, to: string): string {
  if (/^([a-z]+:|#)/.test(target)) return target;
  const [path, anchor] = target.split("#");
  const file = resolve(dirname(from), path!);
  if (!existsSync(file)) throw new Error(`${relative(root, from)} links to ${target}, which does not exist`);
  if (/\.(webp|svg)$/.test(file)) return relative(dirname(to), file);
  const hash = anchor ? `#${anchor}` : "";
  if (file === join(docs, "README.md")) return `/docs/${hash}`;
  if (pages.has(file)) return `/${relative(root, file).slice(0, -3)}/${hash}`;
  return github + relative(root, file) + hash;
}

function write(file: string, to: string, description: string) {
  const text = readFileSync(file, "utf8");
  const title = text.match(/^# (.+)\n/);
  if (!title) throw new Error(`${relative(root, file)} does not start with a title`);
  const head = { title: title[1], description, editUrl: github + relative(root, file) };
  const body = text.slice(title[0].length).replace(/\]\(([^)\s]+)\)/g, (_, target) => `](${link(file, target, to)})`);
  mkdirSync(dirname(to), { recursive: true });
  const matter = Object.entries(head).map(([key, value]) => `${key}: ${JSON.stringify(value)}`);
  writeFileSync(to, `---\n${matter.join("\n")}\n---\n${body}`);
}

rmSync(out, { recursive: true, force: true });
write(join(docs, "README.md"), join(out, "index.md"), "How to use, administer, run and extend Maloka");
for (const [file, description] of pages) write(file, join(out, relative(docs, file)), description);
writeFileSync(join(import.meta.dirname, "src/sidebar.json"), JSON.stringify(sidebar, null, 2));
mkdirSync(join(import.meta.dirname, "public"), { recursive: true });
copyFileSync(join(root, "brand/logo/app-icon.svg"), join(import.meta.dirname, "public/favicon.svg"));
console.log(`${pages.size} pages from docs/`);
