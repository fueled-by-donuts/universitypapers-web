// Starts the site's server from environment variables. Run: node server/main.ts
import { makeApp } from "./app.ts";

const env = process.env;
const { server } = makeApp({
  dist: env.DIST ?? "dist",
  cacheDir: env.CACHE_DIR ?? "/data/cache",
  publicOrigin: env.PUBLIC_ORIGIN ?? "https://universitypapers.ai",
  openalexOrigin: env.OPENALEX_ORIGIN ?? "https://api.openalex.org",
  openalexKey: env.OPENALEX_KEY || undefined,
  papersd: env.PAPERSD_URL || undefined,
  cacheBytes: env.CACHE_MB ? Number(env.CACHE_MB) * 1024 * 1024 : undefined,
});
if (!env.OPENALEX_KEY) console.warn(JSON.stringify({ at: "start", warning: "OPENALEX_KEY is not set; OpenAlex requests go unauthenticated" }));

const port = Number(env.PORT ?? 3000);
server.listen(port, () => console.log(JSON.stringify({ at: "start", port })));

// A rollout sends SIGTERM: stop taking connections, let requests in flight finish.
for (const sig of ["SIGTERM", "SIGINT"] as const)
  process.on(sig, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 20_000).unref();
  });
