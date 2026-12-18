// The card's bytes read from disk, for the build and for local samples.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Assets } from "./card.ts";

const require = createRequire(import.meta.url);
const file = (spec: string) => {
  const b = readFileSync(require.resolve(spec));
  return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer;
};

export const assets: Assets = {
  layoutWasm: file("satori/layout.wasm"),
  resvgWasm: file("@resvg/resvg-wasm/index_bg.wasm"),
  fonts: {
    geist400: file("@fontsource/geist/files/geist-latin-400-normal.woff2"),
    geist600: file("@fontsource/geist/files/geist-latin-600-normal.woff2"),
    serif600: file("@fontsource/source-serif-4/files/source-serif-4-latin-600-normal.woff2"),
    serif600i: file("@fontsource/source-serif-4/files/source-serif-4-latin-600-italic.woff2"),
  },
};
