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
          "shadcn/no-unknown-classes": ["error", { allow: ["company-*", "scene-*", "maloka-logo", "busy", "eyes", "lids", "pupil", "door"] }],
          // The dark ink on the color of a person, which is the same in every theme, and the corners of a picture.
          "shadcn/no-arbitrary-values": ["error", { allow: ["layout", "transition", "text-[#17181c]", "rounded-[28%]"] }],
          // What people and agents write to get past the types. A union with every case named needs none of it.
          "typescript/no-explicit-any": "error",
          "typescript/no-non-null-assertion": "error",
          "typescript/no-unsafe-type-assertion": "error",
          "typescript/no-unnecessary-type-assertion": "error",
          "typescript/no-unnecessary-condition": "error",
          "typescript/switch-exhaustiveness-check": "error",
          "typescript/no-misused-promises": "error",
          "typescript/no-floating-promises": "error",
          "eslint/complexity": ["error", { max: 26 }],
          "eslint/max-depth": ["error", 3],
        },
      },
      {
        // Drawings: a toucan's beak is orange in every theme.
        files: ["apps/web/src/company/shared/characters.tsx"],
        rules: { "shadcn/no-raw-colors": "off" },
      },
    ],
  },
};
