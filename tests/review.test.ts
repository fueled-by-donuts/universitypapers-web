// Run: node --test tests/
// papersd counts spans in UTF-8 bytes; the page counts UTF-16 units. These pin the crossing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Offsets, blocks, section, preview, joined, segments, state, tally, readerNames, needsDecision, doubt, sectionDoubt, groups, ending, closedBy, sameText, today, type InboxItem, type Annotation, type Change } from "../src/papers/review-core.ts";

const enc = new TextEncoder();
const bytes = (s: string) => enc.encode(s).length;

test("offsets match TextEncoder for every boundary, including —, ’, § and an emoji", () => {
  const t = "§2 — it’s “mostly” 📜 print, café.";
  const at = new Offsets(t);
  assert.equal(at.bytes, bytes(t));
  for (let i = 0; i <= t.length; i++) {
    const code = t.charCodeAt(i - 1);
    if (code >= 0xd800 && code <= 0xdbff) continue; // inside the emoji's surrogate pair
    assert.equal(at.toByte(i), bytes(t.slice(0, i)), `index ${i}`);
    assert.equal(at.toChar(at.toByte(i)), i, `round trip ${i}`);
  }
});

test("a byte offset inside a character rounds down to its start", () => {
  const t = "a—b📜c";
  const at = new Offsets(t);
  assert.equal(at.toChar(2), 1); // inside —
  assert.equal(at.toChar(6), 3); // inside 📜
  assert.equal(at.toChar(at.bytes), t.length);
});

test("blocks keep their offsets and drop heading marks", () => {
  const t = "# Title\n\n## 1. Print — before 1517\n\nBy 1500, presses ran.\nStill the same block.\n\n\n## 2. Luther\n\nPamphlets.";
  const bs = blocks(t);
  assert.deepEqual(bs.map((b) => [b.kind, b.level, b.text]), [
    ["h", 1, "Title"],
    ["h", 2, "1. Print — before 1517"],
    ["p", 0, "By 1500, presses ran.\nStill the same block."],
    ["h", 2, "2. Luther"],
    ["p", 0, "Pamphlets."],
  ]);
  for (const b of bs) assert.equal(t.slice(b.start, b.start + b.text.length), b.text);
  assert.equal(section(bs, t.indexOf("By 1500")), "§1");
  assert.equal(section(bs, t.indexOf("Pamphlets")), "§2");
  assert.equal(section(bs, 0), "");
});

test("preview applies kept and undecided changes by bytes, as papersd does", () => {
  const base = "It’s cheap — a third of print, 1518.";
  const at = new Offsets(base);
  const span = (s: string) => ({ start: at.toByte(base.indexOf(s)), stop: at.toByte(base.indexOf(s) + s.length), old: s });
  const changes: Change[] = [
    { seq: 1, suggestion: "s1", ...span("cheap"), new: "cheap enough", decision: "keep" },
    { seq: 2, suggestion: "s2", ...span("a third"), new: "one third", decision: "request", requestNote: "range" },
    { seq: 3, ...span("1518"), new: "1518–1525", decision: "" },
    { seq: 4, suggestion: "s4", ...span("It’s"), new: "It was", decision: "drop" },
  ];
  const runs = preview(base, changes);
  assert.equal(joined(runs), "It’s cheap enough — a third of print, 1518–1525.");
  assert.deepEqual(runs.filter((r) => r.kind !== "same").map((r) => [r.kind, r.seq]), [["new", 1], ["sent", 2], ["new", 3]]);
  assert.deepEqual(tally(changes), { kept: 1, dropped: 1, sent: 1, undecided: 1 });
});

test("preview refuses a change that doesn't match the base", () => {
  assert.throws(() => preview("abc", [{ seq: 1, start: 0, stop: 2, old: "xy", new: "z" }]), /doesn't match/);
});

test("segments split a block around annotations without losing text", () => {
  const segs = segments(10, 30, [
    { id: "a", start: 5, stop: 15 },
    { id: "b", start: 20, stop: 25 },
    { id: "c", start: 22, stop: 40 },
  ]);
  assert.deepEqual(segs, [
    { start: 10, stop: 15, id: "a" },
    { start: 15, stop: 20 },
    { start: 20, stop: 25, id: "b" },
    { start: 25, stop: 30, id: "c" },
  ]);
});

test("an annotation's state follows status, then intent, then the suggestion", () => {
  const a = { status: "open", intent: "rewrite", suggestion: { id: "s", replacement: null } } as any;
  assert.equal(state(a), "writing");
  assert.equal(state({ ...a, suggestion: { id: "s", replacement: "x" } }), "ready");
  assert.equal(state({ ...a, status: "waiting" }), "waiting");
  assert.equal(state({ ...a, intent: "remark", suggestion: null }), "remark");
  assert.equal(state({ ...a, intent: "" }), "reading");
});

test("readers are named by their handle, keyed by account id", () => {
  const a = (author: string, authorHandle: string) => ({ author, authorHandle }) as Annotation;
  const names = readerNames([a("u1", "ann"), a("u2", "bob"), a("u1", "ann")]);
  assert.equal(names.get("u1"), "ann");
  assert.equal(names.get("u2"), "bob");
  assert.equal(names.size, 2);
});

test("a change the Agent couldn't support waits for a decision", () => {
  const c = { seq: 1, start: 0, stop: 1, old: "a", new: "b" };
  assert.equal(needsDecision(c), false);
  assert.equal(needsDecision({ ...c, gap: true }), true);
  assert.equal(needsDecision({ ...c, unsupported: ["1520"] }), true);
  assert.equal(needsDecision({ ...c, unsupported: ["1520"], decision: "keep" }), false);
  assert.match(doubt({ unsupported: ["1520", "1530"] }), /1520, 1530/);
  assert.equal(doubt({}), "");
  assert.match(doubt({ unsupported: ["1520", "Experts told him so."] }), /: 1520, “Experts told him so”\. The/);
  assert.equal(sectionDoubt({ claimsChecked: true }), "");
  assert.match(sectionDoubt({ unsupported: ["It had faded away."], claimsChecked: false }), /“It had faded away”\. Check.*Not every sentence/);
});

test("the inbox groups one person's notes on one paper, and nothing else", () => {
  const i = (o: Partial<InboxItem>): InboxItem => ({ id: "", kind: "note", actorHandle: "ann", paper: "p", created: 0, seen: false, ...o });
  const g = groups([i({}), i({}), i({ seen: true }), i({ kind: "made" }), i({ kind: "made" }), i({ paper: "q" }), i({ actorHandle: "bo", paper: "q" })]);
  assert.deepEqual(g.map((x) => x.length), [2, 1, 1, 1, 1, 1]);
});

test("a resolved note says how it ended", () => {
  const a = { outcome: "made", outcomeVersion: 2 } as Annotation;
  assert.equal(ending(a), "✓ Changed in V2");
  assert.match(ending({ resolvedReason: "the passage is not in version 3" } as Annotation), /version 3/);
});

test("an edit closes the notes whose passage is gone, and only those", () => {
  const before = "It’s cheap — a third of print.\r\nPresses ran.";
  const at = new Offsets(before);
  const note = (id: string, quote: string) => {
    const i = before.indexOf(quote);
    return { id, start: at.toByte(i), stop: at.toByte(i + quote.length), quote } as Annotation;
  };
  const notes = [note("a", "a third"), note("b", "Presses ran."), note("c", "cheap —")];
  assert.deepEqual(closedBy(before, notes, before).map((a) => a.id), []);
  assert.deepEqual(closedBy(before, notes, "New opening. It’s cheap, a third of print.\nPresses ran.").map((a) => a.id), ["c"]);
  assert.deepEqual(closedBy(before, notes, "Nothing left.").map((a) => a.id), ["a", "b", "c"]);
});

test("line ends and blank lines at the top are not an edit", () => {
  assert.ok(sameText("\r\n# A\r\n\r\ntext", "# A\n\ntext"));
  assert.ok(!sameText("# A\ntext", "# A\ntext "));
});

test("today is the reader's own date", () => {
  assert.equal(today(new Date(2026, 0, 5, 23, 59)), "2026-01-05");
});
