# Maloka's brand

One mark, drawn from the subject: a maloka's roof reaches almost to the ground and covers everyone. Its two doors make the roof an **m**, and also a pair of eyes, so it belongs with the faces of the [bots](../docs/guide/characters.md), who live under it. The drawings are original and copy no people's own patterns.

Colors: forest `#14523a`, leaf `#dcebc6`, fire `#ff9f45`, annatto `#b83a14`. By day the green of the forest; by night the fire inside the maloka.

## Themes

`maloka` is the default. `soft-passion-fruit`, with quiet greys, is the other choice in Settings > Appearance. Each has a light and a dark side.

## Changing it

`source/themes.ts` has the colors: `node source/themes.ts` checks that text stays readable (4.5:1).
`node source/apply.ts ../.t3-source` puts them in T3 Code's source, and `scripts/save-web.sh` in `apps/web/t3.patch`. Whoever has a theme
that is taken out gets T3 Code's own, so before a released one goes, `index.html` has to give them `maloka`.

`cd source && node icons.ts` draws the logos in `logo/` and the icons in `apps/web/public` again. It needs `rsvg-convert` and `magick`.
`mark.svg` takes the color of the text. `manifest.webmanifest` keeps the name "T3 Code" on purpose: the server replaces it with `PRODUCT_NAME`.
