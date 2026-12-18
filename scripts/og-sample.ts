// Renders the map card for a search from live data, for looking at: node scripts/og-sample.ts "<query>" out.png
// Reads OpenAlex through the site's own cached /oa/ route, so it spends no key of yours.
import { writeFileSync } from "node:fs";
import { render } from "../og/card.ts";
import { drawGraph } from "../og/graph.ts";
import { assets } from "../og/node-assets.ts";
import { mapOf } from "../worker/preview.ts";

const [q, out = "og-sample.png"] = process.argv.slice(2);
if (!q) throw new Error('usage: node scripts/og-sample.ts "<query>" [out.png]');
const t = performance.now();
const m = await mapOf((path) => fetch("https://universitypapers.ai/oa" + path), q);
const graph = m && drawGraph(m.papers, m.results, 680, 550);
console.log(graph ? `${graph.results} results, ${graph.shared} shared, ${graph.links} links` : "no data", `(${Math.round(performance.now() - t)} ms incl. fetch)`);
const t2 = performance.now();
writeFileSync(out, await render({ kind: "query", label: "Map", q, graph }, assets));
console.log("draw + render", Math.round(performance.now() - t2), "ms");
