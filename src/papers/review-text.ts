// A paper's text on the page, formatted. Every text node remembers its place
// in the raw text, so a selection becomes the positions a note is stored with.

import { h } from "./review-api";
import { segments } from "./review-core";
import { parse, rightColumns, shown, isReferences, type MdNode, type Run } from "./review-markdown";

export interface Span {
  id: string;
  start: number;
  stop: number;
}

interface Look {
  spans?: Span[];
  /** What to put around the text of a span. */
  wrap?: (id: string, text: Node) => Node;
  /** Added to a heading's level. */
  deeper?: number;
}

const places = new WeakMap<Node, Run>();

/** Builds the top-level nodes. `refs`: they already are a list of references. */
export function build(nodes: MdNode[], look: Look = {}, refs = false): HTMLElement[] {
  const out: HTMLElement[] = [];
  let before: MdNode | undefined;
  nodes.forEach((n, i) => {
    if (n.type === "heading") refs = isReferences(shown(n));
    const el = block(n, look);
    if (n.type === "paragraph") {
      const caption = /^table\s+\w+/i.test(shown(n)) && (before?.type === "table" || nodes[i + 1]?.type === "table");
      if (caption) el.classList.add("cap");
      else if (refs) el.classList.add("ref");
    }
    out.push(el);
    before = n;
  });
  return out;
}

function block(n: MdNode, look: Look): HTMLElement {
  const kids = () => n.children.map((c) => (isBlock(c) ? block(c, look) : inline(c, look)));
  switch (n.type) {
    case "heading": return h(`h${Math.min(n.level! + (look.deeper ?? 0), 6)}` as "h2", null, ...kids());
    case "list": return h(n.ordered ? "ol" : "ul", n.ordered && n.first !== 1 ? { start: n.first } : null, ...kids());
    case "item": {
      // One paragraph in an item needs no paragraph of its own.
      const only = n.children.filter((c) => c.type === "paragraph").length === 1 && n.children[0].type === "paragraph";
      return h("li", null, ...n.children.flatMap((c, i) => (only && i === 0 ? c.children.map((x) => inline(x, look)) : [isBlock(c) ? block(c, look) : inline(c, look)])));
    }
    case "quote": return h("blockquote", null, ...kids());
    case "code": return h("pre", null, h("code", null, ...text(n.runs!, look)));
    case "rule": return h("hr");
    case "table": {
      const right = rightColumns(n);
      const [head, ...rows] = n.children;
      const row = (r: MdNode, tag: "th" | "td") => h("tr", null, ...r.children.map((c, i) =>
        h(tag, { class: right[i] ? "num" : null, scope: tag === "th" ? "col" : null }, ...c.children.map((x) => inline(x, look)))));
      const table = h("table", { style: `min-width: ${Math.min(right.reduce((w, r) => w + (r ? 5.5 : 9), 0), 60)}em` },
        h("thead", null, row(head, "th")), h("tbody", null, ...rows.map((r) => row(r, "td"))));
      return h("div.tw", { tabindex: "0", role: "region", "aria-label": "Table" }, table);
    }
    case "paragraph": return h("p", null, ...kids());
    default: return h("p", null, inline(n, look));
  }
}

const BLOCKS = new Set(["heading", "paragraph", "list", "item", "quote", "code", "table", "rule"]);
const isBlock = (n: MdNode) => BLOCKS.has(n.type);

function inline(n: MdNode, look: Look): Node {
  const kids = () => n.children.map((c) => inline(c, look));
  switch (n.type) {
    case "strong": return h("strong", null, ...kids());
    case "em": return h("em", null, ...kids());
    case "inlineCode": return h("code", null, ...text(n.runs!, look));
    case "break": return h("br");
    case "link": return h("a", { href: n.href, target: "_blank", rel: "noopener noreferrer", draggable: "false" }, ...kids());
    default: {
      const f = document.createDocumentFragment();
      f.append(...text(n.runs ?? [], look));
      return f;
    }
  }
}

function text(runs: Run[], look: Look): Node[] {
  return runs.flatMap((r) => {
    const exact = r.stop - r.start === r.text.length;
    return segments(r.start, r.stop, look.spans ?? []).flatMap((s, i) => {
      if (!exact && i) return []; // can't be split: it takes the look of its first part
      const place = exact ? { text: r.text.slice(s.start - r.start, s.stop - r.start), start: s.start, stop: s.stop } : r;
      const node = document.createTextNode(place.text);
      places.set(node, place);
      return s.id === undefined || !look.wrap ? node : look.wrap(s.id, node);
    });
  });
}

/** The raw positions a selection covers, or null when it holds none of the paper's text. */
export function selection(r: Range, within: Element): { start: number; stop: number } | null {
  const walk = document.createTreeWalker(within, NodeFilter.SHOW_TEXT);
  let start: number | undefined;
  let stop = 0;
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
    const p = places.get(n);
    if (!p || !r.intersectsNode(n)) continue;
    const from = n === r.startContainer ? r.startOffset : 0;
    const to = n === r.endContainer ? r.endOffset : n.length;
    if (to <= from) continue;
    const exact = p.stop - p.start === p.text.length;
    start ??= exact ? p.start + from : p.start;
    stop = exact ? p.start + to : p.stop;
  }
  return start === undefined ? null : { start, stop };
}

/** A passage or a suggestion, formatted when it is running text. A piece that would become a list, a table or several paragraphs stays as written. */
export function passage(s: string): Node[] {
  const lead = /^\s*/.exec(s)![0];
  const trail = /\s*$/.exec(s.slice(lead.length))![0];
  const nodes = parse(s);
  if (nodes.length !== 1 || nodes[0].type !== "paragraph") return [document.createTextNode(s)];
  return [document.createTextNode(lead ? " " : ""), ...nodes[0].children.map((n) => inline(n, {})), document.createTextNode(trail ? " " : "")];
}

/** The same as plain text, for places that cut it short. */
export const plain = (s: string) => parse(s).map(shown).join(" ").replace(/\s+/g, " ").trim();
