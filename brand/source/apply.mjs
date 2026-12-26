// Writes themes.json into a copy of T3 Code that already has the product's t3.patch: node apply.mjs <that copy>. It can run again.
import {readFileSync,writeFileSync} from "node:fs";
const root=process.argv[2],T=JSON.parse(readFileSync(new URL("themes.json",import.meta.url)));
const edit=(f,...subs)=>{const p=`${root}/${f}`;let s=readFileSync(p,"utf8");for(const[a,b]of subs){if(!a.test(s))throw Error(`${f}: not found: ${a}`);s=s.replace(a,()=>b)}writeFileSync(p,s)};
const key=k=>/-/.test(k)?`"${k}"`:k,lines=(c,n)=>Object.entries(c).map(([k,v])=>`${" ".repeat(n)}${k}: "${v}",`).join("\n");
const theme=t=>`/** ${t.note} */
export const ${t.name}: ThemeDefinition = {
  id: "${t.id}",
  label: "${t.label}",
  appearance: "light",
  colors: fillPalette({
${lines(t.light,4)}
  }),
  variants: {
    dark: fillPalette({
${lines(t.dark,6)}
    }),
  },
};
`;
const boot=t=>`          ${key(t.id)}: {\n${["light","dark"].map(m=>`            ${m}: {\n${lines({background:t[m].canvas,foreground:t[m].text,accent:t[m].accent,chrome:t[m].chrome},14)}\n            },`).join("\n")}\n          },\n`;
edit("packages/shared/src/themePalettes.ts",
 [/(?<=BUILT_IN_THEME_IDS = \[\n)[\s\S]*?(?=  "t3-chat",)/,T.map(t=>`  "${t.id}",\n`).join("")],
 [/\/\*\* [^\n]* \*\/\nexport const MALOKA_THEME:[\s\S]*?(?=export const T3_CHAT_THEME)/,T.map(theme).join("\n")+`\nexport const MALOKA_THEMES: ReadonlyArray<ThemeDefinition> = [${T.map(t=>t.name).join(", ")}];\n\n`]);
edit("apps/web/index.html",
 [/          maloka: \{\n[\s\S]*?(?=          "t3-chat": \{)/,T.map(boot).join("")],
 [/          "maloka",\n[\s\S]*?(?=          "t3-chat",)/,T.map(t=>`          "${t.id}",\n`).join("")]);
