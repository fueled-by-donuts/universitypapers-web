// The card's bytes, bundled into the Worker: wasm modules as compiled modules, fonts as raw bytes.
import layoutWasm from "satori/layout.wasm";
import resvgWasm from "@resvg/resvg-wasm/index_bg.wasm";
import geist400 from "@fontsource/geist/files/geist-latin-400-normal.woff2";
import geist600 from "@fontsource/geist/files/geist-latin-600-normal.woff2";
import serif600 from "@fontsource/source-serif-4/files/source-serif-4-latin-600-normal.woff2";
import serif600i from "@fontsource/source-serif-4/files/source-serif-4-latin-600-italic.woff2";
import type { Assets } from "../og/card.ts";

// Wrangler hands the .woff2 imports over as bytes; the editor's ambient *.woff2 typing says string.
const bytes = (b: unknown) => b as ArrayBuffer;
export const assets: Assets = {
  layoutWasm,
  resvgWasm,
  fonts: { geist400: bytes(geist400), geist600: bytes(geist600), serif600: bytes(serif600), serif600i: bytes(serif600i) },
};
