// The site's server: static files from ./dist, the /oa/* OpenAlex proxy, and the link-preview
// cards. One process, one disk cache.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { api } from "./api.ts";
import { DiskCache } from "./cache.ts";
import { PROXIED, oa, ttl, type OaConfig } from "./oa.ts";
import { IMAGE, imageKey, tagsFor } from "./preview.ts";
import { image, withTags } from "./render.ts";
import { serveStatic } from "./static.ts";

export interface Config {
  dist: string;
  cacheDir: string;
  /** What the site is called from outside; preview tags name it, whatever Host the request carries. */
  publicOrigin: string;
  openalexOrigin: string;
  openalexKey?: string;
  cacheBytes?: number;
  /** papersd inside the cluster; /api/* is forwarded to it. */
  papersd?: string;
}

const PREFIX = "/oa/";
/** Pages whose content is in the query string; their preview tags are filled in per request. */
const PREVIEW_PAGES = /^\/papers(\/map|\/read)?\/?$/;
/** A crawler waits only a few seconds for a page. */
const LOOKUP_MS = 2500;

/** Runs one at a time: a card takes a core for a few hundred ms. */
class Queue {
  private tail: Promise<unknown> = Promise.resolve();
  run<T>(f: () => Promise<T>): Promise<T> {
    const p = this.tail.then(f, f);
    this.tail = p.catch(() => {});
    return p;
  }
}

export function makeApp(cfg: Config): { server: Server; cache: DiskCache } {
  const cache = new DiskCache(cfg.cacheDir, cfg.cacheBytes);
  const oaCfg: OaConfig = { origin: cfg.openalexOrigin, key: cfg.openalexKey, cache };
  const renders = new Queue();
  void cache.prune().catch(() => {});

  /** One OpenAlex path as a Response-like for the preview code, answered from the cache when it can be. */
  const get = async (path: string) => {
    const r = await oa(path, oaCfg);
    return new Response(r.body, { status: r.status, headers: { "content-type": r.contentType } });
  };

  /** The card for an /og/*.png URL, from the cache when it is there; drawn and cached when it is not. */
  async function card(url: URL): Promise<{ png: Buffer; seconds: number }> {
    const key = imageKey(url);
    const { value } = await cache.through(key, async () => {
      const { png, seconds } = await renders.run(() => image(new URL(key), get));
      return { body: Buffer.from(png), contentType: "image/png", ttl: seconds, seconds };
    });
    const seconds = "seconds" in value ? value.seconds : 3600;
    return { png: value.body, seconds };
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? "/", cfg.publicOrigin);
    const read = req.method === "GET" || req.method === "HEAD";

    if (url.pathname === "/healthz") return void res.writeHead(200, { "content-type": "text/plain" }).end("ok");

    if (url.pathname === "/api" || url.pathname.startsWith("/api/")) return api(req, res, url, { papersd: cfg.papersd, cache });

    if (url.pathname.startsWith(PREFIX)) {
      if (!read) return void res.writeHead(405, { allow: "GET, HEAD" }).end("GET only");
      const path = url.pathname.slice(PREFIX.length - 1) + url.search;
      if (!PROXIED.test(path)) return void res.writeHead(404).end("Not proxied");
      const r = await oa(path, oaCfg);
      res.writeHead(r.status, {
        "content-type": r.contentType,
        "access-control-allow-origin": "*",
        "x-oa-cache": r.cache,
        "cache-control": r.status === 200 ? `public, max-age=${ttl(path)}` : "no-store",
      });
      return void res.end(req.method === "HEAD" ? undefined : r.body);
    }

    if (read && IMAGE.test(url.pathname)) {
      const { png, seconds } = await card(url);
      res.writeHead(200, { "content-type": "image/png", "cache-control": `public, max-age=${seconds}`, "content-length": png.length });
      return void res.end(req.method === "HEAD" ? undefined : png);
    }

    // A browser opens these pages as they are: the preview tags are for crawlers, and a paper's title costs a lookup.
    if (read && PREVIEW_PAGES.test(url.pathname) && !req.headers["sec-fetch-mode"]) {
      const file = join(cfg.dist, url.pathname.replace(/\/$/, ""), "index.html");
      const html = await readFile(file, "utf8").catch(() => null);
      if (html) {
        const within = (path: string) =>
          Promise.race([get(path), new Promise<Response>((_, no) => setTimeout(() => no(new Error("slow")), LOOKUP_MS))]);
        const tags = await tagsFor(url, within);
        if (tags) {
          // The crawler fetches the image next. Start drawing it now so it is waiting in the cache.
          void card(new URL(tags.image)).catch(() => {});
          const body = Buffer.from(withTags(html, tags));
          res.writeHead(200, { "content-type": "text/html; charset=utf-8", "content-length": body.length, "cache-control": "public, max-age=0, must-revalidate" });
          return void res.end(req.method === "HEAD" ? undefined : body);
        }
      }
    }

    if (!read) return void res.writeHead(405, { allow: "GET, HEAD" }).end("GET only");
    return serveStatic(cfg.dist, req, res, url);
  }

  const server = createServer((req, res) => {
    handle(req, res).catch((e) => {
      console.error(JSON.stringify({ at: "request", url: req.url, error: String(e) }));
      if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain" });
      res.end("Bad gateway");
    });
  });
  server.keepAliveTimeout = 65_000;
  return { server, cache };
}
