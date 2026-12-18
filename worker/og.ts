// Link previews for the pages whose content lives in the query string. The static HTML is the same
// for every search and every paper, and a crawler runs no JavaScript, so the Worker answers those
// pages with the preview tags filled in, and renders the card they point to.
import { render, type Card } from "../og/card.ts";
import { assets } from "./assets.ts";
import { byline, cleanQuery, cleanWorkId, matchesOf, paperOf, type Fetcher, type Tags } from "./preview.ts";

type Kind = "paper" | "search" | "map";
export const IMAGE = /^\/og\/(paper|search|map)\.png$/;

/** The PNG for /og/<kind>.png. A failed lookup gives the site card briefly, so it is retried soon. */
export async function image(url: URL, get: Fetcher): Promise<{ png: Uint8Array; seconds: number }> {
  const kind = IMAGE.exec(url.pathname)![1] as Kind;
  let card: Card | null = null;
  let seconds = 6 * 3600;
  if (kind === "paper") {
    const id = cleanWorkId(url.searchParams.get("id"));
    const w = id && (await paperOf(get, id));
    if (w) {
      card = { kind: "paper", title: w.display_name!, byline: byline(w) };
      seconds = 7 * 86400;
    }
  } else {
    const q = cleanQuery(url.searchParams.get("q"));
    if (q) {
      const m = await matchesOf(get, q);
      card = { kind: "query", label: kind === "map" ? "Map" : "Search", q, total: m?.total ?? null, fields: m?.fields ?? [] };
      if (!m) seconds = 60;
    }
  }
  if (!card) return { png: await render({ kind: "site" }, assets), seconds: 60 };
  return { png: await render(card, assets), seconds };
}

/** The page's own HTML with its title, description, canonical-ish URL and preview image replaced. */
export function withTags(page: Response, t: Tags): Response {
  const set = (selector: string, value: string | undefined, attr = "content") => ({
    selector,
    handler: { element: (e: Element) => value !== undefined && e.setAttribute(attr, value) },
  });
  const rules = [
    set('meta[property="og:title"]', t.title),
    set('meta[property="og:description"]', t.description),
    set('meta[name="description"]', t.description),
    set('meta[property="og:url"]', t.url),
    set('meta[property="og:image"]', t.image),
    set('meta[property="og:image:alt"]', t.title),
    set('meta[name="twitter:image"]', t.image),
  ];
  let rw = new HTMLRewriter().on("title", { element: (e) => void e.setInnerContent(t.title) });
  for (const r of rules) rw = rw.on(r.selector, r.handler);
  return rw.transform(page);
}

