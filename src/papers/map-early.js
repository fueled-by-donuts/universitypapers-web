// Inlined in the map page's <head>: starts the map's first OpenAlex request before the page's
// module scripts download. openalex.ts takes the response by its path; if the paths ever
// differed it would simply fetch again. tests/map-early.test.ts keeps the two in step.
(() => {
  const u = new URLSearchParams(location.search);
  const q = (u.get("q") ?? "").trim();
  if (!q) return;
  const year = (k) => {
    const v = Number(u.get(k));
    return v >= 1400 && v <= 2100 ? Math.floor(v) : null;
  };
  const from = year("from"), to = year("to");
  const f = [];
  if (u.has("here"))
    f.push(
      "has_pmcid:true",
      "best_oa_location.license:cc-by|cc-by-nc|cc-by-nc-nd|cc-by-nc-sa|cc-by-sa|cc-by-nd|public-domain"
    );
  else if (u.has("free")) f.push("is_oa:true");
  if (u.has("theses")) f.push("type:dissertation");
  if (from || to) f.push(`publication_year:${from ?? 1400}-${to ?? new Date().getFullYear()}`);
  const path =
    `/works?search=${encodeURIComponent(q)}${f.length ? `&filter=${f.join(",")}` : ""}` +
    "&per-page=50&select=id,display_name,publication_year,authorships,cited_by_count,primary_topic,referenced_works";
  try {
    if (sessionStorage.getItem("papers:" + path)) return;
  } catch {
    /* storage blocked: fetch anyway */
  }
  const r = fetch((window.papersEarly?.API ?? "https://api.openalex.org") + path);
  r.catch(() => {});
  (window.__papersStarted ??= new Map()).set(path, r);
})();
