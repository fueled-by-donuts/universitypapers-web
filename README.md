# universitypapers-web

The University Papers site: search + reader over OpenAlex/Crossref/PubMed Central,
with the V9 look (system dark/light by default, manual Day/Sepia/Night/Auto).

Astro static build. Deployed to GitHub Pages from `main` by
`.github/workflows/pages.yml`. The source of truth for papers themselves
lives elsewhere; this repo is the site.

## Link previews

Every page carries `og:image` and `twitter:card` tags. `npm run build` first writes the cards that
need no request to `public/og/` (not committed): `site.png`, and one per paper in `src/content/papers/`.
Search, map and reader pages hold their content in the query string, so the Worker (`worker/og.ts`)
fills in their preview tags per request and renders `/og/search.png?q=`, `/og/map.png?q=` and
`/og/paper.png?id=` from one OpenAlex lookup each, cached at the edge. A failed lookup gives a card
with the query alone, never made-up numbers. The card itself is `og/card.ts` (satori + resvg-wasm);
fonts are Latin only, so other scripts in a title render as blanks.
