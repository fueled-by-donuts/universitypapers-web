// The link-preview card for an /og/*.png URL, and the preview tags for the pages whose content
// is in the query string.
import { render, type Card } from "../og/card.ts";
import { drawGraph } from "../og/graph.ts";
import { assets } from "../og/node-assets.ts";
import { IMAGE, byline, cleanQuery, cleanWorkId, drawable, mapOf, paperOf, type Fetcher, type Tags } from "./preview.ts";

type Kind = "paper" | "search" | "map";

/** The PNG for /og/<kind>.png. A failed lookup gives the site card briefly, so it is retried soon. */
export async function image(url: URL, get: Fetcher): Promise<{ png: Uint8Array; seconds: number }> {
  const kind = IMAGE.exec(url.pathname)![1] as Kind;
  let card: Card | null = null;
  let seconds = 6 * 3600;
  if (kind === "paper") {
    const id = cleanWorkId(url.searchParams.get("id"));
    const w = id && (await paperOf(get, id));
    const title = w && drawable(w.display_name!);
    if (w && title) {
      card = { kind: "paper", title, byline: drawable(byline(w)) ?? "" };
      seconds = 7 * 86400;
    }
  } else {
    const raw = cleanQuery(url.searchParams.get("q"));
    const q = raw && drawable(raw);
    if (q) {
      const m = url.searchParams.has("filtered") ? null : await mapOf(get, raw);
      const graph = m && drawGraph(m.papers, m.results, 680, 550);
      card = { kind: "query", label: kind === "map" ? "Map" : "Search", q, graph };
      if (!graph && !url.searchParams.has("filtered")) seconds = 60;
    }
  }
  if (!card) return { png: await render({ kind: "site" }, assets), seconds: 60 };
  return { png: await render(card, assets), seconds };
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** The page's own HTML with its title, description, URL and preview image replaced. */
export function withTags(html: string, t: Tags): string {
  const meta = (attr: "property" | "name", name: string, value: string | undefined) => (doc: string) =>
    value === undefined
      ? doc
      : doc.replace(
          new RegExp(`(<meta ${attr}="${name}" content=")[^"]*(")`),
          (_, a: string, b: string) => a + esc(value) + b
        );
  const steps = [
    (doc: string) => doc.replace(/(<title>)[^<]*(<\/title>)/, (_, a: string, b: string) => a + esc(t.title) + b),
    meta("property", "og:title", t.title),
    meta("property", "og:description", t.description),
    meta("name", "description", t.description),
    meta("property", "og:url", t.url),
    meta("property", "og:image", t.image),
    meta("property", "og:image:alt", t.title),
    meta("name", "twitter:image", t.image),
  ];
  return steps.reduce((doc, f) => f(doc), html);
}
