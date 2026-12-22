// Run: node --test tests/
// /api/*: the door to papersd, against a fake papersd that answers like the real one.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { makeApp } from "../server/app.ts";
import { allowed } from "../server/api.ts";

const seen: { method?: string; url?: string; headers: Record<string, unknown>; body: string }[] = [];
const fake = createServer(async (req, res) => {
  let body = "";
  for await (const c of req) body += c;
  seen.push({ method: req.method, url: req.url, headers: req.headers, body });
  const signedIn = /__Host-session=/.test(req.headers.cookie ?? "");
  const h: Record<string, string | string[]> = { "content-type": "application/json" };
  if (req.url!.includes("/api/auth/")) {
    h["set-cookie"] = ["__Host-session=t; Path=/; Secure; HttpOnly; SameSite=Strict", "__Host-ceremony=; Path=/; Max-Age=0"];
    h["cache-control"] = "private, no-store";
  } else h["cache-control"] = signedIn ? "private, no-store" : "public, max-age=60";
  res.writeHead(200, h).end(JSON.stringify({ who: signedIn ? "jp" : "anon" }));
});
await new Promise<void>((ok) => fake.listen(0, "127.0.0.1", ok));
const papersd = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;

const { server } = makeApp({
  dist: ".",
  cacheDir: mkdtempSync(join(tmpdir(), "api-")),
  publicOrigin: "https://example.test",
  openalexOrigin: "http://127.0.0.1:1",
  papersd,
});
await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(() => void (fake.close(), server.close()));

const jp = { headers: { cookie: "theme=night; __Host-session=abc" } };

test("an anonymous answer is kept for a minute; a signed-in request neither reads nor fills it", async () => {
  seen.length = 0;
  const a = await (await fetch(`${base}/api/search?q=dream`)).json();
  const b = await (await fetch(`${base}/api/search?q=dream`)).json();
  assert.equal(a.who, "anon");
  assert.equal(b.who, "anon");
  assert.equal(seen.length, 1, "second anonymous request reached papersd");
  const mine = await (await fetch(`${base}/api/search?q=dream`, jp)).json();
  assert.equal(mine.who, "jp");
  const after = await (await fetch(`${base}/api/search?q=dream`)).json();
  assert.equal(after.who, "anon", "an anonymous request got a signed-in answer");
});

test("/api/healthz asks papersd for /healthz", async () => {
  seen.length = 0;
  await fetch(`${base}/api/healthz`);
  assert.equal(seen[0].url, "/healthz");
});

test("a paper read while signed in is never cached", async () => {
  seen.length = 0;
  const path = "/api/papers/0123456789abcdef01234567";
  await fetch(base + path, jp);
  await fetch(base + path, jp);
  assert.equal(seen.length, 2);
});

test("the browser keeps nothing", async () => {
  for (const init of [{}, jp]) {
    const res = await fetch(`${base}/api/search?q=x`, init);
    assert.equal(res.headers.get("cache-control"), "no-store");
  }
});

test("sign-in POSTs reach papersd with method, body and only the checked headers, and both cookies come back", async () => {
  seen.length = 0;
  const res = await fetch(`${base}/api/auth/login/finish`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://example.test", "sec-fetch-site": "same-origin", "x-evil": "1", "cf-connecting-ip": "203.0.113.9" },
    body: '{"id":"x"}',
  });
  assert.equal(res.headers.getSetCookie().length, 2);
  const s = seen[0];
  assert.equal(s.method, "POST");
  assert.equal(s.body, '{"id":"x"}');
  assert.equal(s.headers.origin, "https://example.test");
  assert.equal(s.headers["x-evil"], undefined);
  assert.equal(s.headers["x-papers-client-ip"], "203.0.113.9");
});

test("only listed paths and methods get through, and a long query or a large body is refused", async () => {
  assert.equal((await fetch(`${base}/api/admin`)).status, 404);
  assert.equal((await fetch(`${base}/api/search`, { method: "DELETE" })).status, 405);
  assert.equal((await fetch(`${base}/api/papers/0123456789abcdef01234567/publish`)).status, 404, "publish is POST only");
  assert.equal((await fetch(`${base}/api/search?q=${"x".repeat(201)}`)).status, 400);
  const big = await fetch(`${base}/api/papers/merge`, { method: "POST", body: "x".repeat(70_000) });
  assert.equal(big.status, 413);
  assert.ok(allowed("PATCH", "/api/annotations/0123456789abcdef01234567"));
  assert.ok(!allowed("PATCH", "/api/search"));
});

test("with papersd down, the door says so", async () => {
  const dead = makeApp({ dist: ".", cacheDir: mkdtempSync(join(tmpdir(), "api-")), publicOrigin: "https://example.test", openalexOrigin: "http://127.0.0.1:1", papersd: "http://127.0.0.1:1" });
  await new Promise<void>((ok) => dead.server.listen(0, "127.0.0.1", ok));
  const r = await fetch(`http://127.0.0.1:${(dead.server.address() as AddressInfo).port}/api/me`);
  assert.equal(r.status, 503);
  dead.server.close();
});
