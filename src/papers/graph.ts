import { byline, type Paper } from "./openalex";
import { byYear, links, yearLabel, type Link } from "./bridge";

/**
 * The open paper as a bridge: the papers it cites on the left, the papers that cite it on the
 * right, each in year order and labelled. Arcs in the margins join papers on the same side that
 * cite each other; dashed curves join a citing paper to the references it shares with this one.
 * Each side is drawn the moment its request lands.
 */
const NS = "http://www.w3.org/2000/svg";
export const PER_SIDE = 12;
/** Room in each outer margin for the arcs between papers on the same side. */
const GUTTER = 22;
const HEAD = 36;

type Side = "cites" | "cited";
interface Got {
  papers: Paper[];
  total: number;
}
interface Spot {
  p: Paper;
  side: Side;
  y: number;
  /** Where curves meet the row: the inner end of its label. */
  x: number;
  label: SVGTextElement;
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
const surname = (p: Paper) => p.authors[0]?.name.split(" ").pop() || "Anonymous";
const meta = (p: Paper) =>
  [byline(p, 2), p.year ?? "no year", p.cited && `cited ${p.cited.toLocaleString("en")} times`]
    .filter(Boolean)
    .join(", ");

export class Graph {
  readonly el: HTMLElement;
  private box: HTMLDivElement;
  private tip: HTMLDivElement;
  private note: HTMLParagraphElement;
  private paper: Paper | null = null;
  private got: Partial<Record<Side, Got | null>> = {};
  private width = 0;
  /** Width of each column of labels, for keeping the title box off them. */
  private colW = 0;
  /** The paper a touch has previewed; a second tap on it opens it. */
  private picked = "";

  constructor() {
    this.el = document.createElement("section");
    this.el.className = "graph";
    this.el.id = "connections";
    const h = document.createElement("h2");
    h.textContent = "Connections";
    this.box = document.createElement("div");
    this.box.className = "g-box";
    this.tip = document.createElement("div");
    this.tip.className = "g-tip";
    this.tip.hidden = true;
    this.note = document.createElement("p");
    this.note.className = "g-note";
    this.el.append(h, this.box, this.tip, this.note);

    this.el.addEventListener("pointerover", (e) => {
      if (e.pointerType === "mouse") this.focus(e.target);
    });
    this.el.addEventListener("pointerleave", (e) => {
      if (e.pointerType === "mouse") this.focus(null);
    });
    this.el.addEventListener("focusin", (e) => this.focus(e.target));
    this.el.addEventListener("focusout", () => this.focus(null));
    // Touch has no hover: the first tap shows a paper's title and links, a second tap opens it.
    this.el.addEventListener("click", (e) => {
      if (matchMedia("(hover: hover)").matches) return;
      const n = (e.target as Element).closest<SVGElement>("[data-id]");
      if (!n) return this.focus(null);
      if (this.picked === n.dataset.id) return;
      e.preventDefault();
      this.picked = n.dataset.id!;
      this.focus(n);
    });
    new ResizeObserver(() => {
      const w = Math.round(this.box.clientWidth);
      if (w && w !== this.width) {
        this.width = w;
        this.draw();
      }
    }).observe(this.box);
  }

  centre(p: Paper) {
    this.paper = p;
    performance.mark("graph:centre");
    this.draw();
  }

  /** null means the request failed. */
  side(side: Side, papers: Paper[] | null, total = papers?.length ?? 0) {
    this.got[side] = papers ? { papers: papers.slice(0, PER_SIDE), total } : null;
    if (this.paper) this.draw();
    performance.mark("graph:" + side);
    if ("cites" in this.got && "cited" in this.got) performance.mark("graph:done");
  }

  private draw() {
    const p = this.paper;
    const W = this.width || Math.round(this.box.clientWidth);
    if (!p || !W) return;
    this.width = W;
    // The nodes are about to be replaced, so a highlight or title box from before would be stale.
    this.focus(null);
    const phone = W < 560;
    this.el.classList.toggle("g-narrow", phone);
    const rowH = phone ? 32 : 34;
    const refs = byYear(this.got.cites?.papers ?? []);
    const onLeft = new Set(refs.map((r) => r.id));
    // A paper on both sides (they cite each other) is drawn once, as a reference.
    const cites = byYear((this.got.cited?.papers ?? []).filter((c) => !onLeft.has(c.id)));
    const loading = (s: Side) => !(s in this.got);
    const rows = Math.max(
      refs.length,
      cites.length,
      loading("cites") || loading("cited") ? PER_SIDE : 3
    );
    const H = HEAD + rows * rowH + 12;
    const colW = Math.round(W * (phone ? 0.42 : 0.34));
    this.colW = colW;
    const midY = HEAD + (rows * rowH) / 2;
    const bridge = phone
      ? { x: W / 2 - 7, w: 14, y: HEAD + rows * rowH * 0.2, h: rows * rowH * 0.6 }
      : { x: colW + 20, w: W - 2 * colW - 40, y: midY - 22, h: 44 };

    const spots = new Map<string, Spot>();
    const nodes = svg("g", { class: "g-nodes" });
    const column = (ps: Paper[], side: Side) => {
      const left = side === "cites";
      const y0 = HEAD + ((rows - ps.length) * rowH) / 2;
      ps.forEach((x, i) => {
        const y = Math.round(y0 + i * rowH + rowH / 2);
        const sq = left ? GUTTER + 6 : W - GUTTER - 6;
        const year = svg("tspan", { class: "g-yr" }, yearLabel(x.year, phone));
        const who = svg("tspan", { class: "g-who" }, surname(x));
        const label = svg(
          "text",
          { x: left ? sq + 12 : sq - 12, y: y + 5, "text-anchor": left ? "start" : "end", class: "g-label" },
          ...(left ? [who, " ", year] : [year, " ", who])
        );
        const a = svg(
          "a",
          {
            href: href(x.id),
            class: `g-node ${left ? "g-ref" : "g-cite"}`,
            style: `--i:${i}`,
            "aria-label": `${x.title}. ${meta(x)}`,
          },
          svg("rect", {
            x: left ? 0 : W - colW,
            y: y - rowH / 2,
            width: colW,
            height: rowH,
            class: "g-hit",
          }),
          svg("rect", { x: sq - 5.5, y: y - 5.5, width: 11, height: 11, class: "g-sq" }),
          label
        );
        a.dataset.id = x.id;
        a.dataset.title = x.title;
        a.dataset.meta = meta(x);
        nodes.append(a);
        spots.set(x.id, { p: x, side, y, x: left ? colW : W - colW, label });
      });
    };
    column(refs, "cites");
    column(cites, "cited");

    const state = (side: Side, papers: Paper[]) => {
      if (papers.length) return null;
      const got = this.got[side];
      const text = loading(side)
        ? "Loading…"
        : got === null
          ? "Couldn't load"
          : side === "cites"
            ? "No references listed"
            : "Not cited yet";
      return svg(
        "text",
        {
          x: side === "cites" ? GUTTER + 6 : W - GUTTER - 6,
          y: midY + 5,
          "text-anchor": side === "cites" ? "start" : "end",
          class: loading(side) ? "g-wait" : "g-wait g-empty",
        },
        text
      );
    };

    const total = (s: Side) => {
      const g = this.got[s];
      return g ? ` · ${g.total.toLocaleString("en")}` : "";
    };
    const head = svg(
      "g",
      { class: "g-heads" },
      svg("text", { x: GUTTER, y: 20, class: "g-head" }, "It cites" + total("cites")),
      svg("text", { x: W - GUTTER, y: 20, class: "g-head", "text-anchor": "end" }, "Cited by" + total("cited")),
      svg("line", { x1: 0, x2: W, y1: 30, y2: 30, class: "g-axis" })
    );
    const centre = svg(
      "g",
      { class: "g-centre" },
      svg("title", {}, p.title),
      svg("rect", { x: bridge.x, y: bridge.y, width: bridge.w, height: bridge.h }),
      phone
        ? svg("text", { x: W / 2, y: bridge.y - 8, "text-anchor": "middle", class: "g-me" }, yearLabel(p.year))
        : svg(
            "text",
            { x: bridge.x + bridge.w / 2, y: midY + 5, "text-anchor": "middle", class: "g-me" },
            `This paper · ${yearLabel(p.year)}`
          )
    );
    const flows = svg("g", { class: "g-flows" });
    const arcs = svg("g", { class: "g-links" });
    const root = svg(
      "svg",
      {
        width: W,
        height: H,
        viewBox: `0 0 ${W} ${H}`,
        role: "group",
        "aria-label": "Citation graph: the papers this one cites, the papers that cite it, and the citations between them",
      },
      head,
      flows,
      arcs,
      centre,
      nodes
    );
    for (const s of ["cites", "cited"] as Side[]) {
      const t = state(s, s === "cites" ? refs : cites);
      if (t) root.append(t);
    }
    this.box.replaceChildren(root);
    const me = centre.querySelector<SVGTextElement>(".g-me")!;
    if (!phone && me.getComputedTextLength() > bridge.w - 12) me.textContent = "This paper";

    // Labels are measured once they are in the page: long surnames are cut to fit the column,
    // and curves start where each label ends.
    const room = colW - GUTTER - 26;
    for (const s of spots.values()) {
      const who = s.label.querySelector<SVGTSpanElement>(".g-who")!;
      let name = who.textContent!;
      while (name.length > 3 && s.label.getComputedTextLength() > room) {
        name = name.slice(0, -1);
        who.textContent = name + "…";
      }
      const len = s.label.getComputedTextLength();
      s.x = s.side === "cites" ? GUTTER + 18 + len + 6 : W - GUTTER - 18 - len - 6;
    }
    for (const [id, s] of spots) {
      const bx = s.side === "cites" ? bridge.x : bridge.x + bridge.w;
      const by = phone ? Math.min(Math.max(s.y, bridge.y + 6), bridge.y + bridge.h - 6) : midY;
      const c = (s.x + bx) / 2;
      flows.append(
        svg("path", {
          d: `M${s.x},${s.y} C${c},${s.y} ${c},${by} ${bx},${by}`,
          class: "g-edge",
          "data-a": id,
          "data-b": p.id,
        })
      );
    }
    for (const l of links(refs, cites) as Link[]) {
      const A = spots.get(l.from)!,
        B = spots.get(l.to)!;
      let d: string;
      if (l.kind === "carry") {
        const dip = midY + 30 + Math.abs(A.y - B.y) * 0.15;
        d = `M${A.x},${A.y} C${W / 2},${dip} ${W / 2},${dip} ${B.x},${B.y}`;
      } else {
        const x = l.kind === "refs" ? GUTTER : W - GUTTER;
        const k = Math.min(GUTTER - 3, 4 + Math.abs(B.y - A.y) * 0.12) * (l.kind === "refs" ? -1 : 1);
        d = `M${x},${A.y} C${x + k},${A.y} ${x + k},${B.y} ${x},${B.y}`;
      }
      arcs.append(
        svg("path", { d, class: l.kind === "carry" ? "g-link g-carry" : "g-link", "data-a": l.from, "data-b": l.to })
      );
    }
    this.say();
  }

  private say() {
    const n = (k: Side, one: string, many: string) => {
      if (!(k in this.got)) return "";
      const g = this.got[k];
      if (!g) return "";
      const shown = Math.min(g.total, PER_SIDE);
      return `${g.total.toLocaleString("en")} ${g.total === 1 ? one : many}${g.total > shown ? ` (the ${shown} most cited shown)` : ""}`;
    };
    const parts = [n("cites", "reference", "references"), n("cited", "citing paper", "citing papers")].filter(Boolean);
    const touch = !matchMedia("(hover: hover)").matches;
    this.note.textContent = parts.length
      ? parts.join(" · ") +
        `. Arcs join papers that cite each other; dashed lines join a citing paper to the references it shares with this one. ${touch ? "Tap a paper for its title, tap again to open it." : "Point at a paper for its title; click to open it."}`
      : "";
  }

  /** Light up a paper, the papers it is linked to and the links themselves; show its title beside it. */
  private focus(t: EventTarget | null) {
    const n = (t as Element | null)?.closest?.<SVGElement>("[data-id]") ?? null;
    for (const e of this.el.querySelectorAll(".on")) e.classList.remove("on");
    this.el.classList.toggle("g-focus", !!n);
    if (!n) {
      this.picked = "";
      this.tip.hidden = true;
      return;
    }
    const id = n.dataset.id!;
    const near = new Set([id]);
    for (const e of this.el.querySelectorAll<SVGElement>("[data-a]"))
      if (e.dataset.a === id || e.dataset.b === id) {
        e.classList.add("on");
        near.add(e.dataset.a!);
        near.add(e.dataset.b!);
      }
    for (const e of this.el.querySelectorAll<SVGElement>("[data-id]"))
      if (near.has(e.dataset.id!)) e.classList.add("on");
    const b = document.createElement("b");
    b.textContent = n.dataset.title!;
    const m = document.createElement("span");
    m.textContent = n.dataset.meta!;
    this.tip.replaceChildren(b, m);
    this.tip.hidden = false;
    // Beside the row, on the side facing the middle, so it covers curves rather than other papers.
    const box = this.el.getBoundingClientRect(),
      r = (n.querySelector(".g-label") ?? n).getBoundingClientRect();
    // As wide as the gap between the columns allows, so it covers curves, not other papers.
    const tw = Math.min(300, box.width, Math.max(200, this.width - 2 * this.colW - 16));
    const inner = this.box.offsetLeft + 2;
    const left = n.classList.contains("g-ref")
      ? Math.max(r.right - box.left, inner + this.colW) + 12
      : Math.min(r.left - box.left, inner + this.width - this.colW) - 12 - tw;
    const fits = left >= 0 && left + tw <= box.width;
    this.tip.style.width = tw + "px";
    this.tip.style.left = (fits ? left : Math.max(0, Math.min(box.width - tw, r.left - box.left))) + "px";
    this.tip.style.top = (fits ? r.top - box.top - 8 : r.bottom - box.top + 8) + "px";
  }
}
