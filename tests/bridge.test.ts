// Run: node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { byYear, links, yearLabel } from "../src/papers/bridge.ts";

const p = (id: string, year: number | null, cited = 0, references: string[] = []) => ({
  id,
  year,
  cited,
  references,
});

test("byYear puts papers with no year last and breaks ties by citations", () => {
  const order = byYear([p("a", 2010, 1), p("b", null, 99), p("c", 1890), p("d", 2010, 5)]);
  assert.deepEqual(
    order.map((x) => x.id),
    ["c", "d", "a", "b"]
  );
});

test("links sorts each citation into refs, cites or carry", () => {
  const refs = [p("r1", 2000, 0, ["r2", "elsewhere"]), p("r2", 1999)];
  const cites = [p("c1", 2020, 0, ["c2", "r1", "THIS"]), p("c2", 2019, 0, ["r2"])];
  assert.deepEqual(links(refs, cites), [
    { from: "r1", to: "r2", kind: "refs" },
    { from: "c1", to: "c2", kind: "cites" },
    { from: "c1", to: "r1", kind: "carry" },
    { from: "c2", to: "r2", kind: "carry" },
  ]);
});

test("links ignores self-citations and repeated IDs", () => {
  const refs = [p("r1", 2000, 0, ["r1", "r2", "r2"]), p("r2", 1999)];
  assert.deepEqual(links(refs, []), [{ from: "r1", to: "r2", kind: "refs" }]);
});

test("a paper that is both a reference and a citer is drawn once, as a reference", () => {
  const both = p("x", 2018, 0, ["r1"]);
  const r1 = p("r1", 2000);
  assert.deepEqual(links([both, r1], [both]), [{ from: "x", to: "r1", kind: "refs" }]);
});

test("yearLabel", () => {
  assert.equal(yearLabel(2014), "2014");
  assert.equal(yearLabel(2014, true), "’14");
  assert.equal(yearLabel(null), "n.d.");
  assert.equal(yearLabel(null, true), "n.d.");
});
