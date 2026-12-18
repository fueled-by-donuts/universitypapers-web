// Run: node --test tests/
// The server's cache, the OpenAlex proxy and the static files, against a stand-in OpenAlex.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { DiskCache } from "../server/cache.ts";
import { makeApp } from "../server/app.ts";
import { resolve } from "../server/static.ts";
import { withTags } from "../server/render.ts";
import { ttl } from "../server/oa.ts";

const tmp = mkdtempSync(join(tmpdir(), "site-"));
const dist = join(tmp, "dist");
mkdirSync(join(dist, "papers"), { recursive: true });
writeFileSync(join(dist, "index.html"), "<html>home</html>");
writeFileSync(join(dist, "papers", "index.html"), "<html>papers</html>");
writeFileSync(join(tmp, "secret.txt"), "no");

const listen = (s: Server) => new Promise<string>((ok) => s.listen(0, "127.0.0.1", () => ok(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)));

// A stand-in OpenAlex: counts calls, answers 429 for one path, and remembers the Authorization header.
const calls: string[] = [];
let auth: string | undefined;
const upstream = createServer((req, res) => {
  calls.push(req.url!);
  auth = req.headers.authorization;
  setTimeout(() => {
    if (req.url!.includes("limited")) return void res.writeHead(429).end('{"error":"slow down"}');
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ results: [] }));
  }, 20);
});
const upstreamUrl = await listen(upstream);
const { server } = makeApp({ dist, cacheDir: join(tmp, "cache"), publicOrigin: "https://example.test", openalexOrigin: upstreamUrl, openalexKey: "k" });
const base = await listen(server);
after(() => void (upstream.close(), server.close()));

test("a repeated /oa request is answered from disk, and the key goes upstream", async () => {
  calls.length = 0;
  const a = await fetch(`${base}/oa/works?search=cats`);
  const b = await fetch(`${base}/oa/works?search=cats`);
  assert.equal(a.headers.get("x-oa-cache"), "MISS");
  assert.equal(b.headers.get("x-oa-cache"), "HIT");
  assert.equal(b.headers.get("access-control-allow-origin"), "*");
  assert.equal(calls.length, 1);
  assert.equal(auth, "Bearer k");
});

test("simultaneous requests for one path make one upstream call", async () => {
  calls.length = 0;
  const rs = await Promise.all([1, 2, 3, 4].map(() => fetch(`${base}/oa/works?search=dogs`)));
  assert.deepEqual(rs.map((r) => r.status), [200, 200, 200, 200]);
  assert.equal(calls.length, 1);
});

test("a 429 passes through and is not cached", async () => {
  calls.length = 0;
  const a = await fetch(`${base}/oa/works?search=limited`);
  const b = await fetch(`${base}/oa/works?search=limited`);
  assert.equal(a.status, 429);
  assert.equal(a.headers.get("cache-control"), "no-store");
  assert.equal(b.status, 429);
  assert.equal(calls.length, 2);
});

test("/oa takes GET only and only /works", async () => {
  assert.equal((await fetch(`${base}/oa/works`, { method: "POST" })).status, 405);
  assert.equal((await fetch(`${base}/oa/authors/A1`)).status, 404);
});

test("ttl: a paper a week, a search six hours, a filter a day", () => {
  assert.equal(ttl("/works/W1?select=id"), 7 * 86400);
  assert.equal(ttl("/works?search=x"), 6 * 3600);
  assert.equal(ttl("/works?filter=cites:W1"), 86400);
});

test("an expired entry is gone, and the cap deletes the oldest first", async () => {
  let now = 1_000_000;
  const c = new DiskCache(join(tmp, "c2"), 1000, () => now);
  await c.put("a", { body: Buffer.alloc(400), contentType: "x" }, 10);
  assert.ok(await c.get("a"));
  now += 11_000;
  assert.equal(await c.get("a"), null);
  now = 1_000_000;
  for (const k of ["old", "mid", "new"]) {
    await c.put(k, { body: Buffer.alloc(400), contentType: "x" }, 100);
    await new Promise((r) => setTimeout(r, 15));
  }
  await c.prune();
  assert.equal(await c.get("old"), null);
  assert.ok(await c.get("new"));
});

test("static: index files, trailing-slash redirects, and nothing outside dist", async () => {
  assert.deepEqual(await resolve(dist, "/papers/"), { file: join(dist, "papers", "index.html"), status: 200 });
  assert.deepEqual(await resolve(dist, "/papers"), { redirect: "/papers/" });
  assert.deepEqual(await resolve(dist, "/papers/index.html"), { redirect: "/papers/" });
  assert.equal(await resolve(dist, "/nope"), null);
  assert.equal(await resolve(dist, "/../secret.txt"), null);
  assert.equal(await resolve(dist, "/%2e%2e/secret.txt"), null);
  assert.equal(await resolve(dist, "/%00"), null);
  assert.equal((await fetch(`${base}/papers/`)).status, 200);
  assert.equal((await fetch(`${base}/zzz`)).status, 404);
  assert.equal((await fetch(`${base}/healthz`)).status, 200);
});

test("preview tags are replaced and escaped", () => {
  const html = '<title>x</title><meta property="og:title" content="x"><meta property="og:image" content="/a.png"><meta name="description" content="d">';
  const out = withTags(html, { title: 'A "b" <c> & d', url: "https://e/", image: "https://e/i.png" });
  assert.match(out, /<title>A &quot;b&quot; &lt;c&gt; &amp; d<\/title>/);
  assert.match(out, /og:image" content="https:\/\/e\/i\.png"/);
  assert.match(out, /name="description" content="d"/); // no description given: left as it was
});
