/** Splitting a block's text into sentences, and mapping a character offset back to the text piece it sits in. No DOM, so node can test it. */

export type Span = { start: number; end: number; text: string };

const SAYABLE = /[\p{L}\p{N}]/u;

/** Sentences of `text`, trimmed, with their offsets in `text`. Pieces with no letter or digit are dropped. */
export function sentences(text: string, lang = "en"): Span[] {
  const cuts: [number, number][] = [];
  if (typeof Intl !== "undefined" && "Segmenter" in Intl) {
    const seg = new Intl.Segmenter(lang, { granularity: "sentence" });
    for (const s of seg.segment(text)) cuts.push([s.index, s.index + s.segment.length]);
  } else {
    const re = /[^.!?]+(?:[.!?]+["'’”)\]]*\s*|$)/g;
    for (const m of text.matchAll(re)) if (m[0]) cuts.push([m.index!, m.index! + m[0].length]);
  }
  const out: Span[] = [];
  for (let [start, end] of cuts) {
    while (start < end && /\s/.test(text[start])) start++;
    while (end > start && /\s/.test(text[end - 1])) end--;
    const piece = text.slice(start, end);
    if (!SAYABLE.test(piece)) continue;
    // The segmenter cuts after "e.g." or "Fig." too; a piece starting lower-case continues the one before.
    const last = out[out.length - 1];
    if (last && /^[\p{Ll}\d(]/u.test(piece) && /\b\p{L}{1,4}\.$/u.test(last.text)) {
      last.end = end;
      last.text = text.slice(last.start, end);
    } else out.push({ start, end, text: piece });
  }
  return out;
}

/**
 * Which piece holds offset `at` of the joined text, and where inside it. `lengths` are the pieces' lengths in order.
 * An offset on a seam goes to the later piece, unless `end` is set: the end of a range belongs to the earlier one.
 */
export function locate(lengths: number[], at: number, end = false): [number, number] {
  let base = 0;
  for (let i = 0; i < lengths.length; i++) {
    const next = base + lengths[i];
    if (at < next || (end && at === next) || i === lengths.length - 1)
      return [i, Math.min(Math.max(at - base, 0), lengths[i])];
    base = next;
  }
  return [0, 0];
}

/** The word starting at `at` in `text`: where it ends. Used when a voice reports a word boundary without its length. */
export function wordEnd(text: string, at: number): number {
  const m = /^[\p{L}\p{N}\p{M}'’-]+/u.exec(text.slice(at));
  return at + (m ? m[0].length : 1);
}
