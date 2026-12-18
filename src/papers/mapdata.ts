// What the map draws, as pure functions: the browser's map page and the Worker's link-preview card
// both build the same papers, groups and links from it. No DOM, no window.

export interface MapPaper {
  id: string;
  title: string;
  year: number | null;
  /** First author's family name. */
  author: string;
  cited: number;
  /** OpenAlex subfield of the primary topic, e.g. "Cognitive Neuroscience". */
  group: string;
  /** The primary topic itself, finer than the subfield, e.g. "Sleep and Wakefulness Research". */
  topic: string;
  refs: string[];
}

/** Only what the map draws: no abstract or locations, so 50 results stay small. */
export const MAP_SELECT =
  "id,display_name,publication_year,authorships,cited_by_count,primary_topic,referenced_works";

export const shortId = (u: string) => String(u).split("/").pop()!;

export function toMapPaper(w: any, plain: (s: string | null | undefined) => string): MapPaper {
  const first = w.authorships?.[0];
  // A one-word "author" is an organisation or a parsing slip ("Universe", "B."): label by title instead.
  const name = plain(first?.author?.display_name || first?.raw_author_name).trim();
  const family = name.includes(" ") ? name.split(" ").pop()!.replace(/[.,]+$/, "") : "";
  return {
    id: shortId(w.id),
    title: plain(w.display_name) || "Untitled",
    year: w.publication_year ?? null,
    author: family.length > 1 ? family : "",
    cited: w.cited_by_count ?? 0,
    group: w.primary_topic?.subfield?.display_name ?? "",
    topic: w.primary_topic?.display_name ?? "",
    refs: (w.referenced_works ?? []).map(shortId),
  };
}

export const RESULTS = 50;
/** A reference has to be cited by this many results to join the map... */
export const SHARED = 2;
export const MAX_SHARED = 40;
/** ...unless fewer than this many are: then references cited once fill in, most-cited first. */
export const MIN_SHARED = 15;
/** A field smaller than this joins "Other"; one bigger than this share of the map splits by topic. */
export const MIN_GROUP = 3;
export const SPLIT_SHARE = 0.45;
/** Seven named groups; everything else is "Other" (slot 8, grey). */
export const SLOTS = 7;

/**
 * Each paper's group: its subfield, or its topic when one subfield would swallow the map
 * (a focused search puts most papers in one subfield). Groups too small to outline join "Other".
 */
export function groupsOf(papers: MapPaper[]): string[] {
  const tally = (keys: string[]) => {
    const c = new Map<string, number>();
    for (const k of keys) if (k) c.set(k, (c.get(k) ?? 0) + 1);
    return c;
  };
  let keys = papers.map((p) => p.group);
  const [big, n] = [...tally(keys)].sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  if (n > papers.length * SPLIT_SHARE) keys = papers.map((p, i) => (keys[i] === big ? p.topic || big : keys[i]));
  const count = tally(keys);
  return keys.map((k) => ((count.get(k) ?? 0) >= MIN_GROUP ? k : ""));
}

/**
 * The references several results have in common: the field's shared ground. When a search's
 * results share too few (books and essays list no references), the ones cited once fill in,
 * up to the 100 one request can fetch; `keepShared` then keeps the most-cited of them.
 */
export function sharedRefs(results: MapPaper[]): string[] {
  const inResults = new Set(results.map((p) => p.id));
  const count = new Map<string, number>();
  for (const p of results)
    for (const r of new Set(p.refs)) if (!inResults.has(r)) count.set(r, (count.get(r) ?? 0) + 1);
  const ranked = [...count].sort((a, b) => b[1] - a[1]);
  const shared = ranked.filter(([, c]) => c >= SHARED);
  if (shared.length >= MIN_SHARED) return shared.slice(0, MAX_SHARED).map(([id]) => id);
  return ranked.slice(0, 100).map(([id]) => id);
}

/**
 * The fetched references to draw: the most widely shared first, then those cited by the results
 * the search ranked highest. Ranking ties by citations instead would favour generic methods papers
 * (a statistics handbook outranks the history it was used for).
 */
export function keepShared(results: MapPaper[], extra: MapPaper[]): MapPaper[] {
  const count = new Map<string, number>(), rank = new Map<string, number>();
  results.forEach((p, i) => {
    for (const r of new Set(p.refs)) {
      count.set(r, (count.get(r) ?? 0) + 1);
      if (!rank.has(r)) rank.set(r, i);
    }
  });
  const by = (m: Map<string, number>, id: string, none: number) => m.get(id) ?? none;
  return extra
    .sort((a, b) => by(count, b.id, 0) - by(count, a.id, 0) || by(rank, a.id, 1e9) - by(rank, b.id, 1e9) || b.cited - a.cited)
    .slice(0, MAX_SHARED);
}


/** The links between the papers on the map: [citing, cited] index pairs. */
export function edgesOf(papers: MapPaper[]): [number, number][] {
  const index = new Map(papers.map((p, i) => [p.id, i]));
  const edges: [number, number][] = [];
  papers.forEach((p, i) => {
    for (const r of new Set(p.refs)) {
      const j = index.get(r);
      if (j !== undefined && j !== i) edges.push([i, j]);
    }
  });
  return edges;
}

/** A paper's circle: bigger when more cited, on a log scale against the most cited paper shown. */
export function radiusOf(cited: number, top: number): number {
  return 5 + 13 * Math.sqrt(Math.log10(1 + cited) / Math.log10(1 + Math.max(1, top)));
}
