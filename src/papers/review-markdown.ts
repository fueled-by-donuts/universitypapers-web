// A paper's Markdown as a tree whose text knows where it sits in the raw
// text. Notes and changes are positions in the raw text (papersd), so the page
// needs the way back from any shown character to its place there. No DOM here:
// review-text.ts builds the page from this.

import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmTable } from "micromark-extension-gfm-table";
import { gfmTableFromMarkdown } from "mdast-util-gfm-table";

/** Shown text and its place in the raw text. Unless it stands for an entity such as &amp;, it is raw.slice(start, stop). */
export interface Run {
  text: string;
  start: number;
  stop: number;
}

export interface MdNode {
  type:
    | "heading" | "paragraph" | "list" | "item" | "quote" | "code" | "table" | "row" | "cell" | "rule" // blocks
    | "strong" | "em" | "inlineCode" | "link" | "break" | "text"; // inline
  start: number; // UTF-16 indexes into the raw text, marks included
  stop: number;
  children: MdNode[];
  runs?: Run[]; // of text, inlineCode and code
  level?: number; // of a heading
  ordered?: boolean; // of a list
  first?: number; // of an ordered list
  align?: (string | null)[]; // of a table
  href?: string; // of a link
}

const INLINE = new Set(["strong", "em", "inlineCode", "link"]);

export function parse(raw: string): MdNode[] {
  const tree = fromMarkdown(raw, { extensions: [gfmTable()], mdastExtensions: [gfmTableFromMarkdown()] });
  const urls = new Map<string, string>();
  const find = (n: any) => {
    if (n.type === "definition" && !urls.has(n.identifier)) urls.set(n.identifier, n.url);
    n.children?.forEach(find);
  };
  find(tree);

  const kids = (n: any): MdNode[] => (n.children ?? []).flatMap(one);
  const one = (n: any): MdNode[] => {
    const start = n.position.start.offset as number;
    const stop = n.position.end.offset as number;
    const at = { start, stop };
    /** Shown as written: what this page has no way to show, or won't (HTML). */
    const literal = (): MdNode => ({ type: "text", ...at, children: [], runs: [{ text: raw.slice(start, stop), start, stop }] });
    switch (n.type) {
      case "heading": return [{ type: "heading", ...at, level: n.depth, children: kids(n) }];
      case "paragraph": return [{ type: "paragraph", ...at, children: kids(n) }];
      case "list": return [{ type: "list", ...at, ordered: !!n.ordered, first: n.start ?? 1, children: kids(n) }];
      case "listItem": return [{ type: "item", ...at, children: kids(n) }];
      case "blockquote": return [{ type: "quote", ...at, children: kids(n) }];
      case "table": return [{ type: "table", ...at, align: n.align ?? [], children: kids(n) }];
      case "tableRow": return [{ type: "row", ...at, children: kids(n) }];
      case "tableCell": return [{ type: "cell", ...at, children: kids(n) }];
      case "thematicBreak": return [{ type: "rule", ...at, children: [] }];
      case "break": return [{ type: "break", ...at, children: [] }];
      case "strong": return [{ type: "strong", ...at, children: kids(n) }];
      case "emphasis": return [{ type: "em", ...at, children: kids(n) }];
      case "text": return linked({ type: "text", ...at, children: [], runs: align(raw, start, stop, n.value) });
      case "inlineCode": {
        const ticks = /^`+/.exec(raw.slice(start, stop))![0].length;
        return [{ type: "inlineCode", ...at, children: [], runs: align(raw, start + ticks, stop - ticks, n.value) }];
      }
      case "code": {
        const fenced = /^(```|~~~)/.test(raw.slice(start, stop));
        const from = fenced ? raw.indexOf("\n", start) + 1 || stop : start;
        return [{ type: "code", ...at, children: [], runs: align(raw, from, stop, n.value) }];
      }
      case "link": return link(n.url, at, kids(n));
      case "linkReference": return urls.has(n.identifier) ? link(urls.get(n.identifier)!, at, kids(n)) : [literal()];
      case "definition": return [];
      case "html": return inInline.has(n) ? [literal()] : [{ type: "paragraph", ...at, children: [literal()] }];
      default: return [literal()]; // images among them: there are no uploads, and one from elsewhere would tell its host who reads
    }
  };
  // HTML is inline when its parent holds text, a block otherwise.
  const inInline = new Set<any>();
  const mark = (n: any) => {
    for (const c of n.children ?? []) {
      if (["paragraph", "heading", "strong", "emphasis", "link", "linkReference", "tableCell"].includes(n.type)) inInline.add(c);
      mark(c);
    }
  };
  mark(tree);
  return kids(tree);
}

/** Only addresses a reader can expect: a paper is someone else's text. */
function link(url: string, at: { start: number; stop: number }, children: MdNode[]): MdNode[] {
  return /^(https?:|mailto:)/i.test(url) ? [{ type: "link", ...at, href: url, children }] : children;
}

/** Pairs shown text with the raw text it came from, which also has escapes, entities and the marks and indents that open a line. */
function align(raw: string, from: number, to: number, value: string): Run[] {
  const runs: Run[] = [];
  let i = 0;
  let j = from;
  while (i < value.length) {
    if (j >= to) return [{ text: value, start: from, stop: to }];
    const entity = raw[j] === "&" ? /^&(#[xX]?[\da-fA-F]{1,7}|[a-zA-Z][\da-zA-Z]*);/.exec(raw.slice(j, Math.min(to, j + 40))) : null;
    if (entity && !value.startsWith(entity[0], i)) {
      const text = String.fromCodePoint(value.codePointAt(i)!);
      runs.push({ text, start: j, stop: j + entity[0].length });
      i += text.length;
      j += entity[0].length;
      continue;
    }
    if (raw[j] === value[i] && !(raw[j] === "\\" && raw[j + 1] === "\\" && value[i + 1] !== "\\")) {
      const last = runs[runs.length - 1];
      if (last && last.stop === j && last.stop - last.start === last.text.length) {
        last.text += value[i];
        last.stop++;
      } else runs.push({ text: value[i], start: j, stop: j + 1 });
      i++;
      j++;
    } else if (/[\s>\\]/.test(raw[j])) j++;
    else return [{ text: value, start: from, stop: to }]; // not understood: shown right, selected whole
  }
  return runs;
}

/** Bare addresses in text, as links of their own. */
function linked(n: MdNode): MdNode[] {
  const out: MdNode[] = [];
  const add = (r: Run) => {
    const last = out[out.length - 1];
    if (last?.type === "text") {
      last.runs!.push(r);
      last.stop = r.stop;
    } else out.push({ type: "text", start: r.start, stop: r.stop, children: [], runs: [r] });
  };
  for (const r of n.runs!) {
    let pos = 0;
    for (const m of r.text.matchAll(/https?:\/\/[^\s<>"“”]+/g)) {
      let url = m[0].replace(/[.,;:!?'’*]+$/, "");
      while (url.endsWith(")") && url.split(")").length > url.split("(").length) url = url.slice(0, -1).replace(/[.,;:!?'’*]+$/, "");
      const a = m.index;
      const b = a + url.length;
      if (a > pos) add({ text: r.text.slice(pos, a), start: r.start + pos, stop: r.start + a });
      const run = { text: url, start: r.start + a, stop: r.start + b };
      out.push({ type: "link", start: run.start, stop: run.stop, href: url, children: [{ type: "text", start: run.start, stop: run.stop, children: [], runs: [run] }] });
      pos = b;
    }
    if (pos < r.text.length) add(pos ? { text: r.text.slice(pos), start: r.start + pos, stop: r.stop } : r);
  }
  return out;
}

/** The text of a node as it is shown. */
export const shown = (n: MdNode): string =>
  n.runs ? n.runs.map((r) => r.text).join("") : n.type === "break" ? "\n" : n.children.map(shown).join("");

/**
 * A selection widened so it never cuts through bold, italics, code or a link:
 * the Agent replaces the raw text between the two ends, and half a pair of
 * marks would be left behind. Inside one of them it stays as it is.
 */
export function whole(nodes: MdNode[], start: number, stop: number): { start: number; stop: number } {
  const visit = (list: MdNode[]): boolean => {
    for (const n of list) {
      if (n.stop <= start || n.start >= stop) continue;
      if (INLINE.has(n.type)) {
        const from = Math.min(...leaves(n).map((r) => r.start));
        const to = Math.max(...leaves(n).map((r) => r.stop));
        const inside = start >= from && stop <= to;
        if (!inside && (n.start < start || n.stop > stop)) {
          start = Math.min(start, n.start);
          stop = Math.max(stop, n.stop);
          return true;
        }
      }
      if (visit(n.children)) return true;
    }
    return false;
  };
  while (visit(nodes));
  return { start, stop };
}

export const leaves = (n: MdNode): Run[] => n.runs ?? n.children.flatMap(leaves);

/** Columns to set flush right: marked so, or holding only figures. */
export function rightColumns(table: MdNode): boolean[] {
  const [, ...rows] = table.children;
  return (table.children[0]?.children ?? []).map((_, i) => {
    if (table.align?.[i]) return table.align[i] === "right";
    const cells = rows.map((r) => (r.children[i] ? shown(r.children[i]).trim() : "")).filter(Boolean);
    return i > 0 && cells.length > 0 && cells.every((c) => c.length < 20 && /^([~≈<>≤≥+−–-]\s?)?[$€£]?\d/.test(c) || /^[–—-]$/.test(c));
  });
}

const REFS = /^(\d+[.)]?\s+)?(references|works cited|works referenced|bibliography|sources|r[ée]f[ée]rences|bibliographie)\b/i;
export const isReferences = (heading: string) => REFS.test(heading.trim());
