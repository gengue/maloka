# Maloka's brand

One mark, drawn from the subject: a maloka's roof reaches almost to the ground and covers everyone. Its two doors make the roof an **m**, and also a pair of eyes, so it belongs with the bots' faces. The drawings are original and copy no people's own patterns.

Colors: forest `#14523a`, leaf `#dcebc6`, fire `#ff9f45`, annatto `#b83a14`. By day the green of the forest; by night the fire inside the maloka.

## Themes

`maloka` is the default. The others are choices in Settings > Appearance: `passion-fruit` (the first version of `maloka`), `soft-passion-fruit`, `guava` and `river`. Each has a light and a dark side.

## Changing it

`source/themes.mjs` has the colors: `node source/themes.mjs` checks that text stays readable (4.5:1) and writes `themes.json`. `palette.json` is
the passion fruit theme. `node source/apply.mjs ../.t3-source` puts them in T3 Code's source, and `scripts/save-web.sh` in `apps/web/t3.patch`.

`cd source && node icons.mjs` draws the logos in `logo/` and the icons in `apps/web/public` again. It needs `rsvg-convert` and `magick`.
`mark.svg` takes the color of the text. `manifest.webmanifest` keeps the name "T3 Code" on purpose: the server replaces it with `PRODUCT_NAME`.
