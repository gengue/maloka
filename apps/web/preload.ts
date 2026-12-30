// Lets the browser download the main program at once. Its import waits in the first script until the server has said who is signed in.
// Usage: node preload.ts <the built web>
import { readFileSync, writeFileSync } from "node:fs";

const [web = ""] = process.argv.slice(2);
const read = (file: string) => readFileSync(`${web}/${file}`, "utf8");
const page = read("index.html");
const entry = /<script type="module"[^>]* src="\/(assets\/[^"]+\.js)"/.exec(page)?.[1];
const first = entry ? read(entry) : "";
const main = /import\([`"']\.\/(main-(?!chat-)[\w-]+\.js)[`"']\)/.exec(first)?.[1];
if (!entry || !main) {
  console.error(`preload.ts: the first script of ${web}/index.html imports no main-*.js. Did T3 Code change how it starts?`);
  process.exit(1);
}

/** A script and everything it imports before it runs. */
function closure(file: string, found = new Set<string>()): Set<string> {
  if (found.has(file)) return found;
  found.add(file);
  for (const [, name] of read(file).matchAll(/(?:\bfrom|\bimport)\s*[`"']\.\/([\w.-]+\.js)[`"']/g)) closure(`assets/${name}`, found);
  return found;
}

const already = closure(entry);
const scripts = [...closure(`assets/${main}`)].filter((file) => !already.has(file));
// The first script names main's style sheets, because it loads them together with main.
const styles = [...new Set(first.match(/assets\/[\w.-]+\.css/g))].filter((file) => !page.includes(file));
const links = [
  // The logo of the loading screen, or it would wait behind the rest. Without crossorigin, like the picture that uses it.
  `<link rel="preload" as="image" fetchpriority="high" href="/favicon.svg">`,
  ...styles.map((file) => `<link rel="preload" as="style" crossorigin href="/${file}">`),
  ...scripts.map((file) => `<link rel="modulepreload" crossorigin href="/${file}">`),
];
writeFileSync(`${web}/index.html`, page.replace("</head>", `${links.map((link) => `  ${link}\n`).join("  ")}  </head>`));
