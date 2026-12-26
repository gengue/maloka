// Writes themes.json into a copy of T3 Code that already has the product's t3.patch: node apply.mjs <that copy>
import {readFileSync,writeFileSync} from "node:fs";
const root=process.argv[2],T=JSON.parse(readFileSync(new URL("themes.json",import.meta.url)));
const edit=(f,fn)=>{const p=`${root}/${f}`,a=readFileSync(p,"utf8"),b=fn(a);if(a===b)throw Error("nothing changed: "+f);writeFileSync(p,b)};
const sub=(s,a,b)=>{if(!(typeof a==="string"?s.includes(a):a.test(s)))throw Error("not found: "+a);return s.replace(a,()=>b)};
const ids=T.map(t=>`"${t.id}"`).join(", "),names=T.map(t=>t.name);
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
edit("packages/shared/src/themePalettes.ts",s=>{
 s=sub(s,'BUILT_IN_THEME_IDS = ["maloka", ',`BUILT_IN_THEME_IDS = [${ids}, `);
 s=sub(s,/\/\*\* Maloka's own:[\s\S]*?(?=export const T3_CHAT_THEME)/,T.map(theme).join("\n")+`\nexport const MALOKA_THEMES: ReadonlyArray<ThemeDefinition> = [\n${names.map(n=>`  ${n},`).join("\n")}\n];\n\n`);
 return sub(s,/(?<=BUILT_IN_THEMES: ReadonlyArray<ThemeDefinition> = \[\n)  MALOKA_THEME,/,"  ...MALOKA_THEMES,")});
edit("apps/web/src/themePalette.ts",s=>s.replace(/\bMALOKA_THEME\b/g,"MALOKA_THEMES"));
edit("apps/web/src/components/settings/ThemeSettings.tsx",s=>{const p=s.split(/\bMALOKA_THEME\b/);if(p.length!==3)throw Error("ThemeSettings");return p[0]+"MALOKA_THEMES"+p[1].replace(/$/,"...MALOKA_THEMES")+p[2]});
edit("apps/web/src/themeBoot.test.ts",s=>sub(sub(s,"  MALOKA_THEME,\n","  MALOKA_THEMES,\n"),"[MALOKA_THEME, ","[...MALOKA_THEMES, "));
const boot=t=>`          ${key(t.id)}: {\n${["light","dark"].map(m=>`            ${m}: {\n${lines({background:t[m].canvas,foreground:t[m].text,accent:t[m].accent,chrome:t[m].chrome},14)}\n            },`).join("\n")}\n          },\n`;
edit("apps/web/index.html",s=>sub(sub(s,/          maloka: \{[\s\S]*?\n          \},\n/,T.map(boot).join("")),/          "maloka",\n/,T.map(t=>`          "${t.id}",\n`).join("")));
