// /oa/*: a GET-only proxy to OpenAlex with a disk cache in front. A cached answer costs OpenAlex
// nothing, so a popular search is paid for once per lifetime instead of once per visitor.
// Only 200s are cached; anything else passes through, and a 429 is retried by the browser against
// OpenAlex directly, on the visitor's own budget.
import type { DiskCache } from "./cache.ts";

export interface OaConfig {
  origin: string; // https://api.openalex.org, or a stand-in in tests
  key?: string;
  cache: DiskCache;
}

export interface OaResult {
  status: number;
  body: Buffer;
  contentType: string;
  cache: "HIT" | "MISS" | "BYPASS";
}

/** Seconds a 200 may be served from cache. Searches drift as OpenAlex adds papers. */
export function ttl(path: string): number {
  if (/^\/works\/[^/?]+(\?|$)/.test(path)) return 7 * 86400; // one paper by ID
  if (path.includes("search=")) return 6 * 3600;
  return 86400; // filtered lists: references, citations, papers by ID
}

/** The /works paths the proxy forwards. */
export const PROXIED = /^\/works(\/|\?|$)/;

export async function oa(path: string, cfg: OaConfig): Promise<OaResult> {
  const { value, hit } = await cfg.cache.through(path, async () => {
    const headers: Record<string, string> = { accept: "application/json" };
    if (cfg.key) headers.authorization = `Bearer ${cfg.key}`;
    const res = await fetch(cfg.origin + path, { headers, signal: AbortSignal.timeout(15_000) });
    return {
      status: res.status,
      body: Buffer.from(await res.arrayBuffer()),
      contentType: res.headers.get("content-type") ?? "application/json",
      ttl: res.status === 200 ? ttl(path) : 0,
    };
  });
  const status = "status" in value ? value.status : 200;
  return { status, body: value.body, contentType: value.contentType, cache: hit ? "HIT" : status === 200 ? "MISS" : "BYPASS" };
}
