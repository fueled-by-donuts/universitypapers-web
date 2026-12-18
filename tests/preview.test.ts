// Run: node --test tests/
// What a link preview says, and the card's circle layout. The Worker-only parts are checked by running it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { byline, cleanQuery, cleanWorkId, tagsFor } from "../worker/preview.ts";
import { pack } from "../og/card.ts";

test("cleanQuery keeps one short line and drops empties", () => {
  assert.equal(cleanQuery("  quantum \n\t error   correction "), "quantum error correction");
  assert.equal(cleanQuery("   "), null);
  assert.equal(cleanQuery(null), null);
  assert.equal(cleanQuery("x".repeat(500))!.length, 120);
});

test("cleanWorkId accepts work IDs and DOIs only", () => {
  assert.equal(cleanWorkId("w2963403868"), "W2963403868");
  assert.equal(cleanWorkId("doi:10.1103/PhysRevA.52.R2493"), "doi:10.1103/PhysRevA.52.R2493");
  assert.equal(cleanWorkId("https://evil.example/"), null);
  assert.equal(cleanWorkId("W1/../../x"), null);
  assert.equal(cleanWorkId(null), null);
});

test("byline names three authors then et al., with the year", () => {
  const w = { publication_year: 2017, authorships: ["A", "B", "C", "D"].map((n) => ({ author: { display_name: n } })) };
  assert.equal(byline(w), "A, B, C et al. · 2017");
  assert.equal(byline({ publication_year: null, authorships: [] }), "");
});

const origin = "https://universitypapers.ai";
const no = async () => new Response("", { status: 500 });

test("a search page's tags carry the query, escaped, and point at its own card", async () => {
  const t = await tagsFor(new URL(`${origin}/papers/map/?q=a%26b%22%3Cx`), no);
  assert.equal(t!.title, 'a&b"<x · Map · University Papers');
  assert.equal(t!.image, `${origin}/og/map.png?q=a%26b%22%3Cx`);
  assert.equal(t!.url, `${origin}/papers/map/?q=a%26b%22%3Cx`);
});

test("pages without a query or paper are left alone", async () => {
  assert.equal(await tagsFor(new URL(`${origin}/papers/`), no), null);
  assert.equal(await tagsFor(new URL(`${origin}/papers/read/?id=nope`), no), null);
});

test("a paper page takes its title from OpenAlex, and survives a failed lookup", async () => {
  const ok = async (p: string) => {
    assert.match(p, /^\/works\/W1\?select=/);
    return Response.json({ display_name: "A Title", publication_year: 2020, authorships: [] });
  };
  assert.equal((await tagsFor(new URL(`${origin}/papers/read/?id=W1`), ok))!.title, "A Title · University Papers");
  const down = await tagsFor(new URL(`${origin}/papers/read/?id=W1`), no);
  assert.equal(down!.title, "Paper · University Papers");
  assert.equal(down!.image, `${origin}/og/paper.png?id=W1`);
});

test("pack never overlaps or leaves its box", () => {
  const c = pack([90, 62, 26, 24, 20, 18], 480, 430);
  assert.equal(c.length, 6);
  for (const [i, a] of c.entries()) {
    assert.ok(a.x - a.r >= 0 && a.y - a.r >= 0 && a.x + a.r <= 480 && a.y + a.r <= 430);
    for (const b of c.slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= a.r + b.r);
  }
});
