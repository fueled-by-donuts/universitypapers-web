import { mapSearch, mapWorks, type MapPaper, type Query } from "./openalex";
import { layout } from "./layout";
import { timeline } from "./timeline";

/** Which view is showing: the field map (default) or the timeline. Kept in the address. */
const viewOf = () => (new URLSearchParams(location.search).get("view") === "timeline" ? "timeline" : "map");

/**
 * The map of a search: its results, plus the papers several of them cite, grouped by field.
 * The results are drawn the moment they land; the shared references follow in one more request.
 */
const NS = "http://www.w3.org/2000/svg";
const RESULTS = 50;
/** A reference has to be cited by this many results to join the map... */
const SHARED = 2;
const MAX_SHARED = 40;
/** ...unless fewer than this many are: then references cited once fill in, most-cited first. */
const MIN_SHARED = 15;
/** A field smaller than this joins "Other"; one bigger than this share of the map splits by topic. */
const MIN_GROUP = 3;
const SPLIT_SHARE = 0.45;
/** Seven named groups; everything else is "Other" (slot 8, grey). */
const SLOTS = 7;
const LABELS = 16;

const $ = <T extends Element>(s: string) => document.querySelector<T>(s)!;

function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  ...children: (Node | string)[]
): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  e.append(...children);
  return e;
}

export function readQuery(search: string): Query {
  const u = new URLSearchParams(search);
  const year = (k: string) => {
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
    page: 1,
  };
}

const times: Record<string, number> = {};
(window as any).__mapTimes = times;
const mark = (k: string) => (times[k] = Math.round(performance.now()));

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

/** Group names keep their colour for the life of the page while they stay on the map. */
const slots = new Map<string, number>();
function slotsFor(keys: string[]) {
  const count = new Map<string, number>();
  for (const k of keys) if (k) count.set(k, (count.get(k) ?? 0) + 1);
  for (const g of [...slots.keys()]) if (!count.has(g)) slots.delete(g);
  const taken = new Set(slots.values());
  for (const [g] of [...count].sort((a, b) => b[1] - a[1])) {
    if (slots.has(g)) continue;
    const free = [...Array(SLOTS).keys()].find((i) => !taken.has(i));
    if (free === undefined) break;
    slots.set(g, free);
    taken.add(free);
  }
}
const slotName = (g: number) => [...slots].find(([, i]) => i === g)?.[0] ?? "Other";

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
function keepShared(results: MapPaper[], extra: MapPaper[]): MapPaper[] {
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

/**
 * Fetch a search's map data ahead of a visit, for the search page to call when the pointer heads
 * for "Map view". Both answers land in the session cache, so the map draws without waiting.
 */
const warmed = new Set<string>();
export function prefetchMap(s: Query) {
  const key = JSON.stringify({ ...s, sort: "", page: 1 });
  if (warmed.has(key)) return;
  warmed.add(key);
  mapSearch(s, RESULTS)
    .then((r) => mapWorks(sharedRefs(r)))
    .catch(() => warmed.delete(key));
}

export async function open() {
  const s = readQuery(location.search);
  const status = $("#m-status");
  const list = $<HTMLAnchorElement>("#m-list");
  list.href = import.meta.env.BASE_URL + "papers/" + location.search;
  if (!s.q) {
    status.textContent = "Search for something first, then open its map.";
    return;
  }
  $("#m-title").textContent = s.q;
  markView();
  document.title = `${s.q} · Map · Papers`;
  status.textContent = "Mapping…";

  let results: MapPaper[];
  try {
    results = await mapSearch(s, RESULTS);
  } catch {
    status.textContent = "The search service didn't answer. Check your connection, then try again.";
    return;
  }
  mark("results");
  if (!results.length) {
    status.textContent = "Nothing matched. Try fewer words, or remove a filter.";
    return;
  }
  const inResults = new Set(results.map((p) => p.id));
  let view = draw(results, inResults, null);
  mark("drawn");
  status.textContent = `${results.length} results. Finding the papers they share…`;

  let extra: MapPaper[] = [];
  try {
    extra = keepShared(results, await mapWorks(sharedRefs(results)));
  } catch {
    /* the map of the results alone still stands */
  }
  mark("shared");
  if (extra.length) {
    const all = results.concat(extra);
    view = draw(all, inResults, view);
    mark("redrawn");
  }
  const all = extra.length ? results.concat(extra) : results;
  for (const a of document.querySelectorAll<HTMLAnchorElement>(".m-views a")) {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      const u = new URL(location.href);
      if (a.dataset.view === "timeline") u.searchParams.set("view", "timeline");
      else u.searchParams.delete("view");
      history.replaceState(null, "", u);
      markView();
      // Papers glide from one view to the other; the new view starts framed whole.
      view = draw(all, inResults, { ...view, vb: view.home });
    });
  }
  const links = view.edges;
  status.textContent =
    `${results.length} results and ${extra.length} papers they cite, ` +
    `${links} ${links === 1 ? "citation" : "citations"} between them.`;
}

function markView() {
  for (const a of document.querySelectorAll<HTMLAnchorElement>(".m-views a")) {
    const u = new URL(location.href);
    if (a.dataset.view === "timeline") u.searchParams.set("view", "timeline");
    else u.searchParams.delete("view");
    a.href = u.pathname + u.search;
    a.setAttribute("aria-current", String(a.dataset.view === viewOf()));
  }
}

interface View {
  pos: Map<string, [number, number]>;
  vb: { x: number; y: number; w: number; h: number };
  home: { x: number; y: number; w: number; h: number };
  edges: number;
}

function draw(papers: MapPaper[], inResults: Set<string>, before: View | null): View {
  const index = new Map(papers.map((p, i) => [p.id, i]));
  const edges: [number, number][] = [];
  papers.forEach((p, i) => {
    for (const r of new Set(p.refs)) {
      const j = index.get(r);
      if (j !== undefined && j !== i) edges.push([i, j]);
    }
  });
  const top = Math.max(1, ...papers.map((p) => p.cited));
  const keys = groupsOf(papers);
  slotsFor(keys);
  const nodes = papers.map((p, i) => ({
    r: 5 + 13 * Math.sqrt(Math.log10(1 + p.cited) / Math.log10(1 + top)),
    group: slots.get(keys[i]) ?? SLOTS,
  }));
  const t0 = performance.now();
  const T = viewOf() === "timeline" ? timeline(papers.map((p) => p.year), nodes, SLOTS) : null;
  const L = T ?? layout(nodes, edges, SLOTS + 1);
  times.layoutMs = Math.round((performance.now() - t0) * 10) / 10;

  const neighbours = papers.map(() => new Set<number>());
  for (const [a, b] of edges) {
    neighbours[a].add(b);
    neighbours[b].add(a);
  }
  const labelOf = (p: MapPaper) =>
    p.author ? `${p.author}${p.year ? " " + p.year : ""}` : p.title.length > 26 ? p.title.slice(0, 24) + "…" : p.title;
  // Name the most-cited papers whose names fit without covering another; the rest show it on hover.
  // Labels are 12 screen pixels tall at any zoom: measure them in this view's SVG units.
  const frame = $<SVGSVGElement>("#m-svg").getBoundingClientRect();
  const k = T ? T.box.w / (frame.width || 1000) : Math.max(L.box.w / (frame.width || 1000), L.box.h / (frame.height || 700));
  const named = new Set<number>();
  const boxes: [number, number, number, number][] = [];
  // The most-cited few are named even over other circles (their label has a halo); the rest
  // only where they cover nothing.
  const hits = (b: [number, number, number, number], own: number) =>
    boxes.some((o) => b[0] < o[2] && o[0] < b[2] && b[1] < o[3] && o[1] < b[3]) ||
    (named.size >= 6 && nodes.some((n, j) => j !== own && b[0] < L.x[j] + n.r && L.x[j] - n.r < b[2] && b[1] < L.y[j] + n.r && L.y[j] - n.r < b[3]));
  for (const [, i] of papers.map((p, i) => [p.cited, i]).sort((a, b) => b[0] - a[0])) {
    if (named.size === LABELS) break;
    const w = (labelOf(papers[i]).length * 7.3 + 4) * k, y = L.y[i] + nodes[i].r + 2 * k;
    const box: [number, number, number, number] = [L.x[i] - w / 2, y, L.x[i] + w / 2, y + 13 * k];
    if (hits(box, i)) continue;
    boxes.push(box);
    named.add(i);
  }

  const hullG = svg("g", { class: "m-hulls" });
  if (T) {
    T.lanes.forEach((l, k) =>
      hullG.append(
        svg("rect", { x: 0, y: l.top, width: T.box.w, height: l.h, class: `m-lane s${l.group}${k % 2 ? " m-odd" : ""}` }),
        svg("text", { x: 12, y: l.top + 20, class: "m-gname m-lane-name" }, slotName(l.group))
      )
    );
    for (const t of T.ticks)
      hullG.append(
        svg("line", { x1: t.x, x2: t.x, y1: 40, y2: T.box.h, class: "m-tick" }),
        svg("text", { x: t.x, y: 30, class: "m-year", "text-anchor": "middle" }, String(t.year))
      );
  } else {
    (L as ReturnType<typeof layout>).hulls.forEach((h, g) => {
      if (!h.n) return;
      hullG.append(
        svg("path", { d: h.d, class: `m-hull s${g}${g === SLOTS ? " m-other" : ""}`, "data-g": g }),
        svg("path", { d: h.inner, class: `m-membrane s${g}${g === SLOTS ? " m-other" : ""}` }),
        svg("text", { x: h.lx.toFixed(1), y: h.ly.toFixed(1), class: "m-gname", "text-anchor": "middle" }, slotName(g))
      );
    });
  }

  // Links between two fields read as one ribbon per pair, sized by how many there are;
  // hovering a paper still shows its own.
  const ribbonG = svg("g", { class: "m-ribbons" });
  if (!T) {
    const sum = new Map<number, [number, number, number]>();
    nodes.forEach((n, i) => {
      const c = sum.get(n.group) ?? [0, 0, 0];
      sum.set(n.group, [c[0] + L.x[i], c[1] + L.y[i], c[2] + 1]);
    });
    const pairs = new Map<string, number>();
    for (const [a, b] of edges) {
      const ga = nodes[a].group, gb = nodes[b].group;
      if (ga !== gb) pairs.set(ga < gb ? `${ga} ${gb}` : `${gb} ${ga}`, (pairs.get(ga < gb ? `${ga} ${gb}` : `${gb} ${ga}`) ?? 0) + 1);
    }
    for (const [key, n] of pairs) {
      if (n < 2) continue;
      const [a, b] = key.split(" ").map((g) => sum.get(Number(g))!).map(([x, y, c]) => [x / c, y / c]);
      ribbonG.append(
        svg("path", { d: `M${a[0].toFixed(1)},${a[1].toFixed(1)}L${b[0].toFixed(1)},${b[1].toFixed(1)}`, class: "m-ribbon", style: `--w:${(1.5 + Math.sqrt(n) * 1.4).toFixed(1)}` }),
        svg("text", { x: ((a[0] + b[0]) / 2).toFixed(1), y: ((a[1] + b[1]) / 2).toFixed(1), dy: "0.35em", class: "m-count", "text-anchor": "middle" }, String(n))
      );
    }
  }

  const edgeG = svg("g", { class: "m-edges" });
  const edgeEls = edges.map(([a, b]) => {
    const dx = L.x[b] - L.x[a], dy = L.y[b] - L.y[a];
    const d = Math.hypot(dx, dy) || 1;
    const ux = dx / d, uy = dy / d;
    const x1 = L.x[a] + ux * nodes[a].r, y1 = L.y[a] + uy * nodes[a].r;
    const x2 = L.x[b] - ux * (nodes[b].r + 3), y2 = L.y[b] - uy * (nodes[b].r + 3);
    // On the timeline links arc above the papers, so a lane's own links stay readable.
    const path = T
      ? `M${x1.toFixed(1)},${y1.toFixed(1)}Q${((x1 + x2) / 2).toFixed(1)},${(Math.min(y1, y2) - Math.abs(x2 - x1) * 0.22).toFixed(1)} ${x2.toFixed(1)},${y2.toFixed(1)}`
      : `M${x1.toFixed(1)},${y1.toFixed(1)}L${x2.toFixed(1)},${y2.toFixed(1)}`;
    const line = svg("path", {
      d: path,
      class: nodes[a].group === nodes[b].group ? "m-edge" : "m-edge m-cross",
      "marker-end": "url(#m-arrow)",
    });
    edgeG.append(line);
    return line;
  });

  const nodeG = svg("g", { class: "m-nodes" });
  const nodeEls = papers.map((p, i) => {
    const r = nodes[i].r;
    const label = labelOf(p);
    const a = svg(
      "a",
      {
        href: import.meta.env.BASE_URL + "papers/read/?id=" + p.id,
        class: `m-node s${nodes[i].group}${inResults.has(p.id) ? "" : " m-shared"}${named.has(i) ? " m-named" : ""}`,
        style: `transform:translate(${(before?.pos.get(p.id)?.[0] ?? L.x[i]).toFixed(1)}px,${(before?.pos.get(p.id)?.[1] ?? L.y[i]).toFixed(1)}px)`,
        "aria-label": `${p.title}. ${label}. Cited ${p.cited.toLocaleString("en")} times.`,
      },
      svg("title", {}, `${p.title}\n${label} · cited ${p.cited.toLocaleString("en")} times`),
      svg("circle", { r: Math.max(r + 4, 12), class: "m-hit" }),
      svg("circle", { r: r.toFixed(1), class: "m-dot" }),
      svg("text", { y: (r + 11 * k).toFixed(1), "text-anchor": "middle", class: "m-label" }, label)
    );
    if (before && !before.pos.has(p.id)) a.classList.add("m-new");
    nodeG.append(a);
    return a;
  });
  if (before) {
    // Existing papers glide from where they were; links and outlines fade in once they've landed.
    hullG.classList.add("m-fade");
    edgeG.classList.add("m-fade");
    ribbonG.classList.add("m-fade");
    requestAnimationFrame(() =>
      requestAnimationFrame(() =>
        nodeEls.forEach((el, i) => {
          el.classList.add("m-move");
          el.style.transform = `translate(${L.x[i].toFixed(1)}px,${L.y[i].toFixed(1)}px)`;
        })
      )
    );
  }

  const stage = $<SVGSVGElement>("#m-svg");
  // Keep the reader's zoom if they've moved; otherwise frame the whole map.
  const vb = before && !sameBox(before.vb, before.home) ? before.vb : { ...L.box };
  stage.classList.toggle("m-timeline", !!T);
  // The timeline is wide and short: size the frame to it instead of leaving empty bands.
  stage.style.height = T ? `${Math.round(Math.min(1100, Math.max(360, (T.box.h / T.box.w) * stage.getBoundingClientRect().width)))}px` : "";
  stage.setAttribute("viewBox", `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
  stage.replaceChildren(
    svg(
      "defs",
      {},
      svg(
        "marker",
        { id: "m-arrow", viewBox: "0 0 8 8", refX: 7, refY: 4, markerWidth: 5, markerHeight: 5, orient: "auto" },
        svg("path", { d: "M0,0L8,4L0,8Z", fill: "context-stroke" })
      )
    ),
    hullG,
    ribbonG,
    edgeG,
    nodeG
  );

  // Hover or focus a paper: it, its neighbours and their links stay lit, everything else fades.
  const focus = (on: Set<number> | null, lit: (e: [number, number]) => boolean) => {
    stage.classList.toggle("m-focus", !!on);
    nodeEls.forEach((el, i) => el.classList.toggle("on", !!on?.has(i)));
    edgeEls.forEach((el, k) => el.classList.toggle("on", !!on && lit(edges[k])));
  };
  nodeEls.forEach((el, i) => {
    const show = () => focus(new Set([i, ...neighbours[i]]), ([a, b]) => a === i || b === i);
    el.addEventListener("pointerenter", show);
    el.addEventListener("focus", show);
    el.addEventListener("pointerleave", () => focus(null, () => false));
    el.addEventListener("blur", () => focus(null, () => false));
  });

  legend(nodes.map((d) => d.group), (g) => {
    if (g === null) return focus(null, () => false);
    const on = new Set(nodes.flatMap((d, i) => (d.group === g ? [i] : [])));
    focus(on, ([a, b]) => on.has(a) && on.has(b));
  });

  panZoom(stage, vb, L.box);
  return { pos: new Map(papers.map((p, i) => [p.id, [L.x[i], L.y[i]]])), vb, home: { ...L.box }, edges: edges.length };
}

function sameBox(a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) {
  return Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.w - b.w) < 1 && Math.abs(a.h - b.h) < 1;
}

function legend(groupOf: number[], hover: (g: number | null) => void) {
  const counts = new Map<number, number>();
  for (const g of groupOf) counts.set(g, (counts.get(g) ?? 0) + 1);
  const ul = $("#m-legend");
  ul.replaceChildren(
    ...[...counts]
      .sort((a, b) => a[0] - b[0])
      .map(([g, c]) => {
        const li = document.createElement("li");
        li.className = `s${g}`;
        li.tabIndex = 0;
        li.append(
          Object.assign(document.createElement("i"), { ariaHidden: "true" }),
          `${slotName(g)} `,
          Object.assign(document.createElement("b"), { textContent: String(c) })
        );
        li.addEventListener("pointerenter", () => hover(g));
        li.addEventListener("focus", () => hover(g));
        li.addEventListener("pointerleave", () => hover(null));
        li.addEventListener("blur", () => hover(null));
        return li;
      })
  );
}

/** Wheel or pinch to zoom around the pointer; drag the background to pan. */
let unbind: (() => void) | null = null;
function panZoom(stage: SVGSVGElement, vb: { x: number; y: number; w: number; h: number }, home: { w: number; h: number }) {
  unbind?.();
  const set = () => {
    stage.setAttribute("viewBox", `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
    // SVG units per screen pixel, so names keep their size on screen at any zoom.
    const r = stage.getBoundingClientRect();
    if (r.width) stage.style.setProperty("--k", String(Math.max(vb.w / r.width, vb.h / r.height)));
  };
  set();
  const toSvg = (cx: number, cy: number) => {
    const r = stage.getBoundingClientRect();
    return { x: vb.x + ((cx - r.left) / r.width) * vb.w, y: vb.y + ((cy - r.top) / r.height) * vb.h };
  };
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    const k = Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
    const w = Math.min(home.w * 2, Math.max(home.w / 8, vb.w * k));
    const f = w / vb.w, p = toSvg(e.clientX, e.clientY);
    vb.x = p.x - (p.x - vb.x) * f;
    vb.y = p.y - (p.y - vb.y) * f;
    vb.w *= f;
    vb.h *= f;
    set();
  };
  let drag: { x: number; y: number } | null = null;
  const down = (e: PointerEvent) => {
    if ((e.target as Element).closest(".m-node")) return;
    drag = { x: e.clientX, y: e.clientY };
    stage.setPointerCapture(e.pointerId);
    stage.classList.add("m-drag");
  };
  const move = (e: PointerEvent) => {
    if (!drag) return;
    const r = stage.getBoundingClientRect();
    vb.x -= ((e.clientX - drag.x) / r.width) * vb.w;
    vb.y -= ((e.clientY - drag.y) / r.height) * vb.h;
    drag = { x: e.clientX, y: e.clientY };
    set();
  };
  const up = () => {
    drag = null;
    stage.classList.remove("m-drag");
  };
  stage.addEventListener("wheel", wheel, { passive: false });
  stage.addEventListener("pointerdown", down);
  stage.addEventListener("pointermove", move);
  stage.addEventListener("pointerup", up);
  stage.addEventListener("pointercancel", up);
  unbind = () => {
    stage.removeEventListener("wheel", wheel);
    stage.removeEventListener("pointerdown", down);
    stage.removeEventListener("pointermove", move);
    stage.removeEventListener("pointerup", up);
    stage.removeEventListener("pointercancel", up);
  };
}
