// Serves the static site, and answers /oa/* from Cloudflare's edge cache in front of OpenAlex.
// A cached answer costs OpenAlex nothing, so a popular search is paid for once per edge
// location and lifetime instead of once per visitor. On a miss the Worker asks OpenAlex,
// with OPENALEX_KEY when that secret is set. Anything but a 200 is passed through uncached;
// on a 429 the browser retries OpenAlex directly, on the visitor's own budget.

import { image, withTags } from "./og.ts";
import { IMAGE, imageKey, tagsFor } from "./preview.ts";

interface Env {
  ASSETS: { fetch(req: Request): Promise<Response> };
  OPENALEX_KEY?: string;
  OPENALEX_ORIGIN?: string; // tests point this at a local stand-in
}

type Ctx = { waitUntil(p: Promise<unknown>): void };
const PREFIX = "/oa/";

/** Seconds a 200 may be served from cache. Searches drift as OpenAlex adds papers. */
export function ttl(path: string): number {
  if (/^\/works\/[^/?]+(\?|$)/.test(path)) return 7 * 86400; // one paper by ID
  if (path.includes("search=")) return 6 * 3600;
  return 86400; // filtered lists: references, citations, papers by ID
}

/** One OpenAlex path, answered from the edge cache when it can be. The /oa/* route and the previews both come through here. */
async function oa(path: string, origin: string, env: Env, ctx: Ctx): Promise<Response> {
  // The cache key is the public path, so one entry serves everyone; the key travels in a header.
  const cache = (caches as unknown as { default: Cache }).default;
  const cacheKey = new Request(origin + PREFIX + path.slice(1));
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
}

/** Pages whose content is in the query string; the Worker fills in their preview tags. */
const PREVIEW_PAGES = /^\/papers(\/map|\/read)?\/?$/;
/** A crawler waits only a few seconds for a page. */
const LOOKUP_MS = 2500;

/** The card for an /og/*.png URL, from the edge cache when it is there; drawn and cached when it is not. */
async function cardFor(url: URL, env: Env, ctx: Ctx): Promise<Response> {
  const cache = (caches as unknown as { default: Cache }).default;
  const key = new Request(imageKey(url));
  const hit = await cache.match(key);
  if (hit) return hit;
  const { png, seconds } = await image(new URL(key.url), (p) => oa(p, url.origin, env, ctx));
  const res = new Response(png as unknown as BodyInit, { headers: { "content-type": "image/png", "cache-control": `public, max-age=${seconds}` } });
  ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

export default {
  async fetch(req: Request, env: Env, ctx: Ctx) {
    const url = new URL(req.url);
    const within = (path: string) => {
      const get = oa(path, url.origin, env, ctx);
      return Promise.race([get, new Promise<Response>((_, no) => setTimeout(() => no(new Error("slow")), LOOKUP_MS))]);
    };

    const read = req.method === "GET" || req.method === "HEAD";
    if (read && IMAGE.test(url.pathname)) return cardFor(url, env, ctx);

    if (read && PREVIEW_PAGES.test(url.pathname)) {
      const page = await env.ASSETS.fetch(req);
      // A browser opens the page as it is: the preview tags are for crawlers, and a paper's title costs a lookup.
      if (req.headers.has("sec-fetch-mode")) return page;
      if (!page.ok || !(page.headers.get("content-type") ?? "").includes("text/html")) return page;
      const tags = await tagsFor(url, within);
      if (!tags) return page;
      // The crawler fetches the image next. Start drawing it now so it is waiting in the cache.
      ctx.waitUntil(cardFor(new URL(tags.image), env, ctx).then((r) => r.arrayBuffer()));
      return withTags(page, tags);
    }

    if (!url.pathname.startsWith(PREFIX)) return env.ASSETS.fetch(req);
    if (req.method !== "GET") return new Response("GET only", { status: 405 });

    const path = url.pathname.slice(PREFIX.length - 1) + url.search;
    if (!/^\/works(\/|\?|$)/.test(path)) return new Response("Not proxied", { status: 404 });
    return oa(path, url.origin, env, ctx);
  },
};

function withHeaders(res: Response, state: string, cacheControl?: string): Response {
  const out = new Response(res.body, res);
  out.headers.set("x-oa-cache", state);
  out.headers.set("access-control-allow-origin", "*");
  if (cacheControl) out.headers.set("cache-control", cacheControl);
  return out;
}
