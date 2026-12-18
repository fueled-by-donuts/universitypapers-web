// Run: node --test tests/
// What a link preview says, and the card's circle layout. The Worker-only parts are checked by running it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { byline, cleanQuery, cleanWorkId, tagsFor } from "../server/preview.ts";
import { drawGraph, slotsOf } from "../og/graph.ts";
import type { MapPaper } from "../src/papers/mapdata.ts";

test("cleanQuery keeps one short line and drops empties", () => {
  assert.equal(cleanQuery("  quantum \n\t error   correction "), "quantum error correction");
  assert.equal(cleanQuery("   "), null);
  assert.equal(cleanQuery(null), null);
  assert.equal(cleanQuery("</title><script>"), "/title script");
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
  assert.equal(t!.title, 'a&b" x · Map · University Papers');
  assert.equal(t!.image, `${origin}/og/map.png?q=a%26b%22%20x`);
  assert.equal(t!.url, `${origin}/papers/map/?q=a%26b%22+x`);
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

import { drawable, filtered, imageKey, keep, plain } from "../server/preview.ts";

test("plain strips markup and entities from titles", () => {
  assert.equal(plain("CO<sub>2</sub> capture &amp; <i>storage</i>"), "CO2 capture & storage");
});

test("drawable drops what the Latin fonts cannot draw, and gives up on mostly foreign text", () => {
  assert.equal(drawable("Quantum ✨ codes"), "Quantum codes");
  assert.equal(drawable("量子誤り訂正"), null);
  assert.equal(drawable("Café – naïve"), "Café – naïve");
});

test("a shared link keeps its settings in a fixed order and drops the rest", () => {
  const p = new URLSearchParams("utm=x&to=2020&q=%20a%20b&view=timeline&free=");
  assert.equal(keep(p), "?q=a+b&free=&to=2020&view=timeline");
  assert.equal(filtered(p), true);
  assert.equal(filtered(new URLSearchParams("q=a&sort=cited")), false);
});

test("image requests with junk parameters share one cache key", () => {
  const k = (s: string) => imageKey(new URL(`${origin}/og/map.png${s}`));
  assert.equal(k("?q=a%20%20b&junk=1"), k("?junk=2&q=a+b"));
  assert.equal(k("?q="), `${origin}/og/map.png`);
  assert.equal(imageKey(new URL(`${origin}/og/paper.png?id=bad`)), `${origin}/og/paper.png`);
});

test("a filtered search's image is a different card from the unfiltered one", async () => {
  const t = await tagsFor(new URL(`${origin}/papers/?q=a&free=`), no);
  assert.match(t!.image, /filtered=1$/);
  assert.equal(t!.url, `${origin}/papers/?q=a&free=`);
});

const paper = (id: string, group: string, refs: string[] = [], cited = 10): MapPaper => ({ id, title: id, year: 2020, author: "X", cited, group, topic: group, refs });

test("the graph draws every paper, and every link between two drawn papers, once", () => {
  const papers = [
    paper("W1", "Physics", ["W2", "W3", "W9"]), paper("W2", "Physics", ["W3"]), paper("W3", "Physics"),
    paper("W4", "Biology", ["W1"]), paper("W5", "Biology"), paper("W6", "Biology"),
  ];
  const g = drawGraph(papers, 4, 680, 550);
  assert.equal(g.results, 4);
  assert.equal(g.shared, 2);
  assert.equal(g.links, 4); // W1>W2, W1>W3, W2>W3, W4>W1; W9 is not on the map
  assert.equal((g.svg.match(/<circle/g) ?? []).length, 6);
  assert.equal((g.svg.match(/<line/g) ?? []).length, 4);
  assert.deepEqual(g.names.map((n) => n.text).sort(), ["Biology", "Physics"]);
});

test("fields get colours by size, biggest first", () => {
  const s = slotsOf(["a", "b", "b", "", "c", "c", "c"]);
  assert.deepEqual([...s], [["c", 0], ["b", 1], ["a", 2]]);
});
