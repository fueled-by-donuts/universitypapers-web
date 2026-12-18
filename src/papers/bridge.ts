/** What the citation graph draws, worked out without the DOM so it can be tested on its own. */

export interface Neighbour {
  id: string;
  year: number | null;
  cited: number;
  references: string[];
}

export type LinkKind = "refs" | "cites" | "carry";
export interface Link {
  /** The paper doing the citing. */
  from: string;
  /** The paper it cites. */
  to: string;
  /**
   * refs: one reference cites another. cites: one citing paper cites another.
   * carry: a citing paper also cites one of this paper's references.
   */
  kind: LinkKind;
}

/** Oldest first; papers without a year go last; within a year, the most cited first. */
export function byYear<T extends Neighbour>(papers: T[]): T[] {
  return [...papers].sort(
    (a, b) => (a.year ?? Infinity) - (b.year ?? Infinity) || b.cited - a.cited
  );
}

/** Every citation between the papers shown, apart from the ones to and from the open paper. */
export function links(refs: Neighbour[], cites: Neighbour[]): Link[] {
  const side = new Map<string, "refs" | "cites">();
  for (const p of refs) side.set(p.id, "refs");
  for (const p of cites) if (!side.has(p.id)) side.set(p.id, "cites");
  const out: Link[] = [];
  const seen = new Set<string>();
  for (const p of [...refs, ...cites]) {
    const from = side.get(p.id)!;
    for (const to of p.references) {
      const there = side.get(to);
      const key = p.id + ">" + to;
      if (!there || to === p.id || seen.has(key)) continue;
      seen.add(key);
      out.push({
        from: p.id,
        to,
        kind: from === there ? from : "carry",
      });
    }
  }
  return out;
}

/** "2014", or "’14" where room is short; "n.d." when OpenAlex has no year. */
export function yearLabel(year: number | null, short = false): string {
  if (!year) return "n.d.";
  return short ? "’" + String(year).slice(-2) : String(year);
}
