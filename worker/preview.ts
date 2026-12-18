// What a link preview says about a search or a paper: the lookups and the tag values. No Worker-only
// imports, so Node can test it.
import type { Field } from "../og/card.ts";

export type Fetcher = (path: string) => Promise<Response>;

/** A search term as a preview may show it: trimmed, one line, short. Null when nothing is left. */
export function cleanQuery(raw: string | null): string | null {
  const q = (raw ?? "").replace(/[\u0000-\u001f\u007f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
  return q || null;
}

/** Search settings that change what a search matches; the preview's count is only right without them. */
const FILTERS = ["here", "free", "theses", "from", "to"];
/** The query-string settings a shared link keeps; the rest is dropped from the preview's URLs. */
const KEPT = ["q", ...FILTERS, "sort", "view"];

export const filtered = (p: URLSearchParams) => FILTERS.some((k) => p.has(k));

/** The URL a preview names for this request: the recognised settings only, in a fixed order. */
export function keep(p: URLSearchParams): string {
  const out = new URLSearchParams();
  for (const k of KEPT) {
    if (!p.has(k)) continue;
    out.set(k, k === "q" ? (cleanQuery(p.get("q")) ?? "") : (p.get(k) ?? "").slice(0, 20));
  }
  const s = out.toString();
  return s ? "?" + s : "";
}

/** The ID forms the reader opens: an OpenAlex work ID or a DOI. Null for anything else. */
export function cleanWorkId(raw: string | null): string | null {
  const id = (raw ?? "").trim();
  if (/^W\d+$/i.test(id)) return id.toUpperCase();
  if (/^doi:10\.\d{4,}\/[^\s?#]+$/i.test(id) && id.length < 200) return id;
  return null;
}

/** OpenAlex titles carry stray markup and entities (CO<sub>2</sub>, &amp;); the card shows plain text. */
export function plain(s: string | null | undefined): string {
  return (s ?? "")
    .replace(/<[^>]*>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|apos|nbsp);/g, (_, e) => ({ amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'", nbsp: " " })[e as string]!)
    .replace(/\s+/g, " ")
    .trim();
}

/** The card's fonts cover Latin only. Drops what they cannot draw; null when little would be left. */
export function drawable(s: string): string | null {
  const keep = [...s].filter((c) => {
    const n = c.codePointAt(0)!;
    return n <= 0x24f || (n >= 0x2010 && n <= 0x2027) || (n >= 0x2030 && n <= 0x203a) || n === 0x20ac;
  });
  const out = keep.join("").replace(/\s+/g, " ").trim();
  return out && keep.length >= [...s].length * 0.7 ? out : null;
}

interface Work {
  display_name?: string;
  publication_year?: number | null;
  authorships?: { author?: { display_name?: string } }[];
}

export function byline(w: Work): string {
  const names = (w.authorships ?? []).map((a) => a.author?.display_name).filter((n): n is string => !!n);
  const who = names.length > 3 ? `${names.slice(0, 3).join(", ")} et al.` : names.join(", ");
  return [who, w.publication_year].filter(Boolean).join(" · ");
}

async function json<T>(get: Fetcher, path: string): Promise<T | null> {
  try {
    const res = await get(path);
    return res.status === 200 ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

const workPath = (id: string) => `/works/${encodeURI(id)}?select=display_name,publication_year,authorships`;

export async function paperOf(get: Fetcher, id: string): Promise<Work | null> {
  const w = await json<Work>(get, workPath(id));
  return w?.display_name && plain(w.display_name) ? { ...w, display_name: plain(w.display_name) } : null;
}

/** What a search matched, from one OpenAlex request: the total and its biggest fields. */
export async function matchesOf(get: Fetcher, q: string): Promise<{ total: number; fields: Field[] } | null> {
  const r = await json<{ meta?: { count?: number }; group_by?: { key_display_name: string; count: number }[] }>(
    get,
    `/works?search=${encodeURIComponent(q)}&group_by=primary_topic.subfield.id&per-page=6`
  );
  if (!r || typeof r.meta?.count !== "number") return null;
  return { total: r.meta.count, fields: (r.group_by ?? []).map((g) => ({ name: g.key_display_name, count: g.count })) };
}

export interface Tags {
  title: string;
  description?: string;
  url: string;
  image: string;
}

/** What /papers/, /papers/map/ and /papers/read/ should say about this request, or null to leave the page alone. */
export async function tagsFor(url: URL, get: Fetcher): Promise<Tags | null> {
  const path = url.pathname.replace(/\/$/, "");
  const here = (search: string) => url.origin + url.pathname + search;
  if (path === "/papers/read") {
    const id = cleanWorkId(url.searchParams.get("id"));
    if (!id) return null;
    const w = await paperOf(get, id);
    const q = `?id=${encodeURIComponent(id)}`;
    return {
      title: w ? `${w.display_name} · University Papers` : "Paper · University Papers",
      description: w ? byline(w) || undefined : undefined,
      url: here(q),
      image: `${url.origin}/og/paper.png${q}`,
    };
  }
  const q = cleanQuery(url.searchParams.get("q"));
  if (!q) return null;
  const map = path === "/papers/map";
  // The image carries the query, and a flag when settings change the count, so one card is made per meaning.
  const image = `?q=${encodeURIComponent(q)}${filtered(url.searchParams) ? "&filtered=1" : ""}`;
  return {
    title: `${q} · ${map ? "Map" : "Search"} · University Papers`,
    url: here(keep(url.searchParams)),
    image: `${url.origin}/og/${map ? "map" : "search"}.png${image}`,
  };
}

export const IMAGE = /^\/og\/(paper|search|map)\.png$/;

/** The one cache key for an image request: cleaned parameters only, so junk parameters cannot force new renders. */
export function imageKey(url: URL): string {
  const kind = IMAGE.exec(url.pathname)![1];
  const base = `${url.origin}/og/${kind}.png`;
  if (kind === "paper") {
    const id = cleanWorkId(url.searchParams.get("id"));
    return id ? `${base}?id=${encodeURIComponent(id)}` : base;
  }
  const q = cleanQuery(url.searchParams.get("q"));
  return q ? `${base}?q=${encodeURIComponent(q)}${url.searchParams.has("filtered") ? "&filtered=1" : ""}` : base;
}
