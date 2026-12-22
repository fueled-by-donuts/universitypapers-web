// /api/*: the public door to papersd. It forwards a fixed list of paths to papersd inside the
// cluster and nothing else. This replaces the edge Worker that reached papersd on the home lab.
//
// Sign-in makes some answers personal. papersd marks those "private, no-store"; a request that
// carries a session cookie never reads or fills the cache, and only answers papersd marks public
// are kept, for a minute. Browsers never keep any of it: a search made before signing in must not
// come back after.
import type { IncomingMessage, ServerResponse } from "node:http";
import type { DiskCache } from "./cache.ts";

export interface ApiConfig {
  /** papersd's address inside the cluster; unset, /api answers 503. */
  papersd?: string;
  cache: DiskCache;
}

const GET: RegExp[] = [
  /^\/api\/healthz$/,
  /^\/api\/search$/,
  /^\/api\/papers\/[0-9a-f]{24}$/,
  // The topic web (ADR 0010): the web for a query, and one topic.
  /^\/api\/topics(\/[a-z0-9]+(-[a-z0-9]+)*)?$/,
  /^\/api\/me$/,
  // Review: always personal, never cached.
  /^\/api\/papers\/[0-9a-f]{24}\/(annotations|revisions|share)$/,
  /^\/api\/(papers|inbox|merges)$/,
  /^\/api\/merges\/[0-9a-f]{24}$/,
  // What a paper was built from: anyone who can read the paper.
  /^\/api\/papers\/[0-9a-f]{24}\/lineage$/,
  /^\/api\/revisions\/[0-9a-f]{24}$/,
  /^\/api\/coauthor-offers$/,
];
const POST = new Set([
  "/api/auth/register/begin",
  "/api/auth/register/finish",
  "/api/auth/login/begin",
  "/api/auth/login/finish",
  "/api/auth/logout",
  "/api/papers/merge",
  "/api/agent/retry",
  "/api/links/open",
  "/api/inbox/seen",
  "/api/merges",
]);
const POST_RE: RegExp[] = [
  /^\/api\/papers\/[0-9a-f]{24}\/(annotations|revisions|share|publish)$/,
  /^\/api\/merges\/[0-9a-f]{24}\/(rewrite|approve|discard)$/,
  /^\/api\/suggestions\/[0-9a-f]{24}\/request-change$/,
  /^\/api\/revisions\/[0-9a-f]{24}\/(approve|changes\/[0-9]{1,4})$/,
  /^\/api\/coauthor-offers\/[0-9a-f]{24}\/[0-9a-f]{24}\/(accept|decline)$/,
];
// Overriding an annotation's intent is the one PATCH.
const PATCH_RE = /^\/api\/annotations\/[0-9a-f]{24}$/;
// Only these request headers reach papersd. papersd checks Origin and Sec-Fetch-Site on every
// POST, and reads the session from Cookie.
const FORWARD = ["accept", "content-type", "cookie", "origin", "sec-fetch-site"];
const CACHED = /^\/api\/(search|papers\/[0-9a-f]{24}|topics(\/[a-z0-9-]+)?)$/;
const MAX_QUERY = 200;
const MAX_BODY = 64 * 1024;
const TIMEOUT_MS = 8000;
// These wait on the Agent, which first has to load its model when it was idle.
const AGENT =
  /^\/api\/(papers\/[0-9a-f]{24}\/(annotations|revisions)|annotations\/[0-9a-f]{24}|suggestions\/[0-9a-f]{24}\/request-change|revisions\/[0-9a-f]{24}\/approve|agent\/retry)$/;
const AGENT_TIMEOUT_MS = 60_000;
const ANON_TTL_S = 60;

const hasSession = (req: IncomingMessage) => /(?:^|;\s*)__Host-session=/.test(req.headers.cookie ?? "");

function json(res: ServerResponse, status: number, body: unknown, extra: Record<string, string> = {}) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", ...extra }).end(JSON.stringify(body));
}

/** Whether the path is one the door forwards for this method. */
export function allowed(method: string, path: string): boolean {
  if (method === "GET" || method === "HEAD") return GET.some((re) => re.test(path));
  if (method === "POST") return POST.has(path) || POST_RE.some((re) => re.test(path));
  if (method === "PATCH") return PATCH_RE.test(path);
  return false;
}

async function body(req: IncomingMessage): Promise<Buffer | null> {
  const chunks: Buffer[] = [];
  let n = 0;
  for await (const c of req) {
    n += (c as Buffer).length;
    if (n > MAX_BODY) return null;
    chunks.push(c as Buffer);
  }
  return Buffer.concat(chunks);
}

export async function api(req: IncomingMessage, res: ServerResponse, url: URL, cfg: ApiConfig): Promise<void> {
  const method = req.method ?? "GET";
  const path = url.pathname;
  if (!["GET", "HEAD", "POST", "PATCH"].includes(method)) return json(res, 405, { error: "GET, POST or PATCH only" }, { allow: "GET, POST, PATCH" });
  if (!allowed(method, path)) return json(res, 404, { error: "not found" });
  if ([...(url.searchParams.get("q") ?? "")].length > MAX_QUERY) return json(res, 400, { error: `query longer than ${MAX_QUERY} characters` });
  if (!cfg.papersd) return json(res, 503, { error: "the API is not configured here" });

  const read = method === "GET" || method === "HEAD";
  const headers: Record<string, string> = {};
  for (const h of FORWARD) {
    const v = req.headers[h];
    if (typeof v === "string") headers[h] = v;
  }
  // Behind Cloudflare the visitor's address is in cf-connecting-ip; papersd's rate limits key on it.
  const cf = req.headers["cf-connecting-ip"];
  headers["x-papers-client-ip"] = typeof cf === "string" ? cf : (req.socket.remoteAddress ?? "");

  let payload: Buffer | undefined;
  if (!read) {
    const b = await body(req);
    if (!b) return json(res, 413, { error: "request too large" });
    payload = b;
  }

  // papersd serves its health check at /healthz; the public name carries the /api prefix like the rest.
  const upstreamPath = path === "/api/healthz" ? "/healthz" : path;
  const upstream = cfg.papersd.replace(/\/$/, "") + upstreamPath + url.search;
  const timeout = !read && AGENT.test(path) ? AGENT_TIMEOUT_MS : TIMEOUT_MS;
  const ask = async () => {
    const r = await fetch(upstream, { method: read ? "GET" : method, headers, body: payload, signal: AbortSignal.timeout(timeout) });
    return { r, data: Buffer.from(await r.arrayBuffer()) };
  };

  const send = (status: number, h: Headers, data: Buffer) => {
    const out: Record<string, string | string[]> = { "cache-control": "no-store" };
    const type = h.get("content-type");
    if (type) out["content-type"] = type;
    const cookies = h.getSetCookie();
    if (cookies.length) out["set-cookie"] = cookies;
    res.writeHead(status, out);
    res.end(method === "HEAD" ? undefined : data);
  };

  try {
    const cacheable = read && CACHED.test(path) && !hasSession(req);
    if (cacheable) {
      const key = "api:" + path + url.search;
      const { value } = await cfg.cache.through(key, async () => {
        const { r, data } = await ask();
        const pub = (r.headers.get("cache-control") ?? "").startsWith("public") && r.headers.getSetCookie().length === 0;
        return { body: data, contentType: r.headers.get("content-type") ?? "application/json", status: r.status, ttl: r.ok && pub ? ANON_TTL_S : 0 };
      });
      const status = "status" in value ? value.status : 200;
      return send(status, new Headers({ "content-type": value.contentType }), value.body);
    }
    const { r, data } = await ask();
    return send(r.status, r.headers, data);
  } catch (err) {
    return json(res, 503, { error: "papersd is not answering", detail: String((err as Error)?.name) });
  }
}
