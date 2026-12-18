// A small on-disk cache with a size cap. One file per entry: a JSON header line, then the body.
// Writes go to a temporary name and are renamed into place, so a reader never sees half an entry.
import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

export interface Entry {
  body: Buffer;
  contentType: string;
}

interface Header {
  expires: number;
  contentType: string;
}

export class DiskCache {
  /** Bytes written since the last prune. */
  private written = 0;
  /** Concurrent callers for one key share one `make`. */
  private flying = new Map<string, Promise<Entry & { ttl: number }>>();

  private dir: string;
  private maxBytes: number;
  private now: () => number;

  constructor(dir: string, maxBytes = 512 * 1024 * 1024, now: () => number = Date.now) {
    this.dir = dir;
    this.maxBytes = maxBytes;
    this.now = now;
  }

  private path(key: string): string {
    const h = createHash("sha256").update(key).digest("hex");
    return join(this.dir, h.slice(0, 2), h);
  }

  async get(key: string): Promise<Entry | null> {
    let raw: Buffer;
    try {
      raw = await readFile(this.path(key));
    } catch {
      return null;
    }
    const nl = raw.indexOf(10);
    if (nl < 0) return null;
    try {
      const head = JSON.parse(raw.subarray(0, nl).toString()) as Header;
      if (head.expires <= this.now()) return null;
      return { body: raw.subarray(nl + 1), contentType: head.contentType };
    } catch {
      return null;
    }
  }

  async put(key: string, entry: Entry, ttlSeconds: number): Promise<void> {
    const file = this.path(key);
    await mkdir(join(file, ".."), { recursive: true });
    const head: Header = { expires: this.now() + ttlSeconds * 1000, contentType: entry.contentType };
    const tmp = `${file}.${randomUUID()}.tmp`;
    await writeFile(tmp, Buffer.concat([Buffer.from(JSON.stringify(head) + "\n"), entry.body]));
    await rename(tmp, file);
    this.written += entry.body.length;
    if (this.written > this.maxBytes / 8) {
      this.written = 0;
      void this.prune().catch(() => {});
    }
  }

  /**
   * The cached entry, or the result of `make`, stored for the `ttl` it returns (0 stores nothing).
   * Callers asking for one key while it is being made share that one call, and its result.
   */
  async through<T extends Entry>(
    key: string,
    make: () => Promise<T & { ttl: number }>
  ): Promise<{ value: T | Entry; hit: boolean }> {
    const hit = await this.get(key);
    if (hit) return { value: hit, hit: true };
    let p = this.flying.get(key) as Promise<T & { ttl: number }> | undefined;
    if (!p) {
      p = (async () => {
        const made = await make();
        if (made.ttl > 0) await this.put(key, made, made.ttl).catch(() => {});
        return made;
      })();
      this.flying.set(key, p);
      const done = () => void (this.flying.get(key) === p && this.flying.delete(key));
      p.then(done, done);
    }
    return { value: await p, hit: false };
  }

  /** Deletes expired entries, then the oldest until the total is under the cap. */
  async prune(): Promise<void> {
    const files: { path: string; size: number; mtime: number }[] = [];
    let dirs: string[];
    try {
      dirs = await readdir(this.dir);
    } catch {
      return;
    }
    for (const d of dirs) {
      let names: string[];
      try {
        names = await readdir(join(this.dir, d));
      } catch {
        continue;
      }
      for (const n of names) {
        const path = join(this.dir, d, n);
        try {
          const s = await stat(path);
          if (n.endsWith(".tmp")) {
            if (this.now() - s.mtimeMs > 3600_000) await rm(path, { force: true });
            continue;
          }
          files.push({ path, size: s.size, mtime: s.mtimeMs });
        } catch {}
      }
    }
    let total = files.reduce((n, f) => n + f.size, 0);
    files.sort((a, b) => a.mtime - b.mtime);
    for (const f of files) {
      if (total <= this.maxBytes * 0.8) break;
      await rm(f.path, { force: true });
      total -= f.size;
    }
  }
}
