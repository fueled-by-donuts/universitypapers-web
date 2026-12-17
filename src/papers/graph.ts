import { byline, type Paper } from "./openalex";

/**
 * The open paper with the papers it cites on the left and the papers that cite it on the right,
 * placed by year. Each side is drawn the moment its request lands; the two never move each other.
 */
const NS = "http://www.w3.org/2000/svg";
const W = 760,
  H = 360,
  MID_X = W / 2,
  MID_Y = H / 2 + 8,
  CENTRE = 26,
  /** Widest gap the centre square needs on each side. */
  GAP = 56,
  EDGE = 36,
  TOP = 44,
  BOTTOM = H - 34;
export const PER_SIDE = 12;

type Side = "cites" | "cited";
interface Spot {
  p: Paper;
  x: number;
  y: number;
  tx: number;
  s: number;
}

function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  ...children: (globalThis.Node | string)[]
): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  e.append(...children);
  return e;
}

const href = (id: string) => import.meta.env.BASE_URL + "papers/read/?id=" + id;
const who = (p: Paper) =>
  [p.authors[0]?.name.split(" ").pop(), p.year].filter(Boolean).join(" ");

/** Year sets x; squares push each other apart vertically, so a dense decade fans out instead of stacking. */
function place(papers: Paper[], side: Side, year: number | null): Spot[] {
  const dir = side === "cites" ? -1 : 1;
  const near = MID_X + dir * GAP,
    far = side === "cites" ? EDGE : W - EDGE;
  const years = papers.map((p) => p.year).filter((y): y is number => !!y);
  const lo = Math.min(...years, year ?? Infinity),
    hi = Math.max(...years, year ?? -Infinity);
  const top = Math.max(1, ...papers.map((p) => p.cited));
  const nodes: Spot[] = papers.map((p, i) => {
    // Older references sit further left, newer citing papers further right.
    const t =
      p.year && hi > lo
        ? side === "cites"
          ? (hi - p.year) / (hi - lo)
          : (p.year - lo) / (hi - lo)
        : (i + 1) / (papers.length + 1);
    const tx = near + (far - near) * t;
    const s = 9 + 11 * Math.sqrt(p.cited / top);
    // Deterministic start: alternate above and below the centre line, most-cited closest.
    const y =
      MID_Y +
      (i % 2 ? 1 : -1) * Math.ceil(i / 2) * ((BOTTOM - TOP) / papers.length);
    return { p, x: tx, y, tx, s };
  });
  for (let tick = 0; tick < 120; tick++) {
    for (let i = 0; i < nodes.length; i++)
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i],
          b = nodes[j];
        const need = (a.s + b.s) / 2 + 10;
        const dx = b.x - a.x,
          dy = b.y - a.y;
        if (Math.abs(dx) >= need || Math.abs(dy) >= need) continue;
        // Overlapping boxes: separate along the shorter overlap, mostly in y so years stay true.
        const push = (need - Math.abs(dy)) / 2;
        const sy = dy === 0 ? (i % 2 ? 1 : -1) : Math.sign(dy);
        a.y -= sy * push;
        b.y += sy * push;
        const nudge = Math.min(4, (need - Math.abs(dx)) / 4) * (Math.sign(dx) || 1);
        a.x -= nudge;
        b.x += nudge;
      }
    for (const n of nodes) {
      n.x += (n.tx - n.x) * 0.2;
      n.y += (MID_Y - n.y) * 0.002;
      n.y = Math.max(TOP + n.s / 2, Math.min(BOTTOM - n.s / 2, n.y));
      n.x =
        side === "cites"
          ? Math.max(EDGE - 12, Math.min(near, n.x))
          : Math.min(W - EDGE + 12, Math.max(near, n.x));
    }
  }
  return nodes;
}

export class Graph {
  readonly el: HTMLElement;
  private svg: SVGSVGElement;
  private edges: SVGGElement;
  private nodes: SVGGElement;
  private note: HTMLParagraphElement;
  private idle = "";
  private paper: Paper | null = null;
  private waiting = new Map<Side, { papers: Paper[]; total: number } | null>();
  private drawn = new Set<Side>();
  private counts: Partial<Record<Side, number>> = {};

  constructor() {
    this.el = document.createElement("section");
    this.el.className = "graph";
    this.el.id = "connections";
    const h = document.createElement("h2");
    h.textContent = "Connections";
    this.edges = svg("g", { class: "g-edges" });
    this.nodes = svg("g", { class: "g-nodes" });
    this.svg = svg(
      "svg",
      {
        viewBox: `0 0 ${W} ${H}`,
        role: "group",
        "aria-label": "Citation graph: papers this one cites, and papers that cite it",
      },
      svg("text", { x: EDGE - 12, y: 18, class: "g-head" }, "← It cites"),
      svg(
        "text",
        { x: W - EDGE + 12, y: 18, class: "g-head", "text-anchor": "end" },
        "Cited by →"
      ),
      svg("line", { x1: 0, x2: W, y1: H - 22, y2: H - 22, class: "g-axis" }),
      this.edges,
      this.nodes
    );
    this.note = document.createElement("p");
    this.note.className = "g-note";
    this.el.append(h, this.svg, this.note);
    for (const side of ["cites", "cited"] as Side[])
      this.nodes.append(
        svg(
          "text",
          {
            x: side === "cites" ? MID_X / 2 : MID_X * 1.5,
            y: MID_Y,
            class: "g-wait",
            "data-side": side,
            "text-anchor": "middle",
          },
          "Loading…"
        )
      );
    this.svg.addEventListener("pointerover", (e) => this.hover(e.target));
    this.svg.addEventListener("focusin", (e) => this.hover(e.target));
    this.svg.addEventListener("pointerleave", () => this.say(this.idle));
    this.svg.addEventListener("focusout", () => this.say(this.idle));
  }

  centre(p: Paper) {
    this.paper = p;
    const c = svg(
      "g",
      { class: "g-centre", transform: `translate(${MID_X} ${MID_Y})` },
      svg("title", {}, p.title),
      svg("rect", { x: -CENTRE / 2, y: -CENTRE / 2, width: CENTRE, height: CENTRE }),
      svg("text", { y: CENTRE / 2 + 16, "text-anchor": "middle", class: "g-label" }, "This paper"),
      svg("text", { y: H - 8 - MID_Y, "text-anchor": "middle", class: "g-year" }, String(p.year ?? ""))
    );
    c.dataset.title = p.title;
    c.dataset.meta = [byline(p, 2), p.year].filter(Boolean).join(", ");
    this.nodes.append(c);
    performance.mark("graph:centre");
    for (const [side, got] of this.waiting) this.draw(side, got);
  }

  /** null means the request failed. */
  side(side: Side, papers: Paper[] | null, total = papers?.length ?? 0) {
    const got = papers ? { papers: papers.slice(0, PER_SIDE), total } : null;
    if (this.paper) this.draw(side, got);
    else this.waiting.set(side, got);
  }

  private draw(side: Side, got: { papers: Paper[]; total: number } | null) {
    if (this.drawn.has(side)) return;
    this.drawn.add(side);
    const wait = this.nodes.querySelector(`[data-side="${side}"]`)!;
    if (!got || !got.papers.length) {
      wait.textContent = !got
        ? "Couldn't load"
        : side === "cites"
          ? "No references listed"
          : "Not cited yet";
      wait.classList.add("g-empty");
    } else {
      wait.remove();
      const nodes = place(got.papers, side, this.paper!.year);
      const frag = document.createDocumentFragment();
      const lines = document.createDocumentFragment();
      nodes.forEach((n, i) => {
        lines.append(
          svg("line", {
            x1: MID_X,
            y1: MID_Y,
            x2: n.x,
            y2: n.y,
            class: "g-edge",
            style: `--i:${i}`,
          })
        );
        const a = svg(
          "a",
          {
            href: href(n.p.id),
            class: side === "cites" ? "g-node g-ref" : "g-node g-cite",
            transform: `translate(${n.x.toFixed(1)} ${n.y.toFixed(1)})`,
            style: `--i:${i}`,
            "aria-label": `${n.p.title}, ${who(n.p)}`,
          },
          svg("title", {}, n.p.title),
          // A hit area bigger than the square, so small papers are still easy to click.
          svg("rect", { x: -15, y: -15, width: 30, height: 30, class: "g-hit" }),
          svg("rect", { x: -n.s / 2, y: -n.s / 2, width: n.s, height: n.s })
        );
        a.dataset.title = n.p.title;
        a.dataset.meta = [
          byline(n.p, 2),
          n.p.year,
          n.p.cited && `cited ${n.p.cited.toLocaleString("en")} times`,
        ]
          .filter(Boolean)
          .join(", ");
        frag.append(a);
      });
      this.edges.append(lines);
      this.nodes.prepend(frag);
      const years = got.papers.map((p) => p.year).filter((y): y is number => !!y);
      if (years.length) {
        const end = side === "cites" ? Math.min(...years) : Math.max(...years);
        if (end !== this.paper!.year)
          this.nodes.append(
            svg(
              "text",
              {
                x: side === "cites" ? EDGE - 12 : W - EDGE + 12,
                y: H - 8,
                class: "g-year",
                "text-anchor": side === "cites" ? "start" : "end",
              },
              String(end)
            )
          );
      }
    }
    this.counts[side] = got?.total ?? 0;
    performance.mark("graph:" + side);
    if (this.drawn.size === 2) performance.mark("graph:done");
    this.idle = this.summary();
    this.say(this.idle);
  }

  private summary() {
    const n = (k: Side, one: string, many: string) => {
      const c = this.counts[k];
      if (c === undefined) return "";
      const shown = Math.min(c, PER_SIDE);
      return `${c.toLocaleString("en")} ${c === 1 ? one : many}${c > shown ? ` (the ${shown} most cited shown)` : ""}`;
    };
    const parts = [
      n("cites", "reference", "references"),
      n("cited", "citing paper", "citing papers"),
    ].filter(Boolean);
    return parts.join(" · ") + (parts.length ? ". Click a square to open that paper; point at one to see its title." : "");
  }

  private hover(t: EventTarget | null) {
    const g = (t as Element | null)?.closest<SVGElement>("[data-title]");
    if (!g) return this.say(this.idle);
    this.note.replaceChildren();
    const b = document.createElement("b");
    b.textContent = g.dataset.title!;
    this.note.append(b, document.createElement("br"), g.dataset.meta!);
  }

  private say(text: string) {
    this.note.textContent = text;
  }
}
