/**
 * The map's timeline view: years run left to right, one lane per field, papers stacked within
 * their lane where they would overlap. Deterministic and cheap: no forces, one collision pass.
 */
export interface Lane { group: number; top: number; h: number }
export interface Timeline {
  x: number[];
  y: number[];
  lanes: Lane[];
  ticks: { year: number; x: number }[];
  box: { x: number; y: number; w: number; h: number };
}

const W = 1600, LEFT = 230, RIGHT = 40, TOP = 46;

export function timeline(years: (number | null)[], nodes: { r: number; group: number }[], other: number): Timeline {
  const known = years.filter((y): y is number => !!y);
  const y1 = known.length ? Math.max(...known) : 2000;
  const y0 = known.length ? Math.min(...known, y1 - 1) : y1 - 1;
  // Most papers are recent: square-root time gives the last decades more room than the first.
  const tx = (y: number) => LEFT + (W - LEFT - RIGHT) * (1 - Math.sqrt(1 - (y - y0) / (y1 - y0)));

  const count = new Map<number, number>();
  for (const n of nodes) count.set(n.group, (count.get(n.group) ?? 0) + 1);
  // Biggest field first; "Other" always last.
  const groups = [...count.keys()]
    .filter((g) => g !== other)
    .sort((a, b) => count.get(b)! - count.get(a)! || a - b)
    .concat(count.has(other) ? [other] : []);
  const lanes: Lane[] = [];
  let top = TOP;
  for (const g of groups) {
    const h = Math.max(72, Math.sqrt(count.get(g)!) * 36);
    lanes.push({ group: g, top, h });
    top += h;
  }
  const laneOf = new Map(lanes.map((l) => [l.group, l]));

  const x = years.map((y) => tx(y ?? y0));
  const y = nodes.map((n) => laneOf.get(n.group)!.top + laneOf.get(n.group)!.h / 2);
  // Push overlapping papers apart vertically; the year never moves.
  for (let it = 0; it < 120; it++) {
    let moved = false;
    for (let i = 0; i < x.length; i++)
      for (let j = i + 1; j < x.length; j++) {
        if (nodes[i].group !== nodes[j].group) continue;
        const dx = x[j] - x[i], dy = y[j] - y[i], min = nodes[i].r + nodes[j].r + 3;
        if (Math.abs(dx) >= min || Math.hypot(dx, dy) >= min) continue;
        const push = (Math.sqrt(min * min - dx * dx) - Math.abs(dy)) / 2 + 0.01;
        const s = dy > 0 || (dy === 0 && i % 2) ? 1 : -1;
        y[i] -= s * push;
        y[j] += s * push;
        moved = true;
      }
    if (!moved) break;
  }
  nodes.forEach((n, i) => {
    const l = laneOf.get(n.group)!;
    y[i] = Math.min(l.top + l.h - n.r - 4, Math.max(l.top + n.r + 18, y[i]));
  });

  const step = y1 - y0 > 60 ? 20 : y1 - y0 > 25 ? 10 : 5;
  const ticks = [];
  for (let yr = Math.ceil(y0 / step) * step; yr <= y1; yr += step) ticks.push({ year: yr, x: tx(yr) });
  return { x, y, lanes, ticks, box: { x: 0, y: 0, w: W, h: top + 8 } };
}
