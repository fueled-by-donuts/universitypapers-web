import { mapSearch, mapWorks, type MapPaper, type Query } from "./openalex";
import { layout } from "./layout";

/**
 * The map of a search: its results, plus the papers several of them cite, grouped by field.
 * The results are drawn the moment they land; the shared references follow in one more request.
 */
const NS = "http://www.w3.org/2000/svg";
const RESULTS = 50;
/** A reference has to be cited by this many results to join the map. */
const SHARED = 2;
const MAX_SHARED = 40;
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

/** Group names keep their colour for the life of the page, even when more papers arrive. */
const slots = new Map<string, number>();
function slotsFor(papers: MapPaper[]) {
  const count = new Map<string, number>();
  for (const p of papers) if (p.group) count.set(p.group, (count.get(p.group) ?? 0) + 1);
  for (const [g] of [...count].sort((a, b) => b[1] - a[1]))
    if (!slots.has(g) && slots.size < SLOTS) slots.set(g, slots.size);
}
const slotOf = (p: MapPaper) => slots.get(p.group) ?? SLOTS;

export async function open() {
  const s = readQuery(location.search);
  const status = $("#m-status");
  const list = $<HTMLAnchorElement>("#m-list");
  list.href = "/papers/" + location.search;
  if (!s.q) {
    status.textContent = "Search for something first, then open its map.";
    return;
  }
  $("#m-title").textContent = s.q;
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
  slotsFor(results);
  let view = draw(results, inResults, null);
  mark("drawn");
  status.textContent = `${results.length} results. Finding the papers they share…`;

  // The references several results have in common: the field's shared ground.
  const count = new Map<string, number>();
  for (const p of results)
    for (const r of new Set(p.refs)) if (!inResults.has(r)) count.set(r, (count.get(r) ?? 0) + 1);
  const shared = [...count]
    .filter(([, c]) => c >= SHARED)
    .sort((a, b) => b[1] - a[1])
    .slice(0, MAX_SHARED)
    .map(([id]) => id);
  let extra: MapPaper[] = [];
  try {
    extra = await mapWorks(shared);
  } catch {
    /* the map of the results alone still stands */
  }
  mark("shared");
  if (extra.length) {
    const all = results.concat(extra);
    slotsFor(all);
    view = draw(all, inResults, view);
    mark("redrawn");
  }
  const links = view.edges;
  status.textContent =
    `${results.length} results and ${extra.length} papers several of them cite, ` +
    `${links} ${links === 1 ? "citation" : "citations"} between them.`;
}

interface View {
  pos: Map<string, [number, number]>;
  vb: { x: number; y: number; w: number; h: number };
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
  const nodes = papers.map((p) => ({
    r: 5 + 13 * Math.sqrt(Math.log10(1 + p.cited) / Math.log10(1 + top)),
    group: slotOf(p),
  }));
  const t0 = performance.now();
  const L = layout(nodes, edges, SLOTS + 1);
  times.layoutMs = Math.round((performance.now() - t0) * 10) / 10;

  const neighbours = papers.map(() => new Set<number>());
  for (const [a, b] of edges) {
    neighbours[a].add(b);
    neighbours[b].add(a);
  }
  // Name the most-cited papers; the rest show their name on hover.
  const named = new Set(
    papers
      .map((p, i) => [p.cited, i])
      .sort((a, b) => b[0] - a[0])
      .slice(0, LABELS)
      .map(([, i]) => i)
  );

  const names = [...slots.keys()];
  const hullG = svg("g", { class: "m-hulls" });
  L.hulls.forEach((h, g) => {
    if (!h.n) return;
    hullG.append(
      svg("path", { d: h.d, class: `m-hull s${g}`, "data-g": g }),
      svg("text", { x: h.lx.toFixed(1), y: h.ly.toFixed(1), class: "m-gname", "text-anchor": "middle" }, g < SLOTS ? names[g] : "Other")
    );
  });

  const edgeG = svg("g", { class: "m-edges" });
  const edgeEls = edges.map(([a, b]) => {
    const dx = L.x[b] - L.x[a], dy = L.y[b] - L.y[a];
    const d = Math.hypot(dx, dy) || 1;
    const ux = dx / d, uy = dy / d;
    const line = svg("line", {
      x1: (L.x[a] + ux * nodes[a].r).toFixed(1),
      y1: (L.y[a] + uy * nodes[a].r).toFixed(1),
      x2: (L.x[b] - ux * (nodes[b].r + 3)).toFixed(1),
      y2: (L.y[b] - uy * (nodes[b].r + 3)).toFixed(1),
      class: nodes[a].group === nodes[b].group ? "m-edge" : "m-edge m-cross",
      "marker-end": "url(#m-arrow)",
    });
    edgeG.append(line);
    return line;
  });

  const nodeG = svg("g", { class: "m-nodes" });
  const nodeEls = papers.map((p, i) => {
    const r = nodes[i].r;
    const label = [p.author, p.year].filter(Boolean).join(" ") || p.title.slice(0, 24);
    const a = svg(
      "a",
      {
        href: "/papers/read/?id=" + p.id,
        class: `m-node s${nodes[i].group}${inResults.has(p.id) ? "" : " m-shared"}${named.has(i) ? " m-named" : ""}`,
        transform: `translate(${L.x[i].toFixed(1)},${L.y[i].toFixed(1)})`,
        "aria-label": `${p.title}. ${label}. Cited ${p.cited.toLocaleString("en")} times.`,
      },
      svg("title", {}, `${p.title}\n${label} · cited ${p.cited.toLocaleString("en")} times`),
      svg("circle", { r: Math.max(r + 4, 12), class: "m-hit" }),
      svg("circle", { r: r.toFixed(1), class: "m-dot" }),
      svg("text", { y: (r + 12).toFixed(1), "text-anchor": "middle", class: "m-label" }, label)
    );
    nodeG.append(a);
    return a;
  });

  const stage = $<SVGSVGElement>("#m-svg");
  const vb = before?.vb && sameBox(before.vb, L.box) ? before.vb : { ...L.box };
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
  return { pos: new Map(papers.map((p, i) => [p.id, [L.x[i], L.y[i]]])), vb, edges: edges.length };
}

function sameBox(a: { w: number; h: number }, b: { w: number; h: number }) {
  return Math.abs(a.w - b.w) < 1 && Math.abs(a.h - b.h) < 1;
}

function legend(groupOf: number[], hover: (g: number | null) => void) {
  const names = [...slots.keys()];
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
          `${g < SLOTS ? names[g] : "Other"} `,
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
  const set = () => stage.setAttribute("viewBox", `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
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
