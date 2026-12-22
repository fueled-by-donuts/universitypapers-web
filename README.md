# universitypapers-web

The University Papers site: search + reader over OpenAlex/Crossref/PubMed Central,
with the V9 look (system dark/light by default, manual Day/Sepia/Night/Auto).

Astro static build, served by a small Node server (`server/`) on the shared k3s node
(`deploy/k8s/`). The server does four things:

- serves `dist/` the way the edge host did (`/papers` redirects to `/papers/`, a miss gets the 404 page);
- `/oa/*`: a GET-only proxy to OpenAlex, with the `OPENALEX_KEY` secret sent as a Bearer header and a
  disk cache in front (6 h searches, 7 d one paper, 24 h otherwise; only 200s are cached);
- `/api/*`: forwards a fixed list of paths to papersd (`PAPERSD_URL`), with the rules the edge Worker had
  (headers allowed, query and body limits, anonymous answers kept for a minute, never for a signed-in request);
- the link-preview cards below.

Run it: `npm run build && CACHE_DIR=/tmp/cache npm start`. Test: `npm test`.
Ship: `deploy/k8s/ship.sh <user@host> <ssh-port>` builds the image, loads it into the node and rolls it out
with one pod always serving. The source of truth for papers themselves lives elsewhere; this repo is the site.

## Link previews

Every page carries `og:image` and `twitter:card` tags. `npm run build` first writes the cards that
need no request to `public/og/` (not committed): `site.png`, and one per paper in `src/content/papers/`.
Search, map and reader pages hold their content in the query string, so the server (`server/render.ts`)
fills in their preview tags per request and renders `/og/search.png?q=`, `/og/map.png?q=` and
`/og/paper.png?id=` from one OpenAlex lookup each, cached on disk. A failed lookup gives a card
with the query alone, never made-up numbers. The card itself is `og/card.ts` (satori + resvg-wasm);
fonts are Latin only, so other scripts in a title render as blanks.
