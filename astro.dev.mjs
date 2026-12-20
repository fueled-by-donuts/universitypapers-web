// @ts-check
// `npx astro dev --config astro.dev.mjs`: the site with /api proxied to a local papersd, as the edge
// Worker forwards it on universitypapers.ai. Run papersd with
// `-rp-id localhost -origins http://localhost:4321` and browse http://localhost:4321
// (not 127.0.0.1): the session cookie is __Host- and Secure.
import { defineConfig } from "astro/config";
import config from "./astro.config.mjs";

export default defineConfig({
  ...config,
  trailingSlash: "ignore", // /api paths have none; Astro would answer them with a 404 before the proxy
  vite: {
    server: {
      proxy: { "/api": process.env.PAPERSD ?? "http://127.0.0.1:8787" },
      fs: { strict: false }, // a worktree may symlink node_modules from the main checkout
    },
  },
});
