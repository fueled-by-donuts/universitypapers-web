/**
 * Places a clustered graph: each group gets a region, nodes settle inside it, and groups never overlap.
 * Pure math with a fixed seed, so the same papers always land in the same places and it can be
 * timed without a browser. About 100 nodes settle in a few milliseconds.
 */
export interface LNode {
  r: number;
  group: number;
}
export interface Placed {
  x: number[];
  y: number[];
  /** Per group: a smooth cell outline, its inner membrane, and where its name goes. */
  hulls: { d: string; inner: string; lx: number; ly: number; n: number }[];
  box: { x: number; y: number; w: number; h: number };
}

/** Mulberry32: small, fast, seedable. */
function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PAD = 14; // space between a node and its group's outline
const GAP = 26; // space between two groups' outlines

export function layout(nodes: LNode[], edges: [number, number][], groups: number): Placed {
  const n = nodes.length;
  const rand = rng(7);
  const members: number[][] = Array.from({ length: groups }, () => []);
  nodes.forEach((d, i) => members[d.group].push(i));

  // 1. A region per group, sized by the area its nodes need, packed by a small force run.
  const need = members.map((m) =>
    m.length ? Math.sqrt(m.reduce((a, i) => a + (nodes[i].r + 8) ** 2, 0) * 1.25) + PAD : 0
  );
  const ax = need.map((_, g) => Math.cos(g * 2.39996) * 40 * Math.sqrt(g + 1));
  const ay = need.map((_, g) => Math.sin(g * 2.39996) * 40 * Math.sqrt(g + 1));
  for (let it = 0; it < 300; it++) {
    for (let a = 0; a < groups; a++) {
      if (!need[a]) continue;
      for (let b = a + 1; b < groups; b++) {
        if (!need[b]) continue;
        let dx = ax[b] - ax[a], dy = ay[b] - ay[a];
        const d = Math.hypot(dx, dy) || 0.01, min = need[a] + need[b] + GAP;
        if (d < min) {
          const push = (min - d) / 2 / d;
          ax[a] -= dx * push; ay[a] -= dy * push;
          ax[b] += dx * push; ay[b] += dy * push;
        }
      }
      ax[a] *= 0.96; ay[a] *= 0.96; // gentle gravity keeps the regions together
    }
  }

  // 2. Nodes: repel each other, edges pull, each node is held in its own region.
  const x = new Float64Array(n), y = new Float64Array(n);
  const vx = new Float64Array(n), vy = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const g = nodes[i].group, a = rand() * 6.283, d = rand() * need[g] * 0.6;
    x[i] = ax[g] + Math.cos(a) * d;
    y[i] = ay[g] + Math.sin(a) * d;
  }
  // A paper with thirty links would be dragged by thirty springs into a knot: each spring is
  // weakened by how linked its ends are, as d3-force does.
  const degree = new Float64Array(n);
  for (const [a, b] of edges) { degree[a]++; degree[b]++; }
  const TICKS = 260;
  for (let t = 0; t < TICKS; t++) {
    const alpha = 1 - t / TICKS;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let dx = x[j] - x[i], dy = y[j] - y[i];
        let d2 = dx * dx + dy * dy;
        if (d2 < 0.01) { dx = rand() - 0.5; dy = rand() - 0.5; d2 = dx * dx + dy * dy; }
        const d = Math.sqrt(d2);
        const same = nodes[i].group === nodes[j].group;
        let f = (same ? 120 : 420) / d2;
        const min = nodes[i].r + nodes[j].r + 5;
        if (d < min) f += (min - d) * 0.5 / d; // collision
        vx[i] -= dx * f; vy[i] -= dy * f;
        vx[j] += dx * f; vy[j] += dy * f;
      }
    }
    for (const [a, b] of edges) {
      const dx = x[b] - x[a], dy = y[b] - y[a];
      const d = Math.hypot(dx, dy) || 0.01;
      const k = ((nodes[a].group === nodes[b].group ? 0.03 : 0.004) * (d - 46)) / d / Math.sqrt(Math.min(degree[a], degree[b]));
      vx[a] += dx * k; vy[a] += dy * k;
      vx[b] -= dx * k; vy[b] -= dy * k;
    }
    for (let i = 0; i < n; i++) {
      const g = nodes[i].group;
      vx[i] += (ax[g] - x[i]) * 0.05;
      vy[i] += (ay[g] - y[i]) * 0.05;
      vx[i] *= 0.55; vy[i] *= 0.55;
      x[i] += vx[i] * alpha;
      y[i] += vy[i] * alpha;
    }
  }
  // The run cools before every overlap is gone: finish by only pushing touching circles apart.
  for (let it = 0; it < 80; it++) {
    let moved = false;
    for (let i = 0; i < n; i++)
      for (let j = i + 1; j < n; j++) {
        const dx = x[j] - x[i], dy = y[j] - y[i];
        const d = Math.hypot(dx, dy) || 0.01, min = nodes[i].r + nodes[j].r + 4;
        if (d >= min) continue;
        const push = (min - d) / 2 / d;
        x[i] -= dx * push; y[i] -= dy * push;
        x[j] += dx * push; y[j] += dy * push;
        moved = true;
      }
    if (!moved) break;
  }

  // 3. Move whole groups apart until no two outlines overlap; the inside of a group never changes.
  const circle = members.map((m) => {
    if (!m.length) return { cx: 0, cy: 0, r: 0 };
    const cx = m.reduce((a, i) => a + x[i], 0) / m.length;
    const cy = m.reduce((a, i) => a + y[i], 0) / m.length;
    const r = Math.max(...m.map((i) => Math.hypot(x[i] - cx, y[i] - cy) + nodes[i].r)) + PAD;
    return { cx, cy, r };
  });
  const shift = circle.map(() => ({ x: 0, y: 0 }));
  // Pull every group toward the middle, then push apart again: closes the gaps a ring of big groups leaves.
  let cx0 = 0, cy0 = 0, total = 0;
  circle.forEach((c, g) => { if (c.r) { cx0 += c.cx * members[g].length; cy0 += c.cy * members[g].length; total += members[g].length; } });
  cx0 /= total || 1; cy0 /= total || 1;
  for (let it = 0; it < 240; it++) {
    let moved = false;
    if (it < 160)
      circle.forEach((c, g) => {
        if (!c.r) return;
        shift[g].x += (cx0 - c.cx - shift[g].x) * 0.04;
        shift[g].y += (cy0 - c.cy - shift[g].y) * 0.04;
      });
    for (let a = 0; a < groups; a++)
      for (let b = a + 1; b < groups; b++) {
        const A = circle[a], B = circle[b];
        if (!A.r || !B.r) continue;
        const dx = B.cx + shift[b].x - A.cx - shift[a].x, dy = B.cy + shift[b].y - A.cy - shift[a].y;
        const d = Math.hypot(dx, dy) || 0.01, min = A.r + B.r + GAP;
        if (d < min) {
          const p = (min - d) / 2 / d;
          shift[a].x -= dx * p; shift[a].y -= dy * p;
          shift[b].x += dx * p; shift[b].y += dy * p;
          moved = true;
        }
      }
    if (!moved && it >= 160) break;
  }
  const X = Array.from(x, (v, i) => v + shift[nodes[i].group].x);
  const Y = Array.from(y, (v, i) => v + shift[nodes[i].group].y);

  // 4. Outlines: a smooth cell around each group. Cast rays from the group's centre to its convex
  // hull, blur those distances round the circle, then grow the blur just enough to cover every node.
  const blobPts: [number, number][] = [];
  const hulls = members.map((m) => {
    if (!m.length) return { d: "", inner: "", lx: 0, ly: 0, n: 0 };
    const pts: [number, number][] = [];
    for (const i of m)
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * 6.283;
        pts.push([X[i] + Math.cos(a) * (nodes[i].r + PAD), Y[i] + Math.sin(a) * (nodes[i].r + PAD)]);
      }
    const h = hull(pts);
    const cx = m.reduce((a, i) => a + X[i], 0) / m.length;
    const cy = m.reduce((a, i) => a + Y[i], 0) / m.length;
    const raw = new Array(RAYS).fill(0).map((_, k) => reach(h, cx, cy, (k / RAYS) * 6.283185));
    const soft = blur(blur(raw));
    const grow = Math.max(...raw.map((r, k) => r - soft[k])) + 2;
    const ring = (dr: number) =>
      soft.map((r, k): [number, number] => {
        const a = (k / RAYS) * 6.283185;
        return [cx + Math.cos(a) * (r + grow + dr), cy + Math.sin(a) * (r + grow + dr)];
      });
    const outer = ring(0);
    blobPts.push(...outer);
    const top = outer.reduce((a, p) => (p[1] < a[1] ? p : a));
    return { d: smooth(outer), inner: smooth(ring(-6)), lx: cx, ly: top[1] - 8, n: m.length };
  });

  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i++) {
    x0 = Math.min(x0, X[i] - nodes[i].r - PAD); x1 = Math.max(x1, X[i] + nodes[i].r + PAD);
    y0 = Math.min(y0, Y[i] - nodes[i].r - PAD - 22); y1 = Math.max(y1, Y[i] + nodes[i].r + PAD + 14);
  }
  for (const [px, py] of blobPts) {
    x0 = Math.min(x0, px); x1 = Math.max(x1, px);
    y0 = Math.min(y0, py - 22); y1 = Math.max(y1, py);
  }
  const m = 16;
  return { x: X, y: Y, hulls, box: { x: x0 - m, y: y0 - m, w: x1 - x0 + 2 * m, h: y1 - y0 + 2 * m } };
}

/** Andrew's monotone chain. */
function hull(p: [number, number][]): [number, number][] {
  p.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o: number[], a: number[], b: number[]) =>
    (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: [number, number][] = [], hi: [number, number][] = [];
  for (const q of p) {
    while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop();
    lo.push(q);
  }
  for (let i = p.length - 1; i >= 0; i--) {
    const q = p[i];
    while (hi.length >= 2 && cross(hi[hi.length - 2], hi[hi.length - 1], q) <= 0) hi.pop();
    hi.push(q);
  }
  return lo.slice(0, -1).concat(hi.slice(0, -1));
}

const RAYS = 72;

/** Distance from (cx, cy) to the edge of convex polygon h along angle a. */
function reach(h: [number, number][], cx: number, cy: number, a: number): number {
  const dx = Math.cos(a), dy = Math.sin(a);
  let best = 0;
  for (let i = 0; i < h.length; i++) {
    const [x1, y1] = h[i], [x2, y2] = h[(i + 1) % h.length];
    const ex = x2 - x1, ey = y2 - y1;
    const den = dx * ey - dy * ex;
    if (Math.abs(den) < 1e-9) continue;
    const t = ((x1 - cx) * ey - (y1 - cy) * ex) / den;
    const s = ((x1 - cx) * dy - (y1 - cy) * dx) / den;
    if (t > 0 && s >= -1e-6 && s <= 1 + 1e-6) best = Math.max(best, t);
  }
  return best;
}

/** Gaussian blur of a value per ray, wrapping round the circle. */
function blur(v: number[]): number[] {
  const w = [1, 4, 9, 14, 17, 14, 9, 4, 1], half = 4, sum = 73;
  return v.map((_, i) =>
    w.reduce((a, wk, k) => a + wk * v[(i + k - half + v.length) % v.length], 0) / sum
  );
}

/** A closed Catmull-Rom curve through the points, as cubic Béziers. */
function smooth(p: [number, number][]): string {
  const f = (v: number) => v.toFixed(1);
  const n = p.length;
  let d = `M${f(p[0][0])},${f(p[0][1])}`;
  for (let i = 0; i < n; i++) {
    const p0 = p[(i - 1 + n) % n], p1 = p[i], p2 = p[(i + 1) % n], p3 = p[(i + 2) % n];
    d += `C${f(p1[0] + (p2[0] - p0[0]) / 6)},${f(p1[1] + (p2[1] - p0[1]) / 6)} ` +
      `${f(p2[0] - (p3[0] - p1[0]) / 6)},${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])},${f(p2[1])}`;
  }
  return d + "Z";
}
