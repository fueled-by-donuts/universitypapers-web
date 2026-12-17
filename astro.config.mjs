// @ts-check
import { defineConfig } from "astro/config";

export default defineConfig({
  base: process.env.SITE_BASE ?? "/",
  site: "https://universitypapers.ai",
  output: "static",
  trailingSlash: "always",
  devToolbar: { enabled: false },
});
