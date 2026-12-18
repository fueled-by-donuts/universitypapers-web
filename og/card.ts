// The 1200x630 link-preview card. One renderer serves the build (site and papers, in Node) and
// the Worker (a paper or a search, per request); each passes in the bytes it can load.
import satori, { init as initLayout } from "satori/standalone";
import { Resvg, initWasm } from "@resvg/resvg-wasm";

export const W = 1200;
export const H = 630;

export type Card =
  | { kind: "site" }
  | { kind: "paper"; title: string; byline: string }
  /** `fields` are real shares of the search's matches; empty when OpenAlex did not answer. */
  | { kind: "query"; label: "Search" | "Map"; q: string; total: number | null; fields: Field[] };

export interface Field {
  name: string;
  count: number;
}

export interface Assets {
  layoutWasm: ArrayBuffer | WebAssembly.Module;
  resvgWasm: ArrayBuffer | WebAssembly.Module;
  /** Geist 400 and 600; Source Serif 4 600 and 600 italic. */
  fonts: { geist400: ArrayBuffer; geist600: ArrayBuffer; serif600: ArrayBuffer; serif600i: ArrayBuffer };
}

const INK = "#1c1c1a",
  SOFT = "#5e5c57",
  ORANGE = "#ff5a1f",
  ACCENT = "#b83a0b",
  PANEL = "#f4f3f0",
  LINE = "#cfccc4";
/** The map's field colours (--s0..--s5, light theme). */
/** Palette slots dark enough for white text; the others take ink. */
const LIGHT_TEXT = new Set([0, 5]);
export const PALETTE = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#6a4ce2"];

type Node = { type: string; props: Record<string, unknown> };
const h = (type: string, style: Record<string, unknown>, children?: unknown): Node => ({
  type,
  props: { style: { display: "flex", ...style }, children },
});

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);
const sans = "Geist";
const serif = "Source Serif";

function frame(body: Node[], url: string, ground = PANEL): Node {
  return h(
    "div",
    { width: W, height: H, background: ground, position: "relative", color: INK, fontFamily: sans },
    [
      h("div", { position: "absolute", left: 0, top: 0, bottom: 0, width: 14, background: ORANGE }),
      h(
        "div",
        { position: "absolute", left: 72, top: 60, alignItems: "center", fontSize: 30, fontWeight: 600 },
        [h("div", { width: 30, height: 30, background: ORANGE, marginRight: 16 }), "University Papers"]
      ),
      ...body,
      h("div", { position: "absolute", left: 72, bottom: 54, fontSize: 26, color: SOFT }, url),
    ]
  );
}

/**
 * Circle areas follow the counts; circles sit on rings around the middle until they stop overlapping.
 * The result lines up with `counts`: a circle that finds no room shrinks until it does.
 */
export function pack(counts: number[], w: number, hgt: number): { x: number; y: number; r: number }[] {
  const max = Math.max(...counts, 1);
  const rMax = Math.min(w, hgt) * 0.3;
  const out: { x: number; y: number; r: number }[] = [];
  counts.forEach((c, i) => {
    for (let r = Math.max(14, rMax * Math.sqrt(c / max)); ; r = Math.max(2, r * 0.9)) {
      const spot = place(out, i, r, w, hgt);
      if (spot || r <= 2) {
        out.push(spot ?? { x: w / 2, y: hgt / 2, r: 0 });
        return;
      }
    }
  });
  return out;
}

function place(out: { x: number; y: number; r: number }[], i: number, r: number, w: number, hgt: number) {
  for (let ring = 0; ring < 400; ring++) {
    const dist = i === 0 ? 0 : ring * 6;
    const steps = Math.max(1, Math.round(dist / 6)) * 6;
    for (let k = 0; k < steps; k++) {
      const a = (k / steps) * Math.PI * 2 + i;
      const x = w / 2 + Math.cos(a) * dist,
        y = hgt / 2 + Math.sin(a) * dist;
      if (x - r < 0 || y - r < 0 || x + r > w || y + r > hgt) continue;
      if (out.every((o) => Math.hypot(o.x - x, o.y - y) >= o.r + r + 6)) return { x, y, r };
    }
  }
  return null;
}

export function tree(card: Card): Node {
  if (card.kind === "site")
    return frame(
      [
        h("div", { position: "absolute", left: 72, top: 190, flexDirection: "column", width: 1080 }, [
          h(
            "div",
            { fontFamily: serif, fontWeight: 600, fontSize: 76, lineHeight: 1.05, letterSpacing: -2, flexDirection: "column" },
            [h("div", {}, "Search almost 300 million papers."), h("div", { fontStyle: "italic", color: ACCENT }, "Read the open ones.")]
          ),
          h("div", { fontSize: 34, color: SOFT, marginTop: 28, lineHeight: 1.35 }, "A clean, typeset page for every open-access paper and thesis."),
        ]),
      ],
      "universitypapers.ai"
    );

  if (card.kind === "paper") {
    const title = clip(card.title, 150);
    const size = title.length > 100 ? 54 : title.length > 60 ? 64 : 74;
    return frame(
      [
        h("div", { position: "absolute", left: 72, right: 72, top: 170, bottom: 130, flexDirection: "column", justifyContent: "center" }, [
          h("div", { fontFamily: serif, fontWeight: 600, fontSize: size, lineHeight: 1.08, letterSpacing: -1.5 }, title),
          card.byline ? h("div", { fontSize: 32, color: SOFT, marginTop: 28 }, clip(card.byline, 90)) : h("div", {}, ""),
        ]),
      ],
      "universitypapers.ai",
      "#ffffff"
    );
  }

  const q = clip(card.q, 90);
  const size = q.length > 50 ? 56 : q.length > 28 ? 68 : 80;
  const fields = card.fields.slice(0, PALETTE.length);
  const bubbles = pack(fields.map((f) => f.count), 480, 430);
  const stat =
    card.total === null
      ? ""
      : `${card.total.toLocaleString("en-US")} papers match`;
  return frame(
    [
      h("div", { position: "absolute", left: 72, top: 150, width: 560, bottom: 130, flexDirection: "column", justifyContent: "center" }, [
        h("div", { fontSize: 24, fontWeight: 600, color: ACCENT, letterSpacing: 3, textTransform: "uppercase", marginBottom: 18 }, card.label),
        h("div", { fontFamily: serif, fontWeight: 600, fontSize: size, lineHeight: 1.06, letterSpacing: -1.5 }, q),
        stat ? h("div", { fontSize: 30, color: SOFT, marginTop: 26, lineHeight: 1.3 }, stat) : h("div", {}, ""),
      ]),
      ...bubbles.map((b, i) => (b.r < 8 ? h("div", {}, "") :
        h(
          "div",
          {
            position: "absolute",
            left: 680 + b.x - b.r,
            top: 64 + b.y - b.r,
            width: b.r * 2,
            height: b.r * 2,
            borderRadius: 9999,
            background: PALETTE[i],
            border: `3px solid ${LINE}`,
            alignItems: "center",
            justifyContent: "center",
            textAlign: "center",
            padding: b.r * 0.2,
            fontSize: b.r > 110 ? 28 : 21,
            fontWeight: 600,
            lineHeight: 1.15,
            color: LIGHT_TEXT.has(i) ? "#ffffff" : INK,
          },
          b.r >= 62 ? clip(fields[i].name, 40) : ""
        ))
      ),
      fields.length
        ? h("div", { position: "absolute", left: 680, bottom: 54, fontSize: 22, color: SOFT }, "Circles are fields, sized by share of matches")
        : h("div", {}, ""),
    ],
    card.label === "Map" ? "universitypapers.ai/papers/map" : "universitypapers.ai/papers"
  );
}

let ready: Promise<void> | undefined;
function setup(a: Assets) {
  ready ??= Promise.all([initLayout(a.layoutWasm as never), initWasm(a.resvgWasm as never)]).then(() => {});
  return ready;
}

export async function render(card: Card, a: Assets): Promise<Uint8Array> {
  await setup(a);
  const f = a.fonts;
  const svg = await satori(tree(card) as never, {
    width: W,
    height: H,
    fonts: [
      { name: sans, data: f.geist400, weight: 400, style: "normal" },
      { name: sans, data: f.geist600, weight: 600, style: "normal" },
      { name: serif, data: f.serif600, weight: 600, style: "normal" },
      { name: serif, data: f.serif600i, weight: 600, style: "italic" },
    ],
  });
  return new Resvg(svg, { fitTo: { mode: "width", value: W } }).render().asPng();
}
