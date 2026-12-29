import starlight from "@astrojs/starlight";
import { defineConfig } from "astro/config";

import sidebar from "./src/sidebar.json" with { type: "json" };

export default defineConfig({
  site: "https://maloka.genesisguerrero.com",
  vite: { server: { fs: { allow: [".."] } } },
  integrations: [
    starlight({
      title: "Maloka",
      logo: {
        light: "../brand/logo/logo-on-light.svg",
        dark: "../brand/logo/logo-on-dark.svg",
        replacesTitle: true,
      },
      social: [{ icon: "github", label: "GitHub", href: "https://github.com/gengue/maloka" }],
      customCss: ["@fontsource-variable/dm-sans", "./src/docs.css"],
      sidebar,
    }),
  ],
});
