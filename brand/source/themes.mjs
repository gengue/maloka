// Every Maloka theme. `node themes.mjs` checks the contrast and writes themes.json.
import {readFileSync,writeFileSync} from "node:fs";
const rgb=h=>[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
const mix=(a,b,t)=>"#"+rgb(a).map((v,i)=>Math.round(v+(rgb(b)[i]-v)*t).toString(16).padStart(2,"0")).join("");
// s: canvas, side, text, muted, primary, on (text on primary), accent, focus, bubble, active (selected row)
const full=(s,dark)=>{
 const up=t=>mix(s.canvas,s.tint??s.text,t),side=t=>mix(s.side,s.active,t);
 const err=dark?["#ff5a5f","#ff9a9a",mix(s.canvas,"#ff3b4f",.2)]:["#d92d3a","#a81828","#fdeceb"];
 const warn=dark?["#ff9d2e","#ffb866",mix(s.canvas,"#ff9d2e",.18)]:["#e07b00","#8f4700","#fff0dc"];
 const card=dark?up(.07):s.canvas,soft=up(dark?.09:.05),line=up(dark?.16:.13);
 return {canvas:s.canvas,chrome:s.side,toolbar:s.canvas,toolbarBorder:line,toolbarControl:soft,toolbarControlHover:up(dark?.16:.1),
 surface:dark?up(.05):s.canvas,surfaceRaised:card,surfaceOverlay:dark?up(.09):s.canvas,text:s.text,textMuted:s.muted,border:line,input:up(dark?.27:.24),
 accent:s.accent,accentForeground:s.onAccent,focus:s.focus,secondary:soft,muted:soft,mutedForeground:s.muted,placeholder:s.muted,
 error:err[0],errorForeground:err[1],errorSurface:err[2],warning:warn[0],warningForeground:warn[1],warningSurface:warn[2],
 update:s.focus,updateForeground:s.focus,updateSurface:mix(s.canvas,s.focus,dark?.14:.09),accentSurface:up(dark?.15:.08),
 messageSurface:s.bubble,messageAction:s.primary,messageActionForeground:s.on,messageActionHover:mix(s.primary,dark?"#ffffff":s.text,.18),
 codeBackground:dark?mix(s.canvas,s.side,.6):up(.035),
 searchMatchBackground:dark?mix(s.canvas,s.accent,.32):mix(s.canvas,"#ffc41f",.5),searchMatchForeground:s.text,
 searchMatchActiveBackground:dark?s.primary:"#ffb300",searchMatchActiveForeground:dark?s.on:s.text,
 sidebar:s.side,sidebarForeground:s.text,sidebarMutedForeground:mix(s.text,s.side,dark?.22:.2),sidebarControlSurface:side(.4),sidebarRowHover:side(.4),
 sidebarRowActive:s.active,sidebarRowSelected:s.active,sidebarBorder:side(.6),
 terminalCursor:s.focus,terminalSelection:s.bubble,terminalScrollbar:line,terminalScrollbarHover:up(dark?.27:.24)};
};
const T=(id,name,label,note,l,d)=>({id,name,label,note,light:full(l,false),dark:full(d,true)});
export const themes=[
 T("maloka","MALOKA_THEME","Maloka","The Amazon. By day the green of the forest and annatto red; by night the fire inside the maloka.",
  {canvas:"#ffffff",side:"#dcebc6",text:"#10291d",muted:"#51665a",tint:"#1d5a3c",primary:"#14523a",on:"#f3ffd9",accent:"#ee6c3f",onAccent:"#10291d",focus:"#b83a14",bubble:"#dcebc6",active:"#bfd99b"},
  {canvas:"#0f1f17",side:"#08130d",text:"#f4f3e6",muted:"#a3b5a5",tint:"#a9d8b4",primary:"#ff9f45",on:"#2a1204",accent:"#ff9f45",onAccent:"#2a1204",focus:"#ffb264",bubble:"#1f4a34",active:"#1c3d2b"}),
 T("soft-passion-fruit","SOFT_PASSION_FRUIT_THEME","Soft passion fruit","Quiet greys, with the yellow only in the details. By day the button is dark: yellow text on white cannot be read.",
  {canvas:"#ffffff",side:"#f5f3f5",text:"#2b1029",muted:"#6f5a6d",primary:"#33202f",on:"#ffc41f",accent:"#ffc41f",onAccent:"#2b1029",focus:"#9b2360",bubble:"#fff0c0",active:"#ffe07a"},
  {canvas:"#1f1b1f",side:"#151215",text:"#f7f4f7",muted:"#aaa1a9",primary:"#ffc41f",on:"#2b1029",accent:"#ffc41f",onAccent:"#2b1029",focus:"#ffc41f",bubble:"#43383f",active:"#352f35"}),
];
const lum=h=>{const c=rgb(h).map(v=>(v/=255)<=.04045?v/12.92:((v+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2]};
const ratio=(a,b)=>{const[x,y]=[lum(a),lum(b)].sort((p,q)=>q-p);return(x+.05)/(y+.05)};
const pairs=[["text","canvas"],["textMuted","canvas"],["textMuted","surfaceRaised"],["mutedForeground","muted"],["placeholder","surface"],["text","messageSurface"],["text","sidebar"],["sidebarMutedForeground","sidebar"],["sidebarMutedForeground","sidebarRowHover"],["sidebarForeground","sidebarRowActive"],["messageActionForeground","messageAction"],["messageActionForeground","messageActionHover"],["messageAction","canvas"],["focus","canvas"],["accentForeground","accent"],["errorForeground","errorSurface"],["warningForeground","warningSurface"],["updateForeground","updateSurface"],["searchMatchForeground","searchMatchBackground"]];
let bad=0;for(const t of themes)for(const m of ["light","dark"])for(const[f,b]of pairs){const c=ratio(t[m][f],t[m][b]);if(c<4.5){bad++;console.log("LOW",t.id,m,f,b,c.toFixed(2))}}
console.log(bad?`${bad} below 4.5`:"all pairs >= 4.5");
writeFileSync(new URL("themes.json",import.meta.url),JSON.stringify(themes,null,1)+"\n");
