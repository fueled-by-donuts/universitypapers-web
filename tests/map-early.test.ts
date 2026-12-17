// Run: node --test tests/
// The map page's head script must start exactly the request map.ts makes, or the head start is wasted.
import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

// The app imports "./openalex" without an extension, the way Vite allows.
registerHooks({
  resolve(spec, ctx, next) {
    try {
      return next(spec, ctx);
    } catch (e) {
      if (spec.startsWith(".")) return next(spec + ".ts", ctx);
      throw e;
    }
  },
});

const early = readFileSync(new URL("../src/papers/map-early.js", import.meta.url), "utf8");
const fetched: string[] = [];
const ok = { status: 200, ok: true, json: async () => ({ meta: { count: 0 }, results: [] }) };
Object.assign(globalThis, {
  window: globalThis,
  sessionStorage: { getItem: () => null, setItem: () => {} },
  fetch: async (u: string) => (fetched.push(u), ok),
  location: { pathname: "/test/", search: "" },
});
// openalex.ts reads its constants from the search page's head script; load it first.
vm.runInThisContext(readFileSync(new URL("../src/papers/early.js", import.meta.url), "utf8"));
const { mapSearch } = await import("../src/papers/openalex.ts");
const { readQuery } = await import("../src/papers/map.ts");

const cases = [
  "q=why+do+we+sleep", "q=%20sleep%20", "q=a&sort=cited", "q=x&here=1", "q=x&free=1", "q=x&here=1&free=1",
  "q=x&theses=1", "q=x&from=1990", "q=x&to=2000", "q=x&from=1990&to=2000", "q=x&from=1300", "q=x&from=1999.7",
  "q=caf%C3%A9+%26+%3D+%2B", "q=%E6%97%A5%E6%9C%AC%E8%AA%9E", "q=x&page=4", "q=",
];

for (const c of cases)
  test(`head script and map agree: ${c}`, async () => {
    const started: string[] = [];
    const ctx = {
      URLSearchParams, location: { search: "?" + c }, sessionStorage: { getItem: () => null },
      fetch: (u: string) => (started.push(u), Promise.resolve(ok)), window: {} as any,
    };
    vm.runInNewContext(early.replace("(window.__papersStarted ??= new Map())", "(window.__papersStarted = new Map())"), ctx);
    const s = readQuery("?" + c);
    if (!s.q) return assert.equal(started.length, 0);
    fetched.length = 0;
    await mapSearch(s, 50);
    assert.deepEqual(started, fetched);
  });
