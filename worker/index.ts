// Serves the static site, and answers /oa/* from Cloudflare's edge cache in front of OpenAlex.
// A cached answer costs OpenAlex nothing, so a popular search is paid for once per edge
// location and lifetime instead of once per visitor. On a miss the Worker asks OpenAlex,
// with OPENALEX_KEY when that secret is set. Anything but a 200 is passed through uncached;
// on a 429 the browser retries OpenAlex directly, on the visitor's own budget.

interface Env {
  ASSETS: { fetch(req: Request): Promise<Response> };
  OPENALEX_KEY?: string;
  OPENALEX_ORIGIN?: string; // tests point this at a local stand-in
}

const PREFIX = "/oa/";

/** Seconds a 200 may be served from cache. Searches drift as OpenAlex adds papers. */
export function ttl(path: string): number {
  if (/^\/works\/[^/?]+(\?|$)/.test(path)) return 7 * 86400; // one paper by ID
  if (path.includes("search=")) return 6 * 3600;
  return 86400; // filtered lists: references, citations, papers by ID
}

export default {
  async fetch(req: Request, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) {
    const url = new URL(req.url);
    if (!url.pathname.startsWith(PREFIX)) return env.ASSETS.fetch(req);
    if (req.method !== "GET") return new Response("GET only", { status: 405 });

    const path = url.pathname.slice(PREFIX.length - 1) + url.search;
    if (!/^\/works(\/|\?|$)/.test(path)) return new Response("Not proxied", { status: 404 });

    // The cache key is the public path, so one entry serves everyone; the key travels in a header.
    const cache = (caches as unknown as { default: Cache }).default;
    const cacheKey = new Request(url.origin + PREFIX + path.slice(1));
    const hit = await cache.match(cacheKey);
    if (hit) return withHeaders(hit, "HIT");

    const upstream = new URL((env.OPENALEX_ORIGIN ?? "https://api.openalex.org") + path);
    const headers: Record<string, string> = { accept: "application/json" };
    if (env.OPENALEX_KEY) headers.authorization = `Bearer ${env.OPENALEX_KEY}`;
    const res = await fetch(upstream.toString(), { headers });
    if (res.status !== 200) return withHeaders(new Response(res.body, res), "BYPASS", "no-store");

    const body = await res.arrayBuffer();
    const fresh = new Response(body, {
      status: 200,
      headers: { "content-type": "application/json", "cache-control": `public, max-age=${ttl(path)}` },
    });
    ctx.waitUntil(cache.put(cacheKey, fresh.clone()));
    return withHeaders(fresh, "MISS");
  },
};

function withHeaders(res: Response, state: string, cacheControl?: string): Response {
  const out = new Response(res.body, res);
  out.headers.set("x-oa-cache", state);
  out.headers.set("access-control-allow-origin", "*");
  if (cacheControl) out.headers.set("cache-control", cacheControl);
  return out;
}
