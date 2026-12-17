/** Paper search and records. OpenAlex first; Crossref when the visitor's free daily searches run out. */
interface Early {
  API: string;
  DIRECT: string;
  SELECT: string;
  OPEN_LICENSES: string[];
  THIS_YEAR: number;
  DOI: RegExp;
  read(search: string): Query;
  filters(s: Query, withYears?: boolean): string;
  searchPath(s: Query): string;
  yearsPath(s: Query): string;
  take(path: string): Promise<Response> | undefined;
}
/** Set by early.js, which every papers page runs first in its <head>. */
export const early: Early = (window as any).papersEarly;
const { API, DIRECT, SELECT, OPEN_LICENSES, THIS_YEAR } = early;

export interface Author {
  name: string;
  places: string[];
}
export interface Paper {
  id: string;
  title: string;
  year: number | null;
  type: string;
  venue: string;
  authors: Author[];
  authorCount: number;
  cited: number;
  doi: string;
  pmcid: string;
  free: boolean;
  openUrl: string;
  license: string;
  /** In PubMed Central under a licence that allows showing the full text here. */
  here: boolean;
  abstract: string;
  topic: string;
  retracted: boolean;
  references: string[];
  volume: string;
  issue: string;
  pages: string;
}
export interface Query {
  q: string;
  sort: "relevance" | "cited" | "new";
  here: boolean;
  free: boolean;
  theses: boolean;
  from: number | null;
  to: number | null;
  page: number;
}
export interface Results {
  total: number;
  papers: Paper[];
  source: "openalex" | "crossref";
}

export class LimitError extends Error {}

async function get(path: string): Promise<any> {
  const key = "papers:" + path;
  try {
    const hit = sessionStorage.getItem(key);
    if (hit) return JSON.parse(hit);
  } catch {
    /* storage is blocked or full: go to the network */
  }
  // A head script may have started this exact request already; take it, once.
  const started: Map<string, Promise<Response>> | undefined = (window as any).__papersStarted;
  const head = started?.get(path);
  started?.delete(path);
  let res = await (early.take(path) ?? head ?? fetch(API + path));
  // The edge cache's own OpenAlex budget ran out: ask OpenAlex on the visitor's budget instead.
  if (res.status === 429 && API !== DIRECT) res = await fetch(DIRECT + path);
  if (res.status === 429) throw new LimitError();
  if (!res.ok) throw new Error(`OpenAlex answered ${res.status}`);
  const data = await res.json();
  try {
    sessionStorage.setItem(key, JSON.stringify(data));
  } catch {
    /* same */
  }
  return data;
}

/** Titles and abstracts arrive with stray markup and entities. DOMParser runs no scripts. */
export function plain(html: string | null | undefined): string {
  if (!html) return "";
  return (
    new DOMParser().parseFromString(html, "text/html").body.textContent ?? ""
  )
    .replace(/\s+/g, " ")
    .trim();
}

export function safeUrl(url: string | null | undefined): string {
  return url && /^https?:\/\//i.test(url) ? url : "";
}

function abstractOf(index: Record<string, number[]> | null): string {
  if (!index) return "";
  const words: string[] = [];
  for (const [word, spots] of Object.entries(index))
    for (const at of spots) words[at] = word;
  return plain(words.join(" ")).replace(
    /^(abstract|summary)[:.\s]+(?=[A-Z])/i,
    ""
  );
}

function toPaper(w: any): Paper {
  const oa = w.best_oa_location;
  const pmc = String(w.ids?.pmcid ?? "").match(/(\d+)\/?$/);
  const b = w.biblio ?? {};
  return {
    id: String(w.id).split("/").pop()!,
    title: plain(w.display_name) || "Untitled",
    year: w.publication_year ?? null,
    type: w.type ?? "",
    venue: plain(w.primary_location?.source?.display_name),
    authors: (w.authorships ?? []).map((a: any) => ({
      name: plain(a.author?.display_name || a.raw_author_name),
      places: (a.institutions ?? []).map((i: any) => plain(i.display_name)),
    })),
    authorCount: (w.authorships ?? []).length,
    cited: w.cited_by_count ?? 0,
    doi: String(w.doi ?? "").replace(/^https?:\/\/doi\.org\//, ""),
    pmcid: pmc ? "PMC" + pmc[1] : "",
    free: !!w.open_access?.is_oa,
    openUrl:
      safeUrl(oa?.pdf_url) ||
      safeUrl(oa?.landing_page_url) ||
      safeUrl(w.open_access?.oa_url),
    license: oa?.license ?? "",
    here: !!pmc && OPEN_LICENSES.includes(oa?.license),
    abstract: abstractOf(w.abstract_inverted_index),
    topic: w.primary_topic?.display_name ?? "",
    retracted: !!w.is_retracted,
    references: (w.referenced_works ?? []).map(
      (r: string) => r.split("/").pop()!
    ),
    volume: b.volume ?? "",
    issue: b.issue ?? "",
    pages: b.first_page
      ? b.last_page && b.last_page !== b.first_page
        ? `${b.first_page}–${b.last_page}`
        : b.first_page
      : "",
  };
}

export async function search(s: Query): Promise<Results> {
  try {
    const d = await get(early.searchPath(s));
    return {
      total: d.meta.count,
      papers: d.results.map(toPaper),
      source: "openalex",
    };
  } catch (e) {
    if (!(e instanceof LimitError)) throw e;
    return crossref(s);
  }
}

/** Papers per year for the whole search, ignoring the year filter so the chart keeps its context. */
export async function years(s: Query): Promise<Map<number, number>> {
  const d = await get(early.yearsPath(s));
  return new Map(
    d.group_by
      .map((g: any) => [Number(g.key), g.count])
      .filter(([y]: number[]) => y > 1400 && y <= THIS_YEAR)
  );
}

async function crossref(s: Query): Promise<Results> {
  const f = [];
  if (s.theses) f.push("type:dissertation");
  if (s.from) f.push(`from-pub-date:${s.from}`);
  if (s.to) f.push(`until-pub-date:${s.to}`);
  const sort =
    s.sort === "cited"
      ? "&sort=is-referenced-by-count"
      : s.sort === "new"
        ? "&sort=published"
        : "";
  const res = await fetch(
    `https://api.crossref.org/works?query=${encodeURIComponent(s.q)}&rows=20&offset=${(s.page - 1) * 20}${sort}${f.length ? "&filter=" + f.join(",") : ""}`
  );
  if (!res.ok) throw new Error(`Crossref answered ${res.status}`);
  const { message } = await res.json();
  return {
    total: message["total-results"],
    source: "crossref",
    papers: message.items.map(
      (i: any): Paper => ({
        id: "doi:" + i.DOI,
        title: plain(i.title?.[0]) || "Untitled",
        year: i.issued?.["date-parts"]?.[0]?.[0] ?? null,
        type: i.type ?? "",
        venue: plain(i["container-title"]?.[0]),
        authors: (i.author ?? []).map((a: any) => ({
          name: plain([a.given, a.family ?? a.name].filter(Boolean).join(" ")),
          places: [],
        })),
        authorCount: (i.author ?? []).length,
        cited: i["is-referenced-by-count"] ?? 0,
        doi: i.DOI,
        pmcid: "",
        free: false,
        openUrl: "",
        license: "",
        here: false,
        abstract: plain(i.abstract),
        topic: "",
        retracted: false,
        references: [],
        volume: i.volume ?? "",
        issue: i.issue ?? "",
        pages: i.page ?? "",
      })
    ),
  };
}

export async function paper(id: string): Promise<Paper> {
  return toPaper(
    await get(
      `/works/${encodeURIComponent(id).replace(/%2F/g, "/").replace(/%3A/g, ":")}`
    )
  );
}

/** Enough to name, link and place a neighbouring paper; no abstract, so a page of them stays small. */
const LINK_SELECT =
  "id,doi,display_name,publication_year,type,primary_location,authorships,cited_by_count,biblio";

/** The most-cited papers that cite this one, and how many cite it in all. */
export async function citing(
  id: string,
  n = 20
): Promise<{ total: number; papers: Paper[] }> {
  const d = await get(
    `/works?filter=cites:${id}&sort=cited_by_count:desc&per-page=${n}&select=${LINK_SELECT}`
  );
  return { total: d.meta.count, papers: d.results.map(toPaper) };
}

/** The papers in a reference list, 100 IDs to a request (the most OpenAlex ORs in one filter), up to 200. */
export async function byIds(ids: string[]): Promise<Paper[]> {
  const batches = [];
  for (let i = 0; i < Math.min(ids.length, 200); i += 100)
    batches.push(
      get(
        `/works?filter=openalex:${ids.slice(i, i + 100).join("|")}&per-page=100&select=${LINK_SELECT}`
      )
    );
  return (await Promise.all(batches)).flatMap((d) => d.results.map(toPaper));
}

const TYPES: Record<string, string> = {
  dissertation: "Thesis",
  preprint: "Preprint",
  review: "Review",
  book: "Book",
  "book-chapter": "Book chapter",
  dataset: "Dataset",
  editorial: "Editorial",
  letter: "Letter",
  report: "Report",
};
export const typeName = (t: string) => TYPES[t] ?? "";

export function byline(p: Paper, max = 3): string {
  const names = p.authors.slice(0, max).map((a) => a.name);
  const more = p.authorCount - names.length;
  return (
    names.join(", ") +
    (more > 0 ? ` and ${more.toLocaleString("en")} more` : "")
  );
}

/** APA 7 reference. */
export function cite(p: Paper): string {
  const short = p.authors.map((a) => {
    const parts = a.name.split(" ");
    const last = parts.pop()!;
    return parts.length
      ? `${last}, ${parts.map((x) => x[0]?.toUpperCase() + ".").join(" ")}`
      : last;
  });
  const who =
    short.length > 20
      ? `${short.slice(0, 19).join(", ")}, … ${short.at(-1)}`
      : short.length > 1
        ? `${short.slice(0, -1).join(", ")}, & ${short.at(-1)}`
        : (short[0] ?? "");
  const where = p.venue
    ? ` ${p.venue}${p.volume ? `, ${p.volume}` : ""}${p.issue ? `(${p.issue})` : ""}${p.pages ? `, ${p.pages}` : ""}.`
    : "";
  const title = /[.?!]$/.test(p.title) ? p.title : p.title + ".";
  return `${who ? who + (who.endsWith(".") ? "" : ".") + " " : ""}(${p.year ?? "n.d."}). ${title}${where}${p.doi ? ` https://doi.org/${p.doi}` : ""}`;
}

/* ---- The map: search results, the papers they share in their references, and the links between them ---- */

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
const MAP_SELECT =
  "id,display_name,publication_year,authorships,cited_by_count,primary_topic,referenced_works";

const shortId = (u: string) => String(u).split("/").pop()!;

function toMapPaper(w: any): MapPaper {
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

/** The first `n` results of a search, with their reference lists. */
export async function mapSearch(s: Query, n = 50): Promise<MapPaper[]> {
  const d = await get(
    `/works?search=${encodeURIComponent(s.q)}${early.filters(s)}&per-page=${n}&select=${MAP_SELECT}`
  );
  return d.results.map(toMapPaper);
}

/** Up to 100 papers by OpenAlex ID, in one request. */
export async function mapWorks(ids: string[]): Promise<MapPaper[]> {
  if (!ids.length) return [];
  const d = await get(
    `/works?filter=openalex:${ids.slice(0, 100).join("|")}&per-page=100&select=${MAP_SELECT}`
  );
  return d.results.map(toMapPaper);
}
