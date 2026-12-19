// Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { sentences, locate, wordEnd } from "../src/papers/sentences.ts";

test("splits sentences and keeps their offsets", () => {
  const t = "A paper argues. It quotes sources!  Does it hold? Yes.";
  const s = sentences(t);
  assert.deepEqual(s.map((x) => x.text), ["A paper argues.", "It quotes sources!", "Does it hold?", "Yes."]);
  for (const x of s) assert.equal(t.slice(x.start, x.end), x.text);
});

test("an abbreviation does not end a sentence", () => {
  const s = sentences("Most sources, e.g. books, are primary. Fig. 2 shows it.");
  assert.deepEqual(s.map((x) => x.text), ["Most sources, e.g. books, are primary.", "Fig. 2 shows it."]);
});

test("drops pieces with nothing to say", () => {
  assert.deepEqual(sentences("  — … ").length, 0);
});

test("locate maps a joined offset to its piece", () => {
  const lengths = [5, 3, 4]; // "Hello", " **", "bold"
  assert.deepEqual(locate(lengths, 0), [0, 0]);
  assert.deepEqual(locate(lengths, 5), [1, 0]);
  assert.deepEqual(locate(lengths, 5, true), [0, 5]);
  assert.deepEqual(locate(lengths, 12, true), [2, 4]);
  assert.deepEqual(locate(lengths, 9), [2, 1]);
});

test("wordEnd finds the end of a word", () => {
  assert.equal(wordEnd("it's well-known here", 0), 4);
  assert.equal(wordEnd("it's well-known here", 5), 15);
});
