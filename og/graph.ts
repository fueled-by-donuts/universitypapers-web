// The map page's graph for a search, drawn from the same functions the page uses: the same papers,
// the same field groups, the same placement, the same links. Returned as an SVG string plus where
// each field's name belongs, so the card can print the names in its own fonts.
import { SLOTS, edgesOf, groupsOf, radiusOf, type MapPaper } from "../src/papers/mapdata.ts";
import { layout } from "../src/papers/layout.ts";

/** The map's field colours, light theme (--s0..--s7 in papers.css); the last is "Other". */
export const COLOURS = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#8a877f"];

export interface Graph {
  svg: string;
  width: number;
  height: number;
  /** Counts of what is drawn, for the card's caption. */
  results: number;
  shared: number;
  links: number;
  /** Where a field's name goes, in pixels of the drawn graph, biggest field first. */
  names: { text: string; x: number; y: number; colour: string }[];
}

/** Colours go to fields by size, biggest first, as the page assigns them on a fresh load. */
export function slotsOf(keys: string[]): Map<string, number> {
  const count = new Map<string, number>();
  for (const k of keys) if (k) count.set(k, (count.get(k) ?? 0) + 1);
  const slots = new Map<string, number>();
  [...count].sort((a, b) => b[1] - a[1]).slice(0, SLOTS).forEach(([g], i) => slots.set(g, i));
  return slots;
}

const f = (n: number) => n.toFixed(1);

/** `papers` are the search's results first, then the shared references; `results` is how many results. */
export function drawGraph(papers: MapPaper[], results: number, width: number, height: number): Graph {
  const edges = edgesOf(papers);
  const keys = groupsOf(papers);
  const slots = slotsOf(keys);
  const top = Math.max(1, ...papers.map((p) => p.cited));
  const nodes = papers.map((p, i) => ({ r: radiusOf(p.cited, top), group: slots.get(keys[i]) ?? SLOTS }));
  const L = layout(nodes, edges, SLOTS + 1);

  const scale = Math.min(width / L.box.w, height / L.box.h);
  const ox = (width - L.box.w * scale) / 2,
    oy = (height - L.box.h * scale) / 2;
  const k = 1 / scale; // one drawn pixel, in layout units
  const px = (x: number) => ox + (x - L.box.x) * scale,
    py = (y: number) => oy + (y - L.box.y) * scale;

  let body = "";
  L.hulls.forEach((h, g) => {
    if (!h.n) return;
    const c = COLOURS[g];
    body +=
      g === SLOTS
        ? `<path d="${h.d}" fill="none" stroke="${c}" stroke-opacity=".85" stroke-width="${f(2 * k)}" stroke-dasharray="${f(4 * k)} ${f(6 * k)}"/>`
        : `<path d="${h.d}" fill="${c}" fill-opacity=".14" stroke="${c}" stroke-opacity=".85" stroke-width="${f(2 * k)}"/>` +
          `<path d="${h.inner}" fill="none" stroke="${c}" stroke-opacity=".3" stroke-width="${f(k)}"/>`;
  });
  for (const [a, b] of edges) {
    const dx = L.x[b] - L.x[a], dy = L.y[b] - L.y[a];
    const d = Math.hypot(dx, dy) || 1;
    body += `<line x1="${f(L.x[a] + (dx / d) * nodes[a].r)}" y1="${f(L.y[a] + (dy / d) * nodes[a].r)}" x2="${f(L.x[b] - (dx / d) * (nodes[b].r + 3 * k))}" y2="${f(L.y[b] - (dy / d) * (nodes[b].r + 3 * k))}" stroke="#1c1c1a" stroke-opacity=".17" stroke-width="${f(1.1 * k)}"/>`;
  }
  // Results are solid; papers they cite are rings, as on the page.
  papers.forEach((_, i) => {
    const c = COLOURS[nodes[i].group];
    body +=
      i < results
        ? `<circle cx="${f(L.x[i])}" cy="${f(L.y[i])}" r="${f(nodes[i].r)}" fill="${c}" stroke="#fff" stroke-width="${f(1.5 * k)}"/>`
        : `<circle cx="${f(L.x[i])}" cy="${f(L.y[i])}" r="${f(nodes[i].r)}" fill="#fff" stroke="${c}" stroke-width="${f(2.5 * k)}"/>`;
  });

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${f(L.box.x - ox * k)} ${f(L.box.y - oy * k)} ${f(width * k)} ${f(height * k)}">${body}</svg>`;

  const names = [...slots]
    .map(([name, g]) => ({ text: name, x: px(L.hulls[g].lx), y: py(L.hulls[g].ly), colour: COLOURS[g], n: L.hulls[g].n }))
    .filter((t) => L.hulls[slots.get(t.text)!].n > 0)
    .sort((a, b) => b.n - a.n)
    .map(({ n: _n, ...t }) => t);

  return { svg, width, height, results, shared: papers.length - results, links: edges.length, names };
}
