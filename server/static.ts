// Serves ./dist the way the edge host did: /papers/ answers from papers/index.html, /papers
// redirects to /papers/, /papers/index.html redirects to /papers/, and a miss gets the 404 page.
import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".webmanifest": "application/manifest+json",
};

/** Astro names its built files by hash under /_astro/, so they never change. */
function cacheControl(pathname: string, type: string): string {
  if (pathname.startsWith("/_astro/")) return "public, max-age=31536000, immutable";
  if (type.startsWith("text/html")) return "public, max-age=0, must-revalidate";
  return "public, max-age=3600";
}

async function fileAt(path: string) {
  try {
    const s = await stat(path);
    return s.isFile() ? s : null;
  } catch {
    return null;
  }
}

async function isDir(path: string) {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}

export interface Served {
  status: number;
  path: string | null;
}

/** The dist file for a request path and its status, or a redirect target. Pure of the socket, so tests can call it. */
export async function resolve(root: string, pathname: string): Promise<{ redirect: string } | { file: string; status: number } | null> {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes("\0")) return null;
  const rel = normalize(decoded).replace(/^(\.\.[/\\])+/, "");
  const abs = join(root, rel);
  if (abs !== root && !abs.startsWith(root + sep)) return null;

  if (pathname.endsWith("/index.html")) return { redirect: pathname.slice(0, -"index.html".length) };
  if (pathname.endsWith("/")) {
    const f = join(abs, "index.html");
    return (await fileAt(f)) ? { file: f, status: 200 } : null;
  }
  if (await fileAt(abs)) return { file: abs, status: 200 };
  if (await isDir(abs)) return { redirect: pathname + "/" };
  return null;
}

export async function serveStatic(root: string, req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  const hit = await resolve(root, url.pathname);
  if (hit && "redirect" in hit) {
    res.writeHead(308, { location: hit.redirect + url.search }).end();
    return;
  }
  let file = hit?.file ?? null;
  let status = 200;
  if (!file) {
    const nf = join(root, "404.html");
    file = (await fileAt(nf)) ? nf : null;
    status = 404;
    if (!file) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" }).end("Not found");
      return;
    }
  }
  const s = (await fileAt(file))!;
  const type = TYPES[extname(file).toLowerCase()] ?? "application/octet-stream";
  const etag = `W/"${s.size.toString(16)}-${Math.floor(s.mtimeMs).toString(16)}"`;
  const headers: Record<string, string | number> = {
    "content-type": type,
    "content-length": s.size,
    "cache-control": status === 200 ? cacheControl(url.pathname, type) : "no-store",
    "last-modified": s.mtime.toUTCString(),
    etag,
  };
  if (status === 200 && req.headers["if-none-match"] === etag) {
    res.writeHead(304, { etag, "cache-control": headers["cache-control"] }).end();
    return;
  }
  res.writeHead(status, headers);
  if (req.method === "HEAD") return void res.end();
  createReadStream(file).on("error", () => res.destroy()).pipe(res);
}
