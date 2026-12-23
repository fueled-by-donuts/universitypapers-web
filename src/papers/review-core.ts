// Review: the pure part. papersd counts spans in UTF-8 bytes of a version's
// raw text; the browser counts UTF-16 code units. Everything that crosses
// that line goes through Offsets, and nothing here touches the DOM.

/** Maps between UTF-16 indexes into a string and UTF-8 byte offsets of it. */
export class Offsets {
  readonly text: string;
  /** byte[i] is the UTF-8 offset of UTF-16 index i; byte[text.length] is the byte length. */
  private readonly byte: Uint32Array;

  constructor(text: string) {
    this.text = text;
    this.byte = new Uint32Array(text.length + 1);
    let b = 0;
    for (let i = 0; i < text.length; i++) {
      this.byte[i] = b;
      const c = text.charCodeAt(i);
      if (c < 0x80) b += 1;
      else if (c < 0x800) b += 2;
      else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) {
        const d = text.charCodeAt(i + 1);
        if (d >= 0xdc00 && d <= 0xdfff) {
          this.byte[++i] = b; // the low surrogate is not a boundary: it shares the pair's start
          b += 4;
          continue;
        }
        b += 3;
      } else b += 3;
    }
    this.byte[text.length] = b;
  }

  get bytes(): number {
    return this.byte[this.text.length];
  }

  toByte(i: number): number {
    return this.byte[Math.max(0, Math.min(i, this.text.length))];
  }

  /** The UTF-16 index of a byte offset; an offset inside a character rounds down to its start. */
  toChar(b: number): number {
    let lo = 0;
    let hi = this.text.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.byte[mid] <= b) lo = mid;
      else hi = mid - 1;
    }
    // Step back off a low surrogate, which shares its pair's offset.
    if (lo > 0 && this.byte[lo - 1] === this.byte[lo]) lo--;
    return lo;
  }
}

export interface Block {
  kind: "h" | "p";
  level: number; // heading level, 0 for a paragraph
  start: number; // UTF-16 index of the block's first shown character in the text
  text: string; // exactly text.slice(start, start + text.length)
}

/** Splits a paper's raw text into blocks on blank lines. A line of #'s opens a heading; the #'s aren't shown. */
export function blocks(text: string): Block[] {
  const out: Block[] = [];
  const re = /\S[\s\S]*?(?=\n[ \t]*\n|\s*$)/g;
  for (let m: RegExpExecArray | null; (m = re.exec(text)); ) {
    let start = m.index;
    let body = m[0];
    const h = /^(#{1,6})[ \t]+/.exec(body);
    if (h && !body.includes("\n")) {
      start += h[0].length;
      body = body.slice(h[0].length);
      out.push({ kind: "h", level: h[1].length, start, text: body });
    } else out.push({ kind: "p", level: 0, start, text: body });
  }
  return out;
}

/** "§n" for the nth heading at or before UTF-16 index i, counting headings below the paper's title. */
export function section(bs: Block[], i: number): string {
  const heads = bs.filter((b) => b.kind === "h");
  const top = Math.min(...heads.map((b) => b.level));
  // A single top-level heading is the title; sections are the level under it.
  const titled = heads.filter((b) => b.level === top).length === 1 && heads.some((b) => b.level > top);
  let n = 0;
  for (const b of heads) {
    if (b.start > i) break;
    if (!titled || b.level === top + 1) n++;
  }
  return n ? `§${n}` : "";
}

/** 2026-12-17 as "17 December 2026"; anything else as it is. */
export function day(iso?: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }) : iso ?? "";
}

export function words(text: string): number {
  return (text.match(/\S+/g) ?? []).length;
}

// ---- Revisions ----

export interface Change {
  seq: number;
  suggestion?: string;
  annotation?: string;
  authorHandle?: string; // who wrote the note the suggestion answers
  start: number; // bytes into the base version
  stop: number;
  old: string;
  new: string;
  decision?: "" | "keep" | "drop" | "request";
  requestNote?: string;
  /** Figures, names and whole claims neither the paper nor a note has. */
  unsupported?: string[];
  /** The Agent left a fact for the author to fill in. */
  gap?: boolean;
}

/** Whether approval waits for a decision on this change (papersd Approve refuses until then). */
export const needsDecision = (c: Change) => !c.decision && (!!c.gap || !!c.unsupported?.length);

/** What to tell the author about text the Agent couldn't support, or "". */
export function doubt(x: { unsupported?: string[]; gap?: boolean }): string {
  if (x.unsupported?.length) return `Not in the paper or in any note: ${quoted(x.unsupported)}. The Agent may have made ${x.unsupported.length === 1 ? "it" : "them"} up.`;
  if (x.gap) return "The Agent needs a fact from you. Send it back with the fact in your note.";
  return "";
}

/** What the check found, as one list. A claim is a whole sentence, so it is quoted; a figure or a name isn't. */
const quoted = (found: string[]) => found.map((f) => (/\s\S+\s/.test(f) ? `“${f.replace(/\.$/, "")}”` : f)).join(", ");

/** What to tell the person merging about a section the Agent wrote, or "". */
export function sectionDoubt(s: { unsupported?: string[]; claimsChecked?: boolean }): string {
  const found = s.unsupported?.length ? `Not found in the sources: ${quoted(s.unsupported)}. Check before you approve.` : "";
  const missed = s.claimsChecked === false ? "Not every sentence here was checked against the sources." : "";
  return [found, missed].filter(Boolean).join(" ");
}

/** A run of the text a revision would produce: unchanged, new from change seq, or a marker where change seq was sent back. */
export interface Run {
  kind: "same" | "new" | "sent";
  text: string;
  seq?: number;
}

/** Whether approving now makes the change: kept and undecided changes are made (papersd Approve). */
export const made = (c: Change) => !c.decision || c.decision === "keep";

/**
 * The text approval would produce from the base version's text, as runs, so
 * the page can underline what is new. Changes are sliced by bytes, as papersd
 * applies them; a change whose old text doesn't match is an error, not a guess.
 */
export function preview(base: string, changes: Change[]): Run[] {
  const at = new Offsets(base);
  const runs: Run[] = [];
  let pos = 0; // UTF-16
  for (const c of [...changes].sort((a, b) => a.start - b.start)) {
    const s = at.toChar(c.start);
    const e = at.toChar(c.stop);
    if (at.toByte(s) !== c.start || at.toByte(e) !== c.stop || base.slice(s, e) !== c.old) {
      throw new Error(`change ${c.seq} doesn't match the base text`);
    }
    if (s < pos) throw new Error(`change ${c.seq} overlaps the one before it`);
    if (s > pos) runs.push({ kind: "same", text: base.slice(pos, s) });
    if (made(c)) {
      if (c.new) runs.push({ kind: "new", text: c.new, seq: c.seq });
    } else {
      if (e > s) runs.push({ kind: "same", text: c.old });
      if (c.decision === "request") runs.push({ kind: "sent", text: "", seq: c.seq });
    }
    pos = e;
  }
  if (pos < base.length) runs.push({ kind: "same", text: base.slice(pos) });
  return runs;
}

/** The plain text of runs. */
export const joined = (runs: Run[]) => runs.map((r) => r.text).join("");

export interface Tally {
  kept: number;
  dropped: number;
  sent: number;
  undecided: number;
}

export function tally(changes: Change[]): Tally {
  const t = { kept: 0, dropped: 0, sent: 0, undecided: 0 };
  for (const c of changes) {
    if (c.decision === "keep") t.kept++;
    else if (c.decision === "drop") t.dropped++;
    else if (c.decision === "request") t.sent++;
    else t.undecided++;
  }
  return t;
}

// ---- Annotations ----

export type Intent = "" | "remark" | "rewrite" | "clarify";

export interface Annotation {
  id: string;
  paper: string;
  versionId: string;
  version: number;
  author: string;
  authorHandle: string;
  start: number;
  stop: number;
  quote: string;
  note: string;
  intent: Intent;
  intentBy: "agent" | "reader" | "";
  status: "open" | "resolved" | "waiting";
  /** Set when a version added by hand no longer has the passage. */
  resolvedReason?: string;
  created: number;
  suggestion: { id: string; replacement: string | null; noteFromAuthor?: string; previous?: string; unsupported?: string[]; gap?: boolean } | null;
  /** How an approval settled it, in which version, and what the passage reads there. */
  outcome?: "made" | "dropped";
  outcomeVersion?: number;
  outcomeText?: string;
}

/** How a resolved note ended, for the person who wrote it. */
export function ending(a: Annotation): string {
  if (a.outcome === "made") return `✓ Changed in V${a.outcomeVersion}`;
  if (a.outcome === "dropped") return "The author kept the text as it was";
  return a.resolvedReason ? `Closed: ${a.resolvedReason}` : "✓ Resolved";
}

// ---- Inbox ----

export interface InboxItem {
  id: string;
  kind: "note" | "made" | "dropped" | "gone" | "accepted" | "declined";
  actorHandle: string;
  paper: string;
  title?: string; // empty when you can no longer read it
  version?: number;
  annotation?: string;
  quote?: string;
  note?: string;
  created: number;
  seen: boolean;
}

/** Items newest first, with one person's run of notes on one paper as a single group. New and seen notes stay apart. */
export function groups(items: InboxItem[]): InboxItem[][] {
  const out: InboxItem[][] = [];
  for (const i of items) {
    const g = out[out.length - 1]?.[0];
    if (g && i.kind === "note" && g.kind === "note" && g.paper === i.paper && g.actorHandle === i.actorHandle && g.seen === i.seen) out[out.length - 1].push(i);
    else out.push([i]);
  }
  return out;
}

export type State = "resolved" | "waiting" | "reading" | "remark" | "writing" | "ready";

/** Where an annotation stands, in the order a person cares about. */
export function state(a: Annotation): State {
  if (a.status === "resolved") return "resolved";
  if (a.status === "waiting") return "waiting";
  if (!a.intent) return "reading";
  if (a.intent === "remark") return "remark";
  return a.suggestion?.replacement != null ? "ready" : "writing";
}

export const stateLabel: Record<State, string> = {
  resolved: "✓ Resolved",
  waiting: "● Waiting for the Agent",
  reading: "● Agent reading…",
  remark: "Nothing to change",
  writing: "● Agent writing…",
  ready: "✓ Suggestion ready",
};

export const intentMeaning: Record<Exclude<Intent, "">, string> = {
  remark: "A remark: nothing in the text changes. The author sees your note.",
  rewrite: "Change the text. The Agent writes a suggestion for the author to approve.",
  clarify: "The passage is unclear. The Agent writes a clearer version for the author to approve.",
};

/** Each annotation author's handle, by account id. */
export function readerNames(list: Annotation[]): Map<string, string> {
  const names = new Map<string, string>();
  for (const a of list) if (a.authorHandle) names.set(a.author, a.authorHandle);
  return names;
}

/**
 * Highlights for one block: the parts of [from, to) (UTF-16) each annotation
 * covers, as segments in order. Overlaps go to the annotation that starts first.
 */
export function segments(from: number, to: number, spans: { id: string; start: number; stop: number }[]) {
  const out: { start: number; stop: number; id?: string }[] = [];
  let pos = from;
  const inBlock = spans
    .filter((s) => s.stop > from && s.start < to)
    .sort((a, b) => a.start - b.start || b.stop - a.stop);
  for (const s of inBlock) {
    const a = Math.max(s.start, pos);
    const b = Math.min(s.stop, to);
    if (b <= a) continue;
    if (a > pos) out.push({ start: pos, stop: a });
    out.push({ start: a, stop: b, id: s.id });
    pos = b;
  }
  if (pos < to) out.push({ start: pos, stop: to });
  return out;
}

/** "3 Dec" style, or "just now" / "N min ago" for the last hour. */
export function when(ms: number, now = Date.now()): string {
  const d = now - ms;
  if (d < 60_000) return "just now";
  if (d < 3_600_000) return `${Math.floor(d / 60_000)} min ago`;
  return new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

/** Line ends as a textarea gives them back, without blank lines at the top: how papersd stores what is saved. */
const plainText = (s: string) => s.replace(/\r\n?/g, "\n").replace(/^\n+/, "");

export const sameText = (a: string, b: string) => plainText(a) === plainText(b);

/** The open notes whose passage is no longer anywhere in the edited text: papersd closes these on save. */
export function closedBy(before: string, notes: Annotation[], after: string): Annotation[] {
  if (!notes.length) return [];
  const at = new Offsets(before);
  const text = plainText(after);
  return notes.filter((a) => {
    const passage = before.slice(at.toChar(a.start), at.toChar(a.stop));
    return !passage || !text.includes(passage);
  });
}

/** The date where the reader is, as YYYY-MM-DD. */
export function today(now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
}
