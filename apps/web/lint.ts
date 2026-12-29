// T3 Code's own checks for our pages. scripts/build.sh puts this in its source, next to the file it starts from.
import base from "./vite.config.ts";

export default {
  ...base,
  lint: {
    ...base.lint,
    overrides: [
      ...base.lint.overrides,
      {
        files: ["apps/web/src/company/**"],
        rules: {
          // Ours are in English only.
          "t3code/no-untranslated-copy": "off",
          // About the look of T3 Code. Ours is another, and it changes its buttons where they are used.
          "t3code/no-sparkles-icon": "off",
          "shadcn/no-restyle": "off",
          // For programs written with Effect. Ours only calls T3 Code's functions that are.
          "effecttsgo/extends-native-error": "off",
          "effecttsgo/crypto-random-uuid": "off",
          // What our own style sheets have.
          "shadcn/no-unknown-classes": ["error", { allow: ["company-*", "maloka-logo", "busy", "eyes", "lids", "white"] }],
          // The dark ink on the color of a person, which is the same in every theme, and the corners of a picture.
          "shadcn/no-arbitrary-values": ["error", { allow: ["layout", "transition", "text-[#17181c]", "rounded-[28%]"] }],
        },
      },
    ],
  },
};
