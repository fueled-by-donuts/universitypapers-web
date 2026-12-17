// Inlined at the top of every papers page's <head> as a classic script.
// It owns how a search URL becomes OpenAlex requests, and on a search page it starts those
// requests right away instead of waiting for the page's module scripts to download.
// openalex.ts reads everything from window.papersEarly, so the two can't drift apart.
(() => {
  const SELECT =
    "id,doi,ids,display_name,publication_year,type,primary_location,best_oa_location,open_access,authorships,cited_by_count,is_retracted,primary_topic,biblio,abstract_inverted_index";
  const OPEN_LICENSES = [
    "cc-by",
    "cc-by-nc",
    "cc-by-nc-nd",
    "cc-by-nc-sa",
    "cc-by-sa",
    "cc-by-nd",
    "public-domain",
  ];
  const THIS_YEAR = new Date().getFullYear();
  const DOI = /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,}\/\S+)$/i;

  function read(search) {
    const u = new URLSearchParams(search);
    const year = (k) => {
      const v = Number(u.get(k));
      return v >= 1400 && v <= 2100 ? Math.floor(v) : null;
    };
    const sort = u.get("sort");
    return {
      q: (u.get("q") ?? "").trim(),
      sort: sort === "cited" || sort === "new" ? sort : "relevance",
      here: u.has("here"),
      free: u.has("free"),
      theses: u.has("theses"),
      from: year("from"),
      to: year("to"),
      page: Math.min(500, Math.max(1, Math.floor(Number(u.get("page"))) || 1)),
    };
  }

  function filters(s, withYears = true) {
    const f = [];
    if (s.here)
      f.push("has_pmcid:true", `best_oa_location.license:${OPEN_LICENSES.join("|")}`);
    else if (s.free) f.push("is_oa:true");
    if (s.theses) f.push("type:dissertation");
    if (withYears && (s.from || s.to))
      f.push(`publication_year:${s.from ?? 1400}-${s.to ?? THIS_YEAR}`);
    return f.length ? `&filter=${f.join(",")}` : "";
  }

  function searchPath(s) {
    const sort =
      s.sort === "cited"
        ? "&sort=cited_by_count:desc"
        : s.sort === "new"
          ? "&sort=publication_date:desc"
          : "";
    return `/works?search=${encodeURIComponent(s.q)}${filters(s)}${sort}&per-page=20&page=${s.page}&select=${SELECT}`;
  }

  function yearsPath(s) {
    return `/works?search=${encodeURIComponent(s.q)}${filters(s, false)}&group_by=publication_year&per-page=200`;
  }

  const DIRECT = "https://api.openalex.org";
  // On the live domain the Worker answers /oa/* from Cloudflare's cache in front of OpenAlex.
  const API = /(^|\.)universitypapers\.ai$/.test(location.hostname) ? location.origin + "/oa" : DIRECT;
  const started = new Map();
  /** The response promise for a request this script already started, handed out once. */
  function take(path) {
    const r = started.get(path);
    started.delete(path);
    return r;
  }

  window.papersEarly = { API, DIRECT, SELECT, OPEN_LICENSES, THIS_YEAR, DOI, read, filters, searchPath, yearsPath, take };

  if (location.pathname !== "/papers/") return;
  const s = read(location.search);
  if (!s.q || DOI.test(s.q)) return;
  for (const path of [searchPath(s), yearsPath(s)]) {
    try {
      if (sessionStorage.getItem("papers:" + path)) continue;
    } catch {
      /* storage is blocked: fetch anyway */
    }
    const r = fetch(API + path);
    r.catch(() => {}); // the page reports failures when it takes the request
    started.set(path, r);
  }
})();
