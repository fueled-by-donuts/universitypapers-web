// Writes the cards that need no request: the site's, and one per paper in src/content/papers.
// Run by `npm run build` before Astro, so public/og/ is rebuilt each time and never committed.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { render } from "../og/card.ts";
import { assets } from "../og/node-assets.ts";

const out = new URL("../public/og/", import.meta.url);
mkdirSync(new URL("papers/", out), { recursive: true });
writeFileSync(new URL("site.png", out), await render({ kind: "site" }, assets));

const dir = new URL("../src/content/papers/", import.meta.url);
for (const f of readdirSync(dir).filter((f) => f.endsWith(".md"))) {
  const title = readFileSync(new URL(f, dir), "utf8").match(/^title:\s*(.+)$/m)?.[1].replace(/^["']|["']$/g, "");
  if (!title) throw new Error(`${f} has no title in its front matter`);
  writeFileSync(
    new URL(`papers/${f.replace(/\.md$/, "")}.png`, out),
    await render({ kind: "paper", title, byline: "Jean-Philippe Sirois, with Claude" }, assets)
  );
}
console.log("og: wrote site card and", readdirSync(new URL("papers/", out)).length, "paper cards");
