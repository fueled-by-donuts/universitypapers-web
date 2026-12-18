// The 1200x630 link-preview card. One renderer serves the build (site and papers, in Node) and
// the Worker (a paper or a search, per request); each passes in the bytes it can load.
import satori, { init as initLayout } from "satori/standalone";
import { Resvg, initWasm } from "@resvg/resvg-wasm";
import type { Graph } from "./graph.ts";

export const W = 1200;
export const H = 630;

export type Card =
  | { kind: "site" }
  | { kind: "paper"; title: string; byline: string }
  /** `graph` is the search's real map; null when OpenAlex did not answer, and the card shows the query alone. */
  | { kind: "query"; label: "Search" | "Map"; q: string; graph: Graph | null };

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
  PANEL = "#f4f3f0";
/** The map's field colours (--s0..--s5, light theme). */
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
  const g = card.graph;
  const size = g ? (q.length > 40 ? 50 : q.length > 22 ? 60 : 72) : q.length > 50 ? 56 : q.length > 28 ? 68 : 80;
  const stat = g
    ? `${g.results} results and ${g.shared} papers they cite, ${g.links} ${g.links === 1 ? "citation" : "citations"} between them.`
    : "";
  const GX = 520, GY = 40;
  const image = g && {
    type: "img",
    props: {
      src: "data:image/svg+xml;base64," + btoa(g.svg),
      width: g.width,
      height: g.height,
      style: { position: "absolute", left: GX, top: GY },
    },
  };
  // Field names, biggest field first, skipping any that would cover one already placed. A name
  // wraps at 230px and sits on a chip so the links behind it do not cut the letters.
  const placed: [number, number, number, number][] = [];
  const names = (g?.names ?? []).flatMap((n) => {
    const text = clip(n.text, 60).toUpperCase();
    const w = Math.min(230, Math.ceil(text.length * 12.8) + 16);
    const lines = Math.ceil((text.length * 12.8) / 214);
    const hgt = lines * 21 + 8;
    const x = Math.max(GX, Math.min(GX + g!.width - w, GX + n.x - w / 2)),
      y = GY + n.y - hgt - 2;
    if (placed.some((o) => x < o[2] && o[0] < x + w && y < o[3] && o[1] < y + hgt)) return [];
    placed.push([x, y, x + w, y + hgt]);
    return [
      h(
        "div",
        { position: "absolute", left: x, top: y, width: w, justifyContent: "center", textAlign: "center", padding: "4px 8px", background: "rgba(244,243,240,0.88)", borderRadius: 4, fontSize: 16, lineHeight: 1.3, fontWeight: 600, letterSpacing: 0.8, color: INK },
        text
      ),
    ];
  });
  return frame(
    [
      ...(image ? [image as unknown as Node] : []),
      ...names,
      h("div", { position: "absolute", left: 72, top: 150, width: g ? 440 : 900, bottom: 130, flexDirection: "column", justifyContent: "center" }, [
        h("div", { fontSize: 24, fontWeight: 600, color: ACCENT, letterSpacing: 3, textTransform: "uppercase", marginBottom: 18 }, card.label),
        h("div", { fontFamily: serif, fontWeight: 600, fontSize: size, lineHeight: 1.06, letterSpacing: -1.5 }, q),
        stat ? h("div", { fontSize: 26, color: SOFT, marginTop: 24, lineHeight: 1.35 }, stat) : h("div", {}, ""),
      ]),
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
